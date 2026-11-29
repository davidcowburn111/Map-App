/** Background uploads of photos/videos from this device to the person's chosen cloud storage. */
import { signal } from '@preact/signals';
import { db, loadSettings } from '../db/db';
import type { Photo, ProviderId } from '../db/types';
import { account } from '../sync/account';
import { connections, refreshConnections } from './connections';
import { CLOUD } from './providers';
import { cloudName, localFile, onMediaAdded } from './library';
import { thisDevice } from './device';

export const uploadState = signal<{ running: boolean; done: number; total: number; current?: string; error?: string }>({ running: false, done: 0, total: 0 });

let running = false;
let again = false;

function eligible(p: Photo, cloud: ProviderId) {
  return p.pendingUpload && p.origin?.deviceId === thisDevice().id && (!p.store || p.store.provider !== cloud);
}

export async function runUploads(): Promise<void> {
  if (running) {
    again = true;
    return;
  }
  const settings = await loadSettings();
  const cloud = settings.mediaCloud;
  if (!account.value || !cloud || !navigator.onLine) return;
  if (!connections.value.some((c) => c.provider === cloud)) {
    await refreshConnections();
    if (!connections.value.some((c) => c.provider === cloud)) return;
  }
  running = true;
  const prov = CLOUD[cloud];
  const queue = (await db.photos.toArray()).filter((p) => eligible(p, cloud));
  uploadState.value = { running: true, done: 0, total: queue.length };
  let done = 0;
  for (const p of queue) {
    uploadState.value = { ...uploadState.value, current: p.caption || cloudName(p) };
    try {
      const file = await localFile(p);
      if (!file) throw new Error('the original is not available on this device');
      const loc = await prov.upload(file, cloudName(p, (file as File).name), { mime: p.mime || file.type || 'application/octet-stream', caption: p.caption });
      let thumbLoc: { id?: string; path?: string } = {};
      if (prov.ownThumbs && p.thumb) thumbLoc = await prov.upload(p.thumb, cloudName(p, undefined, true), { mime: 'image/jpeg' }).catch(() => ({}));
      const fresh = await db.photos.get(p.id);
      if (!fresh) continue;
      const next: Photo = {
        ...fresh,
        store: { provider: cloud, ...loc, ...(thumbLoc.id ? { thumbId: thumbLoc.id } : {}), ...(thumbLoc.path ? { thumbPath: thumbLoc.path } : {}) },
        pendingUpload: false,
        uploadError: undefined,
        updatedAt: Date.now(),
      };
      // Free up space if asked, but never touch files in the phone gallery or your folder.
      if (!settings.keepLocalCopies && fresh.origin?.where === 'device') {
        next.original = undefined;
        next.blob = undefined;
      }
      await db.photos.put(next);
    } catch (e) {
      await db.photos.update(p.id, { uploadError: (e as Error).message });
      uploadState.value = { ...uploadState.value, error: (e as Error).message };
    }
    done++;
    uploadState.value = { ...uploadState.value, done };
  }
  running = false;
  uploadState.value = { ...uploadState.value, running: false, current: undefined };
  if (again) {
    again = false;
    void runUploads();
  }
}

/** Mark photos on this device that are not in the chosen cloud yet, so they upload too. */
export async function queueExisting(): Promise<number> {
  const settings = await loadSettings();
  if (!settings.mediaCloud) return 0;
  const me = thisDevice().id;
  let n = 0;
  await db.transaction('rw', db.photos, async () => {
    for (const p of await db.photos.toArray()) {
      const mine = p.origin?.deviceId === me || (!p.origin && (p.original || p.blob));
      if (mine && (!p.store || p.store.provider !== settings.mediaCloud) && (p.original || p.blob || p.galleryId || p.folderFile)) {
        const origin = p.origin ?? { deviceId: me, deviceName: thisDevice().name, where: 'device' as const };
        await db.photos.update(p.id, { pendingUpload: true, uploadError: undefined, origin });
        n++;
      }
    }
  });
  void runUploads();
  return n;
}

let started = false;
export function startUploader() {
  if (started) return;
  started = true;
  onMediaAdded(() => void runUploads());
  window.addEventListener('online', () => void runUploads());
  setInterval(() => document.visibilityState === 'visible' && void runUploads(), 10 * 60_000);
  setTimeout(() => void runUploads(), 4000);
}
