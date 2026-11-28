import { useEffect, useState } from 'preact/hooks';
import { BottomSheet } from '../components/BottomSheet';
import { Icon } from '../components/Icon';
import { mapRef, sheet, showAreas, showToast } from '../../state/ui';
import { createArea, estimate, formatBytes, SAVE_SOURCES, type SaveSourceId } from '../../offline/downloader';
import { MAX_TILES_PER_AREA } from '../../config/sources';
import { requestPersistence, settings } from '../../state/store';
import type { BBox } from '../../offline/tiles';
import { lookupPlace } from '../../data/reverseGeocode';

/** The framed area is the map view inside the dashed rectangle drawn by MapView. */
export function frameBBox(): BBox | null {
  const ctl = mapRef.current;
  const frame = document.querySelector('.save-frame') as HTMLElement | null;
  if (!ctl || !frame) return ctl?.getBounds() ?? null;
  const r = frame.getBoundingClientRect();
  const c = ctl.map.getContainer().getBoundingClientRect();
  const nw = ctl.map.unproject([r.left - c.left, r.top - c.top]);
  const se = ctl.map.unproject([r.right - c.left, r.bottom - c.top]);
  return [nw.lng, se.lat, se.lng, nw.lat];
}

export function SaveAreaSheet() {
  const [sources, setSources] = useState<SaveSourceId[]>(() => {
    const s: SaveSourceId[] = ['ofm'];
    if (settings.value.overlay === 'blm') s.push('blm-sma');
    if (settings.value.basemap === 'topo') s.push('usgs-topo');
    return s;
  });
  const [maxZoom, setMaxZoom] = useState(14);
  const [bbox, setBbox] = useState<BBox | null>(null);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    showAreas.value = true;
    const map = mapRef.current?.map;
    const update = () => {
      const b = frameBBox();
      setBbox(b);
      if (b) {
        void lookupPlace((b[0] + b[2]) / 2, (b[1] + b[3]) / 2).then((p) => {
          const n = p.city ? `Near ${p.city.n}` : p.admin1?.n ?? p.country?.n ?? 'Saved area';
          setName((cur) => (cur && !cur.startsWith('Near ') ? cur : n));
        });
      }
    };
    setTimeout(update, 50);
    map?.on('moveend', update);
    return () => {
      map?.off('moveend', update);
      showAreas.value = false;
    };
  }, []);

  const est = bbox ? estimate(bbox, sources, maxZoom) : null;
  const toggle = (id: SaveSourceId) => setSources((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]));

  const start = async () => {
    if (!bbox || !est || est.tooBig || !sources.length) return;
    if (!navigator.onLine) return showToast('You need a connection to download an area');
    setBusy(true);
    await requestPersistence();
    await createArea(name || 'Saved area', bbox, sources, maxZoom);
    setBusy(false);
    showToast('Downloading — see More → Offline areas', undefined, 5000);
    sheet.value = null;
  };

  return (
    <BottomSheet title="Save area for offline" subtitle="Move and zoom the map to frame the area" onClose={() => (sheet.value = null)} initial="peek" testId="save-area-sheet">
      <div class="save-summary">
        {est && (
          <p class={est.tooBig ? 'warn' : ''}>
            <strong>{est.tiles.toLocaleString()}</strong> tiles · about {formatBytes(est.bytes)}
            {est.tooBig && ` — over the ${MAX_TILES_PER_AREA.toLocaleString()} tile limit. Zoom in or lower the detail.`}
          </p>
        )}
        <button class="btn primary" disabled={!est || est.tooBig || !sources.length || busy} onClick={start} data-testid="start-download">
          <Icon name="download" size={18} /> Download
        </button>
      </div>
      <label class="field">
        <span class="field-label">Name</span>
        <input value={name} onInput={(e) => setName((e.currentTarget as HTMLInputElement).value)} />
      </label>
      <section class="card">
        <h3>Include</h3>
        {SAVE_SOURCES.map((s) => (
          <label class="check">
            <input type="checkbox" checked={sources.includes(s.id)} onChange={() => toggle(s.id)} />
            <span>{s.label}</span>
            {est && <small class="muted">{est.per.find((p) => p.id === s.id)?.tiles.toLocaleString() ?? ''}</small>}
          </label>
        ))}
        <p class="hint">Satellite (world) can't be saved — its terms only allow online viewing.</p>
      </section>
      <label class="slider">
        Detail: zoom {maxZoom} {maxZoom >= 14 ? '(trails & dirt roads)' : maxZoom >= 12 ? '(main roads)' : '(overview)'}
        <input type="range" min={8} max={15} step={1} value={maxZoom} onInput={(e) => setMaxZoom(Number((e.currentTarget as HTMLInputElement).value))} />
      </label>
    </BottomSheet>
  );
}
