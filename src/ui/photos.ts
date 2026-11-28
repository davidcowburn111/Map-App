import { db, uid } from '../db/db';

async function resize(bitmap: ImageBitmap, max: number, quality: number): Promise<{ blob: Blob; w: number; h: number }> {
  const scale = Math.min(1, max / Math.max(bitmap.width, bitmap.height));
  const w = Math.round(bitmap.width * scale);
  const h = Math.round(bitmap.height * scale);
  if (typeof OffscreenCanvas !== 'undefined') {
    const c = new OffscreenCanvas(w, h);
    c.getContext('2d')!.drawImage(bitmap, 0, 0, w, h);
    return { blob: await c.convertToBlob({ type: 'image/webp', quality }), w, h };
  }
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  c.getContext('2d')!.drawImage(bitmap, 0, 0, w, h);
  const blob = await new Promise<Blob>((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error('encode failed'))), 'image/webp', quality));
  return { blob, w, h };
}

/** Shrinks a camera photo (~250 KB) plus a thumbnail and stores both on the spot. */
export async function addPhotos(spotId: string, files: FileList | File[]) {
  const ids: string[] = [];
  for (const file of Array.from(files)) {
    const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
    const full = await resize(bmp, 1600, 0.8);
    const thumb = await resize(bmp, 320, 0.7);
    bmp.close();
    const id = uid();
    await db.photos.add({ id, spotId, blob: full.blob, thumb: thumb.blob, w: full.w, h: full.h, createdAt: Date.now() });
    ids.push(id);
  }
  const spot = await db.spots.get(spotId);
  if (spot) await db.spots.put({ ...spot, photoIds: [...spot.photoIds, ...ids], updatedAt: Date.now() });
}

export async function deletePhoto(spotId: string, photoId: string) {
  await db.photos.delete(photoId);
  const spot = await db.spots.get(spotId);
  if (spot) await db.spots.put({ ...spot, photoIds: spot.photoIds.filter((p) => p !== photoId), updatedAt: Date.now() });
}
