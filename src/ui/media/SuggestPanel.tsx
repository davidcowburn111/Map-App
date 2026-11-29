import { useEffect, useState } from 'preact/hooks';
import type { Photo } from '../../db/types';
import { addFromGallery, addMedia, type MediaTarget } from '../../media/library';
import { canSearchGallery, galleryPhotosBetween, galleryThumbnail, type LibraryPhoto } from '../../native/photoLibrary';
import { photoTakenAt } from '../../data/exif';
import { isVideoFile } from '../../media/process';
import { formatDate, formatRange, type ISODate } from '../../domain/dates';
import { showToast } from '../../state/ui';

export interface DateRange {
  from: ISODate;
  to: ISODate;
  label?: string;
}

const startMs = (d: ISODate) => {
  const [y, m, dd] = d.split('-').map(Number);
  return new Date(y, m - 1, dd).getTime();
};
const endMs = (d: ISODate) => startMs(d) + 864e5 - 1;
const inRange = (t: number, r: DateRange) => t >= startMs(r.from) && t <= endMs(r.to);

/** Suggests photos/videos taken while you were there. Android app: searches the gallery. Website: you pick, it pre-selects the matching ones. */
export function SuggestPanel({ ranges, target, existing, onDone }: { ranges: DateRange[]; target: MediaTarget; existing: Photo[]; onDone: () => void }) {
  const [ri, setRi] = useState(0);
  const r = ranges[Math.min(ri, ranges.length - 1)];
  return (
    <div class="suggest" data-testid="suggest-panel">
      {ranges.length > 1 && (
        <select value={ri} onChange={(e) => setRi(Number((e.currentTarget as HTMLSelectElement).value))} aria-label="Dates">
          {ranges.map((x, i) => (
            <option value={i}>{x.label ?? formatRange(x.from, x.to)}</option>
          ))}
        </select>
      )}
      {canSearchGallery ? <GallerySuggest r={r} target={target} existing={existing} onDone={onDone} /> : <PickSuggest r={r} target={target} onDone={onDone} />}
    </div>
  );
}

function GallerySuggest({ r, target, existing, onDone }: { r: DateRange; target: MediaTarget; existing: Photo[]; onDone: () => void }) {
  const [items, setItems] = useState<LibraryPhoto[] | null>(null);
  const [thumbs, setThumbs] = useState<Record<string, string>>({});
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [err, setErr] = useState('');
  const [partial, setPartial] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let alive = true;
    setItems(null);
    void galleryPhotosBetween(startMs(r.from), endMs(r.to))
      .then(async (res) => {
        if (!alive) return;
        const linked = new Set(existing.map((p) => p.galleryId).filter(Boolean));
        const fresh = res.photos.filter((p) => !linked.has(p.id));
        setItems(fresh);
        setPartial(res.partial);
        setSel(new Set(fresh.map((p) => p.id)));
        for (const p of fresh.slice(0, 120)) {
          const t = await galleryThumbnail(p.id, 200).catch(() => '');
          if (!alive) return;
          if (t) setThumbs((cur) => ({ ...cur, [p.id]: t }));
        }
      })
      .catch((e: Error) => alive && setErr(e.message));
    return () => {
      alive = false;
    };
  }, [r.from, r.to]);

  const add = async () => {
    setBusy(true);
    const chosen = (items ?? []).filter((p) => sel.has(p.id));
    const res = await addFromGallery(target, chosen);
    setBusy(false);
    showToast(`Added ${res.added} from your gallery`);
    onDone();
  };

  if (err) return <p class="small warn">{err}</p>;
  if (!items) return <p class="small muted">Looking in your gallery for {formatRange(r.from, r.to)}…</p>;
  if (!items.length) return <p class="small muted">No photos or videos in your gallery from {formatRange(r.from, r.to)}{partial ? ' that Roamlog is allowed to see' : ''}.</p>;
  return (
    <>
      <p class="small">
        {items.length} from {formatRange(r.from, r.to)} — they stay in your gallery{partial ? '. (You allowed only selected photos; change this in Android settings to see all.)' : '.'}
      </p>
      <div class="suggest-grid">
        {items.map((p) => (
          <button class={`suggest-item ${sel.has(p.id) ? 'on' : ''}`} onClick={() => setSel((s) => (s.has(p.id) ? (s.delete(p.id), new Set(s)) : new Set(s.add(p.id))))}>
            {thumbs[p.id] ? <img src={thumbs[p.id]} alt="" /> : <span class="thumb-missing">{p.mime.startsWith('video/') ? '🎬' : '🖼️'}</span>}
            <i class="tick">✓</i>
          </button>
        ))}
      </div>
      <div class="row gap">
        <button class="btn primary small" disabled={busy || !sel.size} onClick={add}>
          {busy ? 'Adding…' : `Add ${sel.size}`}
        </button>
        <button class="btn ghost small" onClick={onDone}>
          Cancel
        </button>
      </div>
    </>
  );
}

function PickSuggest({ r, target, onDone }: { r: DateRange; target: MediaTarget; onDone: () => void }) {
  const [files, setFiles] = useState<{ f: File; t: number; url?: string; inside: boolean }[]>([]);
  const [sel, setSel] = useState<Set<number>>(new Set());
  const [busy, setBusy] = useState(false);

  const pick = async (list: FileList | null) => {
    if (!list?.length) return;
    const out: { f: File; t: number; url?: string; inside: boolean }[] = [];
    for (const f of Array.from(list)) {
      const t = isVideoFile(f) ? f.lastModified : (await photoTakenAt(f)).takenAt;
      out.push({ f, t, url: isVideoFile(f) ? undefined : URL.createObjectURL(f), inside: inRange(t, r) });
    }
    out.sort((a, b) => a.t - b.t);
    setFiles(out);
    setSel(new Set(out.map((x, i) => (x.inside ? i : -1)).filter((i) => i >= 0)));
  };
  const add = async () => {
    setBusy(true);
    const chosen = files.filter((_, i) => sel.has(i)).map((x) => x.f);
    const res = await addMedia(target, chosen);
    setBusy(false);
    files.forEach((x) => x.url && URL.revokeObjectURL(x.url));
    if (res.errors.length) showToast(res.errors[0], undefined, 6000);
    else showToast(`Added ${res.added}`);
    onDone();
  };

  return (
    <>
      <p class="small">
        Pick photos/videos from around {formatRange(r.from, r.to)}. The ones taken on those dates are selected for you.
      </p>
      <label class="btn small">
        Choose from gallery…
        <input type="file" accept="image/*,video/*" multiple hidden data-testid="suggest-pick" onChange={(e) => void pick((e.currentTarget as HTMLInputElement).files)} />
      </label>
      {files.length > 0 && (
        <>
          <p class="small muted">
            {files.filter((x) => x.inside).length} of {files.length} were taken on these dates.
          </p>
          <div class="suggest-grid">
            {files.map((x, i) => (
              <button class={`suggest-item ${sel.has(i) ? 'on' : ''} ${x.inside ? '' : 'outside'}`} title={formatDate(new Date(x.t).toISOString().slice(0, 10))} onClick={() => setSel((s) => (s.has(i) ? (s.delete(i), new Set(s)) : new Set(s.add(i))))}>
                {x.url ? <img src={x.url} alt="" /> : <span class="thumb-missing">🎬</span>}
                <i class="tick">✓</i>
              </button>
            ))}
          </div>
          <div class="row gap">
            <button class="btn primary small" disabled={busy || !sel.size} onClick={add} data-testid="suggest-add">
              {busy ? 'Adding…' : `Add ${sel.size}`}
            </button>
            <button class="btn ghost small" onClick={onDone}>
              Cancel
            </button>
          </div>
        </>
      )}
    </>
  );
}
