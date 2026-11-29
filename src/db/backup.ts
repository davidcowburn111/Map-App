import { db, loadSettings, saveSettings, SYNC_TABLES, keyField, type SyncTable } from './db';
import type { Checklist, Entry, Expense, Mark, Photo, Spot, Stay, Trip } from './types';
import { shareOrSaveFile } from '../platform';

type BackupPhoto = Omit<Photo, 'blob' | 'thumb' | 'original'> & { blob?: string; thumb?: string };

export interface BackupFile {
  app: 'roamlog';
  version: 1;
  exportedAt: string;
  marks: Mark[];
  spots: Spot[];
  stays: Stay[];
  trips: Trip[];
  checklists?: Checklist[];
  expenses?: Expense[];
  entries?: Entry[];
  photos?: BackupPhoto[];
  settings?: unknown;
}

const blobToDataUrl = (b: Blob) =>
  new Promise<string>((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(String(r.result));
    r.onerror = () => rej(r.error);
    r.readAsDataURL(b);
  });

async function dataUrlToBlob(u: string): Promise<Blob> {
  const [head, b64] = u.split(',');
  const mime = /data:([^;]+)/.exec(head)?.[1] ?? 'application/octet-stream';
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type: mime });
}

export async function buildBackup(includePhotos: boolean): Promise<BackupFile> {
  const [marks, spots, stays, trips, checklists, expenses, entries, settings] = await Promise.all([
    db.marks.toArray(),
    db.spots.toArray(),
    db.stays.toArray(),
    db.trips.toArray(),
    db.checklists.toArray(),
    db.expenses.toArray(),
    db.entries.toArray(),
    loadSettings(),
  ]);
  const file: BackupFile = { app: 'roamlog', version: 1, exportedAt: new Date().toISOString(), marks, spots, stays, trips, checklists, expenses, entries, settings };
  if (includePhotos) {
    const photos = await db.photos.toArray();
    file.photos = await Promise.all(
      // Originals stay out of backups (they are large and remain in your phone's gallery); the HQ copy is included.
      photos.map(async ({ original: _o, ...p }) => ({ ...p, blob: p.blob ? await blobToDataUrl(p.blob) : undefined, thumb: p.thumb ? await blobToDataUrl(p.thumb) : undefined })),
    );
  }
  return file;
}

export async function exportBackup(includePhotos: boolean): Promise<void> {
  const data = await buildBackup(includePhotos);
  const stamp = new Date().toISOString().slice(0, 10);
  const file = new File([JSON.stringify(data)], `roamlog-backup-${stamp}${includePhotos ? '-photos' : ''}.json`, { type: 'application/json' });
  await shareOrSaveFile(file, { title: 'Travel map backup' });
  await saveSettings({ lastBackupAt: Date.now() });
}

export function parseBackup(text: string): BackupFile {
  const data = JSON.parse(text) as BackupFile;
  if (data.app !== 'roamlog' || data.version !== 1 || !Array.isArray(data.marks)) throw new Error('This is not a travel map backup file.');
  return data;
}

/** merge: keep whichever copy of each record was updated most recently. replace: make this device match the file. */
export async function restoreBackup(data: BackupFile, mode: 'merge' | 'replace'): Promise<{ added: number; updated: number }> {
  let added = 0, updated = 0;
  const photos: Photo[] = data.photos
    ? await Promise.all(
        data.photos.map(async (p) => ({
          ...p,
          updatedAt: p.updatedAt ?? p.createdAt,
          blob: p.blob ? await dataUrlToBlob(p.blob) : undefined,
          thumb: p.thumb ? await dataUrlToBlob(p.thumb) : undefined,
          pendingUpload: !!p.blob,
        })),
      )
    : [];
  const rows: Record<SyncTable, { updatedAt: number }[]> = {
    marks: data.marks,
    spots: data.spots,
    stays: data.stays,
    trips: data.trips,
    checklists: data.checklists ?? [],
    expenses: data.expenses ?? [],
    entries: data.entries ?? [],
    photos,
  };
  const t = Date.now();
  await db.transaction('rw', [db.marks, db.spots, db.stays, db.trips, db.photos, db.checklists, db.expenses, db.entries, db.tombstones], async () => {
    for (const table of SYNC_TABLES) {
      const tbl = db.table(table);
      const kf = keyField(table);
      const incoming = rows[table] as (Record<string, unknown> & { updatedAt: number })[];
      if (mode === 'replace') {
        // Photos are only replaced when the backup includes them.
        if (table === 'photos' && !data.photos) continue;
        const keep = new Set(incoming.map((r) => String(r[kf])));
        const existing = (await tbl.toCollection().primaryKeys()) as string[];
        for (const k of existing)
          if (!keep.has(k)) await db.tombstones.put({ key: `${table}:${k}`, table, id: k, deletedAt: t });
        await tbl.clear();
        // Bump timestamps so the restored copy wins when it syncs to your account.
        await tbl.bulkPut(incoming.map((r) => ({ ...r, updatedAt: Math.max(r.updatedAt ?? 0, t) })));
        added += incoming.length;
        continue;
      }
      for (const r of incoming) {
        const cur = (await tbl.get(r[kf] as string)) as { updatedAt: number } | undefined;
        if (!cur) {
          await tbl.put(r);
          added++;
        } else if ((r.updatedAt ?? 0) > (cur.updatedAt ?? 0)) {
          await tbl.put(r);
          updated++;
        }
      }
    }
  });
  return { added, updated };
}
