import { useEffect, useState } from 'preact/hooks';
import { db } from '../../db/db';
import type { Photo } from '../../db/types';
import { addMedia, deleteMedia, fullUrl, mediaFile, setCaption, thumbUrl, whereIs, type MediaTarget } from '../../media/library';
import { formatDuration } from '../../media/process';
import { providerLabel } from '../../media/connections';
import { showToast } from '../../state/ui';
import { shareOrSaveFile } from '../../platform';
import { Icon } from '../components/Icon';
import { useLive } from './useLive';
import { SuggestPanel, type DateRange } from './SuggestPanel';
import { formatDate } from '../../domain/dates';

function matches(p: Photo, t: MediaTarget) {
  return (t.spotId && p.spotId === t.spotId) || (t.placeKey && p.placeKey === t.placeKey) || (t.entryId && p.entryId === t.entryId);
}

export function useMedia(t: MediaTarget): Photo[] {
  const key = `${t.spotId ?? ''}|${t.placeKey ?? ''}|${t.entryId ?? ''}`;
  return useLive(
    async () => {
      const list = t.spotId
        ? await db.photos.where('spotId').equals(t.spotId).toArray()
        : t.placeKey
          ? await db.photos.where('placeKey').equals(t.placeKey).toArray()
          : t.entryId
            ? await db.photos.where('entryId').equals(t.entryId).toArray()
            : [];
      return list.filter((p) => matches(p, t)).sort((a, b) => (a.takenAt ?? a.createdAt) - (b.takenAt ?? b.createdAt));
    },
    [key],
    [] as Photo[],
  );
}

export function MediaThumb({ p, onClick, size = 92 }: { p: Photo; onClick?: () => void; size?: number }) {
  const [url, setUrl] = useState<string | null>(p.preview ?? null);
  useEffect(() => {
    let alive = true;
    void thumbUrl(p).then((u) => alive && u && setUrl(u));
    return () => {
      alive = false;
    };
  }, [p.id, p.updatedAt, !!p.thumb]);
  return (
    <button class="thumb" style={{ width: `${size}px`, height: `${size}px` }} onClick={onClick} aria-label={p.caption || (p.kind === 'video' ? 'Video' : 'Photo')}>
      {url ? <img src={url} alt="" loading="lazy" /> : <span class="thumb-missing">{p.kind === 'video' ? '🎬' : '🖼️'}</span>}
      {p.kind === 'video' && <span class="thumb-badge">▶ {formatDuration(p.durationSec)}</span>}
      {p.pendingUpload && <span class="thumb-up" title="Waiting to upload">⬆</span>}
    </button>
  );
}

export function MediaGallery(props: { target: MediaTarget; title?: string; ranges?: DateRange[]; testId?: string }) {
  const items = useMedia(props.target);
  const [open, setOpen] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [suggest, setSuggest] = useState(false);

  const add = async (files: FileList | null) => {
    if (!files?.length) return;
    setBusy(true);
    const r = await addMedia(props.target, files);
    setBusy(false);
    if (r.errors.length) showToast(r.errors[0], undefined, 6000);
    else showToast(`Added ${r.added} ${r.added === 1 ? 'item' : 'items'}`);
  };

  return (
    <section class="card" data-testid={props.testId ?? 'media-gallery'}>
      <div class="row-between">
        <h3>{props.title ?? 'Photos & videos'}</h3>
        <div class="row gap">
          {props.ranges && props.ranges.length > 0 && (
            <button class="btn small" onClick={() => setSuggest(!suggest)} title="Photos and videos from the dates you were here" data-testid="suggest-photos">
              <Icon name="calendar" size={16} /> Suggest
            </button>
          )}
          <label class="btn small">
            <Icon name="camera" size={16} /> {busy ? 'Adding…' : 'Add'}
            <input type="file" accept="image/*,video/*" multiple hidden data-testid="add-media" onChange={(e) => void add((e.currentTarget as HTMLInputElement).files)} />
          </label>
        </div>
      </div>
      {suggest && props.ranges && <SuggestPanel ranges={props.ranges} target={props.target} existing={items} onDone={() => setSuggest(false)} />}
      {items.length === 0 ? (
        <p class="muted small">Full-quality photos and videos stay on your phone and in your own cloud storage (More → Photos & videos).</p>
      ) : (
        <div class="photo-grid">
          {items.map((p, i) => (
            <figure class="photo-cell">
              <MediaThumb p={p} onClick={() => setOpen(i)} />
              {p.caption && <figcaption>{p.caption}</figcaption>}
            </figure>
          ))}
        </div>
      )}
      {open != null && items[open] && <MediaViewer items={items} index={open} onIndex={setOpen} onClose={() => setOpen(null)} />}
    </section>
  );
}

export function MediaViewer({ items, index, onIndex, onClose }: { items: Photo[]; index: number; onIndex: (i: number) => void; onClose: () => void }) {
  const p = items[index];
  const [url, setUrl] = useState<string | null>(null);
  const [caption, setCap] = useState(p.caption ?? '');
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    setCap(p.caption ?? '');
    setUrl(null);
    setLoading(true);
    let alive = true;
    let made: string | null = null;
    void fullUrl(p).then((u) => {
      if (!alive) return;
      setUrl(u);
      setLoading(false);
      if (u?.startsWith('blob:')) made = u;
    });
    return () => {
      alive = false;
      if (made) URL.revokeObjectURL(made);
    };
  }, [p.id]);

  const save = () => void setCaption(p.id, caption);
  const go = (d: number) => {
    save();
    onIndex((index + d + items.length) % items.length);
  };
  const share = async () => {
    const f = await mediaFile(p);
    if (!f) return showToast("This file isn't available on this device right now.");
    const ext = (p.mime ?? f.type).includes('video') ? 'mp4' : 'jpg';
    try {
      await shareOrSaveFile(new File([f], `${(p.caption || 'roamlog').replace(/[^\w\- ]+/g, '').slice(0, 40) || 'roamlog'}.${ext}`, { type: p.mime ?? f.type }), { title: p.caption });
    } catch {
      /* cancelled */
    }
  };
  const remove = async () => {
    if (!confirm('Delete this from Roamlog?')) return;
    const fromCloud = !!p.store && confirm(`Also delete it from ${providerLabel(p.store.provider)}?\n\nOK = delete there too\nCancel = keep it in ${providerLabel(p.store.provider)}`);
    await deleteMedia(p.id, fromCloud);
    onClose();
  };

  return (
    <div class="viewer-modal" role="dialog" aria-label="Photo" data-testid="media-viewer">
      <div class="viewer-top">
        <button class="icon-btn light" aria-label="Close" onClick={() => (save(), onClose())}>
          <Icon name="close" />
        </button>
        <span class="small">
          {index + 1} / {items.length}
          {p.takenAt ? ` · ${formatDate(new Date(p.takenAt).toISOString().slice(0, 10), 'long')}` : ''}
        </span>
        <span class="row">
          <button class="icon-btn light" aria-label="Share or save" onClick={share}>
            <Icon name="share" />
          </button>
          <button class="icon-btn light" aria-label="Delete" onClick={remove}>
            <Icon name="trash" />
          </button>
        </span>
      </div>
      <div class="viewer-stage" onClick={(e) => e.target === e.currentTarget && go(1)}>
        {loading && <span class="muted">Loading…</span>}
        {url && (p.kind === 'video' ? <video src={url} controls playsInline poster={p.preview} /> : <img src={url} alt={p.caption ?? ''} />)}
        {items.length > 1 && (
          <>
            <button class="viewer-nav left" aria-label="Previous" onClick={() => go(-1)}>
              ‹
            </button>
            <button class="viewer-nav right" aria-label="Next" onClick={() => go(1)}>
              ›
            </button>
          </>
        )}
      </div>
      <div class="viewer-caption">
        <textarea rows={2} placeholder="Add a caption…" value={caption} onInput={(e) => setCap((e.currentTarget as HTMLTextAreaElement).value)} onBlur={save} data-testid="caption" />
        <small class="muted">{whereIs(p)}</small>
      </div>
    </div>
  );
}
