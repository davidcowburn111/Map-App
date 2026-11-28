import { useEffect, useRef, useState } from 'preact/hooks';
import type { FeatureCollection } from 'geojson';
import { MapController } from '../map/controller';
import { fetchShare, type ShareSnapshot } from '../sync/shares';
import { index, loadCities } from '../data/loader';
import { STATUS_BY_RANK } from '../domain/status';
import { formatDate, formatRange } from '../domain/dates';
import { placeInfo } from './places';
import { Icon } from './components/Icon';

/** Read-only page for a share link (…/Map-App/?share=<id>). */
export function ShareViewer({ id }: { id: string }) {
  const el = useRef<HTMLDivElement>(null);
  const [snap, setSnap] = useState<ShareSnapshot | null>(null);
  const [err, setErr] = useState('');
  const [open, setOpen] = useState(true);
  const [toast, setToast] = useState('');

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
      await loadCities();
      const marked = (snap.states.cities ?? []).map(([cid, s]) => ({ c: index.cities.get(cid), s })).filter((x) => x.c);
      ctl.setGeoJSON('marked-cities', {
        type: 'FeatureCollection',
        features: marked.map(({ c, s }) => ({ type: 'Feature', properties: { id: c!.id, n: c!.n, color: STATUS_BY_RANK[s]?.color ?? '#e7962a' }, geometry: { type: 'Point', coordinates: [c!.lng, c!.lat] } })),
      });
    })();
    return () => ctl.destroy();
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
            {snap.trip ? `${formatRange(snap.trip.start, snap.trip.end)} · ` : ''}Shared by {snap.by} · updated {formatDate(snap.updatedAt.slice(0, 10))}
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
