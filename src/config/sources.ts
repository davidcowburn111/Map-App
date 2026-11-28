/**
 * Online map sources. Each URL is a single constant so it is easy to fix if a service moves.
 * None of these are reachable from the build machine; check them on the phone with
 * More → Diagnostics → "Check map sources".
 */
export type BasemapId = 'offline' | 'streets' | 'topo' | 'satellite' | 'usimagery';
export type OverlayId = 'none' | 'blm';

export interface RasterSourceDef {
  id: string;
  label: string;
  kind: 'raster';
  tiles: string; // template with {z}/{x}/{y}
  tileSize: number;
  minzoom: number;
  maxzoom: number;
  bounds?: [number, number, number, number];
  attribution: string;
  /** May tiles be bulk-downloaded for offline use? */
  saveable: boolean;
  /** Concurrent requests for area downloads. */
  concurrency: number;
  /** Rough average tile size for estimates. */
  avgTileKB: number;
  maxSaveZoom: number;
}

const US_BOUNDS: [number, number, number, number] = [-179.9, 17.5, -64.5, 71.6];

export const BLM_SMA_URL =
  'https://gis.blm.gov/arcgis/rest/services/lands/BLM_Natl_SMA_Cached_without_PriUnk/MapServer/tile/{z}/{y}/{x}';
export const USGS_TOPO_URL = 'https://basemap.nationalmap.gov/arcgis/rest/services/USGSTopo/MapServer/tile/{z}/{y}/{x}';
export const USGS_IMAGERY_URL = 'https://basemap.nationalmap.gov/arcgis/rest/services/USGSImageryOnly/MapServer/tile/{z}/{y}/{x}';
export const ESRI_IMAGERY_URL = 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}';

export const OFM_TILEJSON_URL = 'https://tiles.openfreemap.org/planet';
export const OFM_FONTS_URL = 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf';
export const OFM_SPRITE_URL = 'https://tiles.openfreemap.org/sprites/ofm_f384/ofm';

export const RASTER_SOURCES: Record<string, RasterSourceDef> = {
  'blm-sma': {
    id: 'blm-sma',
    label: 'Public lands (BLM surface management)',
    kind: 'raster',
    tiles: BLM_SMA_URL,
    tileSize: 256,
    minzoom: 0,
    maxzoom: 16,
    bounds: US_BOUNDS,
    attribution: 'Public lands: U.S. Bureau of Land Management',
    saveable: true,
    concurrency: 2,
    avgTileKB: 12,
    maxSaveZoom: 14,
  },
  'usgs-topo': {
    id: 'usgs-topo',
    label: 'Topo (USGS)',
    kind: 'raster',
    tiles: USGS_TOPO_URL,
    tileSize: 256,
    minzoom: 0,
    maxzoom: 16,
    bounds: US_BOUNDS,
    attribution: 'Topo: USGS The National Map',
    saveable: true,
    concurrency: 3,
    avgTileKB: 30,
    maxSaveZoom: 15,
  },
  'usgs-imagery': {
    id: 'usgs-imagery',
    label: 'Satellite, US (USGS)',
    kind: 'raster',
    tiles: USGS_IMAGERY_URL,
    tileSize: 256,
    minzoom: 0,
    maxzoom: 16,
    bounds: US_BOUNDS,
    attribution: 'Imagery: USGS The National Map',
    saveable: true,
    concurrency: 3,
    avgTileKB: 25,
    maxSaveZoom: 15,
  },
  'esri-imagery': {
    id: 'esri-imagery',
    label: 'Satellite, world (Esri)',
    kind: 'raster',
    tiles: ESRI_IMAGERY_URL,
    tileSize: 256,
    minzoom: 0,
    maxzoom: 19,
    attribution: 'Imagery: Esri, Maxar, Earthstar Geographics',
    saveable: false,
    concurrency: 0,
    avgTileKB: 25,
    maxSaveZoom: 0,
  },
};

export const OFM_SAVE = { concurrency: 4, avgTileKB: 30, maxSaveZoom: 14, maxzoom: 14 };

export const BASEMAPS: { id: BasemapId; label: string; note: string }[] = [
  { id: 'offline', label: 'Offline', note: 'Built-in borders and labels. Always works.' },
  { id: 'streets', label: 'Streets', note: 'OpenFreeMap roads and trails. Saveable.' },
  { id: 'topo', label: 'Topo (US)', note: 'USGS topographic map. Saveable.' },
  { id: 'usimagery', label: 'Satellite (US)', note: 'USGS imagery. Saveable.' },
  { id: 'satellite', label: 'Satellite (world)', note: 'Esri imagery. Online only.' },
];

export const BASEMAP_RASTER: Partial<Record<BasemapId, string>> = {
  topo: 'usgs-topo',
  usimagery: 'usgs-imagery',
  satellite: 'esri-imagery',
};

/** Max tiles per saved area (keeps downloads polite and storage sane). */
export const MAX_TILES_PER_AREA = 3000;

/** Approximate BLM SMA legend colors. */
export const SMA_LEGEND: { label: string; color: string }[] = [
  { label: 'BLM', color: '#FEE6A2' },
  { label: 'Forest Service', color: '#CCEBC5' },
  { label: 'National Park Service', color: '#CAB4D5' },
  { label: 'Fish & Wildlife', color: '#7FCCA7' },
  { label: 'Reclamation', color: '#FFFFB3' },
  { label: 'Tribal (BIA)', color: '#FDB46C' },
  { label: 'Military (DOD)', color: '#FBB4CE' },
  { label: 'State', color: '#A6CEE3' },
];
