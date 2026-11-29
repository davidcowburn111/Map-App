/** JS side of the Android PhotoLibrary plugin (android/…/PhotoLibraryPlugin.java). Ids: "i123" photo, "v456" video. */
import { Capacitor, registerPlugin } from '@capacitor/core';
import { isNative } from '../platform';

export interface LibraryPhoto {
  id: string;
  takenAt: number;
  width: number;
  height: number;
  name: string;
  mime: string;
  size?: number;
}

interface PhotoLibraryPlugin {
  query(opts: { from: number; to: number; limit?: number; videos?: boolean }): Promise<{ photos: LibraryPhoto[]; partial: boolean }>;
  thumbnail(opts: { id: string; size?: number }): Promise<{ data: string }>;
  read(opts: { id: string }): Promise<{ path: string; mime: string }>;
  clear(): Promise<void>;
}

const PhotoLibrary = registerPlugin<PhotoLibraryPlugin>('PhotoLibrary');

/** True in the Android app, where the gallery can be searched by date. */
export const canSearchGallery = isNative && Capacitor.getPlatform() === 'android';

export async function galleryPhotosBetween(from: number, to: number, limit = 300) {
  return PhotoLibrary.query({ from, to, limit });
}

export async function galleryThumbnail(id: string, size = 256): Promise<string> {
  return (await PhotoLibrary.thumbnail({ id, size })).data;
}

/** The untouched original file from the gallery. */
export async function galleryOriginal(p: LibraryPhoto): Promise<File> {
  const { path, mime } = await PhotoLibrary.read({ id: p.id });
  const res = await fetch(Capacitor.convertFileSrc(path));
  const blob = await res.blob();
  return new File([blob], p.name || `photo-${p.id}.jpg`, { type: mime || blob.type || 'image/jpeg', lastModified: p.takenAt });
}

export const clearGalleryCopies = () => PhotoLibrary.clear().catch(() => undefined);
