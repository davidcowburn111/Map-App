/**
 * Normalized cache keys for map tiles, shared by the service worker and the area downloader.
 * OpenFreeMap tile URLs contain a dated release segment (…/planet/20251105_001001_pt/14/1/2.pbf)
 * that changes when they publish new data; we store tiles under …/planet/_/14/1/2.pbf so saved
 * areas keep working after an OpenFreeMap update.
 */
const OFM_TILE = /^https:\/\/tiles\.openfreemap\.org\/planet\/[^/]+\/(\d+)\/(\d+)\/(\d+)\.pbf/;

export function normalizeTileUrl(url: string): string {
  const m = OFM_TILE.exec(url);
  if (m) return `https://tiles.openfreemap.org/planet/_/${m[1]}/${m[2]}/${m[3]}.pbf`;
  return url;
}

export const TILE_HOSTS = [
  'tiles.openfreemap.org',
  'gis.blm.gov',
  'basemap.nationalmap.gov',
  'server.arcgisonline.com',
  'apps.fs.usda.gov',
];

/** Is this a map tile request (as opposed to TileJSON, sprites or fonts)? */
export function isTileRequest(url: URL): boolean {
  if (!TILE_HOSTS.includes(url.hostname)) return false;
  if (url.hostname === 'tiles.openfreemap.org') return /\/planet\/[^/]+\/\d+\/\d+\/\d+\.pbf$/.test(url.pathname) || url.pathname.startsWith('/natural_earth/');
  return /\/tile\/\d+\/\d+\/\d+/.test(url.pathname);
}

export const isVectorTile = (url: URL) => url.pathname.endsWith('.pbf') && !url.pathname.includes('/fonts/');

export const AREA_CACHE_PREFIX = 'area:';
export const RUNTIME_TILE_CACHE = 'tiles-runtime';
export const OFM_ASSETS_CACHE = 'ofm-assets';
