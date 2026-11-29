/** Adding, showing and removing photos/videos. Files stay local and/or go to the person's own cloud. */
import { db, loadSettings, tomb, uid } from '../db/db';
import type { LocalStore, Photo } from '../db/types';
import { processMedia, previewFromImage } from './process';
import { folderSupported, readFromFolder, saveToFolder } from './folder';
import { thisDevice } from './device';
import { CLOUD } from './providers';
import { providerLabel } from './connections';
import { canSearchGallery, galleryOriginal, galleryThumbnail, type LibraryPhoto } from '../native/photoLibrary';
import { Capacitor } from '@capacitor/core';
import { isNative } from '../platform';

export interface MediaTarget {
  spotId?: string;
  placeKey?: string;
  entryId?: string;
}

const pad = (n: number) => String(n).padStart(2, '0');
const extFor = (mime: string, name?: string) => {
  const m = /\.([a-z0-9]{2,5})$/i.exec(name ?? '');
  if (m) return m[1].toLowerCase();
  if (mime.includes('png')) return 'png';
  if (mime.includes('webp')) return 'webp';
  if (mime.includes('quicktime')) return 'mov';
  if (mime.startsWith('video/')) return mime.includes('webm') ? 'webm' : 'mp4';
  return 'jpg';
};

/** "2026/2026-11-03_ab12cd34.jpg" — tidy names in the person's storage. */
export function cloudName(p: Pick<Photo, 'id' | 'takenAt' | 'createdAt' | 'mime'>, originalName?: string, thumb = false): string {
  const d = new Date(p.takenAt ?? p.createdAt);
  const day = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const base = `${day}_${p.id.slice(0, 8)}`;
  return thumb ? `.thumbs/${base}.jpg` : `${d.getFullYear()}/${base}.${extFor(p.mime ?? '', originalName)}`;
}

let kick: (() => void) | null = null;
/** The uploader registers itself here (avoids an import cycle). */
export function onMediaAdded(fn: () => void) {
  kick = fn;
}

async function linkToSpot(spotId: string | undefined, ids: string[]) {
  if (!spotId || !ids.length) return;
  const spot = await db.spots.get(spotId);
  if (spot) await db.spots.put({ ...spot, photoIds: [...spot.photoIds, ...ids], updatedAt: Date.now() });
}

export async function addMedia(target: MediaTarget, files: FileList | (File | Blob)[], captions?: string[]): Promise<{ added: number; errors: string[] }> {
  const settings = await loadSettings();
  const dev = thisDevice();
  const ids: string[] = [];
  const errors: string[] = [];
  let i = 0;
  for (const file of Array.from(files)) {
    try {
      const p = await processMedia(file);
      const id = uid();
      const t = Date.now() + i;
      const row: Photo = {
        id,
        ...target,
        kind: p.kind,
        mime: p.mime,
        size: p.size,
        w: p.w,
        h: p.h,
        durationSec: p.durationSec,
        takenAt: p.takenAt,
        lat: p.lat,
        lng: p.lng,
        preview: p.preview,
        thumb: p.thumb,
        caption: captions?.[i]?.trim() || undefined,
        origin: { deviceId: dev.id, deviceName: dev.name, where: 'device' },
        pendingUpload: !!settings.mediaCloud,
        createdAt: t,
        updatedAt: t,
      };
      let where: LocalStore = 'device';
      if (settings.mediaLocal === 'folder' && folderSupported) {
        const saved = await saveToFolder(file, cloudName(row, (file as File).name).replace('/', '_')).catch(() => null);
        if (saved) {
          row.folderFile = saved;
          where = 'folder';
        }
      }
      if (where === 'device') row.original = file;
      row.origin = { deviceId: dev.id, deviceName: dev.name, where };
      await db.photos.add(row);
      ids.push(id);
    } catch (e) {
      errors.push(`${(file as File).name ?? 'File'}: ${(e as Error).message}`);
    }
    i++;
  }
  await linkToSpot(target.spotId, ids);
  if (ids.length) kick?.();
  return { added: ids.length, errors };
}

/** Android app: link photos/videos that stay in the phone's gallery (nothing is copied). */
export async function addFromGallery(target: MediaTarget, items: LibraryPhoto[]): Promise<{ added: number; errors: string[] }> {
  const settings = await loadSettings();
  const dev = thisDevice();
  const ids: string[] = [];
  const errors: string[] = [];
  for (const [i, it] of items.entries()) {
    try {
      const dataUrl = await galleryThumbnail(it.id, 480);
      const small = await (await fetch(dataUrl)).blob();
      const pv = await previewFromImage(small);
      const id = uid();
      const t = Date.now() + i;
      const kind = it.mime?.startsWith('video/') ? 'video' : 'photo';
      await db.photos.add({
        id,
        ...target,
        kind,
        mime: it.mime || (kind === 'video' ? 'video/mp4' : 'image/jpeg'),
        w: it.width || pv.w,
        h: it.height || pv.h,
        takenAt: it.takenAt,
        preview: pv.preview,
        thumb: pv.thumb,
        galleryId: it.id,
        origin: { deviceId: dev.id, deviceName: dev.name, where: 'gallery' },
        pendingUpload: !!settings.mediaCloud,
        createdAt: t,
        updatedAt: t,
      });
      ids.push(id);
    } catch (e) {
      errors.push((e as Error).message);
    }
  }
  await linkToSpot(target.spotId, ids);
  if (ids.length) kick?.();
  return { added: ids.length, errors };
}

export async function setCaption(photoId: string, caption: string) {
  const p = await db.photos.get(photoId);
  const next = caption.trim() || undefined;
  if (p && p.caption !== next) await db.photos.put({ ...p, caption: next, updatedAt: Date.now() });
}

export async function deleteMedia(photoId: string, alsoFromCloud: boolean) {
  const p = await db.photos.get(photoId);
  if (p?.store && alsoFromCloud) {
    const prov = CLOUD[p.store.provider];
    await prov.remove(p.store).catch(() => undefined);
    if (p.store.thumbId || p.store.thumbPath) await prov.remove({ id: p.store.thumbId, path: p.store.thumbPath }).catch(() => undefined);
  }
  await db.transaction('rw', [db.photos, db.spots, db.tombstones], async () => {
    await tomb('photos', photoId);
    await db.photos.delete(photoId);
    if (p?.spotId) {
      const spot = await db.spots.get(p.spotId);
      if (spot) await db.spots.put({ ...spot, photoIds: spot.photoIds.filter((x) => x !== photoId), updatedAt: Date.now() });
    }
  });
}

/** The original file, from wherever this device can reach it. */
export async function localFile(p: Photo): Promise<Blob | null> {
  if (p.original) return p.original;
  if (p.blob) return p.blob;
  if (p.galleryId && canSearchGallery) return galleryOriginal({ id: p.galleryId, takenAt: p.takenAt ?? 0, width: p.w, height: p.h, name: '', mime: p.mime ?? '' }).catch(() => null);
  if (p.folderFile) return readFromFolder(p.folderFile);
  return null;
}

export async function mediaFile(p: Photo): Promise<Blob | null> {
  return (await localFile(p)) ?? (p.store ? CLOUD[p.store.provider].download(p.store).catch(() => null) : null);
}

const urlCache = new Map<string, string>();

/** A URL to show the thumbnail: local, then the cloud, then the tiny preview. */
export async function thumbUrl(p: Photo): Promise<string | null> {
  const key = `t:${p.id}:${p.updatedAt}`;
  if (urlCache.has(key)) return urlCache.get(key)!;
  let url: string | null = null;
  if (p.thumb) url = URL.createObjectURL(p.thumb);
  else if (p.store) {
    const prov = CLOUD[p.store.provider];
    try {
      if (!prov.ownThumbs) url = await prov.url(p.store, 'thumb', p.kind ?? 'photo');
      else if (p.store.thumbId || p.store.thumbPath) {
        const b = await prov.download({ id: p.store.thumbId, path: p.store.thumbPath });
        await db.photos.update(p.id, { thumb: b }); // keep it on this device for next time
        url = URL.createObjectURL(b);
      }
    } catch {
      url = null;
    }
  }
  url ??= p.preview ?? null;
  if (url) urlCache.set(key, url);
  return url;
}

/** A URL for the full photo/video: the original if this device has it, else the cloud copy. */
export async function fullUrl(p: Photo): Promise<string | null> {
  if (p.original || p.blob) return URL.createObjectURL((p.original ?? p.blob)!);
  if (p.galleryId && isNative && canSearchGallery) {
    try {
      const f = await galleryOriginal({ id: p.galleryId, takenAt: p.takenAt ?? 0, width: p.w, height: p.h, name: '', mime: p.mime ?? '' });
      return URL.createObjectURL(f);
    } catch {
      /* fall through */
    }
  }
  if (p.folderFile) {
    const f = await readFromFolder(p.folderFile);
    if (f) return URL.createObjectURL(f);
  }
  if (p.store) {
    const prov = CLOUD[p.store.provider];
    try {
      const direct = await prov.url(p.store, 'full', p.kind ?? 'photo');
      if (direct) return direct;
      return URL.createObjectURL(await prov.download(p.store));
    } catch {
      /* offline or reconnect needed */
    }
  }
  return thumbUrl(p);
}

/** Where the original and the shared copy are, in words. */
export function whereIs(p: Photo): string {
  const here = p.origin?.deviceId === thisDevice().id;
  const parts: string[] = [];
  if (p.store) parts.push(`In ${providerLabel(p.store.provider)}`);
  if (p.origin) {
    const place = p.origin.where === 'gallery' ? 'phone gallery' : p.origin.where === 'folder' ? 'folder' : 'app storage';
    parts.push(here ? `Original on this device (${place})` : `Original on ${p.origin.deviceName}`);
  }
  if (here && p.pendingUpload) parts.push(p.uploadError ? `Upload problem: ${p.uploadError}` : 'Waiting to upload');
  return parts.join(' · ');
}

export const capacitorUrl = (path: string) => Capacitor.convertFileSrc(path);
