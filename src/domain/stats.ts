import { effectiveRank, type PlaceRollup } from './implied';
import type { ISODate } from './dates';
import { stayNights } from './stayRules';

export interface StatInputs {
  rollups: Map<string, PlaceRollup>;
  /** Denominators and groupings from the bundled data. */
  countries: { id: string; t: 's' | 'd' | 'x'; ct: string }[];
  usStateIds: string[];
  admin1Total: number;
  countyIds50: Set<string>;
  parkIds: string[];
  stays: { spotId: string; arrive: ISODate; depart: ISODate | null }[];
  spotLand: Map<string, string>;
  today: ISODate;
  /** Only count places with a dated visit in this year. */
  year?: number | null;
}

export interface Count { been: number; want: number; total?: number }

export interface Stats {
  countries: Count; // sovereign only
  territories: Count;
  usStates: Count;
  admin1: Count;
  counties: Count;
  parks: Count;
  cities: Count;
  continents: { name: string; been: number; total: number }[];
  nights: number;
  nightsByLand: { land: string; nights: number }[];
  years: number[];
  newByYear: { year: number; countries: number; states: number; counties: number; parks: number; nights: number }[];
}

const BEEN = 2; // passed-through and up

export function computeStats(i: StatInputs): Stats {
  const keyStatus = (key: string) => {
    const r = i.rollups.get(key);
    if (!r) return { been: false, want: false };
    const inYear = i.year == null || r.years.has(i.year);
    const rank = effectiveRank(r);
    return { been: rank >= BEEN && inYear, want: i.year == null && r.explicit === 1 && rank < BEEN };
  };
  const count = (keys: string[], total?: number): Count => {
    let been = 0, want = 0;
    for (const k of keys) {
      const s = keyStatus(k);
      if (s.been) been++;
      else if (s.want) want++;
    }
    return { been, want, total };
  };
  const byLayer = (prefix: string) => [...i.rollups.keys()].filter((k) => k.startsWith(prefix));

  const sovereign = i.countries.filter((c) => c.t === 's');
  const territories = i.countries.filter((c) => c.t !== 's');
  const continentsMap = new Map<string, { been: number; total: number }>();
  for (const c of sovereign) {
    if (c.ct.startsWith('Seven seas')) continue;
    const e = continentsMap.get(c.ct) ?? { been: 0, total: 0 };
    e.total++;
    if (keyStatus(`country:${c.id}`).been) e.been++;
    continentsMap.set(c.ct, e);
  }

  // Nights camped
  let nights = 0;
  const byLand = new Map<string, number>();
  const nightsByYear = new Map<number, number>();
  for (const s of i.stays) {
    for (const n of stayNights(s, i.today)) {
      const y = new Date(n * 864e5).getUTCFullYear();
      nightsByYear.set(y, (nightsByYear.get(y) ?? 0) + 1);
      if (i.year != null && y !== i.year) continue;
      nights++;
      const land = i.spotLand.get(s.spotId) ?? 'Unknown';
      byLand.set(land, (byLand.get(land) ?? 0) + 1);
    }
  }

  const years = new Set<number>(nightsByYear.keys());
  for (const r of i.rollups.values()) for (const y of r.years) years.add(y);
  const newByYear = [...years]
    .sort((a, b) => b - a)
    .map((year) => {
      const firstIn = (prefix: string, filter?: (k: string) => boolean) =>
        [...i.rollups.entries()].filter(
          ([k, r]) => k.startsWith(prefix) && (!filter || filter(k)) && effectiveRank(r) >= BEEN && r.firstDate && Number(r.firstDate.slice(0, 4)) === year,
        ).length;
      const usStates = new Set(i.usStateIds.map((id) => `admin1:${id}`));
      return {
        year,
        countries: firstIn('country:'),
        states: firstIn('admin1:', (k) => usStates.has(k)),
        counties: firstIn('county:'),
        parks: firstIn('park:'),
        nights: nightsByYear.get(year) ?? 0,
      };
    });

  return {
    countries: count(sovereign.map((c) => `country:${c.id}`), sovereign.length),
    territories: count(territories.map((c) => `country:${c.id}`), territories.length),
    usStates: count(i.usStateIds.map((id) => `admin1:${id}`), i.usStateIds.length),
    admin1: count(byLayer('admin1:'), i.admin1Total),
    counties: count([...i.countyIds50].map((id) => `county:${id}`), i.countyIds50.size),
    parks: count(i.parkIds.map((id) => `park:${id}`), i.parkIds.length),
    cities: count(byLayer('city:')),
    continents: [...continentsMap.entries()].map(([name, v]) => ({ name, ...v })).sort((a, b) => b.total - a.total),
    nights,
    nightsByLand: [...byLand.entries()].map(([land, n]) => ({ land, nights: n })).sort((a, b) => b.nights - a.nights),
    years: [...years].sort((a, b) => b - a),
    newByYear,
  };
}

export const pct = (c: Count) => (c.total ? Math.round((c.been / c.total) * 1000) / 10 : 0);
