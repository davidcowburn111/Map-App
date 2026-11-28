import { render } from 'preact';
import './styles.css';
import { App } from './app';
import { initStore } from './state/store';
import { setupPwa } from './pwa';

async function boot() {
  await initStore();
  render(<App />, document.getElementById('app')!);
  setupPwa();
}

boot().catch((e) => {
  console.error(e);
  document.getElementById('app')!.innerHTML = `<p style="padding:24px;font:16px system-ui">Something went wrong starting the app: ${String(e?.message ?? e)}</p>`;
});
