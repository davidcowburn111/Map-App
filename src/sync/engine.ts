/**
 * Two-way sync between this device's IndexedDB and your account. Last write wins per record,
 * deletions travel as tombstones, photos go to private storage. The backend is an interface so
 * the engine can be tested without a server.
 */
import { keyField, SYNC_TABLES, SYNCED_SETTINGS, type AppDB, type SyncTable } from '../db/db';
import type { Photo, Settings } from '../db/types';

export interface RemoteRow {
  tbl: string;
  id: string;
  data: Record<string, unknown> | null;
  deleted: boolean;
  client_updated_at: number;
  server_updated_at: string;
}
export type PushRow = Pick<RemoteRow, 'tbl' | 'id' | 'data' | 'deleted' | 'client_updated_at'>;

export interface SyncBackend {
  userId: string;
  /** Rows changed after the cursor (keyset: time, table, id), oldest first. */
  pull(since: string | null, afterTbl: string, afterId: string, limit: number): Promise<RemoteRow[]>;
  push(rows: PushRow[]): Promise<void>;
  uploadPhoto(path: string, blob: Blob): Promise<void>;
  downloadPhoto(path: string): Promise<Blob>;
  removePhotos(paths: string[]): Promise<void>;
}

interface SyncState {
  userId: string;
  cursor: string | null;
  lastPushAt: number;
}

export interface SyncResult {
  pushed: number;
  pulled: number;
  applied: number;
}

const PAGE = 1000;
const OVERLAP_MS = 2 * 60 * 1000;

export const photoPath = (userId: string, photoId: string, kind: 'blob' | 'thumb') => `${userId}/${photoId}${kind === 'thumb' ? '.thumb' : ''}.webp`;

function stripPhoto(p: Photo): Record<string, unknown> {
  const { blob: _b, thumb: _t, pendingUpload: _p, ...rest } = p;
  return rest;
}

async function getState(db: AppDB, userId: string): Promise<SyncState> {
  const row = await db.kv.get('syncState');
  const s = row?.value as SyncState | undefined;
  if (s && s.userId === userId) return s;
  return { userId, cursor: null, lastPushAt: 0 };
}

export async function pendingChanges(db: AppDB, userId: string): Promise<number> {
  const st = await getState(db, userId);
  let n = 0;
  for (const t of SYNC_TABLES) n += await db.table(t).where('updatedAt').above(st.lastPushAt).count();
  n += await db.tombstones.where('deletedAt').above(st.lastPushAt).count();
  return n;
}

export async function syncOnce(db: AppDB, backend: SyncBackend): Promise<SyncResult> {
  const st = await getState(db, backend.userId);
  const uid = backend.userId;

  // ---------- push ----------
  const pushStart = Date.now();
  // Upload new photos first so other devices can fetch them as soon as they see the record.
  const pendingPhotos = (await db.photos.toArray()).filter((p) => p.pendingUpload && p.blob);
  for (const p of pendingPhotos) {
    await backend.uploadPhoto(photoPath(uid, p.id, 'blob'), p.blob!);
    if (p.thumb) await backend.uploadPhoto(photoPath(uid, p.id, 'thumb'), p.thumb);
    await db.photos.update(p.id, { pendingUpload: false });
  }

  const rows: PushRow[] = [];
  for (const t of SYNC_TABLES) {
    const changed = await db.table(t).where('updatedAt').above(st.lastPushAt).toArray();
    for (const r of changed) {
      const id = String(r[keyField(t)]);
      rows.push({ tbl: t, id, data: t === 'photos' ? stripPhoto(r as Photo) : r, deleted: false, client_updated_at: r.updatedAt });
    }
  }
  const tombs = await db.tombstones.where('deletedAt').above(st.lastPushAt).toArray();
  const photoTombs: string[] = [];
  for (const tb of tombs) {
    rows.push({ tbl: tb.table, id: tb.id, data: null, deleted: true, client_updated_at: tb.deletedAt });
    if (tb.table === 'photos') photoTombs.push(photoPath(uid, tb.id, 'blob'), photoPath(uid, tb.id, 'thumb'));
  }
  const settingsAt = ((await db.kv.get('settingsUpdatedAt'))?.value as number | undefined) ?? 0;
  if (settingsAt > st.lastPushAt) {
    const s = ((await db.kv.get('settings'))?.value ?? {}) as Partial<Settings>;
    const data: Record<string, unknown> = {};
    for (const k of SYNCED_SETTINGS) if (s[k] !== undefined) data[k] = s[k];
    rows.push({ tbl: 'settings', id: 'me', data, deleted: false, client_updated_at: settingsAt });
  }
  for (let i = 0; i < rows.length; i += 400) await backend.push(rows.slice(i, i + 400));
  if (photoTombs.length) await backend.removePhotos(photoTombs).catch(() => undefined);
  st.lastPushAt = pushStart;
  await db.kv.put({ key: 'syncState', value: st });

  // ---------- pull ----------
  let since: string | null = st.cursor ? new Date(Date.parse(st.cursor) - OVERLAP_MS).toISOString() : null;
  let afterTbl = '', afterId = '';
  let pulled = 0, applied = 0;
  let maxCursor = st.cursor;
  for (;;) {
    const page = await backend.pull(since, afterTbl, afterId, PAGE);
    pulled += page.length;
    for (const r of page) {
      if (await applyRemote(db, r)) applied++;
      if (!maxCursor || r.server_updated_at > maxCursor) maxCursor = r.server_updated_at;
    }
    if (page.length < PAGE) break;
    const last = page[page.length - 1];
    since = last.server_updated_at;
    afterTbl = last.tbl;
    afterId = last.id;
  }
  st.cursor = maxCursor;
  await db.kv.put({ key: 'syncState', value: st });
  return { pushed: rows.length, pulled, applied };
}

/** Apply one remote change if it is newer than what this device has. Returns true if something changed. */
export async function applyRemote(db: AppDB, r: RemoteRow): Promise<boolean> {
  if (r.tbl === 'settings') {
    const localAt = ((await db.kv.get('settingsUpdatedAt'))?.value as number | undefined) ?? 0;
    if (!r.data || r.client_updated_at <= localAt) return false;
    const cur = ((await db.kv.get('settings'))?.value ?? {}) as Record<string, unknown>;
    const next = { ...cur };
    for (const k of SYNCED_SETTINGS) if (k in r.data) next[k] = r.data[k];
    await db.kv.put({ key: 'settings', value: next });
    await db.kv.put({ key: 'settingsUpdatedAt', value: r.client_updated_at });
    return true;
  }
  if (!(SYNC_TABLES as readonly string[]).includes(r.tbl)) return false;
  const table = db.table(r.tbl as SyncTable);
  const local = (await table.get(r.id)) as ({ updatedAt: number } & Record<string, unknown>) | undefined;
  if (r.deleted) {
    if (!local || (local.updatedAt ?? 0) <= r.client_updated_at) {
      if (!local) return false;
      await table.delete(r.id);
      return true;
    }
    return false;
  }
  const tomb = await db.tombstones.get(`${r.tbl}:${r.id}`);
  if (tomb && tomb.deletedAt >= r.client_updated_at) return false;
  if (local && (local.updatedAt ?? 0) >= r.client_updated_at) return false;
  const data = { ...(r.data ?? {}), updatedAt: r.client_updated_at } as Record<string, unknown>;
  if (r.tbl === 'photos') {
    // Keep image files we already have; fetch the rest on demand.
    if (local?.blob) data.blob = local.blob;
    if (local?.thumb) data.thumb = local.thumb;
    data.pendingUpload = false;
  }
  await table.put(data);
  if (tomb) await db.tombstones.delete(tomb.key);
  return true;
}

/** Copy everything from one local database into another (guest data → account on first sign-in). */
export async function copyAllData(from: AppDB, to: AppDB): Promise<number> {
  const t = Date.now();
  let n = 0;
  for (const tbl of SYNC_TABLES) {
    const rows = await from.table(tbl).toArray();
    if (!rows.length) continue;
    await to.table(tbl).bulkPut(rows.map((r, i) => ({ ...r, updatedAt: t + i, ...(tbl === 'photos' ? { pendingUpload: !!r.blob } : {}) })));
    n += rows.length;
  }
  for (const a of await from.areas.toArray()) await to.areas.put(a);
  const s = await from.kv.get('settings');
  if (s) {
    await to.kv.put(s);
    await to.kv.put({ key: 'settingsUpdatedAt', value: t });
  }
  return n;
}
