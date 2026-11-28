/** Slippy-map tile math for "save this area for offline". */
export type BBox = [west: number, south: number, east: number, north: number];
export interface TileXYZ { z: number; x: number; y: number }

const MAX_LAT = 85.0511287798066;
const clampLat = (lat: number) => Math.max(-MAX_LAT, Math.min(MAX_LAT, lat));

export function lngToTileX(lng: number, z: number): number {
  const n = 2 ** z;
  return Math.min(n - 1, Math.max(0, Math.floor(((lng + 180) / 360) * n)));
}
export function latToTileY(lat: number, z: number): number {
  const n = 2 ** z;
  const r = (clampLat(lat) * Math.PI) / 180;
  const y = Math.floor(((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * n);
  return Math.min(n - 1, Math.max(0, y));
}

/** Split a bbox that crosses the antimeridian (west > east) into two. */
export function splitBBox(b: BBox): BBox[] {
  const [w, s, e, n] = b;
  if (w <= e) return [[Math.max(-180, w), s, Math.min(180, e), n]];
  return [
    [w, s, 180, n],
    [-180, s, e, n],
  ];
}

export interface TileRange { z: number; x0: number; x1: number; y0: number; y1: number }

export function tileRanges(b: BBox, z: number): TileRange[] {
  return splitBBox(b).map(([w, s, e, n]) => ({
    z,
    x0: lngToTileX(w, z),
    x1: lngToTileX(e, z),
    y0: latToTileY(n, z),
    y1: latToTileY(s, z),
  }));
}

export function countTiles(b: BBox, minZ: number, maxZ: number): number {
  let total = 0;
  for (let z = minZ; z <= maxZ; z++)
    for (const r of tileRanges(b, z)) total += (r.x1 - r.x0 + 1) * (r.y1 - r.y0 + 1);
  return total;
}

export function countTilesByZoom(b: BBox, minZ: number, maxZ: number): number[] {
  const out: number[] = [];
  for (let z = minZ; z <= maxZ; z++) out.push(countTiles(b, z, z));
  return out;
}

export function* enumerateTiles(b: BBox, minZ: number, maxZ: number): Generator<TileXYZ> {
  for (let z = minZ; z <= maxZ; z++)
    for (const r of tileRanges(b, z))
      for (let x = r.x0; x <= r.x1; x++) for (let y = r.y0; y <= r.y1; y++) yield { z, x, y };
}

export function fillTemplate(template: string, t: TileXYZ): string {
  return template.replace('{z}', String(t.z)).replace('{x}', String(t.x)).replace('{y}', String(t.y));
}
