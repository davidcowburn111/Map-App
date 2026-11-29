import { useEffect, useState } from 'preact/hooks';
import { mapRef, shareImageReq, showToast } from '../state/ui';
import { settings, spots, stays, trips } from '../state/store';
import { renderShareImage, type ImageExtent } from '../share/image';
import { imageText } from '../share/imageStats';
import { shareOrSaveFile } from '../platform';
import { Segmented, Toggle } from './components/common';
import { Icon } from './components/Icon';
import { safeFileName } from '../data/gpx';
import { currentTimeline } from './timelineData';
import { summarize } from '../domain/timeline';
import { db } from '../db/db';
import { thumbUrl } from '../media/library';
import { formatRange } from '../domain/dates';
import { timelinePeriod } from '../state/ui';

export function ShareImageModal() {
  const req = shareImageReq.value;
  const trip = req?.tripId ? trips.value.find((t) => t.id === req.tripId) : undefined;
  const [extent, setExtent] = useState<ImageExtent>(req?.extent ?? 'world');
  const [title, setTitle] = useState(
    trip ? trip.name : req?.extent === 'timeline' ? (timelinePeriod.value.label === 'All time' ? 'Where I’ve been' : timelinePeriod.value.label) : settings.value.displayName ? `${settings.value.displayName}'s travels` : 'My travel map',
  );
  const [showSpots, setShowSpots] = useState(!!trip);
  const [withPhotos, setWithPhotos] = useState(true);
  const [img, setImg] = useState<{ url: string; blob: Blob } | null>(null);
  const [busy, setBusy] = useState(false);
  const [bounds] = useState(() => mapRef.current?.getBounds());

  useEffect(() => {
    if (!req) return;
    let alive = true;
    setBusy(true);
    const t = setTimeout(async () => {
      try {
        let blob: Blob;
        if (extent === 'timeline') {
          // Secret spots are left out of everything in the image, totals included.
          const items = currentTimeline(req.from ?? null, req.to ?? null).items.filter((it) => !it.secret);
          const tl = { items, ...summarize(items, req.from ?? null, req.to ?? null) };
          const ids = tl.items.flatMap((it) => it.photoIds);
          const rows = withPhotos ? (await db.photos.bulkGet(ids.slice(0, 40))).filter((p): p is NonNullable<typeof p> => !!p && p.kind !== 'video') : [];
          const photos: string[] = [];
          for (const p of rows) {
            if (photos.length >= 4) break;
            const u = await thumbUrl(p);
            if (u) photos.push(u);
          }
          const span = tl.first ? formatRange(req.from ?? tl.first, req.to ?? tl.last ?? undefined) : '';
          const n = (v: number, a: string, b: string) => ({ label: v === 1 ? a : b, value: v.toLocaleString() });
          blob = await renderShareImage({
            extent,
            title,
            subtitle: span,
            stats: [n(tl.days, 'day', 'days'), n(tl.nights, 'night camped', 'nights camped'), n(tl.places, 'place', 'places')],
            showSpots: false,
            timeline: { items: tl.items, photos },
          });
        } else {
          const text = await imageText(extent, req.tripId);
          const tripBounds = extent === 'trip' ? tripBBox(req.tripId) : undefined;
          blob = await renderShareImage({
            extent,
            bounds: extent === 'view' ? bounds : tripBounds,
            title,
            subtitle: text.subtitle,
            stats: text.stats,
            showSpots,
            tripId: extent === 'trip' ? req.tripId : undefined,
          });
        }
        if (!alive) return;
        setImg((old) => {
          if (old) URL.revokeObjectURL(old.url);
          return { url: URL.createObjectURL(blob), blob };
        });
      } catch (e) {
        showToast(`Couldn't make the image: ${(e as Error).message}`);
      }
      if (alive) setBusy(false);
    }, 300);
    return () => {
      alive = false;
      clearTimeout(t);
    };
  }, [req, extent, title, showSpots, withPhotos]);

  if (!req) return null;
  const close = () => {
    if (img) URL.revokeObjectURL(img.url);
    shareImageReq.value = null;
  };
  const share = async () => {
    if (!img) return;
    try {
      await shareOrSaveFile(new File([img.blob], `${safeFileName(title)}.png`, { type: 'image/png' }), { title });
    } catch {
      /* cancelled */
    }
  };

  const options: { value: ImageExtent; label: string }[] = [
    ...(req.extent === 'timeline' ? [{ value: 'timeline' as ImageExtent, label: 'Timeline' }] : []),
    ...(req.tripId ? [{ value: 'trip' as ImageExtent, label: 'Trip' }] : []),
    { value: 'world', label: 'World' },
    { value: 'usa', label: 'USA' },
    { value: 'view', label: 'This view' },
  ];

  return (
    <div class={`modal ${extent === 'timeline' ? 'tall' : ''}`} role="dialog" aria-label="Share image" data-testid="share-image">
      <div class="modal-card">
        <div class="row-between">
          <h2>Share image</h2>
          <button class="icon-btn" aria-label="Close" onClick={close}>
            <Icon name="close" />
          </button>
        </div>
        <div class="share-preview">
          {img ? <img src={img.url} alt="Preview of your travel map image" /> : <div class="share-placeholder">Drawing your map…</div>}
          {busy && img && <span class="busy-badge">Updating…</span>}
        </div>
        <Segmented value={extent} onChange={setExtent} options={options} />
        <label class="field">
          <span class="field-label">Title</span>
          <input value={title} maxLength={32} onChange={(e) => setTitle((e.currentTarget as HTMLInputElement).value)} />
        </label>
        {extent === 'timeline' ? (
          <Toggle checked={withPhotos} onChange={setWithPhotos} label="Include photos" hint="Up to 4 photos from this period. Secret spots are always left out." />
        ) : (
          <Toggle checked={showSpots} onChange={setShowSpots} label="Show camp spots" hint="Secret spots are always left out." />
        )}
        <button class="btn primary block" disabled={!img || busy} onClick={share} data-testid="share-image-go">
          <Icon name="share" size={18} /> Share or save
        </button>
      </div>
    </div>
  );
}

function tripBBox(tripId?: string): [number, number, number, number] | undefined {
  if (!tripId) return undefined;
  const t = trips.value.find((x) => x.id === tripId);
  const pts: { lng: number; lat: number }[] = [];
  const byId = new Map(spots.value.map((s) => [s.id, s]));
  for (const st of stays.value) if (st.tripId === tripId && byId.get(st.spotId)) pts.push(byId.get(st.spotId)!);
  for (const s of spots.value) if (s.tripId === tripId) pts.push(s);
  for (const day of t?.plan ?? []) for (const s of day.stops) pts.push(s);
  return pts.length ? pad(pts) : undefined;
}

export function pad(pts: { lng: number; lat: number }[]): [number, number, number, number] {
  const lngs = pts.map((p) => p.lng), lats = pts.map((p) => p.lat);
  const w = Math.min(...lngs), e = Math.max(...lngs), s = Math.min(...lats), n = Math.max(...lats);
  const dx = Math.max(0.3, (e - w) * 0.15), dy = Math.max(0.3, (n - s) * 0.15);
  return [w - dx, s - dy, e + dx, n + dy];
}
