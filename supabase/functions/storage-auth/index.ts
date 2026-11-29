// Roamlog storage-auth: connects a person's own photo storage (Google Photos, Google Drive, Dropbox,
// OneDrive, WebDAV) once, keeps the long-lived login server-side, and hands short-lived access tokens
// to the app on any of their devices. Photos themselves never pass through Supabase.
//
// Secrets (Supabase → Edge Functions → Secrets), set only for the services you register:
//   GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET     (Google Photos + Google Drive)
//   DROPBOX_APP_KEY, DROPBOX_APP_SECRET
//   MICROSOFT_CLIENT_ID, MICROSOFT_CLIENT_SECRET
// Redirect URL to register with each service:
//   https://<project-ref>.supabase.co/functions/v1/storage-auth/callback
import { createClient } from 'npm:@supabase/supabase-js@2.119.0';

type Provider = 'gphotos' | 'gdrive' | 'dropbox' | 'onedrive' | 'webdav';
type OAuthProvider = Exclude<Provider, 'webdav'>;

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
const SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const env = (k: string) => Deno.env.get(k) ?? '';
const CALLBACK = `${SUPABASE_URL}/functions/v1/storage-auth/callback`;

const ALLOWED_RETURN = [/^https:\/\/davidcowburn111\.github\.io\//, /^http:\/\/localhost(:\d+)?\//, /^http:\/\/127\.0\.0\.1(:\d+)?\//, /^roamlog:\/\//];

const GOOGLE_PHOTOS_SCOPES = [
  'https://www.googleapis.com/auth/photoslibrary.appendonly',
  'https://www.googleapis.com/auth/photoslibrary.readonly.appcreateddata',
  'https://www.googleapis.com/auth/photoslibrary.edit.appcreateddata',
];

interface OAuthConfig {
  clientId: string;
  clientSecret: string;
  authUrl: string;
  tokenUrl: string;
  scope: string;
  extra: Record<string, string>;
}

function oauthConfig(p: OAuthProvider): OAuthConfig | null {
  if (p === 'gphotos' || p === 'gdrive') {
    const id = env('GOOGLE_CLIENT_ID'), secret = env('GOOGLE_CLIENT_SECRET');
    if (!id || !secret) return null;
    const scopes = ['openid', 'email', ...(p === 'gphotos' ? GOOGLE_PHOTOS_SCOPES : ['https://www.googleapis.com/auth/drive.file'])];
    return {
      clientId: id,
      clientSecret: secret,
      authUrl: 'https://accounts.google.com/o/oauth2/v2/auth',
      tokenUrl: 'https://oauth2.googleapis.com/token',
      scope: scopes.join(' '),
      extra: { access_type: 'offline', prompt: 'consent', include_granted_scopes: 'false' },
    };
  }
  if (p === 'dropbox') {
    const id = env('DROPBOX_APP_KEY'), secret = env('DROPBOX_APP_SECRET');
    if (!id || !secret) return null;
    return {
      clientId: id,
      clientSecret: secret,
      authUrl: 'https://www.dropbox.com/oauth2/authorize',
      tokenUrl: 'https://api.dropboxapi.com/oauth2/token',
      scope: 'account_info.read files.content.write files.content.read files.metadata.read',
      extra: { token_access_type: 'offline' },
    };
  }
  const id = env('MICROSOFT_CLIENT_ID'), secret = env('MICROSOFT_CLIENT_SECRET');
  if (!id || !secret) return null;
  return {
    clientId: id,
    clientSecret: secret,
    authUrl: 'https://login.microsoftonline.com/common/oauth2/v2.0/authorize',
    tokenUrl: 'https://login.microsoftonline.com/common/oauth2/v2.0/token',
    scope: 'offline_access openid email User.Read Files.ReadWrite.AppFolder',
    extra: { prompt: 'select_account' },
  };
}

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

const admin = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false } });

// ---------- signed state (no extra secret needed: derived from the service key) ----------
const enc = new TextEncoder();
let hmacKey: CryptoKey | null = null;
async function key() {
  if (hmacKey) return hmacKey;
  const base = await crypto.subtle.importKey('raw', enc.encode(SERVICE_KEY), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const derived = await crypto.subtle.sign('HMAC', base, enc.encode('roamlog-storage-state-v1'));
  hmacKey = await crypto.subtle.importKey('raw', derived, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
  return hmacKey;
}
const b64u = (b: ArrayBuffer | Uint8Array) => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64u = (s: string) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));

async function sign(payload: Record<string, unknown>) {
  const body = b64u(enc.encode(JSON.stringify(payload)));
  const sig = b64u(await crypto.subtle.sign('HMAC', await key(), enc.encode(body)));
  return `${body}.${sig}`;
}
async function verify(state: string): Promise<Record<string, unknown> | null> {
  const [body, sig] = state.split('.');
  if (!body || !sig) return null;
  const ok = await crypto.subtle.verify('HMAC', await key(), unb64u(sig), enc.encode(body));
  if (!ok) return null;
  const data = JSON.parse(new TextDecoder().decode(unb64u(body)));
  if (Date.now() - Number(data.t) > 15 * 60 * 1000) return null;
  return data;
}

async function userFrom(req: Request): Promise<string | null> {
  const token = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '');
  if (!token) return null;
  const { data } = await admin.auth.getUser(token);
  return data.user?.id ?? null;
}

// ---------- provider helpers ----------
async function exchange(p: OAuthProvider, body: Record<string, string>) {
  const c = oauthConfig(p)!;
  const res = await fetch(c.tokenUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: c.clientId, client_secret: c.clientSecret, ...body }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error_description ?? data.error ?? `token error ${res.status}`);
  return data as { access_token: string; refresh_token?: string; expires_in?: number; id_token?: string };
}

function emailFromIdToken(idToken?: string) {
  try {
    if (!idToken) return '';
    const payload = JSON.parse(new TextDecoder().decode(unb64u(idToken.split('.')[1])));
    return payload.email ?? payload.preferred_username ?? '';
  } catch {
    return '';
  }
}

async function accountLabel(p: OAuthProvider, accessToken: string, idToken?: string) {
  const fromId = emailFromIdToken(idToken);
  if (fromId) return fromId;
  try {
    if (p === 'dropbox') {
      const r = await fetch('https://api.dropboxapi.com/2/users/get_current_account', { method: 'POST', headers: { Authorization: `Bearer ${accessToken}` } });
      return (await r.json()).email ?? '';
    }
    if (p === 'onedrive') {
      const r = await fetch('https://graph.microsoft.com/v1.0/me', { headers: { Authorization: `Bearer ${accessToken}` } });
      const me = await r.json();
      return me.mail ?? me.userPrincipalName ?? '';
    }
  } catch {
    /* label is optional */
  }
  return '';
}

/** Create the Roamlog folder (Drive) or album (Photos) up front so every device uses the same one. */
async function setupMeta(p: OAuthProvider, accessToken: string): Promise<Record<string, unknown>> {
  try {
    if (p === 'gdrive') {
      const r = await fetch('https://www.googleapis.com/drive/v3/files', {
        method: 'POST',
        headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'Roamlog', mimeType: 'application/vnd.google-apps.folder' }),
      });
      const f = await r.json();
      return f.id ? { folderId: f.id } : {};
    }
    if (p === 'gphotos') {
      const r = await fetch('https://photoslibrary.googleapis.com/v1/albums', {
        method: 'POST',
        headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ album: { title: 'Roamlog' } }),
      });
      const a = await r.json();
      return a.id ? { albumId: a.id } : {};
    }
  } catch {
    /* the app creates it later if this fails */
  }
  return {};
}

/** Only talk to servers on the public internet (no local, private or bare IP addresses). */
function publicHost(h: string): boolean {
  if (!h.includes('.') || h.endsWith('.local') || h.endsWith('.internal') || h.endsWith('.localhost') || h.endsWith('.supabase.co')) return false;
  if (h.startsWith('[') || h.includes(':')) return false; // IPv6 literal
  const m = /^(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(h);
  if (!m) return true;
  const [a, b] = [Number(m[1]), Number(m[2])];
  return !(a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224);
}

function back(returnUrl: string, params: Record<string, string>) {
  const u = new URL(returnUrl);
  for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v);
  return new Response(null, { status: 302, headers: { Location: u.toString() } });
}

// ---------- routes ----------
Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  const url = new URL(req.url);
  const route = url.pathname.replace(/^.*\/storage-auth/, '') || '/';

  try {
    if (route === '/providers') {
      const configured = (['gphotos', 'gdrive', 'dropbox', 'onedrive'] as OAuthProvider[]).filter((p) => !!oauthConfig(p));
      return json({ providers: [...configured, 'webdav'] });
    }

    if (route === '/callback') {
      const state = await verify(url.searchParams.get('state') ?? '');
      if (!state) return new Response('This sign-in link has expired. Go back to Roamlog and try again.', { status: 400 });
      const returnUrl = String(state.r);
      const p = state.p as OAuthProvider;
      if (url.searchParams.get('error')) return back(returnUrl, { storage: 'cancelled', provider: p });
      const tokens = await exchange(p, { grant_type: 'authorization_code', code: url.searchParams.get('code') ?? '', redirect_uri: CALLBACK });
      if (!tokens.refresh_token) return back(returnUrl, { storage: 'error', provider: p, message: 'No long-term access was granted. Remove Roamlog from your account permissions and connect again.' });
      const label = await accountLabel(p, tokens.access_token, tokens.id_token);
      const meta = await setupMeta(p, tokens.access_token);
      const { error } = await admin.from('storage_connections').upsert({
        user_id: state.u,
        provider: p,
        account_label: label,
        secret: { refresh_token: tokens.refresh_token },
        meta,
        updated_at: new Date().toISOString(),
      });
      if (error) throw error;
      return back(returnUrl, { storage: 'connected', provider: p });
    }

    const userId = await userFrom(req);
    if (!userId) return json({ error: 'Sign in to Roamlog first.' }, 401);
    const body = req.method === 'POST' ? await req.json().catch(() => ({})) : {};

    if (route === '/begin') {
      const p = body.provider as OAuthProvider;
      const returnUrl = String(body.returnUrl ?? '');
      if (!ALLOWED_RETURN.some((r) => r.test(returnUrl))) return json({ error: 'Bad return address' }, 400);
      const c = oauthConfig(p);
      if (!c) return json({ error: 'This service has not been set up for Roamlog yet.' }, 400);
      const state = await sign({ u: userId, p, r: returnUrl, t: Date.now(), n: crypto.randomUUID() });
      const q = new URLSearchParams({ client_id: c.clientId, redirect_uri: CALLBACK, response_type: 'code', scope: c.scope, state, ...c.extra });
      return json({ url: `${c.authUrl}?${q}` });
    }

    if (route === '/token') {
      const p = body.provider as Provider;
      const { data: row } = await admin.from('storage_connections').select('secret, meta, account_label').eq('user_id', userId).eq('provider', p).maybeSingle();
      if (!row) return json({ error: 'not connected' }, 404);
      if (p === 'webdav') return json({ webdav: row.secret, meta: row.meta, account: row.account_label });
      const refresh = (row.secret as { refresh_token: string }).refresh_token;
      const t = await exchange(p as OAuthProvider, { grant_type: 'refresh_token', refresh_token: refresh });
      if (t.refresh_token && t.refresh_token !== refresh) {
        // Microsoft rotates refresh tokens.
        await admin.from('storage_connections').update({ secret: { refresh_token: t.refresh_token }, updated_at: new Date().toISOString() }).eq('user_id', userId).eq('provider', p);
      }
      return json({ access_token: t.access_token, expires_in: t.expires_in ?? 3600, meta: row.meta, account: row.account_label });
    }

    if (route === '/meta') {
      const p = body.provider as Provider;
      const { error } = await admin.from('storage_connections').update({ meta: body.meta ?? {}, updated_at: new Date().toISOString() }).eq('user_id', userId).eq('provider', p);
      if (error) throw error;
      return json({ ok: true });
    }

    if (route === '/webdav') {
      const base = String(body.url ?? '').replace(/\/+$/, '');
      if (!/^https:\/\//.test(base)) return json({ error: 'Use an https:// address.' }, 400);
      let host = '';
      try {
        host = new URL(base).hostname.toLowerCase();
      } catch {
        return json({ error: 'That address does not look right.' }, 400);
      }
      if (!publicHost(host)) return json({ error: 'Use the public internet address of your server.' }, 400);
      const auth = 'Basic ' + btoa(String.fromCharCode(...enc.encode(`${body.username ?? ''}:${body.password ?? ''}`)));
      const probe = await fetch(`${base}/`, { method: 'PROPFIND', headers: { Authorization: auth, Depth: '0' }, redirect: 'manual', signal: AbortSignal.timeout(10_000) });
      if (probe.status === 401 || probe.status === 403) return json({ error: 'The server rejected that username or password.' }, 400);
      if (probe.status >= 300 && probe.status !== 405) return json({ error: `The server answered ${probe.status}. Check the address.` }, 400);
      const { error } = await admin.from('storage_connections').upsert({
        user_id: userId,
        provider: 'webdav',
        account_label: `${body.username ?? ''} @ ${new URL(base).host}`,
        secret: { url: base, username: body.username ?? '', password: body.password ?? '' },
        meta: {},
        updated_at: new Date().toISOString(),
      });
      if (error) throw error;
      return json({ ok: true });
    }

    if (route === '/disconnect') {
      await admin.from('storage_connections').delete().eq('user_id', userId).eq('provider', body.provider);
      return json({ ok: true });
    }

    return json({ error: 'not found' }, 404);
  } catch (e) {
    return json({ error: (e as Error).message ?? String(e) }, 500);
  }
});
