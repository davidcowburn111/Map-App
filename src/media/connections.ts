/**
 * Connections to each person's own storage. The long-lived logins live server-side in the
 * storage-auth function, so connecting once works on every device signed in to the account.
 */
import { signal } from '@preact/signals';
import { SITE_URL, SUPABASE_KEY, SUPABASE_URL } from '../config/backend';
import { getClient } from '../sync/supabase';
import { account } from '../sync/account';
import { isNative } from '../platform';
import type { ProviderId } from '../db/types';

export const PROVIDERS: { id: ProviderId; label: string; short: string; note: string }[] = [
  { id: 'gphotos', label: 'Google Photos', short: 'Google Photos', note: 'Saves into a "Roamlog" album.' },
  { id: 'gdrive', label: 'Google Drive', short: 'Google Drive', note: 'Saves into a "Roamlog" folder.' },
  { id: 'dropbox', label: 'Dropbox', short: 'Dropbox', note: 'Saves into Apps/Roamlog.' },
  { id: 'onedrive', label: 'Microsoft OneDrive', short: 'OneDrive', note: 'Saves into Apps/Roamlog.' },
  { id: 'webdav', label: 'Your own server (WebDAV)', short: 'WebDAV', note: 'Nextcloud, Synology, ownCloud…' },
];
export const providerLabel = (p: ProviderId) => PROVIDERS.find((x) => x.id === p)?.short ?? p;

export interface Connection {
  provider: ProviderId;
  account_label: string;
  meta: Record<string, unknown>;
}

/** Services the app owner has set up (from the server). */
export const availableProviders = signal<ProviderId[]>([]);
export const connections = signal<Connection[]>([]);

const FN = `${SUPABASE_URL}/functions/v1/storage-auth`;

async function authHeaders(): Promise<Record<string, string>> {
  const sb = await getClient();
  const { data } = await sb.auth.getSession();
  const token = data.session?.access_token;
  return { apikey: SUPABASE_KEY, 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) };
}

async function call<T>(route: string, body?: unknown): Promise<T> {
  const res = await fetch(`${FN}${route}`, { method: body === undefined ? 'GET' : 'POST', headers: await authHeaders(), body: body === undefined ? undefined : JSON.stringify(body) });
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new Error(data.error ?? `HTTP ${res.status}`);
  return data;
}

export async function refreshConnections(): Promise<void> {
  try {
    const p = await call<{ providers: ProviderId[] }>('/providers');
    availableProviders.value = p.providers;
  } catch {
    /* offline: keep last known */
  }
  if (!account.value) {
    connections.value = [];
    return;
  }
  try {
    const sb = await getClient();
    const { data } = await sb.from('storage_connections').select('provider, account_label, meta');
    connections.value = (data ?? []) as Connection[];
  } catch {
    /* offline */
  }
}

const tokens = new Map<ProviderId, { token: string; until: number; meta: Record<string, unknown> }>();
const webdavCreds = new Map<string, { url: string; username: string; password: string }>();

/** A short-lived access token (refreshed server-side from the stored login). */
export async function accessToken(p: ProviderId): Promise<{ token: string; meta: Record<string, unknown> }> {
  const c = tokens.get(p);
  if (c && c.until > Date.now() + 60_000) return { token: c.token, meta: c.meta };
  const r = await call<{ access_token: string; expires_in: number; meta: Record<string, unknown> }>('/token', { provider: p });
  tokens.set(p, { token: r.access_token, until: Date.now() + r.expires_in * 1000, meta: r.meta ?? {} });
  return { token: r.access_token, meta: r.meta ?? {} };
}

export async function webdavLogin(): Promise<{ url: string; username: string; password: string }> {
  const c = webdavCreds.get('webdav');
  if (c) return c;
  const r = await call<{ webdav: { url: string; username: string; password: string } }>('/token', { provider: 'webdav' });
  webdavCreds.set('webdav', r.webdav);
  return r.webdav;
}

export async function saveMeta(p: ProviderId, meta: Record<string, unknown>) {
  await call('/meta', { provider: p, meta });
  const c = tokens.get(p);
  if (c) c.meta = meta;
}

/** Start connecting: opens the service's sign-in page; it comes back to the app when done. */
export async function connectProvider(p: ProviderId): Promise<void> {
  const returnUrl = isNative ? 'roamlog://storage' : `${location.origin}${import.meta.env.BASE_URL}`;
  const { url } = await call<{ url: string }>('/begin', { provider: p, returnUrl });
  if (isNative) window.open(url, '_system');
  else location.href = url;
}

export async function connectWebdav(url: string, username: string, password: string) {
  await call('/webdav', { url, username, password });
  webdavCreds.delete('webdav');
  await refreshConnections();
}

export async function disconnectProvider(p: ProviderId) {
  await call('/disconnect', { provider: p });
  tokens.delete(p);
  webdavCreds.delete('webdav');
  await refreshConnections();
}

export interface ConnectResult {
  status: string;
  provider: string;
  message?: string;
}

/** After returning from a service's sign-in page (?storage=connected&provider=…). */
export function consumeConnectResult(): ConnectResult | null {
  const q = new URLSearchParams(location.search);
  const status = q.get('storage');
  if (!status) return null;
  const r = { status, provider: q.get('provider') ?? '', message: q.get('message') ?? undefined };
  q.delete('storage');
  q.delete('provider');
  q.delete('message');
  const rest = q.toString();
  history.replaceState(null, '', `${location.pathname}${rest ? `?${rest}` : ''}${location.hash}`);
  return r;
}

/** Same, from a roamlog://storage?… link in the Android app. */
export function parseConnectLink(url: string): ConnectResult | null {
  try {
    const q = new URL(url).searchParams;
    const status = q.get('storage');
    return status ? { status, provider: q.get('provider') ?? '', message: q.get('message') ?? undefined } : null;
  } catch {
    return null;
  }
}

export const siteUrl = SITE_URL;
