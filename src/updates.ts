/**
 * Shared rules for applying updates without asking: only at a moment that can't interrupt anything.
 */
import { progress } from './offline/downloader';
import { sheet, showToast } from './state/ui';

const startedAt = Date.now();
const KEY = 'roamlog.justUpdated';

/** Nothing would be lost by reloading now (no offline download running, no form open). */
export function safeToReload(): boolean {
  const downloading = Object.values(progress.value).some((p) => p.running);
  const editing = sheet.value?.type === 'spotForm' || !!document.querySelector('[data-testid=note-form], [data-testid=webdav-form], .viewer-modal');
  return !downloading && !editing;
}

/** The app was opened moments ago, so a reload is barely noticeable. */
export const justOpened = () => Date.now() - startedAt < 20_000;

/** Run `apply` now if the app was just opened, otherwise the next time it goes to the background. */
export function applyWhenQuiet(apply: () => void) {
  const tryNow = () => {
    if (!safeToReload()) return false;
    markUpdated();
    apply();
    return true;
  };
  if (justOpened() && tryNow()) return;
  const onHide = () => {
    if (document.visibilityState === 'hidden' && tryNow()) document.removeEventListener('visibilitychange', onHide);
  };
  document.addEventListener('visibilitychange', onHide);
}

export function markUpdated() {
  try {
    localStorage.setItem(KEY, String(Date.now()));
  } catch {
    /* ignore */
  }
}

/** After an automatic update, say so once. */
export function announceUpdate(version: string) {
  try {
    const t = Number(localStorage.getItem(KEY) ?? 0);
    if (!t) return;
    localStorage.removeItem(KEY);
    if (Date.now() - t < 24 * 3600_000) setTimeout(() => showToast(`Roamlog updated to the latest version (${version}) ✓`, undefined, 4500), 1500);
  } catch {
    /* ignore */
  }
}
