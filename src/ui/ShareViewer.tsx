import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import type { FeatureCollection } from 'geojson';
import { MapController } from '../map/controller';
import { fetchShare, type ShareSnapshot, type ShareTimelineItem } from '../sync/shares';
import { index, loadCities } from '../data/loader';
import { STATUS_BY_RANK } from '../domain/status';
import { formatDate, formatRange } from '../domain/dates';
import { placeInfo } from './places';
import { Icon } from './components/Icon';

const KIND_LABEL: Record<ShareTimelineItem['kind'], string> = { stay: '⛺', visit: '📍', spot: '📌', note: '📝', photos: '📷' };

/** Points for the "where I went" line, in time order. */
export function sharedRoute(items: ShareTimelineItem[]): [number, number][] {
  const out: [number, number][] = [];
  for (const it of items) {
    if (it.lat == null || it.lng == null || it.kind === 'note') continue;
    const last = out[out.length - 1];
    if (last && last[0] === it.lng && last[1] === it.lat) continue;
    out.push([it.lng, it.lat]);
  }
  return out;
}

/** Read-only page for a share link (…/Map-App/?share=<id>). */
export function ShareViewer({ id }: { id: string }) {
  const el = useRef<HTMLDivElement>(null);
  const ctlRef = useRef<MapController | null>(null);
  const [mapReady, setMapReady] = useState(false);
  const [snap, setSnap] = useState<ShareSnapshot | null>(null);
  const [err, setErr] = useState('');
  const [open, setOpen] = useState(true);
  const [toast, setToast] = useState('');
  const [range, setRange] = useState<{ from: string; to: string; label: string } | null>(null);
  const [custom, setCustom] = useState(false);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');

  const all = snap?.timeline ?? [];
  const years = useMemo(() => [...new Set(all.map((t) => t.start.slice(0, 4)))].sort().reverse(), [snap]);
  const shown = useMemo(() => (range ? all.filter((t) => t.start <= range.to && t.end >= range.from) : all), [snap, range]);
  const showRoute = snap?.kind === 'period' || !!range;

  // Draw the timeline route for what is shown, and frame it when the dates change.
  useEffect(() => {
    const ctl = ctlRef.current;
    if (!ctl || !mapReady || !snap) return;
    const coords = showRoute ? sharedRoute(shown) : [];
    const fc: FeatureCollection = { type: 'FeatureCollection', features: [] };
    coords.forEach((c, i) => fc.features.push({ type: 'Feature', properties: { n: String(i + 1) }, geometry: { type: 'Point', coordinates: c } }));
    if (coords.length >= 2) fc.features.push({ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: coords } });
    ctl.setGeoJSON('timeline', fc);
    if (coords.length && (range || snap.kind === 'period')) {
      const lngs = coords.map((p) => p[0]), lats = coords.map((p) => p[1]);
      const wide = window.innerWidth >= 900;
      const padding = wide ? { left: 420, top: 30, right: 30, bottom: 30 } : { left: 20, top: 20, right: 20, bottom: Math.round(window.innerHeight * 0.35) };
      ctl.map.fitBounds([Math.min(...lngs) - 0.3, Math.min(...lats) - 0.3, Math.max(...lngs) + 0.3, Math.max(...lats) + 0.3], { padding, maxZoom: 10, duration: range ? 700 : 0 });
    }
  }, [mapReady, shown, showRoute]);

  useEffect(() => {
    void fetchShare(id)
      .then((r) => (r ? setSnap(r.snapshot) : setErr('This link was turned off or does not exist.')))
      .catch((e: Error) => setErr(`Could not load this map (${e.message}).`));
  }, [id]);

  useEffect(() => {
    if (!snap || !el.current) return;
    const ctl = new MapController(el.current, {
      center: [-98.5, 39.5],
      zoom: 2.5,
      fillTarget: (z) => (z < 3.6 ? 'country' : z < 6.3 ? 'admin1' : 'county'),
      onLongPress: () => {},
      onTap: (hit) => {
        if (hit.kind !== 'place') return setToast('');
        const info = placeInfo(hit.layer, hit.id, hit.name);
        setToast(info.name);
        setTimeout(() => setToast(''), 2500);
      },
    });
    (window as unknown as { __viewer: unknown }).__viewer = ctl;
    ctlRef.current = ctl;
    const wide = window.innerWidth >= 900;
    const padding = wide ? { left: 420, top: 30, right: 30, bottom: 30 } : { left: 20, top: 20, right: 20, bottom: Math.round(window.innerHeight * 0.35) };
    void (async () => {
      await ctl.ready;
      if (snap.states.counties?.length) await ctl.ensureCounties();
      for (const [src, rows] of Object.entries(snap.states)) ctl.setStates(src, new Map(rows.map(([pid, s, i]) => [pid, { s, i }])));
      ctl.setGeoJSON('spots', {
        type: 'FeatureCollection',
        features: snap.spots.map((s, i) => ({ type: 'Feature', properties: { id: `s${i}`, st: s.status, lbl: s.name, here: 0 }, geometry: { type: 'Point', coordinates: [s.lng, s.lat] } })),
      });
      if (snap.trip) {
        const route: FeatureCollection = { type: 'FeatureCollection', features: [] };
        if (snap.trip.route.length >= 2) route.features.push({ type: 'Feature', properties: { color: snap.trip.color }, geometry: { type: 'LineString', coordinates: snap.trip.route } });
        ctl.setGeoJSON('route', route);
        const stops = snap.trip.plan.flatMap((d) => d.stops);
        const plan: FeatureCollection = { type: 'FeatureCollection', features: stops.map((s, i) => ({ type: 'Feature', properties: { n: String(i + 1), color: snap.trip!.color }, geometry: { type: 'Point', coordinates: [s.lng, s.lat] } })) };
        if (stops.length >= 2) plan.features.push({ type: 'Feature', properties: { color: snap.trip.color }, geometry: { type: 'LineString', coordinates: stops.map((s) => [s.lng, s.lat]) } });
        ctl.setGeoJSON('plan', plan);
        const pts = [...snap.trip.route, ...stops.map((s) => [s.lng, s.lat] as [number, number]), ...snap.spots.map((s) => [s.lng, s.lat] as [number, number])];
        if (pts.length) {
          const lngs = pts.map((p) => p[0]), lats = pts.map((p) => p[1]);
          ctl.map.fitBounds([Math.min(...lngs) - 0.3, Math.min(...lats) - 0.3, Math.max(...lngs) + 0.3, Math.max(...lats) + 0.3], { padding, maxZoom: 10, duration: 0 });
        }
      } else {
        ctl.map.fitBounds([-168, -50, 190, 75], { duration: 0, padding });
      }
      setMapReady(true);
      await loadCities();
      const marked = (snap.states.cities ?? []).map(([cid, s]) => ({ c: index.cities.get(cid), s })).filter((x) => x.c);
      ctl.setGeoJSON('marked-cities', {
        type: 'FeatureCollection',
        features: marked.map(({ c, s }) => ({ type: 'Feature', properties: { id: c!.id, n: c!.n, color: STATUS_BY_RANK[s]?.color ?? '#e7962a' }, geometry: { type: 'Point', coordinates: [c!.lng, c!.lat] } })),
      });
    })();
    return () => {
      ctlRef.current = null;
      setMapReady(false);
      ctl.destroy();
    };
  }, [snap]);

  const home = import.meta.env.BASE_URL;
  if (err)
    return (
      <div class="viewer-message">
        <h1>Roamlog</h1>
        <p>{err}</p>
        <a class="btn primary" href={home}>
          Make your own travel map
        </a>
      </div>
    );
  return (
    <div class="viewer" data-testid="share-viewer">
      <div ref={el} class="viewer-map" />
      {!snap && <div class="viewer-loading">Loading map…</div>}
      {snap && (
        <div class={`viewer-panel ${open ? 'open' : ''}`}>
          <button class="viewer-toggle" onClick={() => setOpen(!open)} aria-label={open ? 'Hide details' : 'Show details'}>
            <span />
          </button>
          <h1>{snap.title}</h1>
          <p class="muted small">
            {snap.trip ? `${formatRange(snap.trip.start, snap.trip.end)} · ` : ''}
            {snap.period && (snap.period.from || snap.period.to) ? `${formatRange(snap.period.from ?? all[0]?.start ?? snap.period.to!, snap.period.to)} · ` : ''}Shared by {snap.by} · updated {formatDate(snap.updatedAt.slice(0, 10))}
          </p>
          {open && (
            <>
              <div class="viewer-stats">
                {snap.stats.map((s) => (
                  <div>
                    <strong>{s.value}</strong>
                    <span class="small muted">{s.label}</span>
                  </div>
                ))}
              </div>
              {snap.trip?.notes && <p class="notes">{snap.trip.notes}</p>}
              {snap.trip && snap.trip.timeline.length > 0 && (
                <ol class="timeline">
                  {snap.trip.timeline.map((t) => (
                    <li>
                      <span class="tl-date">{formatDate(t.date, 'weekday')}</span>
                      <div class="tl-item">
                        <strong>{t.label}</strong>
                        <small class="block muted">{t.detail}</small>
                      </div>
                    </li>
                  ))}
                </ol>
              )}
              {all.length > 0 && (
                <section class="viewer-timeline" data-testid="viewer-timeline">
                  <h3>{range ? `Where they were · ${range.label}` : 'Where they were, when'}</h3>
                  <div class="chips scroll">
                    <button class={`chip ${!range && !custom ? 'on' : ''}`} onClick={() => (setRange(null), setCustom(false))}>
                      All
                    </button>
                    {years.length > 1 &&
                      years.map((y) => (
                        <button class={`chip ${range?.label === y ? 'on' : ''}`} onClick={() => (setCustom(false), setRange({ from: `${y}-01-01`, to: `${y}-12-31`, label: y }))}>
                          {y}
                        </button>
                      ))}
                    <button class={`chip ${custom ? 'on' : ''}`} onClick={() => setCustom(true)} data-testid="viewer-custom">
                      Pick dates…
                    </button>
                  </div>
                  {custom && (
                    <div class="viewer-period">
                      <label class="mini">
                        From
                        <input type="date" value={from} onInput={(e) => setFrom((e.currentTarget as HTMLInputElement).value)} data-testid="viewer-from" />
                      </label>
                      <label class="mini">
                        To
                        <input type="date" value={to} min={from} onInput={(e) => setTo((e.currentTarget as HTMLInputElement).value)} data-testid="viewer-to" />
                      </label>
                      <button
                        class="btn primary small"
                        disabled={!from && !to}
                        onClick={() => {
                          const a = from || '0000-01-01', b = to || '9999-12-31';
                          setRange({ from: a, to: b, label: from && to ? formatRange(from, to === from ? undefined : to) : from ? `since ${formatDate(from)}` : `until ${formatDate(to)}` });
                        }}
                        data-testid="viewer-apply"
                      >
                        Show
                      </button>
                    </div>
                  )}
                  {shown.length === 0 && <p class="small muted">Nothing in these dates.</p>}
                  <ol class="timeline">
                    {[...shown].reverse().slice(0, 300).map((t) => (
                      <li data-testid="viewer-item">
                        <span class="tl-date">
                          {formatRange(t.start, t.end !== t.start ? t.end : undefined)} {KIND_LABEL[t.kind]}
                        </span>
                        <div class="tl-item">
                          <strong>{t.title}</strong>
                          <small class="block muted">{t.subtitle}</small>
                          {t.text && <p class="notes small">{t.text}</p>}
                        </div>
                      </li>
                    ))}
                  </ol>
                  {shown.length > 300 && <p class="small muted">Showing the latest 300 of {shown.length}. Pick dates to see more.</p>}
                </section>
              )}
              <a class="btn primary block" href={home}>
                <Icon name="map" size={18} /> Make your own travel map
              </a>
            </>
          )}
        </div>
      )}
      {toast && <div class="toast top">{toast}</div>}
    </div>
  );
}
