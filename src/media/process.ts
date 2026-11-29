/** Thumbnails, tiny previews and "when was this taken" for photos and videos (all on the device). */
import { photoTakenAt } from '../data/exif';

export const THUMB_MAX = 480;
const PREVIEW_MAX = 40;

export const isVideoFile = (f: Blob & { name?: string }) => f.type.startsWith('video/') || /\.(mp4|mov|m4v|webm|3gp|mkv)$/i.test(f.name ?? '');

async function toJpeg(src: CanvasImageSource, w: number, h: number, max: number, quality: number): Promise<Blob> {
  const s = Math.min(1, max / Math.max(w, h));
  const cw = Math.max(1, Math.round(w * s)), ch = Math.max(1, Math.round(h * s));
  const c = document.createElement('canvas');
  c.width = cw;
  c.height = ch;
  const g = c.getContext('2d')!;
  g.imageSmoothingQuality = 'high';
  g.drawImage(src, 0, 0, cw, ch);
  return new Promise<Blob>((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error('encode failed'))), 'image/jpeg', quality));
}

const blobToDataUrl = (b: Blob) =>
  new Promise<string>((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(String(r.result));
    r.onerror = () => rej(r.error);
    r.readAsDataURL(b);
  });

/** Video creation time from the MP4/MOV 'mvhd' box (seconds since 1904, UTC). */
export function mp4CreationTime(buf: ArrayBuffer): number | null {
  const b = new Uint8Array(buf);
  const v = new DataView(buf);
  for (let i = 4; i + 24 < b.length; i++) {
    if (b[i] === 0x6d && b[i + 1] === 0x76 && b[i + 2] === 0x68 && b[i + 3] === 0x64) {
      const version = b[i + 4];
      const secs = version === 1 ? Number(v.getBigUint64(i + 8)) : v.getUint32(i + 8);
      if (!secs) return null;
      const ms = (secs - 2082844800) * 1000;
      return ms > Date.UTC(1995, 0, 1) && ms < Date.now() + 864e5 ? ms : null;
    }
  }
  return null;
}

export interface Processed {
  kind: 'photo' | 'video';
  mime: string;
  size: number;
  w: number;
  h: number;
  durationSec?: number;
  takenAt: number;
  lat?: number;
  lng?: number;
  thumb: Blob;
  preview: string;
}

async function processPhotoFile(file: File | Blob): Promise<Processed> {
  const meta = await photoTakenAt(file as File);
  let bmp: ImageBitmap;
  try {
    bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch {
    throw new Error(/heic|heif/i.test((file as File).name ?? file.type) ? 'HEIC photos can’t be read here — set your camera to "Most compatible" (JPEG).' : "This file isn't a photo the app can read.");
  }
  const thumb = await toJpeg(bmp, bmp.width, bmp.height, THUMB_MAX, 0.8);
  const preview = await blobToDataUrl(await toJpeg(bmp, bmp.width, bmp.height, PREVIEW_MAX, 0.55));
  const out = { kind: 'photo' as const, mime: file.type || 'image/jpeg', size: file.size, w: bmp.width, h: bmp.height, takenAt: meta.takenAt, lat: meta.lat, lng: meta.lng, thumb, preview };
  bmp.close();
  return out;
}

async function processVideoFile(file: File | Blob): Promise<Processed> {
  let takenAt = (file as File).lastModified ?? Date.now();
  try {
    const head = await file.slice(0, 2 * 1024 * 1024).arrayBuffer();
    const tail = file.size > 4 * 1024 * 1024 ? await file.slice(file.size - 2 * 1024 * 1024).arrayBuffer() : new ArrayBuffer(0);
    takenAt = mp4CreationTime(head) ?? mp4CreationTime(tail) ?? takenAt;
  } catch {
    /* keep file date */
  }
  const url = URL.createObjectURL(file);
  try {
    const video = document.createElement('video');
    video.muted = true;
    video.playsInline = true;
    video.preload = 'auto';
    video.src = url;
    await new Promise<void>((res, rej) => {
      video.onloadeddata = () => res();
      video.onerror = () => rej(new Error("This video format can't be played here, so no preview could be made."));
      setTimeout(() => rej(new Error('Timed out reading the video')), 15000);
    });
    const duration = Number.isFinite(video.duration) ? video.duration : undefined;
    const at = Math.min(1, (duration ?? 2) / 3);
    if (at > 0.05) {
      await new Promise<void>((res) => {
        video.onseeked = () => res();
        video.currentTime = at;
        setTimeout(res, 3000);
      });
    }
    const w = video.videoWidth || 640, h = video.videoHeight || 360;
    const thumb = await toJpeg(video, w, h, THUMB_MAX, 0.8);
    const preview = await blobToDataUrl(await toJpeg(video, w, h, PREVIEW_MAX, 0.55));
    return { kind: 'video', mime: file.type || 'video/mp4', size: file.size, w, h, durationSec: duration ? Math.round(duration) : undefined, takenAt, thumb, preview };
  } finally {
    URL.revokeObjectURL(url);
  }
}

export function processMedia(file: File | Blob): Promise<Processed> {
  return isVideoFile(file as File) ? processVideoFile(file) : processPhotoFile(file);
}

/** Thumbnail/preview from an existing small image (e.g. a gallery thumbnail). */
export async function previewFromImage(blob: Blob): Promise<{ thumb: Blob; preview: string; w: number; h: number }> {
  const bmp = await createImageBitmap(blob);
  const thumb = await toJpeg(bmp, bmp.width, bmp.height, THUMB_MAX, 0.8);
  const preview = await blobToDataUrl(await toJpeg(bmp, bmp.width, bmp.height, PREVIEW_MAX, 0.55));
  const out = { thumb, preview, w: bmp.width, h: bmp.height };
  bmp.close();
  return out;
}

export const formatDuration = (s?: number) => (s == null ? '' : `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`);
