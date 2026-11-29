import { render } from 'preact';
import './styles.css';
import { App } from './app';
import { initStore } from './state/store';
import { setupPwa } from './pwa';
import { openInitialDatabase, startAccount } from './sync/account';
import { isNative } from './platform';
import { ShareViewer } from './ui/ShareViewer';
import './sync/shares';

// Lets the update test tell two builds apart (unset in real builds).
if (import.meta.env.VITE_E2E_MARKER) (window as unknown as { __build: string }).__build = import.meta.env.VITE_E2E_MARKER;

async function boot() {
  const root = document.getElementById('app')!;
  const shareId = new URLSearchParams(location.search).get('share');
  if (shareId) {
    render(<ShareViewer id={shareId} />, root);
    return;
  }
  openInitialDatabase();
  await initStore();
  render(<App />, root);
  if (!isNative) setupPwa();
  void startAccount();
  void import('./media/setup').then((m) => m.setupMedia());
  if (isNative) void import('./native').then((m) => m.setupNative());
}

boot().catch((e) => {
  console.error(e);
  document.getElementById('app')!.innerHTML = `<p style="padding:24px;font:16px system-ui">Something went wrong starting the app: ${String(e?.message ?? e)}</p>`;
});
