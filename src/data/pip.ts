import type { MultiPolygon, Polygon, Position } from 'geojson';

export type BBox = [number, number, number, number];

export function bboxOfGeom(g: Polygon | MultiPolygon): BBox {
  let a = Infinity, b = Infinity, c = -Infinity, d = -Infinity;
  const polys = g.type === 'Polygon' ? [g.coordinates] : g.coordinates;
  for (const poly of polys)
    for (const [x, y] of poly[0]) {
      if (x < a) a = x;
      if (y < b) b = y;
      if (x > c) c = x;
      if (y > d) d = y;
    }
  return [a, b, c, d];
}

function ringContains(ring: Position[], x: number, y: number): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0], yi = ring[i][1], xj = ring[j][0], yj = ring[j][1];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

export function geomContains(g: Polygon | MultiPolygon, x: number, y: number): boolean {
  const polys = g.type === 'Polygon' ? [g.coordinates] : g.coordinates;
  for (const poly of polys) {
    if (!ringContains(poly[0], x, y)) continue;
    let hole = false;
    for (let h = 1; h < poly.length; h++) if (ringContains(poly[h], x, y)) { hole = true; break; }
    if (!hole) return true;
  }
  return false;
}

export interface PolyIndex<P> { items: { bbox: BBox; geom: Polygon | MultiPolygon; props: P }[] }

export function buildPolyIndex<P>(features: { geometry: Polygon | MultiPolygon; properties: P }[]): PolyIndex<P> {
  return { items: features.filter((f) => f.geometry).map((f) => ({ bbox: bboxOfGeom(f.geometry), geom: f.geometry, props: f.properties })) };
}

export function findContaining<P>(idx: PolyIndex<P>, x: number, y: number, filter?: (p: P) => boolean): P | null {
  for (const it of idx.items) {
    const b = it.bbox;
    if (x < b[0] || x > b[2] || y < b[1] || y > b[3]) continue;
    if (filter && !filter(it.props)) continue;
    if (geomContains(it.geom, x, y)) return it.props;
  }
  return null;
}
