/** Keeps the map in sync with the database: fill colors, spots, routes, saved areas, layers. */
import { computed, effect, signal } from '@preact/signals';
import type { FeatureCollection } from 'geojson';
import { areas, marks, settings, spots, stays, trips } from '../state/store';
import { dataVersion, mapRef, planTripId, routeTripId, showAreas, timelineOnMap, timelinePeriod } from '../state/ui';
import { currentTimeline } from '../ui/timelineData';
import { timelineRoute } from '../domain/timeline';
import { entries, mediaIndex } from '../state/store';
import { rollup, type Lookups, type PlaceRollup, type RollupMark, type RollupSpot } from '../domain/implied';
import { index, loadManifest, type Manifest } from '../data/loader';
import { STATUS_BY_ID } from '../domain/status';
import { todayISO } from '../domain/dates';
import type { FeatureStates } from './controller';

export const manifest = signal<Manifest | null>(null);
void loadManifest().then((m) => (manifest.value = m));

export function makeLookups(m: Manifest | null): Lookups {
  return {
    admin1Country: (id) => index.admin1.get(id)?.c ?? id.split(/[-~+]/)[0],
    countyAdmin1: (id) => m?.fipsToAdmin1[id.slice(0, 2)],
    cityParents: (id) => {
      const c = index.cities.get(id);
      return c ? { admin1: c.a1, country: c.c } : {};
    },
    parkAdmin1s: (id) => (index.parks.get(id)?.st ?? []).map((p) => m?.postalToAdmin1[p]).filter((x): x is string => !!x),
  };
}

/** Place roll-ups (explicit + implied status per place), recomputed when data changes. */
export const rollups = computed<Map<string, PlaceRollup>>(() => {
  void dataVersion.value; // re-run once cities/parks load so their parents resolve
  const ms: RollupMark[] = marks.value.map((m) => ({ layer: m.layer, placeId: m.placeId, status: m.status, dates: m.visits.flatMap((v) => (v.end ? [v.date, v.end] : [v.date])) }));
  const stayDates = new Map<string, string[]>();
  for (const s of stays.value) {
    const arr = stayDates.get(s.spotId) ?? [];
    arr.push(s.arrive);
    stayDates.set(s.spotId, arr);
  }
  const ss: RollupSpot[] = spots.value.map((s) => ({
    status: s.status,
    countryId: s.geo.countryId,
    admin1Id: s.geo.admin1Id,
    countyId: s.geo.countyId,
    dates: stayDates.get(s.id) ?? [todayISO(new Date(s.createdAt))],
  }));
  return rollup(ms, ss, makeLookups(manifest.value));
});

/** Map feature-states (fill colors) for every source, from place roll-ups. */
export function featureStatesFor(r: Map<string, PlaceRollup>, implied: boolean): Record<string, FeatureStates> {
  const by: Record<string, FeatureStates> = { countries: new Map(), admin1: new Map(), counties: new Map(), cities: new Map(), parks: new Map(), 'parks-poly': new Map() };
  const src: Record<string, string[]> = { country: ['countries'], admin1: ['admin1'], county: ['counties'], city: ['cities'], park: ['parks', 'parks-poly'] };
  for (const [key, v] of r) {
    const i = key.indexOf(':');
    const layer = key.slice(0, i);
    const id = key.slice(i + 1);
    const st = { s: v.explicit, i: implied ? v.implied : 0 };
    if (!st.s && !st.i) continue;
    for (const s of src[layer] ?? []) by[s].set(id, st);
  }
  return by;
}

export function startMapSync() {
  // Fill colors
  effect(() => {
    const ctl = mapRef.current;
    const r = rollups.value;
    const implied = settings.value.implied;
    if (!ctl) return;
    for (const [s, states] of Object.entries(featureStatesFor(r, implied))) ctl.setStates(s, states);
  });

  // Marked cities (visible at every zoom)
  effect(() => {
    const ctl = mapRef.current;
    void dataVersion.value;
    if (!ctl) return;
    const fc: FeatureCollection = { type: 'FeatureCollection', features: [] };
    for (const m of marks.value) {
      if (m.layer !== 'city') continue;
      const c = index.cities.get(m.placeId);
      if (!c) continue;
      fc.features.push({ type: 'Feature', properties: { id: c.id, n: c.n, color: STATUS_BY_ID[m.status].color }, geometry: { type: 'Point', coordinates: [c.lng, c.lat] } });
    }
    ctl.setGeoJSON('marked-cities', fc);
  });

  // Camp spots
  effect(() => {
    const ctl = mapRef.current;
    if (!ctl) return;
    const here = new Set(stays.value.filter((s) => !s.depart).map((s) => s.spotId));
    ctl.setGeoJSON('spots', {
      type: 'FeatureCollection',
      features: spots.value.map((s) => ({
        type: 'Feature',
        properties: { id: s.id, st: s.status, k: s.kind, lbl: s.name ?? '', here: here.has(s.id) ? 1 : 0 },
        geometry: { type: 'Point', coordinates: [s.lng, s.lat] },
      })),
    });
  });

  // Trip route: stays in date order
  effect(() => {
    const ctl = mapRef.current;
    if (!ctl) return;
    const id = routeTripId.value;
    const trip = trips.value.find((t) => t.id === id);
    const fc: FeatureCollection = { type: 'FeatureCollection', features: [] };
    if (trip) {
      const byId = new Map(spots.value.map((s) => [s.id, s]));
      const coords = stays.value
        .filter((s) => s.tripId === trip.id)
        .sort((a, b) => a.arrive.localeCompare(b.arrive))
        .map((s) => byId.get(s.spotId))
        .filter((s): s is NonNullable<typeof s> => !!s)
        .map((s) => [s.lng, s.lat]);
      if (coords.length >= 2) fc.features.push({ type: 'Feature', properties: { color: trip.color }, geometry: { type: 'LineString', coordinates: coords } });
    }
    ctl.setGeoJSON('route', fc);
  });

  // Trip plan: dashed line through planned stops, numbered per trip
  effect(() => {
    const ctl = mapRef.current;
    if (!ctl) return;
    const trip = trips.value.find((t) => t.id === planTripId.value);
    const fc: FeatureCollection = { type: 'FeatureCollection', features: [] };
    if (trip?.plan) {
      const stops = trip.plan.flatMap((d) => d.stops);
      stops.forEach((s, i) => fc.features.push({ type: 'Feature', properties: { n: String(i + 1), name: s.name, color: trip.color }, geometry: { type: 'Point', coordinates: [s.lng, s.lat] } }));
      if (stops.length >= 2) fc.features.push({ type: 'Feature', properties: { color: trip.color }, geometry: { type: 'LineString', coordinates: stops.map((s) => [s.lng, s.lat]) } });
    }
    ctl.setGeoJSON('plan', fc);
  });

  // Timeline route for the chosen period ("where I went")
  effect(() => {
    const ctl = mapRef.current;
    if (!ctl) return;
    void dataVersion.value, marks.value, stays.value, spots.value, entries.value, mediaIndex.value;
    const fc: FeatureCollection = { type: 'FeatureCollection', features: [] };
    if (timelineOnMap.value) {
      const p = timelinePeriod.value;
      const { coords, labels } = timelineRoute(currentTimeline(p.from, p.to).items);
      coords.forEach((c, i) => fc.features.push({ type: 'Feature', properties: { n: String(i + 1), name: labels[i] }, geometry: { type: 'Point', coordinates: c } }));
      if (coords.length >= 2) fc.features.push({ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: coords } });
    }
    ctl.setGeoJSON('timeline', fc);
  });

  // Saved offline area outlines
  effect(() => {
    const ctl = mapRef.current;
    if (!ctl) return;
    const fc: FeatureCollection = { type: 'FeatureCollection', features: [] };
    if (showAreas.value)
      for (const a of areas.value) {
        const [w, s, e, n] = a.bbox;
        fc.features.push({ type: 'Feature', properties: { id: a.id }, geometry: { type: 'Polygon', coordinates: [[[w, s], [e, s], [e, n], [w, n], [w, s]]] } });
      }
    ctl.setGeoJSON('areas', fc);
  });

  // Layers, basemap, overlay
  effect(() => {
    const ctl = mapRef.current;
    const st = settings.value;
    if (!ctl) return;
    ctl.setLayerVisibility(st.layers);
  });
  effect(() => {
    const ctl = mapRef.current;
    const b = settings.value.basemap;
    if (!ctl) return;
    void ctl.setBasemap(b).catch(() => undefined);
  });
  effect(() => {
    const ctl = mapRef.current;
    const { overlay, overlayOpacity } = settings.value;
    if (!ctl) return;
    void ctl.setOverlay(overlay, overlayOpacity);
  });
}
