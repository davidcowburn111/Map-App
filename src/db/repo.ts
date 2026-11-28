import { db, loadSettings, uid } from './db';
import type { LayerId, Mark, Spot, Stay, Trip, Visit } from './types';
import type { Status } from '../domain/status';
import { addDays, dayNum, todayISO, type ISODate } from '../domain/dates';

export const markKey = (layer: LayerId, id: string) => `${layer}:${id}`;

const now = () => Date.now();
const tripIdsOf = (visits: Visit[]) => [...new Set(visits.map((v) => v.tripId).filter(Boolean) as string[])];

// ---------------- trips helper ----------------
function covers(t: Trip, date: ISODate) {
  return dayNum(t.start) <= dayNum(date) && (!t.end || dayNum(date) <= dayNum(t.end));
}

/** The trip a dated item should belong to: the active trip if it covers the date, else any trip that does. */
export async function tripForDate(date: ISODate): Promise<string | undefined> {
  const [settings, trips] = await Promise.all([loadSettings(), db.trips.toArray()]);
  const active = trips.find((t) => t.id === settings.activeTripId);
  if (active && covers(active, date)) return active.id;
  return trips.filter((t) => covers(t, date)).sort((a, b) => dayNum(b.start) - dayNum(a.start))[0]?.id;
}

// ---------------- marks ----------------
export async function setMarkStatus(layer: LayerId, placeId: string, name: string, status: Status | null): Promise<Mark | null> {
  const key = markKey(layer, placeId);
  if (!status) {
    await db.marks.delete(key);
    return null;
  }
  const existing = await db.marks.get(key);
  const t = now();
  const mark: Mark = existing
    ? { ...existing, status, name: name || existing.name, updatedAt: t }
    : { key, layer, placeId, name, status, visits: [], tripIds: [], notes: '', createdAt: t, updatedAt: t };
  await db.marks.put(mark);
  return mark;
}

/** Restore a mark exactly as it was (used by undo). */
export async function restoreMark(key: string, prev: Mark | null | undefined) {
  if (prev) await db.marks.put(prev);
  else await db.marks.delete(key);
}

export async function addVisit(key: string, date: ISODate, note?: string) {
  const m = await db.marks.get(key);
  if (!m) return;
  const tripId = await tripForDate(date);
  const visits = [...m.visits, { date, ...(tripId ? { tripId } : {}), ...(note ? { note } : {}) }].sort((a, b) => a.date.localeCompare(b.date));
  await db.marks.put({ ...m, visits, tripIds: tripIdsOf(visits), updatedAt: now() });
}

export async function removeVisit(key: string, index: number) {
  const m = await db.marks.get(key);
  if (!m) return;
  const visits = m.visits.filter((_, i) => i !== index);
  await db.marks.put({ ...m, visits, tripIds: tripIdsOf(visits), updatedAt: now() });
}

export async function setMarkNotes(key: string, notes: string) {
  const m = await db.marks.get(key);
  if (m) await db.marks.put({ ...m, notes, updatedAt: now() });
}

// ---------------- spots ----------------
export type NewSpot = Omit<Spot, 'id' | 'createdAt' | 'updatedAt' | 'photoIds'> & { photoIds?: string[] };

export async function createSpot(data: NewSpot): Promise<Spot> {
  const t = now();
  const tripId = data.tripId ?? (await tripForDate(todayISO()));
  const spot: Spot = { ...data, id: uid(), photoIds: data.photoIds ?? [], ...(tripId ? { tripId } : {}), createdAt: t, updatedAt: t };
  await db.spots.add(spot);
  return spot;
}

export async function updateSpot(id: string, patch: Partial<Spot>) {
  const s = await db.spots.get(id);
  if (s) await db.spots.put({ ...s, ...patch, id, updatedAt: now() });
}

export async function deleteSpot(id: string) {
  await db.transaction('rw', db.spots, db.stays, db.photos, async () => {
    await db.stays.where('spotId').equals(id).delete();
    await db.photos.where('spotId').equals(id).delete();
    await db.spots.delete(id);
  });
}

// ---------------- stays ----------------
export async function ongoingStays(): Promise<Stay[]> {
  return (await db.stays.toArray()).filter((s) => !s.depart);
}

/** Check in tonight. Any other ongoing stay is closed (you can only be in one place). */
export async function checkIn(spotId: string, arrive: ISODate = todayISO()): Promise<Stay> {
  const t = now();
  for (const s of await ongoingStays()) {
    if (s.spotId === spotId) return s;
    await db.stays.put({ ...s, depart: dayNum(arrive) > dayNum(s.arrive) ? arrive : s.arrive, updatedAt: t });
  }
  const tripId = await tripForDate(arrive);
  const stay: Stay = { id: uid(), spotId, arrive, depart: null, ...(tripId ? { tripId } : {}), createdAt: t, updatedAt: t };
  await db.stays.add(stay);
  const spot = await db.spots.get(spotId);
  if (spot && spot.status !== 'stayed') await updateSpot(spotId, { status: 'stayed' });
  return stay;
}

export async function checkOut(stayId: string, depart: ISODate = todayISO()) {
  const s = await db.stays.get(stayId);
  if (!s) return;
  // Leaving the same day you arrived still counts that night once you have stayed it; leaving on
  // the arrival date means you never stayed — keep it as a one-night stay to avoid losing data.
  const d = dayNum(depart) <= dayNum(s.arrive) ? addDays(s.arrive, 1) : depart;
  await db.stays.put({ ...s, depart: d, updatedAt: now() });
}

export async function addStay(spotId: string, arrive: ISODate, depart: ISODate | null): Promise<Stay> {
  const t = now();
  const tripId = await tripForDate(arrive);
  const stay: Stay = { id: uid(), spotId, arrive, depart, ...(tripId ? { tripId } : {}), createdAt: t, updatedAt: t };
  await db.stays.add(stay);
  const spot = await db.spots.get(spotId);
  if (spot && spot.status !== 'stayed') await updateSpot(spotId, { status: 'stayed' });
  return stay;
}

export async function updateStay(id: string, patch: Partial<Stay>) {
  const s = await db.stays.get(id);
  if (!s) return;
  const next = { ...s, ...patch, id, updatedAt: now() };
  if (patch.arrive && patch.tripId === undefined) {
    const tripId = await tripForDate(patch.arrive);
    if (tripId) next.tripId = tripId;
  }
  await db.stays.put(next);
}

export const deleteStay = (id: string) => db.stays.delete(id);

// ---------------- trips ----------------
export const TRIP_COLORS = ['#2f6f5e', '#b5523b', '#3a6ea5', '#8a5a9e', '#c28a2c', '#4a7d2b', '#a33d6b', '#466b78'];

export async function saveTrip(data: Partial<Trip> & { name: string; start: ISODate }): Promise<Trip> {
  const t = now();
  const existing = data.id ? await db.trips.get(data.id) : undefined;
  const count = await db.trips.count();
  const trip: Trip = {
    color: TRIP_COLORS[count % TRIP_COLORS.length],
    notes: '',
    end: null,
    ...existing,
    ...data,
    id: existing?.id ?? data.id ?? uid(),
    createdAt: existing?.createdAt ?? t,
    updatedAt: t,
  };
  await db.trips.put(trip);
  await linkTrip(trip);
  return trip;
}

/** Attach undated-trip items (visits, stays, spots) that fall inside the trip's dates. */
export async function linkTrip(trip: Trip) {
  await db.transaction('rw', db.marks, db.stays, db.spots, async () => {
    const marks = await db.marks.toArray();
    for (const m of marks) {
      let changed = false;
      const visits = m.visits.map((v) => {
        if (!v.tripId && covers(trip, v.date)) {
          changed = true;
          return { ...v, tripId: trip.id };
        }
        return v;
      });
      if (changed) await db.marks.put({ ...m, visits, tripIds: tripIdsOf(visits) });
    }
    for (const s of await db.stays.toArray()) if (!s.tripId && covers(trip, s.arrive)) await db.stays.put({ ...s, tripId: trip.id });
    for (const s of await db.spots.toArray())
      if (!s.tripId && covers(trip, todayISO(new Date(s.createdAt)))) await db.spots.put({ ...s, tripId: trip.id });
  });
}

export async function deleteTrip(id: string) {
  await db.transaction('rw', [db.trips, db.marks, db.stays, db.spots, db.kv], async () => {
    for (const m of await db.marks.where('tripIds').equals(id).toArray()) {
      const visits = m.visits.map(({ tripId, ...v }) => (tripId === id ? v : { ...v, tripId }));
      await db.marks.put({ ...m, visits, tripIds: tripIdsOf(visits) });
    }
    for (const s of await db.stays.where('tripId').equals(id).toArray()) {
      const { tripId: _drop, ...rest } = s;
      await db.stays.put(rest as Stay);
    }
    for (const s of await db.spots.toArray())
      if (s.tripId === id) {
        const { tripId: _drop, ...rest } = s;
        await db.spots.put(rest as Spot);
      }
    await db.trips.delete(id);
    const row = await db.kv.get('settings');
    const v = (row?.value ?? {}) as { activeTripId?: string | null };
    if (v.activeTripId === id) await db.kv.put({ key: 'settings', value: { ...v, activeTripId: null } });
  });
}
