import { useEffect, useState } from 'preact/hooks';
import { account } from '../../sync/account';
import { createShare, loadMyShares, myShares, revokeShare, shareUrl } from '../../sync/shares';
import { trips } from '../../state/store';
import { showToast, tab } from '../../state/ui';
import { shareText } from '../../platform';
import { Icon } from '../components/Icon';

async function shareLink(id: string, title: string) {
  try {
    const shared = await shareText({ title, text: title, url: shareUrl(id) });
    if (!shared) showToast('Link copied');
  } catch {
    /* cancelled */
  }
}

export function ShareLinkButton({ kind, tripId }: { kind: 'map' | 'trip'; tripId?: string }) {
  const [busy, setBusy] = useState(false);
  const go = async () => {
    if (!account.value) {
      showToast('Sign in (More → Your account) to share a link', { label: 'Sign in', run: () => (tab.value = 'more') }, 5000);
      return;
    }
    setBusy(true);
    try {
      if (!myShares.value.length) await loadMyShares().catch(() => undefined);
      const id = await createShare(kind, tripId);
      const title = kind === 'trip' ? trips.value.find((t) => t.id === tripId)?.name ?? 'My trip' : 'My travel map';
      await shareLink(id, title);
    } catch (e) {
      showToast(`Couldn't create the link: ${(e as Error).message}`);
    }
    setBusy(false);
  };
  return (
    <button class="btn" onClick={go} disabled={busy} data-testid={`share-link-${kind}`}>
      <Icon name="share" size={16} /> {busy ? 'Creating…' : 'Link'}
    </button>
  );
}

export function ManageSharesCard() {
  const a = account.value;
  useEffect(() => {
    if (a) void loadMyShares().catch(() => undefined);
  }, [a?.userId]);
  if (!a) return null;
  const list = myShares.value;
  return (
    <section class="card" data-testid="shares-card">
      <div class="row-between">
        <h3>Share links</h3>
        <ShareLinkButton kind="map" />
      </div>
      <p class="small muted">Anyone with a link can view a read-only copy that updates when you sync. Secret spots are never included.</p>
      {list.length === 0 && <p class="small muted">No links yet. Share your whole map here, or a trip from its page.</p>}
      <ul class="list">
        {list.map((s) => (
          <li class="row-between">
            <span class="grow">
              <strong>{s.title || (s.kind === 'map' ? 'My travel map' : 'Trip')}</strong>
              <small class="block muted">
                {s.kind === 'map' ? 'Whole map' : 'Trip'} · updated {new Date(s.updated_at).toLocaleDateString()}
              </small>
            </span>
            <button class="icon-btn small" aria-label="Share link" onClick={() => shareLink(s.id, s.title)}>
              <Icon name="share" size={16} />
            </button>
            <button
              class="icon-btn small"
              aria-label="Stop sharing"
              onClick={async () => {
                if (!confirm('Stop sharing? The link will stop working.')) return;
                try {
                  await revokeShare(s.id);
                } catch (e) {
                  showToast((e as Error).message);
                }
              }}
            >
              <Icon name="trash" size={16} />
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
