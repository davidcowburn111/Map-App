/** Read-only share links: a snapshot of your map or a trip that anyone with the link can view. */
import { signal } from '@preact/signals';
import { getClient } from './supabase';
import { account, afterSyncHooks } from './account';
import { featureStatesFor, rollups } from '../map/sync';
import { marks, settings, spots, stays, trips } from '../state/store';
import { nightCount } from '../domain/stayRules';
import { todayISO } from '../domain/dates';
import { SITE_URL } from '../config/backend';
import { isNative } from '../platform';
import { overallStats } from '../share/imageStats';
import { STATUS_BY_ID } from '../domain/status';
import { LAYER_LABEL } from '../ui/places';

export interface ShareRow {
  id: string;
  kind: 'map' | 'trip';
  trip_id: string | null;
  title: string;
  updated_at: string;
  revoked: boolean;
}

export interface ShareSnapshot {
  v: 1;
  kind: 'map' | 'trip';
  title: string;
  by: string;
  updatedAt: string;
  /** source → [id, explicit rank, implied rank][] */
  states: Record<string, [string, number, number][]>;
  spots: { lat: number; lng: number; name: string; status: string; kind: string; nights: number }[];
  stats: { label: string; value: string }[];
  trip?: {
    name: string;
    start: string;
    end?: string | null;
    color: string;
    notes: string;
    route: [number, number][];
    plan: { day: number; title?: string; stops: { name: string; lat: number; lng: number }[] }[];
    timeline: { date: string; label: string; detail: string }[];
  };
}

export const myShares = signal<ShareRow[]>([]);

const stat = (n: number, one: string, many: string) => ({ label: n === 1 ? one : many, value: n.toLocaleString() });

export function shareUrl(id: string): string {
  const base = isNative ? SITE_URL : `${location.origin}${import.meta.env.BASE_URL}`;
  return `${base}?share=${id}`;
}

function randomId(len = 18): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
  const bytes = crypto.getRandomValues(new Uint8Array(len));
  return Array.from(bytes, (b) => chars[b % chars.length]).join('');
}

export async function buildSnapshot(kind: 'map' | 'trip', tripId?: string | null): Promise<ShareSnapshot> {
  const by = settings.value.displayName || 'A traveler';
  const today = todayISO();
  const publicSpots = spots.value.filter((s) => !s.secret);
  const nightsBySpot = new Map<string, number>();
  for (const st of stays.value) nightsBySpot.set(st.spotId, (nightsBySpot.get(st.spotId) ?? 0) + nightCount(st, today));
  const spotOut = (list: typeof publicSpots) =>
    list.map((s) => ({ lat: s.lat, lng: s.lng, name: s.name || s.autoLabel, status: s.status, kind: s.kind, nights: nightsBySpot.get(s.id) ?? 0 }));

  if (kind === 'trip' && tripId) {
    const trip = trips.value.find((t) => t.id === tripId);
    if (!trip) throw new Error('Trip not found');
    const tripStays = stays.value.filter((s) => s.tripId === tripId).sort((a, b) => a.arrive.localeCompare(b.arrive));
    const byId = new Map(publicSpots.map((s) => [s.id, s]));
    const tripSpotIds = new Set([...tripStays.map((s) => s.spotId), ...publicSpots.filter((s) => s.tripId === tripId).map((s) => s.id)]);
    const tripMarks = marks.value.filter((m) => m.tripIds.includes(tripId));
    const states: ShareSnapshot['states'] = {};
    for (const m of tripMarks) {
      const src = m.layer === 'country' ? 'countries' : m.layer === 'admin1' ? 'admin1' : m.layer === 'county' ? 'counties' : m.layer === 'city' ? 'cities' : 'parks';
      (states[src] ??= []).push([m.placeId, STATUS_BY_ID[m.status].rank, 0]);
      if (m.layer === 'park') (states['parks-poly'] ??= []).push([m.placeId, STATUS_BY_ID[m.status].rank, 0]);
    }
    const nights = tripStays.reduce((a, s) => a + nightCount(s, today), 0);
    const timeline = [
      ...tripStays.filter((s) => byId.has(s.spotId)).map((s) => ({ date: s.arrive, label: byId.get(s.spotId)!.name || byId.get(s.spotId)!.autoLabel, detail: `${nightCount(s, today)} night(s) camping` })),
      ...tripMarks.flatMap((m) => m.visits.filter((v) => v.tripId === tripId).map((v) => ({ date: v.date, label: m.name, detail: `${LAYER_LABEL[m.layer]} · ${STATUS_BY_ID[m.status].label}` }))),
    ].sort((a, b) => a.date.localeCompare(b.date));
    return {
      v: 1,
      kind,
      title: trip.name,
      by,
      updatedAt: new Date().toISOString(),
      states,
      spots: spotOut(publicSpots.filter((s) => tripSpotIds.has(s.id))),
      stats: [stat(nights, 'night camped', 'nights camped'), stat(tripSpotIds.size, 'camp spot', 'camp spots'), stat(tripMarks.length, 'place', 'places')],
      trip: {
        name: trip.name,
        start: trip.start,
        end: trip.end,
        color: trip.color,
        notes: trip.notes,
        route: tripStays.map((s) => byId.get(s.spotId)).filter((s): s is NonNullable<typeof s> => !!s).map((s) => [s.lng, s.lat]),
        plan: (trip.plan ?? []).map((d, i) => ({ day: i + 1, title: d.title, stops: d.stops.map((s) => ({ name: s.name, lat: s.lat, lng: s.lng })) })),
        timeline,
      },
    };
  }

  const fs = featureStatesFor(rollups.value, settings.value.implied);
  const states: ShareSnapshot['states'] = {};
  for (const [src, m] of Object.entries(fs)) states[src] = [...m.entries()].map(([id, st]) => [id, st.s, st.i]);
  const s = await overallStats();
  return {
    v: 1,
    kind: 'map',
    title: settings.value.displayName ? `${settings.value.displayName}'s travel map` : 'My travel map',
    by,
    updatedAt: new Date().toISOString(),
    states,
    spots: spotOut(publicSpots.filter((x) => x.status === 'stayed')),
    stats: [
      stat(s.countries.been, 'country', 'countries'),
      stat(s.usStates.been, 'US state', 'US states'),
      stat(s.counties.been, 'US county', 'US counties'),
      stat(s.parks.been, 'national park', 'national parks'),
      stat(s.nights, 'night camped', 'nights camped'),
    ],
  };
}

export async function loadMyShares(): Promise<ShareRow[]> {
  if (!account.value) return (myShares.value = []);
  const sb = await getClient();
  const { data, error } = await sb.from('shares').select('id, kind, trip_id, title, updated_at, revoked').order('created_at', { ascending: false });
  if (error) throw new Error(error.message);
  myShares.value = (data ?? []) as ShareRow[];
  return myShares.value;
}

export async function createShare(kind: 'map' | 'trip', tripId?: string | null): Promise<string> {
  if (!account.value) throw new Error('Sign in to create share links.');
  const existing = myShares.value.find((s) => s.kind === kind && (kind === 'map' || s.trip_id === tripId) && !s.revoked);
  const snapshot = await buildSnapshot(kind, tripId);
  const sb = await getClient();
  if (existing) {
    const { error } = await sb.from('shares').update({ snapshot, title: snapshot.title, updated_at: new Date().toISOString() }).eq('id', existing.id);
    if (error) throw new Error(error.message);
    await loadMyShares();
    return existing.id;
  }
  const id = randomId();
  const { error } = await sb.from('shares').insert({ id, kind, trip_id: tripId ?? null, title: snapshot.title, snapshot });
  if (error) throw new Error(error.message);
  await loadMyShares();
  return id;
}

export async function revokeShare(id: string) {
  const sb = await getClient();
  const { error } = await sb.from('shares').delete().eq('id', id);
  if (error) throw new Error(error.message);
  await loadMyShares();
}

/** Keep active share links up to date after you sync changes (at most once a minute). */
let lastRefresh = 0;
afterSyncHooks.push(() => {
  if (Date.now() - lastRefresh < 60_000) return;
  lastRefresh = Date.now();
  void (async () => {
    try {
      const list = myShares.value.length ? myShares.value : await loadMyShares();
      const sb = await getClient();
      for (const s of list.filter((x) => !x.revoked)) {
        if (s.kind === 'trip' && !trips.value.some((t) => t.id === s.trip_id)) continue;
        const snapshot = await buildSnapshot(s.kind, s.trip_id);
        await sb.from('shares').update({ snapshot, title: snapshot.title, updated_at: new Date().toISOString() }).eq('id', s.id);
      }
    } catch {
      /* try again next sync */
    }
  })();
});

export async function fetchShare(id: string): Promise<{ id: string; kind: string; title: string; snapshot: ShareSnapshot; updated_at: string } | null> {
  const sb = await getClient();
  const { data, error } = await sb.rpc('get_share', { share_id: id });
  if (error) throw new Error(error.message);
  return (data as { id: string; kind: string; title: string; snapshot: ShareSnapshot; updated_at: string } | null) ?? null;
}
