import { useEffect, useState } from 'preact/hooks';
import { db } from '../../db/db';
import type { ProviderId } from '../../db/types';
import { settings, updateSettings } from '../../state/store';
import { showToast } from '../../state/ui';
import { account } from '../../sync/account';
import { availableProviders, connectProvider, connections, connectWebdav, disconnectProvider, PROVIDERS, providerLabel, refreshConnections } from '../../media/connections';
import { queueExisting, runUploads, uploadState } from '../../media/uploader';
import { folderName, folderSupported, forgetFolder, pickFolder } from '../../media/folder';
import { renameDevice, thisDevice } from '../../media/device';
import { canSearchGallery } from '../../native/photoLibrary';
import { Segmented, Toggle } from '../components/common';
import { Icon } from '../components/Icon';
import { useLive } from './useLive';

/** More → Photos & videos: where full-quality files live. Nothing is stored on Roamlog's servers. */
export function MediaStorageCard() {
  const st = settings.value;
  const a = account.value;
  const conns = connections.value;
  const avail = availableProviders.value;
  const [webdav, setWebdav] = useState(false);
  const [busy, setBusy] = useState<ProviderId | null>(null);
  const [devName, setDevName] = useState(thisDevice().name);
  const counts = useLive(
    async () => {
      let total = 0, waiting = 0, failed = 0, here = 0;
      await db.photos.each((p) => {
        total++;
        if (p.pendingUpload) waiting++;
        if (p.pendingUpload && p.uploadError) failed++;
        if (p.original || p.blob || p.galleryId || p.folderFile) here++;
      });
      return { total, waiting, failed, here };
    },
    [],
    { total: 0, waiting: 0, failed: 0, here: 0 },
  );
  const up = uploadState.value;

  useEffect(() => {
    void refreshConnections();
  }, [a?.userId]);

  const connect = async (p: ProviderId) => {
    if (p === 'webdav') return setWebdav(true);
    setBusy(p);
    try {
      await connectProvider(p);
    } catch (e) {
      showToast(`Couldn't start connecting ${providerLabel(p)}: ${(e as Error).message}`, undefined, 7000);
    }
    setBusy(null);
  };
  const disconnect = async (p: ProviderId) => {
    if (!confirm(`Disconnect ${providerLabel(p)}? Files already there stay there, but Roamlog won't be able to show or add them until you connect again.`)) return;
    try {
      await disconnectProvider(p);
      if (st.mediaCloud === p) await updateSettings({ mediaCloud: null });
    } catch (e) {
      showToast((e as Error).message);
    }
  };
  const choose = async (p: ProviderId) => {
    await updateSettings({ mediaCloud: p });
    const n = await queueExisting();
    showToast(n ? `Uploading ${n} photo${n === 1 ? '' : 's'}/video${n === 1 ? '' : 's'} from this device to ${providerLabel(p)}` : `New photos and videos will go to ${providerLabel(p)}`);
  };

  return (
    <section class="card" data-testid="media-storage">
      <h3>
        <Icon name="camera" size={18} /> Photos & videos
      </h3>
      <p class="small">
        Roamlog never keeps your photos or videos on its servers. Full-quality files stay on this device, and in your own cloud storage if you connect one. Set it up once and every new photo uploads by itself, from every device signed in to your account.
      </p>

      <h4>On this device</h4>
      {canSearchGallery ? (
        <p class="small muted">Photos you pick with "From these dates" stay in your phone's gallery. Roamlog just links to them, so nothing is copied. Photos you add another way are kept inside the app.</p>
      ) : folderSupported ? (
        <>
          <Segmented
            small
            label="Keep originals"
            value={st.mediaLocal === 'folder' && folderName.value ? 'folder' : 'device'}
            onChange={async (v) => {
              if (v === 'folder') {
                try {
                  if (!folderName.value) await pickFolder();
                  await updateSettings({ mediaLocal: 'folder' });
                } catch {
                  /* cancelled */
                }
              } else await updateSettings({ mediaLocal: 'device' });
            }}
            options={[
              { value: 'device', label: 'In the browser' },
              { value: 'folder', label: 'In a folder' },
            ]}
          />
          {st.mediaLocal === 'folder' && folderName.value && (
            <p class="small">
              Saving into <strong>{folderName.value}/Roamlog</strong>.{' '}
              <button class="btn ghost small" onClick={() => void pickFolder().catch(() => undefined)}>
                Change
              </button>
              <button class="btn ghost small" onClick={() => void forgetFolder().then(() => updateSettings({ mediaLocal: 'device' }))}>
                Stop
              </button>
            </p>
          )}
        </>
      ) : (
        <p class="small muted">Originals are kept in this browser's storage.</p>
      )}
      <label class="field">
        <span class="field-label">This device is called</span>
        <input value={devName} onInput={(e) => setDevName((e.currentTarget as HTMLInputElement).value)} onBlur={() => renameDevice(devName)} />
        <small class="hint">Other devices show "on {devName || 'this device'}" for files that only live here.</small>
      </label>
      <p class="small muted">
        {counts.total} photo{counts.total === 1 ? '' : 's'}/video{counts.total === 1 ? '' : 's'} in total · {counts.here} on this device
      </p>

      <h4>Your cloud storage</h4>
      {!a && <p class="small warn">Sign in (Your account, above) to connect cloud storage. It then works on all your devices.</p>}
      <ul class="list provider-list">
        {PROVIDERS.map((p) => {
          const c = conns.find((x) => x.provider === p.id);
          const setUp = avail.includes(p.id) || p.id === 'webdav';
          return (
            <li class="row-between" data-testid={`provider-${p.id}`}>
              <span class="grow">
                <strong>{p.label}</strong>
                <small class="block muted">{c ? `Connected${c.account_label ? ` · ${c.account_label}` : ''}` : setUp ? p.note : 'Not set up yet by the app owner'}</small>
              </span>
              {c ? (
                <>
                  {st.mediaCloud === p.id ? (
                    <span class="pill on">Uploading here</span>
                  ) : (
                    <button class="btn small" onClick={() => void choose(p.id)} data-testid={`use-${p.id}`}>
                      Use
                    </button>
                  )}
                  <button class="icon-btn small" aria-label={`Disconnect ${p.label}`} onClick={() => void disconnect(p.id)}>
                    <Icon name="close" size={16} />
                  </button>
                </>
              ) : (
                <button class="btn small primary" disabled={!a || !setUp || busy === p.id} onClick={() => void connect(p.id)} data-testid={`connect-${p.id}`}>
                  {busy === p.id ? 'Opening…' : 'Connect'}
                </button>
              )}
            </li>
          );
        })}
      </ul>
      {webdav && <WebdavForm onDone={() => setWebdav(false)} />}
      <p class="small muted">
        Apple iCloud Photos can't be used: Apple doesn't let Android or web apps save to iCloud. On an iPhone, Roamlog's website works with the services above.
      </p>

      {st.mediaCloud && (
        <>
          <h4>Uploads</h4>
          <p class="small">
            New photos and videos go to <strong>{providerLabel(st.mediaCloud)}</strong>
            {up.running ? ` · uploading ${up.done + 1} of ${up.total}${up.current ? ` (${up.current})` : ''}…` : counts.waiting ? ` · ${counts.waiting} waiting` : ' · all uploaded'}
          </p>
          {counts.failed > 0 && !up.running && (
            <p class="small warn">
              {counts.failed} couldn't upload{up.error ? `: ${up.error}` : ''}.{' '}
              <button class="btn ghost small" onClick={() => void runUploads()}>
                Try again
              </button>
            </p>
          )}
          <Toggle
            checked={st.keepLocalCopies}
            onChange={(v) => void updateSettings({ keepLocalCopies: v })}
            label="Keep a copy on this device after uploading"
            hint="Turn off to save space. Photos still show here from your cloud when you're online. Files in your phone gallery or your folder are never removed."
            testId="keep-local"
          />
          <div class="row gap wrap">
            <button
              class="btn small"
              onClick={async () => {
                const n = await queueExisting();
                showToast(n ? `Uploading ${n} from this device` : 'Everything on this device is already uploaded');
              }}
              data-testid="upload-existing"
            >
              <Icon name="share" size={16} /> Upload what's on this device
            </button>
            <button class="btn ghost small" onClick={() => void updateSettings({ mediaCloud: null })}>
              Stop uploading
            </button>
          </div>
        </>
      )}
    </section>
  );
}

function WebdavForm({ onDone }: { onDone: () => void }) {
  const [url, setUrl] = useState('');
  const [user, setUser] = useState('');
  const [pass, setPass] = useState('');
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    try {
      await connectWebdav(url.trim(), user.trim(), pass);
      if (!settings.value.mediaCloud) await updateSettings({ mediaCloud: 'webdav' });
      showToast('Your server is connected');
      onDone();
    } catch (e) {
      showToast(`Couldn't connect: ${(e as Error).message}`, undefined, 7000);
    }
    setBusy(false);
  };
  return (
    <div class="entry-form" data-testid="webdav-form">
      <p class="small">
        Works with Nextcloud, ownCloud, Synology, QNAP and other WebDAV servers. Use an app password if your server has them. Files go into a <strong>Roamlog</strong> folder.
      </p>
      <label class="field">
        <span class="field-label">Server address</span>
        <input type="url" placeholder="https://cloud.example.com/remote.php/dav/files/you" value={url} onInput={(e) => setUrl((e.currentTarget as HTMLInputElement).value)} />
      </label>
      <label class="field">
        <span class="field-label">Username</span>
        <input autocomplete="username" value={user} onInput={(e) => setUser((e.currentTarget as HTMLInputElement).value)} />
      </label>
      <label class="field">
        <span class="field-label">Password or app password</span>
        <input type="password" autocomplete="current-password" value={pass} onInput={(e) => setPass((e.currentTarget as HTMLInputElement).value)} />
      </label>
      <div class="row gap">
        <button class="btn primary small" disabled={busy || !/^https:\/\//.test(url.trim()) || !user.trim()} onClick={save}>
          {busy ? 'Checking…' : 'Connect'}
        </button>
        <button class="btn ghost small" onClick={onDone}>
          Cancel
        </button>
      </div>
    </div>
  );
}
