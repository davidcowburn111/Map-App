/** Small layer over the differences between the website and the Android app (Capacitor). */
import { Capacitor } from '@capacitor/core';

export const isNative = Capacitor.isNativePlatform();
export const platform = Capacitor.getPlatform(); // 'web' | 'android' | 'ios'

const blobToBase64 = (b: Blob) =>
  new Promise<string>((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(String(r.result).split(',')[1] ?? '');
    r.onerror = () => rej(r.error);
    r.readAsDataURL(b);
  });

/**
 * Share a file (backup, GPX, image…) with the system share sheet so it can go to Drive, email,
 * Gaia and so on. Falls back to a normal download on computers.
 */
export async function shareOrSaveFile(file: File, opts: { title?: string; text?: string } = {}): Promise<'shared' | 'saved'> {
  if (isNative) {
    const [{ Filesystem, Directory }, { Share }] = await Promise.all([import('@capacitor/filesystem'), import('@capacitor/share')]);
    const written = await Filesystem.writeFile({ path: file.name, data: await blobToBase64(file), directory: Directory.Cache });
    await Share.share({ title: opts.title ?? file.name, text: opts.text, files: [written.uri], dialogTitle: opts.title });
    return 'shared';
  }
  try {
    if (navigator.canShare?.({ files: [file] }) && matchMedia('(pointer: coarse)').matches) {
      await navigator.share({ files: [file], title: opts.title, text: opts.text });
      return 'shared';
    }
  } catch (e) {
    if ((e as Error).name === 'AbortError') throw e;
  }
  const url = URL.createObjectURL(file);
  const a = document.createElement('a');
  a.href = url;
  a.download = file.name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
  return 'saved';
}

/** Share a link or text. Returns false if it was copied to the clipboard instead. */
export async function shareText(opts: { title?: string; text?: string; url?: string }): Promise<boolean> {
  if (isNative) {
    const { Share } = await import('@capacitor/share');
    await Share.share(opts);
    return true;
  }
  if (navigator.share) {
    try {
      await navigator.share(opts);
      return true;
    } catch (e) {
      if ((e as Error).name === 'AbortError') return true;
    }
  }
  await navigator.clipboard.writeText([opts.text, opts.url].filter(Boolean).join('\n'));
  return false;
}
