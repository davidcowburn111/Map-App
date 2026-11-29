import type { ExpressionSpecification, LayerSpecification, StyleSpecification } from 'maplibre-gl';
import { STATUSES } from '../domain/status';

export const COLORS = {
  water: '#c6dbe1',
  land: '#f3efe5',
  border: '#7f7666',
  admin1Border: '#a69d8b',
  countyBorder: '#c2b9a6',
  label: '#3f3a30',
  halo: '#f6f3ec',
  park: '#5f8f4e',
  city: '#5b5446',
  select: '#1d1a14',
};

export const SPOT_COLORS: Record<string, string> = { stayed: '#c4512b', scouted: '#2f6f5e', want: '#3f86c2' };

export const FONT = ['Noto Sans Regular'];
export const BUNDLED_GLYPH_RANGES = new Set(['0-255', '256-511', '8192-8447']);

/** Layer that marks where the online basemap's non-label layers are inserted. */
export const ANCHOR_BASEMAP = 'anchor-basemap';
/** Public-lands overlay goes here (above the basemap, below our fills). */
export const ANCHOR_OVERLAY = 'anchor-overlay';
/** Basemap labels go here (above our fills, below our labels and points). */
export const ANCHOR_LABELS = 'anchor-labels';

/** Cities appear progressively by Natural Earth's min_zoom; one layer pair per zoom band. */
export const CITY_BANDS: [number, number][] = [
  [0, 3],
  [3, 4],
  [4, 5],
  [5, 6],
  [6, 7],
  [7, 8],
  [8, 99],
];
export const cityDotLayers = CITY_BANDS.map((_, i) => `city-dot-${i}`);
export const cityLabelLayers = CITY_BANDS.map((_, i) => `city-label-${i}`);

const fs = (k: string): ExpressionSpecification => ['coalesce', ['feature-state', k], 0];

function statusColor(k: string): ExpressionSpecification {
  const m: unknown[] = ['match', fs(k)];
  for (const s of STATUSES) m.push(s.rank, s.color);
  m.push('rgba(0,0,0,0)');
  return m as ExpressionSpecification;
}

/** Explicit status wins; implied (rolled-up) status is shown lighter. */
export const fillColor: ExpressionSpecification = ['case', ['>', fs('s'), 0], statusColor('s'), statusColor('i')];
const opacityCase = (explicit: number, implied: number): ExpressionSpecification => ['case', ['>', fs('s'), 0], explicit, ['>', fs('i'), 0], implied, 0];
/** Fills fade as you zoom in so roads, trails and public-land colors underneath stay readable. */
export const fillOpacity = (explicit: number, implied: number): ExpressionSpecification => [
  'interpolate',
  ['linear'],
  ['zoom'],
  5,
  opacityCase(explicit, implied),
  9,
  opacityCase(explicit * 0.45, implied * 0.5),
  12,
  opacityCase(explicit * 0.18, implied * 0.2),
];
const selected: ExpressionSpecification = ['boolean', ['feature-state', 'sel'], false];

const emptyFC = { type: 'FeatureCollection' as const, features: [] };

export function buildStyle(glyphsUrl: string): StyleSpecification {
  const geo = (promoteId?: string, extra: Record<string, unknown> = {}) => ({
    type: 'geojson' as const,
    data: emptyFC,
    ...(promoteId ? { promoteId } : {}),
    maxzoom: 10,
    tolerance: 0.45,
    buffer: 32,
    ...extra,
  });

  const layers: LayerSpecification[] = [
    { id: 'water', type: 'background', paint: { 'background-color': COLORS.water } },
    { id: 'land', type: 'fill', source: 'countries', paint: { 'fill-color': COLORS.land, 'fill-antialias': false } },
    { id: 'lakes', type: 'fill', source: 'lakes', paint: { 'fill-color': COLORS.water } },
    { id: ANCHOR_BASEMAP, type: 'background', layout: { visibility: 'none' } },
    { id: ANCHOR_OVERLAY, type: 'background', layout: { visibility: 'none' } },

    // Status fills
    { id: 'country-fill', type: 'fill', source: 'countries', paint: { 'fill-color': fillColor, 'fill-opacity': fillOpacity(0.6, 0.26) } },
    { id: 'admin1-fill', type: 'fill', source: 'admin1', minzoom: 1.5, paint: { 'fill-color': fillColor, 'fill-opacity': fillOpacity(0.62, 0.3) } },
    { id: 'county-fill', type: 'fill', source: 'counties', minzoom: 3.5, paint: { 'fill-color': fillColor, 'fill-opacity': fillOpacity(0.65, 0.3) } },
    {
      id: 'park-fill',
      type: 'fill',
      source: 'parks-poly',
      minzoom: 4.5,
      paint: {
        'fill-color': ['case', ['>', fs('s'), 0], statusColor('s'), COLORS.park],
        'fill-opacity': ['case', ['>', fs('s'), 0], 0.6, 0.18],
      },
    },

    // Borders
    { id: 'county-line', type: 'line', source: 'counties', minzoom: 4.5, paint: { 'line-color': COLORS.countyBorder, 'line-width': ['interpolate', ['linear'], ['zoom'], 5, 0.3, 10, 1] } },
    { id: 'park-line', type: 'line', source: 'parks-poly', minzoom: 4.5, paint: { 'line-color': COLORS.park, 'line-width': 0.8, 'line-opacity': 0.7 } },
    {
      id: 'admin1-line',
      type: 'line',
      source: 'admin1',
      minzoom: 1.5,
      paint: { 'line-color': COLORS.admin1Border, 'line-width': ['interpolate', ['linear'], ['zoom'], 2, 0.3, 6, 0.9, 10, 1.4] },
    },
    { id: 'country-line', type: 'line', source: 'countries', paint: { 'line-color': COLORS.border, 'line-width': ['interpolate', ['linear'], ['zoom'], 1, 0.5, 6, 1.2, 10, 2] } },

    // Selection outline
    { id: 'county-sel', type: 'line', source: 'counties', paint: { 'line-color': COLORS.select, 'line-width': 2.5, 'line-opacity': ['case', selected, 1, 0] } },
    { id: 'admin1-sel', type: 'line', source: 'admin1', paint: { 'line-color': COLORS.select, 'line-width': 2.5, 'line-opacity': ['case', selected, 1, 0] } },
    { id: 'country-sel', type: 'line', source: 'countries', paint: { 'line-color': COLORS.select, 'line-width': 2.5, 'line-opacity': ['case', selected, 1, 0] } },
    { id: 'park-sel', type: 'line', source: 'parks-poly', paint: { 'line-color': COLORS.select, 'line-width': 2.5, 'line-opacity': ['case', selected, 1, 0] } },

    { id: ANCHOR_LABELS, type: 'background', layout: { visibility: 'none' } },

    // Saved offline areas + trip route
    { id: 'areas-line', type: 'line', source: 'areas', paint: { 'line-color': '#2f6f5e', 'line-width': 2, 'line-dasharray': [2, 1.5] } },
    {
      id: 'plan-line',
      type: 'line',
      source: 'plan',
      filter: ['==', ['geometry-type'], 'LineString'],
      layout: { 'line-join': 'round', 'line-cap': 'round' },
      paint: { 'line-color': ['coalesce', ['get', 'color'], '#3a6ea5'], 'line-width': 3, 'line-dasharray': [1.5, 1.2], 'line-opacity': 0.9 },
    },
    {
      id: 'timeline-line',
      type: 'line',
      source: 'timeline',
      filter: ['==', ['geometry-type'], 'LineString'],
      layout: { 'line-join': 'round', 'line-cap': 'round' },
      paint: { 'line-color': '#0f766e', 'line-width': 3, 'line-dasharray': [2, 1], 'line-opacity': 0.9 },
    },
    {
      id: 'route-line',
      type: 'line',
      source: 'route',
      layout: { 'line-join': 'round', 'line-cap': 'round' },
      paint: { 'line-color': ['coalesce', ['get', 'color'], '#2f6f5e'], 'line-width': 3, 'line-opacity': 0.85 },
    },

    // Labels
    {
      id: 'country-label',
      type: 'symbol',
      source: 'country-labels',
      filter: ['<=', ['coalesce', ['get', 'ml'], 3], 4],
      layout: {
        'text-field': ['get', 'n'],
        'text-font': FONT,
        'text-size': ['interpolate', ['linear'], ['zoom'], 1, 10, 4, 13, 7, 16],
        'text-max-width': 7,
        'text-padding': 4,
      },
      paint: { 'text-color': COLORS.label, 'text-halo-color': COLORS.halo, 'text-halo-width': 1.4 },
    },
    {
      id: 'country-label-minor',
      type: 'symbol',
      source: 'country-labels',
      minzoom: 3.5,
      filter: ['>', ['coalesce', ['get', 'ml'], 3], 4],
      layout: { 'text-field': ['get', 'n'], 'text-font': FONT, 'text-size': 11, 'text-max-width': 7 },
      paint: { 'text-color': COLORS.label, 'text-halo-color': COLORS.halo, 'text-halo-width': 1.4 },
    },
    {
      id: 'admin1-label',
      type: 'symbol',
      source: 'admin1-labels',
      minzoom: 3.8,
      layout: {
        'text-field': ['get', 'n'],
        'text-font': FONT,
        'text-size': ['interpolate', ['linear'], ['zoom'], 4, 10, 8, 13],
        'text-transform': 'uppercase',
        'text-letter-spacing': 0.06,
        'text-max-width': 8,
        'text-padding': 3,
      },
      paint: { 'text-color': '#6b6354', 'text-halo-color': COLORS.halo, 'text-halo-width': 1.2 },
    },
  ];

  CITY_BANDS.forEach(([lo, hi], i) => {
    const filter: ExpressionSpecification = ['all', ['>', ['get', 'z'], lo], ['<=', ['get', 'z'], hi]];
    const f0: ExpressionSpecification = i === 0 ? ['<=', ['get', 'z'], hi] : filter;
    layers.push({
      id: `city-dot-${i}`,
      type: 'circle',
      source: 'cities',
      minzoom: lo,
      filter: f0,
      paint: {
        'circle-radius': ['case', ['==', ['get', 'cap'], 2], 4, 2.8],
        'circle-color': ['case', ['>', fs('s'), 0], statusColor('s'), COLORS.city],
        'circle-stroke-color': '#fff',
        'circle-stroke-width': 1,
      },
    });
    layers.push({
      id: `city-label-${i}`,
      type: 'symbol',
      source: 'cities',
      minzoom: Math.max(lo, 2.5),
      filter: f0,
      layout: {
        'text-field': ['get', 'n'],
        'text-font': FONT,
        'text-size': ['case', ['==', ['get', 'cap'], 2], 12.5, 11],
        'text-variable-anchor': ['left', 'right', 'top', 'bottom'],
        'text-radial-offset': 0.55,
        'text-justify': 'auto',
        'text-max-width': 8,
      },
      paint: { 'text-color': COLORS.label, 'text-halo-color': COLORS.halo, 'text-halo-width': 1.2 },
    });
  });

  layers.push(
    // Marked cities stay visible at every zoom
    {
      id: 'marked-city',
      type: 'circle',
      source: 'marked-cities',
      paint: { 'circle-radius': 4.5, 'circle-color': ['get', 'color'], 'circle-stroke-color': '#fff', 'circle-stroke-width': 1.5 },
    },
    {
      id: 'park-dot',
      type: 'circle',
      source: 'parks',
      minzoom: 2.5,
      paint: {
        'circle-radius': ['interpolate', ['linear'], ['zoom'], 3, 4, 8, 6],
        'circle-color': ['case', ['>', fs('s'), 0], statusColor('s'), '#ffffff'],
        'circle-stroke-color': COLORS.park,
        'circle-stroke-width': 2,
      },
    },
    {
      id: 'park-label',
      type: 'symbol',
      source: 'parks',
      minzoom: 5,
      layout: {
        'text-field': ['get', 'n'],
        'text-font': FONT,
        'text-size': 11,
        'text-offset': [0, 1.1],
        'text-anchor': 'top',
        'text-max-width': 8,
        'text-optional': true,
      },
      paint: { 'text-color': '#2f5426', 'text-halo-color': COLORS.halo, 'text-halo-width': 1.4 },
    },
    // Planned stops (numbered)
    {
      id: 'plan-stop',
      type: 'circle',
      source: 'plan',
      filter: ['==', ['geometry-type'], 'Point'],
      paint: { 'circle-radius': 11, 'circle-color': ['coalesce', ['get', 'color'], '#3a6ea5'], 'circle-stroke-color': '#fff', 'circle-stroke-width': 2 },
    },
    {
      id: 'plan-num',
      type: 'symbol',
      source: 'plan',
      filter: ['==', ['geometry-type'], 'Point'],
      layout: { 'text-field': ['get', 'n'], 'text-font': FONT, 'text-size': 11, 'text-allow-overlap': true, 'text-ignore-placement': true },
      paint: { 'text-color': '#ffffff' },
    },
    {
      id: 'timeline-stop',
      type: 'circle',
      source: 'timeline',
      filter: ['==', ['geometry-type'], 'Point'],
      paint: { 'circle-radius': 10, 'circle-color': '#0f766e', 'circle-stroke-color': '#fff', 'circle-stroke-width': 2 },
    },
    {
      id: 'timeline-num',
      type: 'symbol',
      source: 'timeline',
      filter: ['==', ['geometry-type'], 'Point'],
      layout: { 'text-field': ['get', 'n'], 'text-font': FONT, 'text-size': 10, 'text-allow-overlap': true, 'text-ignore-placement': true },
      paint: { 'text-color': '#ffffff' },
    },
    // Camp spots
    {
      id: 'spot-circle',
      type: 'circle',
      source: 'spots',
      paint: {
        'circle-radius': ['interpolate', ['linear'], ['zoom'], 3, 5, 10, 9, 14, 11],
        'circle-color': ['match', ['get', 'st'], 'stayed', SPOT_COLORS.stayed, 'scouted', SPOT_COLORS.scouted, SPOT_COLORS.want],
        'circle-stroke-color': ['case', ['==', ['get', 'here'], 1], '#f4c430', '#ffffff'],
        'circle-stroke-width': ['case', ['==', ['get', 'here'], 1], 3.5, 2],
      },
    },
    {
      id: 'spot-icon',
      type: 'symbol',
      source: 'spots',
      minzoom: 6,
      layout: { 'icon-image': 'tent', 'icon-size': ['interpolate', ['linear'], ['zoom'], 6, 0.6, 10, 0.85, 14, 1], 'icon-allow-overlap': true, 'icon-ignore-placement': true },
    },
    {
      id: 'spot-label',
      type: 'symbol',
      source: 'spots',
      minzoom: 10,
      filter: ['!=', ['get', 'lbl'], ''],
      layout: { 'text-field': ['get', 'lbl'], 'text-font': FONT, 'text-size': 12, 'text-offset': [0, 1.3], 'text-anchor': 'top', 'text-max-width': 9, 'text-optional': true },
      paint: { 'text-color': '#5a2512', 'text-halo-color': '#fff', 'text-halo-width': 1.5 },
    },
  );

  return {
    version: 8,
    glyphs: glyphsUrl,
    sources: {
      countries: geo('id', { attribution: 'Borders: Natural Earth' }),
      admin1: geo('id'),
      counties: geo('id', { attribution: 'Counties: US Census via us-atlas' }),
      lakes: geo(),
      'parks-poly': geo('id'),
      'country-labels': geo(),
      'admin1-labels': geo(),
      cities: geo('id', { maxzoom: 12 }),
      'marked-cities': geo(),
      parks: geo('id'),
      spots: geo(undefined, { maxzoom: 14 }),
      route: geo(),
      plan: geo(),
      timeline: geo(),
      areas: geo(),
    },
    layers,
  };
}

/** A small white tent drawn on a canvas, so spots look like camp spots without a sprite sheet. */
export function tentImage(): { width: number; height: number; data: Uint8ClampedArray } {
  const size = 36;
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d')!;
  g.fillStyle = '#ffffff';
  g.beginPath();
  g.moveTo(size / 2, 7);
  g.lineTo(size - 7, size - 9);
  g.lineTo(7, size - 9);
  g.closePath();
  g.fill();
  g.fillStyle = 'rgba(0,0,0,0.55)';
  g.beginPath();
  g.moveTo(size / 2, 15);
  g.lineTo(size / 2 + 4.5, size - 9);
  g.lineTo(size / 2 - 4.5, size - 9);
  g.closePath();
  g.fill();
  const img = g.getImageData(0, 0, size, size);
  return { width: size, height: size, data: img.data };
}
