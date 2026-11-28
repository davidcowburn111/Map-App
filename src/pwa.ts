import { signal } from '@preact/signals';
import { registerSW } from 'virtual:pwa-register';
import { showToast } from './state/ui';
import { progress } from './offline/downloader';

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
  const updateSW = registerSW({
    immediate: true,
    onNeedRefresh() {
      showToast(
        'An update is ready',
        {
          label: 'Reload',
          run: () => {
            const busy = Object.values(progress.value).some((p) => p.running);
            if (busy && !confirm('An offline area is still downloading. Reload anyway? (It can be resumed.)')) return;
            void updateSW(true);
          },
        },
        30000,
      );
    },
    onOfflineReady() {
      showToast('Ready to work offline ✓', undefined, 3500);
    },
  });
}
