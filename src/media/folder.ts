/** "Folder on this computer" (Chrome/Edge on desktop): originals are saved into a folder you pick. */
import { signal } from '@preact/signals';
import { db } from '../db/db';

type DirHandle = FileSystemDirectoryHandle & {
  queryPermission?(o: { mode: 'readwrite' }): Promise<PermissionState>;
  requestPermission?(o: { mode: 'readwrite' }): Promise<PermissionState>;
};

export const folderSupported = typeof window !== 'undefined' && 'showDirectoryPicker' in window && !/Android/i.test(navigator.userAgent);
export const folderName = signal<string | null>(null);

async function stored(): Promise<DirHandle | null> {
  const row = await db.kv.get('folderHandle');
  return (row?.value as DirHandle | undefined) ?? null;
}

export async function loadFolder() {
  const h = await stored().catch(() => null);
  folderName.value = h?.name ?? null;
}

export async function pickFolder(): Promise<string | null> {
  const pick = (window as unknown as { showDirectoryPicker: (o: object) => Promise<DirHandle> }).showDirectoryPicker;
  const h = await pick({ id: 'roamlog', mode: 'readwrite' });
  await db.kv.put({ key: 'folderHandle', value: h });
  folderName.value = h.name;
  return h.name;
}

export async function forgetFolder() {
  await db.kv.delete('folderHandle');
  folderName.value = null;
}

/** Folder ready for writing (asks again for permission if the browser forgot; needs a tap). */
async function dir(): Promise<FileSystemDirectoryHandle | null> {
  const h = await stored();
  if (!h) return null;
  let perm = (await h.queryPermission?.({ mode: 'readwrite' })) ?? 'granted';
  if (perm === 'prompt') perm = (await h.requestPermission?.({ mode: 'readwrite' }).catch(() => 'denied' as PermissionState)) ?? 'denied';
  if (perm !== 'granted') return null;
  return h.getDirectoryHandle('Roamlog', { create: true });
}

export async function saveToFolder(file: Blob, name: string): Promise<string | null> {
  const d = await dir().catch(() => null);
  if (!d) return null;
  const fh = await d.getFileHandle(name, { create: true });
  const w = await (fh as FileSystemFileHandle & { createWritable(): Promise<FileSystemWritableFileStream> }).createWritable();
  await w.write(file);
  await w.close();
  return name;
}

export async function readFromFolder(name: string): Promise<File | null> {
  const d = await dir().catch(() => null);
  if (!d) return null;
  try {
    return await (await d.getFileHandle(name)).getFile();
  } catch {
    return null;
  }
}
