import { index, loadCities, loadCounties, loadParks, loadWorld } from './loader';
import type { LayerId, Spot } from '../db/types';

export interface SearchHit {
  kind: LayerId | 'spot';
  id: string;
  name: string;
  detail: string;
  lng: number;
  lat: number;
  zoom: number;
  score: number;
}

interface Entry { kind: SearchHit['kind']; id: string; name: string; fold: string; detail: string; lng: number; lat: number; zoom: number; weight: number }

export const fold = (s: string) =>
  s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();

let entries: Entry[] | null = null;
let building: Promise<Entry[]> | null = null;

function centroidOf(f: { geometry: { type: string; coordinates: unknown } }): [number, number] {
  // Mean of outer-ring vertices of the largest polygon — good enough for "fly to".
  const g = f.geometry as { type: 'Polygon' | 'MultiPolygon'; coordinates: number[][][] | number[][][][] };
  const polys = (g.type === 'Polygon' ? [g.coordinates] : g.coordinates) as number[][][][];
  let best = polys[0];
  for (const p of polys) if (p[0].length > best[0].length) best = p;
  let x = 0, y = 0;
  for (const [px, py] of best[0]) { x += px; y += py; }
  return [x / best[0].length, y / best[0].length];
}

async function build(): Promise<Entry[]> {
  await Promise.all([loadWorld(), loadCities(), loadParks(), loadCounties()]);
  const out: Entry[] = [];
  for (const c of index.countries.values())
    out.push({ kind: 'country', id: c.id, name: c.n, fold: fold(c.n), detail: c.ct, lng: c.lx, lat: c.ly, zoom: 4, weight: 5 });
  for (const a of index.admin1.values()) {
    const cn = index.countries.get(a.c)?.n ?? a.c;
    out.push({ kind: 'admin1', id: a.id, name: a.n, fold: fold(a.n), detail: `${a.t ?? 'Region'} · ${cn}`, lng: a.lx, lat: a.ly, zoom: 5.5, weight: 4 });
  }
  const fipsToPostal: Record<string, string> = {};
  for (const a of index.admin1.values()) if (a.c === 'USA' && a.fips && a.p) fipsToPostal[a.fips] = a.p;
  for (const f of index.countyPolys) {
    if (!f.geometry) continue;
    const [lng, lat] = centroidOf(f);
    const p = f.properties;
    out.push({ kind: 'county', id: p.id, name: p.n, fold: fold(p.n), detail: `County · ${fipsToPostal[p.s] ?? 'US'}`, lng, lat, zoom: 8, weight: 2 });
  }
  for (const c of index.cityList) {
    const a1 = index.admin1.get(c.a1)?.n;
    const cn = index.countries.get(c.c)?.n ?? '';
    out.push({ kind: 'city', id: c.id, name: c.n, fold: fold(c.n), detail: [a1, cn].filter(Boolean).join(', '), lng: c.lng, lat: c.lat, zoom: 10, weight: 3 + Math.log10(Math.max(10, c.pop)) / 3 });
  }
  for (const p of index.parks.values())
    out.push({ kind: 'park', id: p.id, name: `${p.n} National Park`, fold: fold(`${p.n} national park`), detail: p.st.join(', '), lng: p.lng, lat: p.lat, zoom: 8, weight: 4.5 });
  return out;
}

export function warmSearch() {
  if (!entries && !building)
    building = build()
      .then((e) => (entries = e))
      .catch((err) => {
        building = null;
        throw err;
      });
  return building!;
}

export async function search(q: string, spots: Spot[], limit = 30): Promise<SearchHit[]> {
  const fq = fold(q);
  if (!fq) return [];
  const all = entries ?? (await warmSearch());
  const hits: SearchHit[] = [];
  const consider = (e: Entry) => {
    let score = 0;
    if (e.fold === fq) score = 100;
    else if (e.fold.startsWith(fq)) score = 60;
    else if (e.fold.includes(' ' + fq)) score = 40;
    else if (fq.length >= 3 && e.fold.includes(fq)) score = 15;
    if (!score) return;
    hits.push({ kind: e.kind, id: e.id, name: e.name, detail: e.detail, lng: e.lng, lat: e.lat, zoom: e.zoom, score: score + e.weight });
  };
  for (const e of all) consider(e);
  for (const s of spots) {
    const name = s.name || s.autoLabel;
    const fname = fold(name);
    const text = fold(`${s.name ?? ''} ${s.autoLabel} ${s.tags.join(' ')} ${s.notes}`);
    // Your own spots win when their name starts with the search; otherwise places rank first.
    const score = fname.startsWith(fq) ? 90 : fname.includes(' ' + fq) ? 45 : text.includes(fq) ? 20 : 0;
    if (score) hits.push({ kind: 'spot', id: s.id, name, detail: s.name ? s.autoLabel : 'Camp spot', lng: s.lng, lat: s.lat, zoom: 13, score });
  }
  hits.sort((a, b) => b.score - a.score);
  return hits.slice(0, limit);
}
