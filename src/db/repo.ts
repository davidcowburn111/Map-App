import { db, loadSettings, tomb, uid } from './db';
import type { Checklist, ChecklistItem, Entry, Expense, LayerId, Mark, PlanDay, PlanStop, Spot, Stay, Trip, Visit } from './types';
import type { Status } from '../domain/status';
import { addDays, dayNum, todayISO, type ISODate } from '../domain/dates';

export const markKey = (layer: LayerId, id: string) => `${layer}:${id}`;

const now = () => Date.now();
const tripIdsOf = (visits: Visit[]) => [...new Set(visits.map((v) => v.tripId).filter(Boolean) as string[])];
const untomb = (table: string, id: string) => db.tombstones.delete(`${table}:${id}`);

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
    await db.transaction('rw', db.marks, db.tombstones, async () => {
      if (await db.marks.get(key)) await tomb('marks', key);
      await db.marks.delete(key);
    });
    return null;
  }
  const existing = await db.marks.get(key);
  const t = now();
  const mark: Mark = existing
    ? { ...existing, status, name: name || existing.name, updatedAt: t }
    : { key, layer, placeId, name, status, visits: [], tripIds: [], notes: '', createdAt: t, updatedAt: t };
  await db.transaction('rw', db.marks, db.tombstones, async () => {
    await untomb('marks', key);
    await db.marks.put(mark);
  });
  return mark;
}

/** Restore a mark as it was (used by undo). */
export async function restoreMark(key: string, prev: Mark | null | undefined) {
  await db.transaction('rw', db.marks, db.tombstones, async () => {
    if (prev) {
      await untomb('marks', key);
      await db.marks.put({ ...prev, updatedAt: now() });
    } else {
      await tomb('marks', key);
      await db.marks.delete(key);
    }
  });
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
  if (m && m.notes !== notes) await db.marks.put({ ...m, notes, updatedAt: now() });
}

// ---------------- spots ----------------
export type NewSpot = Omit<Spot, 'id' | 'createdAt' | 'updatedAt' | 'photoIds'> & { photoIds?: string[] };

export async function createSpot(data: NewSpot, opts: { linkTrip?: boolean } = {}): Promise<Spot> {
  const t = now();
  const tripId = data.tripId ?? (opts.linkTrip === false ? undefined : await tripForDate(todayISO()));
  const spot: Spot = { ...data, id: uid(), photoIds: data.photoIds ?? [], ...(tripId ? { tripId } : {}), createdAt: t, updatedAt: t };
  await db.spots.add(spot);
  return spot;
}

/** Bulk add (imports). Returns how many were added. */
export async function createSpots(list: NewSpot[]): Promise<number> {
  const t = now();
  const rows: Spot[] = list.map((d, i) => ({ ...d, id: uid(), photoIds: [], createdAt: t + i, updatedAt: t + i }));
  await db.spots.bulkAdd(rows);
  return rows.length;
}

export async function updateSpot(id: string, patch: Partial<Spot>) {
  const s = await db.spots.get(id);
  if (s) await db.spots.put({ ...s, ...patch, id, updatedAt: now() });
}

export async function deleteSpot(id: string) {
  await db.transaction('rw', [db.spots, db.stays, db.photos, db.tombstones], async () => {
    for (const s of await db.stays.where('spotId').equals(id).toArray()) await tomb('stays', s.id);
    for (const p of await db.photos.where('spotId').equals(id).toArray()) await tomb('photos', p.id);
    await db.stays.where('spotId').equals(id).delete();
    await db.photos.where('spotId').equals(id).delete();
    await tomb('spots', id);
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
    await db.stays.put({ ...s, depart: dayNum(arrive) > dayNum(s.arrive) ? arrive : addDays(s.arrive, 1), updatedAt: t });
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
  // Leaving on the arrival date would mean zero nights; keep it as a one-night stay instead of losing it.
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

export async function deleteStay(id: string) {
  await db.transaction('rw', db.stays, db.tombstones, async () => {
    await tomb('stays', id);
    await db.stays.delete(id);
  });
}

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

export async function updateTrip(id: string, patch: Partial<Trip>) {
  const t = await db.trips.get(id);
  if (t) await db.trips.put({ ...t, ...patch, id, updatedAt: now() });
}

/** Attach items without a trip (visits, stays, spots) that fall inside the trip's dates. */
export async function linkTrip(trip: Trip) {
  const t = now();
  await db.transaction('rw', db.marks, db.stays, db.spots, async () => {
    for (const m of await db.marks.toArray()) {
      let changed = false;
      const visits = m.visits.map((v) => {
        if (!v.tripId && covers(trip, v.date)) {
          changed = true;
          return { ...v, tripId: trip.id };
        }
        return v;
      });
      if (changed) await db.marks.put({ ...m, visits, tripIds: tripIdsOf(visits), updatedAt: t });
    }
    for (const s of await db.stays.toArray()) if (!s.tripId && covers(trip, s.arrive)) await db.stays.put({ ...s, tripId: trip.id, updatedAt: t });
    for (const s of await db.spots.toArray())
      if (!s.tripId && covers(trip, todayISO(new Date(s.createdAt)))) await db.spots.put({ ...s, tripId: trip.id, updatedAt: t });
  });
}

export async function deleteTrip(id: string) {
  const t = now();
  await db.transaction('rw', [db.trips, db.marks, db.stays, db.spots, db.kv, db.checklists, db.expenses, db.tombstones], async () => {
    for (const m of await db.marks.where('tripIds').equals(id).toArray()) {
      const visits = m.visits.map(({ tripId, ...v }) => (tripId === id ? v : { ...v, tripId }));
      await db.marks.put({ ...m, visits, tripIds: tripIdsOf(visits), updatedAt: t });
    }
    for (const s of await db.stays.where('tripId').equals(id).toArray()) {
      const { tripId: _drop, ...rest } = s;
      await db.stays.put({ ...(rest as Stay), updatedAt: t });
    }
    for (const s of await db.spots.toArray())
      if (s.tripId === id) {
        const { tripId: _drop, ...rest } = s;
        await db.spots.put({ ...(rest as Spot), updatedAt: t });
      }
    for (const c of await db.checklists.where('tripId').equals(id).toArray()) {
      await tomb('checklists', c.id);
      await db.checklists.delete(c.id);
    }
    for (const e of await db.expenses.where('tripId').equals(id).toArray()) await db.expenses.put({ ...e, tripId: null, updatedAt: t });
    await tomb('trips', id);
    await db.trips.delete(id);
    const row = await db.kv.get('settings');
    const v = (row?.value ?? {}) as { activeTripId?: string | null };
    if (v.activeTripId === id) await db.kv.put({ key: 'settings', value: { ...v, activeTripId: null } });
  });
}

// ---------------- trip plan ----------------
export function newPlanDay(): PlanDay {
  return { id: uid(), stops: [] };
}
export function newStop(s: Omit<PlanStop, 'id'>): PlanStop {
  return { ...s, id: uid() };
}
export async function savePlan(tripId: string, plan: PlanDay[]) {
  await updateTrip(tripId, { plan });
}

// ---------------- checklists ----------------
export async function saveChecklist(c: Partial<Checklist> & { name: string }): Promise<Checklist> {
  const t = now();
  const existing = c.id ? await db.checklists.get(c.id) : undefined;
  const row: Checklist = { tripId: null, items: [], ...existing, ...c, id: existing?.id ?? c.id ?? uid(), createdAt: existing?.createdAt ?? t, updatedAt: t };
  await db.checklists.put(row);
  return row;
}

export const newItem = (text: string): ChecklistItem => ({ id: uid(), text, checked: false });

/** Copy a template into a trip (unchecked). */
export async function checklistFromTemplate(templateId: string, tripId: string): Promise<Checklist> {
  const tpl = await db.checklists.get(templateId);
  return saveChecklist({ name: tpl?.name ?? 'Checklist', tripId, items: (tpl?.items ?? []).map((i) => newItem(i.text)) });
}

export async function deleteChecklist(id: string) {
  await db.transaction('rw', db.checklists, db.tombstones, async () => {
    await tomb('checklists', id);
    await db.checklists.delete(id);
  });
}

export const DEFAULT_CHECKLIST = {
  name: 'Dispersed camping basics',
  items: [
    'Water (1 gal/person/day + extra)',
    'Food & cooler ice',
    'Stove, fuel, lighter',
    'Tent / sleeping setup',
    'Headlamps & spare batteries',
    'First-aid kit',
    'Trowel & toilet paper (or WAG bags)',
    'Trash bags — pack it out',
    'Offline maps saved for the area',
    'Motor vehicle use map (MVUM) / land rules checked',
    'Fire restrictions checked',
    'Spare tire, jack, tire plug kit',
    'Air compressor',
    'Shovel & traction boards',
    'Jumper cables / jump pack',
    'Full tank of gas',
    'Sun protection: hat, sunscreen',
    'Warm layers for the night',
    'Power bank / solar',
    'Tell someone your plans',
  ],
};

export async function ensureDefaultChecklist() {
  const templates = (await db.checklists.toArray()).filter((c) => !c.tripId);
  if (templates.length) return;
  const seeded = await db.kv.get('seededChecklist');
  if (seeded) return;
  await saveChecklist({ name: DEFAULT_CHECKLIST.name, tripId: null, items: DEFAULT_CHECKLIST.items.map(newItem) });
  await db.kv.put({ key: 'seededChecklist', value: true });
}

// ---------------- expenses ----------------
export async function saveExpense(e: Partial<Expense> & { amount: number; date: ISODate; category: Expense['category'] }): Promise<Expense> {
  const t = now();
  const existing = e.id ? await db.expenses.get(e.id) : undefined;
  const settings = await loadSettings();
  const row: Expense = {
    tripId: null,
    currency: settings.currency,
    note: '',
    ...existing,
    ...e,
    id: existing?.id ?? e.id ?? uid(),
    createdAt: existing?.createdAt ?? t,
    updatedAt: t,
  };
  await db.expenses.put(row);
  return row;
}

export async function deleteExpense(id: string) {
  await db.transaction('rw', db.expenses, db.tombstones, async () => {
    await tomb('expenses', id);
    await db.expenses.delete(id);
  });
}

// ---------------- journal notes (tied to a date or date range) ----------------
export async function saveEntry(e: Partial<Entry> & { start: ISODate; text: string }): Promise<Entry> {
  const t = now();
  const existing = e.id ? await db.entries.get(e.id) : undefined;
  const tripId = e.tripId ?? existing?.tripId ?? (await tripForDate(e.start));
  const row: Entry = { ...existing, ...e, ...(tripId ? { tripId } : {}), id: existing?.id ?? e.id ?? uid(), createdAt: existing?.createdAt ?? t, updatedAt: t };
  if (row.end && row.end < row.start) row.end = row.start;
  await db.entries.put(row);
  return row;
}

export async function deleteEntry(id: string) {
  await db.transaction('rw', [db.entries, db.photos, db.tombstones], async () => {
    // Photos stay with their spot/place; they just stop belonging to this note.
    for (const p of await db.photos.where('entryId').equals(id).toArray()) await db.photos.put({ ...p, entryId: undefined, updatedAt: now() });
    await tomb('entries', id);
    await db.entries.delete(id);
  });
}

/** Add a visit covering a day or a range of days. */
export async function addVisitRange(key: string, start: ISODate, end?: ISODate, note?: string) {
  const m = await db.marks.get(key);
  if (!m) return;
  const tripId = await tripForDate(start);
  const v = { date: start, ...(end && end > start ? { end } : {}), ...(tripId ? { tripId } : {}), ...(note ? { note } : {}) };
  const visits = [...m.visits, v].sort((a, b) => a.date.localeCompare(b.date));
  await db.marks.put({ ...m, visits, tripIds: tripIdsOf(visits), updatedAt: now() });
}
