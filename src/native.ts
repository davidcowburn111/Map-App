/** Android-app-only extras: update check against GitHub Releases. */
import { APK_URL, GITHUB_REPO } from './config/backend';
import { showToast } from './state/ui';
import { isNative } from './platform';

export const APP_VERSION = `${__APP_VERSION__}${__BUILD_NUMBER__ ? ` (build ${__BUILD_NUMBER__})` : ''}`;

/** Returns 'update' if a newer APK exists (and offers it), 'none' if up to date. */
export async function checkForUpdate(manual = false): Promise<'update' | 'none' | 'error'> {
  try {
    const res = await fetch(`https://api.github.com/repos/${GITHUB_REPO}/releases/latest`, { headers: { Accept: 'application/vnd.github+json' } });
    if (!res.ok) throw new Error(String(res.status));
    const rel = (await res.json()) as { tag_name?: string };
    const m = /build[-.]?(\d+)/i.exec(rel.tag_name ?? '');
    const latest = m ? Number(m[1]) : 0;
    const mine = Number(__BUILD_NUMBER__ || 0);
    if (latest > mine) {
      showToast('A new version of the app is available', { label: 'Download', run: () => (location.href = APK_URL) }, manual ? 15000 : 12000);
      return 'update';
    }
    return 'none';
  } catch {
    return 'error';
  }
}

export function setupNative() {
  if (!isNative) return;
  setTimeout(() => navigator.onLine && void checkForUpdate(false), 5000);
}
