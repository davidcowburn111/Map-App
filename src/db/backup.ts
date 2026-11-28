import { db, loadSettings, saveSettings } from './db';
import type { Mark, Photo, Spot, Stay, Trip } from './types';

export interface BackupFile {
  app: 'roamlog';
  version: 1;
  exportedAt: string;
  marks: Mark[];
  spots: Spot[];
  stays: Stay[];
  trips: Trip[];
  photos?: (Omit<Photo, 'blob' | 'thumb'> & { blob: string; thumb: string })[];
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
  const [marks, spots, stays, trips, settings] = await Promise.all([db.marks.toArray(), db.spots.toArray(), db.stays.toArray(), db.trips.toArray(), loadSettings()]);
  const file: BackupFile = { app: 'roamlog', version: 1, exportedAt: new Date().toISOString(), marks, spots, stays, trips, settings };
  if (includePhotos) {
    const photos = await db.photos.toArray();
    file.photos = await Promise.all(photos.map(async (p) => ({ ...p, blob: await blobToDataUrl(p.blob), thumb: await blobToDataUrl(p.thumb) })));
  }
  return file;
}

export async function exportBackup(includePhotos: boolean): Promise<{ file: File; shared: boolean }> {
  const data = await buildBackup(includePhotos);
  const stamp = new Date().toISOString().slice(0, 10);
  const file = new File([JSON.stringify(data)], `roamlog-backup-${stamp}${includePhotos ? '-photos' : ''}.json`, { type: 'application/json' });
  let shared = false;
  try {
    if (navigator.canShare?.({ files: [file] })) {
      await navigator.share({ files: [file], title: 'Travel map backup' });
      shared = true;
    }
  } catch (e) {
    if ((e as Error).name === 'AbortError') throw e;
  }
  if (!shared) {
    const url = URL.createObjectURL(file);
    const a = document.createElement('a');
    a.href = url;
    a.download = file.name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  }
  await saveSettings({ lastBackupAt: Date.now() });
  return { file, shared };
}

export function parseBackup(text: string): BackupFile {
  const data = JSON.parse(text) as BackupFile;
  if (data.app !== 'roamlog' || data.version !== 1 || !Array.isArray(data.marks)) throw new Error('This is not a travel map backup file.');
  return data;
}

/** merge: keep whichever copy of each record was updated most recently. replace: wipe and load. */
export async function restoreBackup(data: BackupFile, mode: 'merge' | 'replace'): Promise<{ added: number; updated: number }> {
  let added = 0, updated = 0;
  const photos = data.photos ? await Promise.all(data.photos.map(async (p) => ({ ...p, blob: await dataUrlToBlob(p.blob), thumb: await dataUrlToBlob(p.thumb) }))) : [];
  await db.transaction('rw', [db.marks, db.spots, db.stays, db.trips, db.photos], async () => {
    if (mode === 'replace') {
      await Promise.all([db.marks.clear(), db.spots.clear(), db.stays.clear(), db.trips.clear(), db.photos.clear()]);
      await db.marks.bulkPut(data.marks);
      await db.spots.bulkPut(data.spots);
      await db.stays.bulkPut(data.stays);
      await db.trips.bulkPut(data.trips);
      await db.photos.bulkPut(photos);
      added = data.marks.length + data.spots.length + data.stays.length + data.trips.length;
      return;
    }
    type Tbl<T> = { get(k: string): Promise<T | undefined>; put(v: T): Promise<unknown> };
    const mergeTable = async <T extends { updatedAt: number }>(table: Tbl<T>, rows: T[], keyOf: (r: T) => string) => {
      for (const r of rows) {
        const cur = await table.get(keyOf(r));
        if (!cur) {
          await table.put(r);
          added++;
        } else if (r.updatedAt > cur.updatedAt) {
          await table.put(r);
          updated++;
        }
      }
    };
    await mergeTable<Mark>(db.marks as unknown as Tbl<Mark>, data.marks, (r) => r.key);
    await mergeTable<Spot>(db.spots as unknown as Tbl<Spot>, data.spots, (r) => r.id);
    await mergeTable<Stay>(db.stays as unknown as Tbl<Stay>, data.stays, (r) => r.id);
    await mergeTable<Trip>(db.trips as unknown as Tbl<Trip>, data.trips, (r) => r.id);
    for (const p of photos) if (!(await db.photos.get(p.id))) await db.photos.put(p);
  });
  return { added, updated };
}
