import { useMemo } from 'preact/hooks';
import qrcode from 'qrcode-generator';
import { APK_URL, SITE_URL } from '../config/backend';
import { isNative } from '../platform';
import { appInfo, checkForUpdate, downloadApk, nativeUpdate } from '../native';
import { Icon } from './components/Icon';
import { showToast } from '../state/ui';

function qrSvg(text: string): string {
  const qr = qrcode(0, 'M');
  qr.addData(text);
  qr.make();
  return qr.createSvgTag({ cellSize: 4, margin: 2, scalable: true });
}

export function GetTheAppCard() {
  const svg = useMemo(() => qrSvg(APK_URL), []);
  if (isNative) {
    const built = __WEB_BUILD__ ? new Date(__WEB_BUILD__ * 1000).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }) : 'dev';
    return (
      <section class="card" data-testid="app-version">
        <h3>App version</h3>
        <p class="small muted">
          Roamlog {__APP_VERSION__} for Android · app build {appInfo.value?.versionCode ?? '…'} · updated {built}. Updates install by themselves. The same account works on the website: {SITE_URL.replace(/^https:\/\//, '')}
        </p>
        {nativeUpdate.value ? (
          <button class="btn primary small" onClick={downloadApk}>
            <Icon name="download" size={16} /> Install the new app version
          </button>
        ) : (
          <button
            class="btn small"
            onClick={async () => {
              showToast('Checking…', undefined, 2000);
              const r = await checkForUpdate(true);
              if (r === 'none') showToast("You're on the latest version");
              if (r === 'error') showToast("Couldn't check for updates");
              if (r === 'native' && !nativeUpdate.value) showToast('A new app version is being built. Try again in a few minutes.');
            }}
          >
            Check for updates
          </button>
        )}
      </section>
    );
  }
  const desktop = matchMedia('(pointer: fine)').matches;
  return (
    <section class="card get-app" data-testid="get-app">
      <div class="row gap get-app-row">
        <div class="grow">
          <h3>Get the Android app</h3>
          <p class="small muted">One-tap install, works fully offline, and signs in to the same account as this website.</p>
          <a class="btn primary" href={APK_URL} rel="noopener">
            <Icon name="download" size={16} /> Download APK
          </a>
          <p class="hint">Android will ask you to allow installing from your browser the first time.</p>
        </div>
        {desktop && (
          <figure class="qr" aria-label="Scan to download the Android app">
            <span dangerouslySetInnerHTML={{ __html: svg }} />
            <figcaption class="small muted">Scan with your phone</figcaption>
          </figure>
        )}
      </div>
    </section>
  );
}
