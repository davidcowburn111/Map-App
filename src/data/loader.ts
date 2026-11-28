import { feature } from 'topojson-client';
import type { Topology, GeometryCollection } from 'topojson-specification';
import type { Feature, FeatureCollection, MultiPolygon, Polygon, Point } from 'geojson';

export interface CountryProps { id: string; n: string; sov: string; t: 's' | 'd' | 'x'; ct: string; sr: string; lx: number; ly: number; ml?: number }
export interface Admin1Props { id: string; n: string; c: string; t?: string; p?: string; fips?: string; lx: number; ly: number; ne?: number }
export interface CountyProps { id: string; n: string; s: string }
export interface City { id: string; n: string; c: string; a1: string; lng: number; lat: number; z: number; pop: number; cap: number }
export interface Park { id: string; n: string; st: string[]; lng: number; lat: number; y: number; poly: boolean }
export interface Manifest {
  totals: { countries: number; sovereign: number; admin1: number; usStates: number; counties: number; counties50: number; parks: number; cities: number };
  continents: Record<string, number>;
  admin1ByCountry: Record<string, number>;
  countiesByState: Record<string, number>;
  fipsToAdmin1: Record<string, string>;
  postalToAdmin1: Record<string, string>;
  sources: Record<string, string>;
}

export type PolyFeature<P> = Feature<Polygon | MultiPolygon, P>;
export type PolyFC<P> = FeatureCollection<Polygon | MultiPolygon, P>;

const BASE = import.meta.env.BASE_URL;
export const dataUrl = (file: string) => `${BASE}data/${file}`;

async function getJson<T>(file: string): Promise<T> {
  const res = await fetch(dataUrl(file));
  if (!res.ok) throw new Error(`Failed to load ${file}: ${res.status}`);
  return res.json() as Promise<T>;
}

function decode<P>(topo: Topology, name: string): PolyFC<P> {
  return feature(topo, topo.objects[name] as GeometryCollection) as unknown as PolyFC<P>;
}

const once = <T>(fn: () => Promise<T>) => {
  let p: Promise<T> | null = null;
  return () => (p ??= fn().catch((e) => { p = null; throw e; }));
};

export const loadManifest = once(() => getJson<Manifest>('manifest.json'));

export const loadWorld = once(async () => {
  const topo = await getJson<Topology>('world.topo.json');
  const countries = decode<CountryProps>(topo, 'countries');
  const admin1 = decode<Admin1Props>(topo, 'admin1');
  index.countries = new Map(countries.features.map((f) => [f.properties.id, f.properties]));
  index.admin1 = new Map(admin1.features.map((f) => [f.properties.id, f.properties]));
  index.countryPolys = countries.features;
  index.admin1Polys = admin1.features;
  return { countries, admin1 };
});

export const loadCounties = once(async () => {
  const topo = await getJson<Topology>('counties.topo.json');
  const counties = decode<CountyProps>(topo, 'counties');
  index.counties = new Map(counties.features.map((f) => [f.properties.id, f.properties]));
  index.countyPolys = counties.features;
  return counties;
});

export const loadCities = once(async () => {
  const raw = await getJson<{ fields: string[]; rows: unknown[][] }>('cities.json');
  const cities: City[] = raw.rows.map((r) => ({
    id: r[0] as string, n: r[1] as string, c: r[2] as string, a1: r[3] as string,
    lng: r[4] as number, lat: r[5] as number, z: r[6] as number, pop: r[7] as number, cap: r[8] as number,
  }));
  index.cities = new Map(cities.map((c) => [c.id, c]));
  index.cityList = cities;
  return cities;
});

export const loadParks = once(async () => {
  const [parks, topo] = await Promise.all([getJson<Park[]>('parks.json'), getJson<Topology>('parks.topo.json')]);
  index.parks = new Map(parks.map((p) => [p.id, p]));
  return { parks, polys: decode<{ id: string }>(topo, 'parks') };
});

export const loadLakes = once(async () => {
  const topo = await getJson<Topology>('lakes.topo.json');
  return decode<Record<string, never>>(topo, 'lakes');
});

/** In-memory lookups, filled as layers load. */
export const index = {
  countries: new Map<string, CountryProps>(),
  admin1: new Map<string, Admin1Props>(),
  counties: new Map<string, CountyProps>(),
  cities: new Map<string, City>(),
  parks: new Map<string, Park>(),
  countryPolys: [] as PolyFeature<CountryProps>[],
  admin1Polys: [] as PolyFeature<Admin1Props>[],
  countyPolys: [] as PolyFeature<CountyProps>[],
  cityList: [] as City[],
};

export function citiesGeoJSON(cities: City[]): FeatureCollection<Point, { id: string; n: string; z: number; cap: number; pop: number }> {
  return {
    type: 'FeatureCollection',
    features: cities.map((c) => ({
      type: 'Feature',
      properties: { id: c.id, n: c.n, z: c.z, cap: c.cap, pop: c.pop },
      geometry: { type: 'Point', coordinates: [c.lng, c.lat] },
    })),
  };
}

export function parksGeoJSON(parks: Park[]): FeatureCollection<Point, { id: string; n: string }> {
  return {
    type: 'FeatureCollection',
    features: parks.map((p) => ({ type: 'Feature', properties: { id: p.id, n: p.n }, geometry: { type: 'Point', coordinates: [p.lng, p.lat] } })),
  };
}

export function labelPoints<P extends { id: string; n: string; lx: number; ly: number }>(
  fc: PolyFC<P>,
  extra?: (p: P) => Record<string, unknown>,
): FeatureCollection<Point> {
  return {
    type: 'FeatureCollection',
    features: fc.features
      .filter((f) => f.properties.lx != null && f.properties.ly != null)
      .map((f) => ({
        type: 'Feature',
        properties: { id: f.properties.id, n: f.properties.n, ...(extra ? extra(f.properties) : {}) },
        geometry: { type: 'Point', coordinates: [f.properties.lx, f.properties.ly] },
      })),
  };
}

/** Load everything except counties (they are big and US-only). */
export async function loadCore() {
  const [world, manifest] = await Promise.all([loadWorld(), loadManifest()]);
  return { ...world, manifest };
}
