import { computeStats } from '../domain/stats';
import { rollups, manifest } from '../map/sync';
import { index, loadCities, loadCounties, loadParks, loadWorld } from '../data/loader';
import { marks, spots, stays, trips } from '../state/store';
import { todayISO, formatRange } from '../domain/dates';
import { nightCount } from '../domain/stayRules';
import type { ImageStat } from './image';

export async function overallStats() {
  await Promise.all([loadWorld(), loadCounties(), loadParks(), loadCities()]);
  const m = manifest.value;
  const stateFips = new Set(Object.keys(m?.fipsToAdmin1 ?? {}));
  return computeStats({
    rollups: rollups.value,
    countries: [...index.countries.values()],
    usStateIds: [...index.admin1.values()].filter((a) => a.c === 'USA').map((a) => a.id),
    admin1Total: m?.totals.admin1 ?? index.admin1.size,
    countyIds50: new Set([...index.counties.values()].filter((c) => stateFips.has(c.s)).map((c) => c.id)),
    parkIds: [...index.parks.keys()],
    stays: stays.value,
    spotLand: new Map(spots.value.map((s) => [s.id, s.landManager])),
    today: todayISO(),
  });
}

const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString()} ${n === 1 ? one : many}`;

export async function imageText(extent: string, tripId?: string): Promise<{ subtitle: string; stats: ImageStat[] }> {
  if (extent === 'trip' && tripId) {
    const trip = trips.value.find((t) => t.id === tripId);
    const tripStays = stays.value.filter((s) => s.tripId === tripId);
    const nights = tripStays.reduce((a, s) => a + nightCount(s, todayISO()), 0);
    const spotIds = new Set(tripStays.map((s) => s.spotId));
    const places = marks.value.filter((m) => m.tripIds.includes(tripId));
    const states = places.filter((m) => m.layer === 'admin1').length;
    const parks = places.filter((m) => m.layer === 'park').length;
    const one = (n: number, a: string, b: string) => ({ label: n === 1 ? a : b, value: String(n) });
    const stats: ImageStat[] = [
      one(nights, 'night camped', 'nights camped'),
      one(spotIds.size, 'camp spot', 'camp spots'),
      ...(states ? [one(states, 'state / province', 'states & provinces')] : []),
      ...(parks ? [one(parks, 'national park', 'national parks')] : []),
      ...(!states && !parks ? [one(places.length, 'place', 'places')] : []),
    ];
    return { subtitle: trip ? formatRange(trip.start, trip.end) : '', stats };
  }
  const s = await overallStats();
  const stat = (n: number, one: string, many: string): ImageStat => ({ label: n === 1 ? one : many, value: n.toLocaleString() });
  const all: ImageStat[] = [
    stat(s.countries.been, 'country', 'countries'),
    stat(s.usStates.been, 'US state', 'US states'),
    stat(s.counties.been, 'US county', 'US counties'),
    stat(s.parks.been, 'national park', 'national parks'),
    stat(s.nights, 'night camped', 'nights camped'),
  ];
  const nonZero = all.filter((x) => x.value !== '0');
  const stats = (nonZero.length >= 2 ? nonZero : all).slice(0, 4);
  const subtitle = [
    s.countries.been ? plural(s.countries.been, 'country', 'countries') : '',
    s.usStates.been ? plural(s.usStates.been, 'state') : '',
    s.nights ? `${plural(s.nights, 'night')} camped` : '',
  ]
    .filter(Boolean)
    .join(' · ');
  return { subtitle: subtitle || 'Where I have been', stats };
}
