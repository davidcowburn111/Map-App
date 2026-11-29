import { useEffect, useRef } from 'preact/hooks';
import { MapController, type TapResult } from '../map/controller';
import { startMapSync } from '../map/sync';
import { fillMode, lastPaint, mapRef, paint, pinPlacing, resolveFillTarget, sheet, showToast, tab, zoom, dataVersion, timelineOnMap, timelinePeriod, type FillMode } from '../state/ui';
import { marks, settings, spots, stays, requestPersistence, updateSettings } from '../state/store';
import { markKey, restoreMark, setMarkStatus } from '../db/repo';
import { Icon } from './components/Icon';
import { Segmented } from './components/common';
import { STATUSES, STATUS_BY_ID } from '../domain/status';
import { placeInfo } from './places';
import { evaluateStay } from '../domain/stayRules';
import { formatDate, todayISO } from '../domain/dates';
import { LEVEL_COLOR } from './components/StayCard';
import { db } from '../db/db';

function initialView(): { center: [number, number]; zoom: number } {
  const m = /^#([\d.]+)\/(-?[\d.]+)\/(-?[\d.]+)/.exec(location.hash);
  if (m) return { zoom: Number(m[1]), center: [Number(m[3]), Number(m[2])] };
  try {
    const v = JSON.parse(localStorage.getItem('view') ?? 'null') as { lng: number; lat: number; zoom: number } | null;
    if (v && Number.isFinite(v.lng)) return { center: [v.lng, v.lat], zoom: v.zoom };
  } catch {
    /* storage unavailable */
  }
  return { center: [-98.5, 39.5], zoom: 3 };
}

export function MapView() {
  const el = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const view = initialView();
    const ctl = new MapController(el.current!, {
      ...view,
      fillTarget: (z) => resolveFillTarget(z, fillMode.value, settings.value.layers.county),
      onTap: (hit) => void handleTap(hit),
      onLongPress: (ll) => {
        if (sheet.value?.type === 'saveArea') return;
        sheet.value = { type: 'spotForm', lng: ll.lng, lat: ll.lat };
      },
      onMove: (v) => {
        zoom.value = v.zoom;
        try {
          localStorage.setItem('view', JSON.stringify(v));
        } catch {
          /* ignore */
        }
      },
    });
    ctl.onData = () => (dataVersion.value = ctl.dataVersion);
    mapRef.current = ctl;
    zoom.value = view.zoom;
    startMapSync();
    if (new URLSearchParams(location.search).has('e2e'))
      (window as unknown as { __app: unknown }).__app = {
        ctl,
        map: ctl.map,
        get db() {
          return db; // live binding: follows account switches
        },
      };
    const onResize = () => ctl.resize();
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  // Keep the map sized right when returning from another tab.
  useEffect(() => {
    if (tab.value === 'map') setTimeout(() => mapRef.current?.resize(), 0);
  }, [tab.value]);

  const target = resolveFillTarget(zoom.value, fillMode.value, settings.value.layers.county);

  return (
    <div class="map-wrap">
      <div ref={el} class="map" data-testid="map" />
      {pinPlacing.value && (
        <div class="center-pin" aria-hidden="true">
          <Icon name="pin" size={40} fill />
        </div>
      )}
      {sheet.value?.type === 'saveArea' && <div class="save-frame" aria-hidden="true" />}

      <div class="map-top">
        {paint.value ? (
          <PaintBar />
        ) : (
          <>
            <button class="search-pill" onClick={() => (sheet.value = { type: 'search' })} data-testid="open-search">
              <Icon name="search" size={18} /> <span>Search places & spots</span>
            </button>
            <div class="row gap">
              <Segmented<FillMode>
                small
                label="What a tap fills"
                value={fillMode.value}
                onChange={(v) => {
                  fillMode.value = v;
                  if (v === 'county' && !settings.value.layers.county) void updateSettings({ layers: { ...settings.value.layers, county: true } });
                }}
                options={[
                  { value: 'auto', label: `Auto · ${target === 'country' ? 'Country' : target === 'admin1' ? 'State' : 'County'}` },
                  { value: 'country', label: 'Country' },
                  { value: 'admin1', label: 'State' },
                  { value: 'county', label: 'County' },
                ]}
              />
              <button class="fab small" aria-label="Paint mode" title="Paint mode: tap to fill quickly" onClick={() => (paint.value = 'visited')} data-testid="paint-mode">
                <Icon name="brush" size={18} />
              </button>
            </div>
          </>
        )}
        <StayBanner />
        {timelineOnMap.value && (
          <div class="map-chip" data-testid="timeline-chip">
            <button class="link" onClick={() => (tab.value = 'timeline')}>
              <Icon name="calendar" size={16} /> Where I went · {timelinePeriod.value.label}
            </button>
            <button class="icon-btn small" aria-label="Hide the timeline route" onClick={() => (timelineOnMap.value = false)}>
              <Icon name="close" size={16} />
            </button>
          </div>
        )}
      </div>

      <div class="map-fabs">
        <button class="fab" aria-label="Layers" onClick={() => (sheet.value = { type: 'layers' })} data-testid="open-layers">
          <Icon name="layers" />
        </button>
        <button class="fab" aria-label="Show my location" onClick={() => mapRef.current?.locate()}>
          <Icon name="locate" />
        </button>
        <button class="fab primary" aria-label="Add a camp spot where I am" onClick={addHere} data-testid="add-here">
          <Icon name="tent" />
          <span class="fab-label">I'm here</span>
        </button>
      </div>
    </div>
  );
}

function PaintBar() {
  return (
    <div class="paint-bar" data-testid="paint-bar">
      <span class="small">Tap places to mark them:</span>
      <div class="chips scroll">
        {STATUSES.map((s) => (
          <button
            class={`chip ${paint.value === s.id ? 'on' : ''}`}
            style={paint.value === s.id ? { background: s.color, borderColor: s.color, color: '#fff' } : { borderColor: s.color }}
            onClick={() => (paint.value = s.id)}
          >
            {s.short}
          </button>
        ))}
      </div>
      <button class="btn small" onClick={() => (paint.value = null)}>
        Done
      </button>
    </div>
  );
}

function StayBanner() {
  const ongoing = stays.value.find((s) => !s.depart);
  const spot = ongoing ? spots.value.find((s) => s.id === ongoing.spotId) : undefined;
  if (!ongoing || !spot) return null;
  const rules = settings.value.stayRules;
  const ev = evaluateStay({ spot, spots: spots.value, stays: stays.value, settings: rules, today: todayISO() });
  return (
    <button class="stay-banner" style={{ borderColor: LEVEL_COLOR[ev.level] }} onClick={() => (sheet.value = { type: 'spot', id: spot.id })} data-testid="stay-banner">
      <i class="dot" style={{ background: LEVEL_COLOR[ev.level] }} />
      <span>
        Night {ev.areaNights} of {rules.limitNights} in this area
        {ev.moveBy && ` · move by ${formatDate(ev.moveBy, 'weekday')}`}
      </span>
    </button>
  );
}

async function handleTap(hit: TapResult) {
  if (pinPlacing.value || sheet.value?.type === 'saveArea') return;
  const ctl = mapRef.current;
  if (hit.kind === 'spot') {
    ctl?.select(null, null);
    sheet.value = { type: 'spot', id: hit.id };
    return;
  }
  if (hit.kind === 'none') {
    ctl?.select(null, null);
    if (sheet.value?.type !== 'spotForm') sheet.value = null;
    return;
  }
  const info = placeInfo(hit.layer, hit.id, hit.name);
  if (paint.value) {
    const key = markKey(hit.layer, hit.id);
    const prev = marks.value.find((m) => m.key === key) ?? null;
    const next = prev?.status === paint.value ? null : paint.value;
    lastPaint.value = { key, prev };
    await setMarkStatus(hit.layer, hit.id, info.name, next);
    void requestPersistence();
    showToast(`${info.name}: ${next ? STATUS_BY_ID[next].label : 'cleared'}`, { label: 'Undo', run: () => void restoreMark(key, prev) }, 3500);
    return;
  }
  ctl?.select(hit.layer, hit.id);
  sheet.value = { type: 'place', layer: hit.layer, id: hit.id, name: info.name };
}

function addHere() {
  if (!navigator.geolocation) return showToast('Location is not available on this device');
  showToast('Getting your location…', undefined, 20000);
  navigator.geolocation.getCurrentPosition(
    (p) => {
      showToast(p.coords.accuracy > 100 ? `Weak GPS fix (±${Math.round(p.coords.accuracy)} m) — adjust the pin if needed` : 'Got it', undefined, 2500);
      mapRef.current?.flyTo(p.coords.longitude, p.coords.latitude, 14);
      sheet.value = {
        type: 'spotForm',
        lng: p.coords.longitude,
        lat: p.coords.latitude,
        accuracyM: p.coords.accuracy,
        altitudeM: p.coords.altitude ?? undefined,
        fromGps: true,
      };
    },
    (err) => showToast(err.code === 1 ? 'Location permission denied' : 'Could not get a GPS fix. Long-press the map to drop a pin instead.', undefined, 5000),
    { enableHighAccuracy: true, timeout: 20000, maximumAge: 30000 },
  );
}
