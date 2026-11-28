/**
 * Roll-up of marks to parent places: a visited county lightly shades its state and country,
 * a camp spot you stayed at counts as "stayed" for its county/state/country, and so on.
 * Pure — the caller passes lookups — so it is unit tested.
 */
import { rankOf, type Status } from './status';
import { yearOf, type ISODate } from './dates';

export type PlaceLayer = 'country' | 'admin1' | 'county' | 'city' | 'park';

export interface RollupMark { layer: PlaceLayer; placeId: string; status: Status; dates: ISODate[] }
export interface RollupSpot { status: 'stayed' | 'scouted' | 'want'; countryId?: string; admin1Id?: string; countyId?: string; dates: ISODate[] }

export interface Lookups {
  admin1Country(id: string): string | undefined;
  countyAdmin1(id: string): string | undefined;
  cityParents(id: string): { admin1?: string; country?: string };
  parkAdmin1s(id: string): string[];
}

export interface PlaceRollup {
  explicit: number; // rank of the place's own mark (0 none)
  implied: number; // strongest rank coming from children (0 none); 'want' never rolls up
  firstDate: ISODate | null;
  years: Set<number>;
}

export const effectiveRank = (r: PlaceRollup | undefined) => (r ? Math.max(r.explicit, r.implied) : 0);

export function rollup(marks: RollupMark[], spots: RollupSpot[], lk: Lookups): Map<string, PlaceRollup> {
  const out = new Map<string, PlaceRollup>();
  const get = (key: string) => {
    let r = out.get(key);
    if (!r) out.set(key, (r = { explicit: 0, implied: 0, firstDate: null, years: new Set() }));
    return r;
  };
  const addDates = (r: PlaceRollup, dates: ISODate[]) => {
    for (const d of dates) {
      r.years.add(yearOf(d));
      if (!r.firstDate || d < r.firstDate) r.firstDate = d;
    }
  };
  const imply = (key: string, rank: number, dates: ISODate[]) => {
    if (rank < 2) return;
    const r = get(key);
    if (rank > r.implied) r.implied = rank;
    addDates(r, dates);
  };
  const parentsOf = (layer: PlaceLayer, id: string): string[] => {
    switch (layer) {
      case 'country':
        return [];
      case 'admin1': {
        const c = lk.admin1Country(id);
        return c ? [`country:${c}`] : [];
      }
      case 'county': {
        const a = lk.countyAdmin1(id);
        return a ? [`admin1:${a}`, ...parentsOf('admin1', a)] : ['country:USA'];
      }
      case 'city': {
        const p = lk.cityParents(id);
        return [...(p.admin1 ? [`admin1:${p.admin1}`] : []), ...(p.country ? [`country:${p.country}`] : [])];
      }
      case 'park': {
        const a1s = lk.parkAdmin1s(id);
        return [...a1s.map((a) => `admin1:${a}`), ...(a1s.length ? ['country:USA'] : [])];
      }
    }
  };

  for (const m of marks) {
    const key = `${m.layer}:${m.placeId}`;
    const r = get(key);
    const rank = rankOf(m.status);
    r.explicit = Math.max(r.explicit, rank);
    addDates(r, m.dates);
    for (const pk of new Set(parentsOf(m.layer, m.placeId))) imply(pk, rank, m.dates);
  }
  for (const s of spots) {
    const rank = s.status === 'stayed' ? rankOf('stayed') : s.status === 'scouted' ? rankOf('visited') : 0;
    if (!rank) continue;
    const keys = new Set<string>();
    if (s.countyId) keys.add(`county:${s.countyId}`);
    if (s.admin1Id) keys.add(`admin1:${s.admin1Id}`);
    if (s.countryId) keys.add(`country:${s.countryId}`);
    if (s.admin1Id) for (const p of parentsOf('admin1', s.admin1Id)) keys.add(p);
    for (const k of keys) imply(k, rank, s.dates);
  }
  return out;
}
