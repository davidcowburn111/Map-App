/** Starts photo/video storage: local folder, background uploads, and finishing "Connect" sign-ins. */
import { effect } from '@preact/signals';
import type { ProviderId } from '../db/types';
import { settings, updateSettings } from '../state/store';
import { showToast, tab } from '../state/ui';
import { account } from '../sync/account';
import { consumeConnectResult, parseConnectLink, providerLabel, refreshConnections, type ConnectResult } from './connections';
import { loadFolder } from './folder';
import { runUploads, startUploader } from './uploader';

async function handle(r: ConnectResult | null) {
  if (!r) return;
  const p = r.provider as ProviderId;
  const name = providerLabel(p);
  tab.value = 'more';
  if (r.status === 'connected') {
    await refreshConnections();
    if (!settings.value.mediaCloud) await updateSettings({ mediaCloud: p });
    showToast(`${name} is connected. New photos and videos will be saved there.`, undefined, 6000);
    void runUploads();
  } else if (r.status === 'cancelled') showToast(`Connecting ${name} was cancelled`);
  else showToast(`Couldn't connect ${name}: ${r.message ?? 'something went wrong'}`, undefined, 9000);
}

export function setupMedia() {
  void loadFolder();
  startUploader();
  void handle(consumeConnectResult());
  window.addEventListener('roamlogLink', (e) => void handle(parseConnectLink((e as unknown as { url: string }).url)));
  let last: string | undefined | null = null;
  effect(() => {
    const id = account.value?.userId;
    if (id === last) return;
    last = id;
    void refreshConnections().then(() => runUploads());
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') void refreshConnections();
  });
}
