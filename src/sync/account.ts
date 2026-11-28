/** Accounts: sign in/out, per-account local databases, and the background sync loop. */
import { effect, signal } from '@preact/signals';
import type { RealtimeChannel, Session, SupabaseClient } from '@supabase/supabase-js';
import { AppDB, db, GUEST_DB, SYNC_TABLES, useDatabase, userDbName } from '../db/db';
import { checklists, expenses, initStore, marks, settings, spots, stays, trips } from '../state/store';
import { copyAllData, photoPath, syncOnce } from './engine';
import { getClient, SupabaseBackend } from './supabase';
import { registerCloudPhotoLoader } from '../ui/photos';
import { SITE_URL, syncConfigured } from '../config/backend';
import { isNative } from '../platform';

export interface AccountInfo {
  userId: string;
  email: string;
}
export type SyncState = 'off' | 'idle' | 'syncing' | 'error' | 'offline';

export const account = signal<AccountInfo | null>(null);
export const syncStatus = signal<{ state: SyncState; lastSyncAt: number | null; error?: string }>({ state: 'off', lastSyncAt: null });
/** True after following a password-reset email link: show "choose a new password". */
export const passwordRecovery = signal(false);
/** Called after each successful sync that changed something (used to refresh share links). */
export const afterSyncHooks: (() => void)[] = [];

const UID_KEY = 'roamlog.uid';

function storedUserId(): string | null {
  try {
    return localStorage.getItem(UID_KEY);
  } catch {
    return null;
  }
}
function setStoredUserId(uid: string | null) {
  try {
    if (uid) localStorage.setItem(UID_KEY, uid);
    else localStorage.removeItem(UID_KEY);
  } catch {
    /* ignore */
  }
}

/** Before the first render: open the right database so the last account's data shows instantly (even offline). */
export function openInitialDatabase() {
  const uid = storedUserId();
  useDatabase(uid ? userDbName(uid) : GUEST_DB);
}

async function hasData(d: AppDB): Promise<boolean> {
  for (const t of SYNC_TABLES) if (t !== 'checklists' && (await d.table(t).count()) > 0) return true;
  return false;
}

/** Switch the app to this account's database, offering to bring guest data along. */
async function switchToAccount(uid: string) {
  const target = userDbName(uid);
  if (db.name === target) return;
  if (db.name === GUEST_DB && (await hasData(db))) {
    const merge = confirm('Add the places, spots and trips on this device to your account?\n\nOK = add them to your account\nCancel = keep them only on this device (as a guest)');
    if (merge) {
      const userDb = new AppDB(target);
      await userDb.open();
      await copyAllData(db, userDb);
      userDb.close();
      await db.transaction('rw', [...SYNC_TABLES.map((t) => db.table(t)), db.tombstones], async () => {
        for (const t of SYNC_TABLES) await db.table(t).clear();
        await db.tombstones.clear();
      });
    }
  }
  useDatabase(target);
  setStoredUserId(uid);
  await initStore();
}

async function switchToGuest(removeAccountData: boolean) {
  const prev = db.name;
  useDatabase(GUEST_DB);
  setStoredUserId(null);
  await initStore();
  if (removeAccountData && prev !== GUEST_DB) await new AppDB(prev).delete().catch(() => undefined);
}

// ---------------- sync loop ----------------
let sb: SupabaseClient | null = null;
let backend: SupabaseBackend | null = null;
let channel: RealtimeChannel | null = null;
let timer: ReturnType<typeof setTimeout> | null = null;
let running = false;
let again = false;
let interval: ReturnType<typeof setInterval> | null = null;
let failures = 0;
let lastOwnPush = 0;

export function scheduleSync(delay = 3000) {
  if (!backend) return;
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => void runSync(), delay);
}

export async function syncNow(): Promise<void> {
  await runSync();
}

async function runSync() {
  if (!backend) return;
  if (running) {
    again = true;
    return;
  }
  if (!navigator.onLine) {
    syncStatus.value = { ...syncStatus.value, state: 'offline' };
    return;
  }
  running = true;
  syncStatus.value = { ...syncStatus.value, state: 'syncing', error: undefined };
  try {
    const r = await syncOnce(db, backend);
    if (r.pushed) lastOwnPush = Date.now();
    failures = 0;
    syncStatus.value = { state: 'idle', lastSyncAt: Date.now() };
    if (r.pushed || r.applied) afterSyncHooks.forEach((h) => h());
  } catch (e) {
    failures++;
    syncStatus.value = { ...syncStatus.value, state: navigator.onLine ? 'error' : 'offline', error: (e as Error).message };
    scheduleSync(Math.min(5 * 60_000, 15_000 * 2 ** failures));
  } finally {
    running = false;
    if (again) {
      again = false;
      scheduleSync(500);
    }
  }
}

function startLoop(client: SupabaseClient, uid: string) {
  stopLoop();
  backend = new SupabaseBackend(client, uid);
  const b = backend;
  registerCloudPhotoLoader((p, kind) => b.downloadPhoto(photoPath(uid, p.id, kind)));
  channel = client
    .channel(`records-${uid}`)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'records', filter: `user_id=eq.${uid}` }, () => {
      if (Date.now() - lastOwnPush > 3000) scheduleSync(1200);
    })
    .subscribe();
  interval = setInterval(() => document.visibilityState === 'visible' && scheduleSync(0), 3 * 60_000);
  scheduleSync(300);
}

function stopLoop() {
  if (timer) clearTimeout(timer);
  if (interval) clearInterval(interval);
  timer = null;
  interval = null;
  if (channel && sb) void sb.removeChannel(channel);
  channel = null;
  backend = null;
  registerCloudPhotoLoader(null);
  syncStatus.value = { state: 'off', lastSyncAt: null };
}

// Local edits → sync soon after.
let watching = false;
function watchLocalChanges() {
  if (watching) return;
  watching = true;
  let first = true;
  effect(() => {
    void marks.value, spots.value, stays.value, trips.value, checklists.value, expenses.value, settings.value;
    if (first) {
      first = false;
      return;
    }
    scheduleSync(4000);
  });
  window.addEventListener('online', () => scheduleSync(500));
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') scheduleSync(800);
    else if (backend && !running) void runSync(); // flush before the app is backgrounded
  });
}

async function onSession(s: Session | null) {
  const uid = s?.user.id ?? null;
  if (!uid) {
    if (account.value || storedUserId()) {
      account.value = null;
      stopLoop();
      // Keep showing the last account's data until the person signs out explicitly, unless the session is truly gone.
      await switchToGuest(false);
    }
    return;
  }
  account.value = { userId: uid, email: s!.user.email ?? '' };
  await switchToAccount(uid);
  if (sb) startLoop(sb, uid);
}

/** After the first render: restore the session and start syncing. */
export async function startAccount() {
  if (!syncConfigured) return;
  try {
    sb = await getClient();
  } catch (e) {
    console.warn('Could not load the account service', e);
    return;
  }
  watchLocalChanges();
  sb.auth.onAuthStateChange((event, s) => {
    if (event === 'PASSWORD_RECOVERY') passwordRecovery.value = true;
    if (event === 'SIGNED_IN' || event === 'SIGNED_OUT' || event === 'INITIAL_SESSION') void onSession(s);
  });
}

// ---------------- auth actions ----------------
const redirectTo = () => (isNative ? SITE_URL : `${location.origin}${import.meta.env.BASE_URL}`);

export function friendlyAuthError(e: { message?: string; code?: string } | null | undefined): string {
  const m = e?.message ?? 'Something went wrong';
  const code = e?.code ?? '';
  if (code === 'email_address_not_authorized' || /not authorized/i.test(m))
    return "The account server can't send email to that address yet. The app owner needs to set up email sending (custom SMTP) in Supabase.";
  if (code === 'over_email_send_rate_limit' || /rate limit/i.test(m)) return 'Too many emails were sent in the last hour. Try again later.';
  if (code === 'invalid_credentials' || /invalid login/i.test(m)) return 'Wrong email or password.';
  if (code === 'email_not_confirmed' || /not confirmed/i.test(m)) return 'Please confirm your email first — check your inbox for the link.';
  if (code === 'user_already_exists' || /already registered/i.test(m)) return 'There is already an account with that email. Sign in instead.';
  if (code === 'weak_password' || /password/i.test(m)) return m;
  if (/fetch|network/i.test(m)) return 'No connection to the account server. Check your signal and try again.';
  return m;
}

export async function signUp(email: string, password: string, displayName: string): Promise<{ needsConfirm: boolean }> {
  const client = await getClient();
  const { data, error } = await client.auth.signUp({ email, password, options: { emailRedirectTo: redirectTo(), data: { display_name: displayName } } });
  if (error) throw new Error(friendlyAuthError(error));
  if (displayName) await import('../state/store').then((s) => s.updateSettings({ displayName }));
  return { needsConfirm: !data.session };
}

export async function signIn(email: string, password: string): Promise<void> {
  const client = await getClient();
  const { error } = await client.auth.signInWithPassword({ email, password });
  if (error) throw new Error(friendlyAuthError(error));
}

export async function signOut(removeLocalCopy: boolean): Promise<void> {
  if (backend && navigator.onLine) await runSync().catch(() => undefined);
  stopLoop();
  const client = await getClient();
  await client.auth.signOut({ scope: 'local' }).catch(() => undefined);
  account.value = null;
  await switchToGuest(removeLocalCopy);
}

export async function sendPasswordReset(email: string): Promise<void> {
  const client = await getClient();
  const { error } = await client.auth.resetPasswordForEmail(email, { redirectTo: redirectTo() });
  if (error) throw new Error(friendlyAuthError(error));
}

export async function setNewPassword(password: string): Promise<void> {
  const client = await getClient();
  const { error } = await client.auth.updateUser({ password });
  if (error) throw new Error(friendlyAuthError(error));
  passwordRecovery.value = false;
}
