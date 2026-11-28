import { bearingDeg, compass8, formatDistance, haversineKm, type Units } from '../domain/geo';
import type { Admin1Props, City, CountryProps, CountyProps } from './loader';
import { index, loadCities, loadCounties, loadWorld } from './loader';
import { buildPolyIndex, findContaining, type PolyIndex } from './pip';
import type { SpotGeo } from '../db/types';

export interface PlaceContext {
  country?: CountryProps | null;
  admin1?: Admin1Props | null;
  county?: CountyProps | null;
  city?: City | null;
  distKm?: number;
  bearing?: string;
}

export function shortCounty(name: string): string {
  return name.replace(/ County$/, ' Co.');
}

/** "14 mi NE of Moab · Grand Co., UT" — pure, so it is unit tested. */
export function describePlace(ctx: PlaceContext, units: Units): string {
  const parts: string[] = [];
  if (ctx.city && ctx.distKm != null) {
    if (ctx.distKm < 1.5) parts.push(`In ${ctx.city.n}`);
    else parts.push(`${formatDistance(ctx.distKm, units)} ${ctx.bearing ?? ''} of ${ctx.city.n}`.replace('  ', ' '));
  }
  const isUS = ctx.country?.id === 'USA';
  if (isUS && ctx.admin1) {
    const st = ctx.admin1.p || ctx.admin1.n;
    parts.push(ctx.county ? `${shortCounty(ctx.county.n)}, ${st}` : ctx.admin1.n);
  } else if (ctx.admin1 && ctx.country) {
    parts.push(ctx.admin1.n === ctx.country.n ? ctx.country.n : `${ctx.admin1.n}, ${ctx.country.n}`);
  } else if (ctx.country) {
    parts.push(ctx.country.n);
  }
  return parts.join(' · ') || 'Unnamed spot';
}

let countryIdx: PolyIndex<CountryProps> | null = null;
let admin1Idx: PolyIndex<Admin1Props> | null = null;
let countyIdx: PolyIndex<CountyProps> | null = null;

export function nearestCity(lng: number, lat: number, cities: City[]): { city: City; km: number } | null {
  let best: City | null = null;
  let bestD = Infinity;
  // Cheap equirectangular prefilter, then haversine for the winner.
  const cosLat = Math.cos((lat * Math.PI) / 180);
  for (const c of cities) {
    const dx = (c.lng - lng) * cosLat, dy = c.lat - lat;
    const d = dx * dx + dy * dy;
    if (d < bestD) { bestD = d; best = c; }
  }
  return best ? { city: best, km: haversineKm(best.lat, best.lng, lat, lng) } : null;
}

export async function lookupPlace(lng: number, lat: number): Promise<PlaceContext> {
  await loadWorld();
  countryIdx ??= buildPolyIndex(index.countryPolys);
  admin1Idx ??= buildPolyIndex(index.admin1Polys);
  const country = findContaining(countryIdx, lng, lat);
  let admin1 = findContaining(admin1Idx, lng, lat, country ? (p) => p.c === country.id : undefined) ?? findContaining(admin1Idx, lng, lat);
  let resolvedCountry = country ?? (admin1 ? index.countries.get(admin1.c) ?? null : null);
  let county: CountyProps | null = null;
  if (resolvedCountry?.id === 'USA' || (!resolvedCountry && lng < -60 && lat > 15)) {
    await loadCounties();
    countyIdx ??= buildPolyIndex(index.countyPolys);
    county = findContaining(countyIdx, lng, lat);
  }
  const cities = await loadCities();
  const near = nearestCity(lng, lat, cities);
  // Offshore / gap in simplified borders: fall back to the nearest city's region.
  if (!admin1 && near && near.km < 40) admin1 = index.admin1.get(near.city.a1) ?? null;
  if (!resolvedCountry && near && near.km < 40) resolvedCountry = index.countries.get(near.city.c) ?? null;
  return {
    country: resolvedCountry,
    admin1,
    county,
    city: near?.city ?? null,
    distKm: near?.km,
    bearing: near ? compass8(bearingDeg(near.city.lat, near.city.lng, lat, lng)) : undefined,
  };
}

export async function reverseGeocode(lng: number, lat: number, units: Units): Promise<{ label: string; geo: SpotGeo }> {
  const ctx = await lookupPlace(lng, lat);
  return {
    label: describePlace(ctx, units),
    geo: {
      countryId: ctx.country?.id,
      admin1Id: ctx.admin1?.id,
      countyId: ctx.county?.id,
      cityId: ctx.city?.id,
      cityName: ctx.city?.n,
      distKm: ctx.distKm != null ? Math.round(ctx.distKm * 10) / 10 : undefined,
      bearing: ctx.bearing,
    },
  };
}
