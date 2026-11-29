import { signal } from '@preact/signals';
import { registerSW } from 'virtual:pwa-register';
import { showToast } from './state/ui';
import { announceUpdate, applyWhenQuiet } from './updates';

interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

export const installPrompt = signal<BeforeInstallPromptEvent | null>(null);

export const isStandalone = () => window.matchMedia?.('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true;

export function setupPwa() {
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    installPrompt.value = e as BeforeInstallPromptEvent;
  });
  window.addEventListener('appinstalled', () => (installPrompt.value = null));

  if (!('serviceWorker' in navigator)) return;
  announceUpdate(__APP_VERSION__);
  let reg: ServiceWorkerRegistration | undefined;
  let lastCheck = Date.now();
  const check = () => {
    if (!reg || !navigator.onLine || Date.now() - lastCheck < 10 * 60_000) return;
    lastCheck = Date.now();
    void reg.update().catch(() => undefined);
  };
  const updateSW = registerSW({
    immediate: true,
    // New version downloaded: switch to it by itself when that can't interrupt anything.
    onNeedRefresh() {
      applyWhenQuiet(() => void updateSW(true));
    },
    onOfflineReady() {
      showToast('Ready to work offline ✓', undefined, 3500);
    },
    onRegisteredSW(_url, r) {
      reg = r;
    },
  });
  // Phones keep web apps open for days: look for a new version when it comes back to the screen and every hour.
  document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && check());
  setInterval(() => {
    lastCheck = 0;
    check();
  }, 60 * 60_000);
}
