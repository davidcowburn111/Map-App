/**
 * Android-app-only extras: automatic updates.
 * - Web code (almost every change) updates by itself: the app downloads only the files that changed from
 *   the website and switches to them when it was just opened or next goes to the background.
 * - When the Android side changed, a banner offers the new APK (Android requires a tap to install it).
 */
import { signal } from '@preact/signals';
import { registerPlugin } from '@capacitor/core';
import { APK_URL, GITHUB_REPO, SITE_URL } from './config/backend';
import { isNative } from './platform';
import { planUpdate, type LatestUpdate } from './native/updatePlan';
import { announceUpdate, justOpened, markUpdated, safeToReload } from './updates';

interface AppInfo {
  versionName: string;
  versionCode: number;
  nativeHash: string;
}
const RoamlogApp = registerPlugin<{ info(): Promise<AppInfo> }>('RoamlogApp');

export const APP_VERSION = `${__APP_VERSION__}${__BUILD_NUMBER__ ? ` (build ${__BUILD_NUMBER__})` : ''}`;
/** A new APK is needed (the Android side changed) and is ready to download. */
export const nativeUpdate = signal<{ version: string } | null>(null);
export const appInfo = signal<AppInfo | null>(null);

async function info(): Promise<AppInfo> {
  if (appInfo.value) return appInfo.value;
  // Older APKs don't have this method: treat them as needing the new APK.
  appInfo.value = await RoamlogApp.info().catch(() => ({ versionName: '', versionCode: Number(__BUILD_NUMBER__ || 0), nativeHash: 'none' }));
  return appInfo.value;
}

const updater = () => import('@capgo/capacitor-updater').then((m) => m.CapacitorUpdater);

/** Is the APK for this Android-side fingerprint published yet? (It is built a few minutes after the web code.) */
async function apkPublished(nativeHash: string): Promise<boolean> {
  try {
    const res = await fetch(`https://api.github.com/repos/${GITHUB_REPO}/releases/latest`, { headers: { Accept: 'application/vnd.github+json' } });
    if (!res.ok) return false;
    const rel = (await res.json()) as { body?: string };
    return (rel.body ?? '').includes(`native: ${nativeHash}`);
  } catch {
    return false;
  }
}

let running = false;
let lastCheck = 0;

/** Look for a newer version and get it. Returns what happened. */
export async function checkForUpdate(manual = false): Promise<'live' | 'native' | 'none' | 'error'> {
  if (!isNative || running) return 'none';
  if (!navigator.onLine) return 'error';
  running = true;
  lastCheck = Date.now();
  try {
    const res = await fetch(`${SITE_URL}app-update/latest.json?t=${Date.now()}`, { cache: 'no-store' });
    if (!res.ok) throw new Error(String(res.status));
    const latest = (await res.json()) as LatestUpdate;
    const me = await info();
    const plan = planUpdate(latest, { webBuild: __WEB_BUILD__, nativeHash: me.nativeHash });
    if (plan.kind === 'none') return 'none';
    if (plan.kind === 'native') {
      if (await apkPublished(latest.nativeHash)) nativeUpdate.value = { version: latest.appVersion };
      return 'native';
    }
    const cu = await updater();
    const { bundles } = await cu.list();
    let bundle = bundles.find((b) => b.version === latest.version && (b.status === 'success' || b.status === 'pending'));
    if (!bundle) {
      const index = latest.manifest.find((m) => m.file_name === 'index.html')!;
      bundle = await cu.download({ url: index.download_url, version: latest.version, manifest: latest.manifest });
    }
    markUpdated();
    // Switch now if that can't interrupt anything, otherwise the next time the app goes to the background.
    if ((manual || justOpened()) && safeToReload()) await cu.set({ id: bundle.id });
    else await cu.next({ id: bundle.id });
    return 'live';
  } catch (e) {
    console.warn('update check failed', e);
    return 'error';
  } finally {
    running = false;
  }
}

export function downloadApk() {
  location.href = APK_URL;
}

export function setupNative() {
  if (!isNative) return;
  // Tell the updater this version started fine (otherwise it rolls back to the previous one).
  void updater().then((cu) => cu.notifyAppReady()).catch(() => undefined);
  announceUpdate(__APP_VERSION__);
  void info();
  setTimeout(() => void checkForUpdate(false), 2500);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && Date.now() - lastCheck > 15 * 60_000) void checkForUpdate(false);
  });
  setInterval(() => document.visibilityState === 'visible' && void checkForUpdate(false), 60 * 60_000);
}
