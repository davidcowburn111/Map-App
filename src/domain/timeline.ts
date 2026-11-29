/**
 * Builds "where was I, when": a chronological list of camp stays, place visits, dated notes and
 * photos, optionally limited to a period. Pure (the caller passes data and name lookups) so it is unit tested.
 */
import { addDays, dayNum, todayISO, type ISODate } from './dates';
import { STATUS_BY_ID, type Status } from './status';

export type TimelineKind = 'stay' | 'visit' | 'note' | 'photos' | 'spot';

export interface TimelineItem {
  id: string;
  kind: TimelineKind;
  start: ISODate;
  /** Inclusive last day. */
  end: ISODate;
  title: string;
  subtitle: string;
  lat?: number;
  lng?: number;
  spotId?: string;
  placeKey?: string;
  entryId?: string;
  tripId?: string;
  nights?: number;
  text?: string;
  photoIds: string[];
  secret?: boolean;
}

export interface TimelineInput {
  marks: { key: string; layer: string; placeId: string; name: string; status: Status; visits: { date: ISODate; end?: ISODate; tripId?: string }[] }[];
  spots: { id: string; name?: string; autoLabel: string; lat: number; lng: number; status: string; landManager: string; createdAt: number; secret?: boolean; tripId?: string }[];
  stays: { id: string; spotId: string; arrive: ISODate; depart: ISODate | null; tripId?: string }[];
  entries: { id: string; start: ISODate; end?: ISODate | null; time?: string; text: string; spotId?: string; placeKey?: string; tripId?: string }[];
  media: { id: string; spotId?: string; placeKey?: string; entryId?: string; takenAt?: number; createdAt: number }[];
  /** Name + coordinates of a place key like "admin1:USA-3526". */
  place: (key: string) => { name: string; kindLabel: string; lat?: number; lng?: number } | null;
  landLabel?: (code: string) => string;
  today?: ISODate;
  from?: ISODate | null;
  to?: ISODate | null;
}

export interface Timeline {
  items: TimelineItem[];
  /** Distinct days covered by the items. */
  days: number;
  nights: number;
  places: number;
  first: ISODate | null;
  last: ISODate | null;
}

const localDay = (ms: number) => todayISO(new Date(ms));
const overlaps = (a0: ISODate, a1: ISODate, b0?: ISODate | null, b1?: ISODate | null) => (!b1 || a0 <= b1) && (!b0 || a1 >= b0);
const KIND_ORDER: Record<TimelineKind, number> = { stay: 0, visit: 1, spot: 2, note: 3, photos: 4 };

export function buildTimeline(i: TimelineInput): Timeline {
  const today = i.today ?? todayISO();
  const items: TimelineItem[] = [];
  const spotById = new Map(i.spots.map((s) => [s.id, s]));
  const used = new Set<string>(); // media ids already attached to an item
  const mediaFor = (pred: (m: TimelineInput['media'][number]) => boolean) =>
    i.media
      .filter((m) => !used.has(m.id) && pred(m))
      .sort((a, b) => (a.takenAt ?? a.createdAt) - (b.takenAt ?? b.createdAt))
      .map((m) => (used.add(m.id), m.id));
  const mDay = (m: TimelineInput['media'][number]) => localDay(m.takenAt ?? m.createdAt);

  // Notes first so their own photos stick to them.
  for (const e of i.entries) {
    const end = e.end && e.end > e.start ? e.end : e.start;
    const spot = e.spotId ? spotById.get(e.spotId) : undefined;
    const pl = e.placeKey ? i.place(e.placeKey) : null;
    items.push({
      id: `note:${e.id}`,
      kind: 'note',
      start: e.start,
      end,
      title: spot ? spot.name || spot.autoLabel : pl?.name ?? 'Note',
      subtitle: e.time ? `Note · ${e.time}` : 'Note',
      lat: spot?.lat ?? pl?.lat,
      lng: spot?.lng ?? pl?.lng,
      spotId: e.spotId,
      placeKey: e.placeKey,
      entryId: e.id,
      tripId: e.tripId,
      text: e.text,
      photoIds: mediaFor((m) => m.entryId === e.id),
      secret: spot?.secret,
    });
  }

  for (const st of i.stays) {
    const s = spotById.get(st.spotId);
    if (!s) continue;
    const lastNight = st.depart ? addDays(st.depart, -1) : dayNum(st.arrive) <= dayNum(today) ? today : st.arrive;
    const end = lastNight < st.arrive ? st.arrive : lastNight;
    const nights = dayNum(end) - dayNum(st.arrive) + 1;
    const leave = st.depart ?? end;
    items.push({
      id: `stay:${st.id}`,
      kind: 'stay',
      start: st.arrive,
      end,
      title: s.name || s.autoLabel,
      subtitle: `${nights} night${nights === 1 ? '' : 's'} camping${s.landManager && s.landManager !== 'Unknown' ? ` · ${i.landLabel?.(s.landManager) ?? s.landManager}` : ''}`,
      lat: s.lat,
      lng: s.lng,
      spotId: s.id,
      tripId: st.tripId,
      nights,
      photoIds: mediaFor((m) => m.spotId === s.id && mDay(m) >= st.arrive && mDay(m) <= leave),
      secret: s.secret,
    });
  }

  for (const m of i.marks) {
    const pl = i.place(m.key);
    for (const [vi, v] of m.visits.entries()) {
      const end = v.end && v.end > v.date ? v.end : v.date;
      items.push({
        id: `visit:${m.key}:${vi}`,
        kind: 'visit',
        start: v.date,
        end,
        title: pl?.name ?? m.name,
        subtitle: `${pl?.kindLabel ?? 'Place'} · ${STATUS_BY_ID[m.status].label}`,
        lat: pl?.lat,
        lng: pl?.lng,
        placeKey: m.key,
        tripId: v.tripId,
        photoIds: mediaFor((x) => x.placeKey === m.key && mDay(x) >= v.date && mDay(x) <= end),
      });
    }
  }

  // Spots you found but never stayed at, on the day you added them.
  const stayed = new Set(i.stays.map((s) => s.spotId));
  for (const s of i.spots) {
    if (stayed.has(s.id)) continue;
    const day = localDay(s.createdAt);
    items.push({
      id: `spot:${s.id}`,
      kind: 'spot',
      start: day,
      end: day,
      title: s.name || s.autoLabel,
      subtitle: s.status === 'want' ? 'Saved camp spot (want to try)' : 'Found a camp spot',
      lat: s.lat,
      lng: s.lng,
      spotId: s.id,
      tripId: s.tripId,
      photoIds: mediaFor((m) => m.spotId === s.id && mDay(m) === day),
      secret: s.secret,
    });
  }

  // Remaining photos, grouped by day and by what they belong to.
  const groups = new Map<string, string[]>();
  const groupMeta = new Map<string, { day: ISODate; spotId?: string; placeKey?: string }>();
  for (const m of i.media) {
    if (used.has(m.id)) continue;
    const day = mDay(m);
    const k = `${day}|${m.spotId ?? ''}|${m.placeKey ?? ''}`;
    groups.set(k, [...(groups.get(k) ?? []), m.id]);
    groupMeta.set(k, { day, spotId: m.spotId, placeKey: m.placeKey });
  }
  for (const [k, ids] of groups) {
    const g = groupMeta.get(k)!;
    const s = g.spotId ? spotById.get(g.spotId) : undefined;
    const pl = g.placeKey ? i.place(g.placeKey) : null;
    items.push({
      id: `photos:${k}`,
      kind: 'photos',
      start: g.day,
      end: g.day,
      title: s ? s.name || s.autoLabel : pl?.name ?? 'Photos',
      subtitle: `${ids.length} photo${ids.length === 1 ? '' : 's'}/video${ids.length === 1 ? '' : 's'}`,
      lat: s?.lat ?? pl?.lat,
      lng: s?.lng ?? pl?.lng,
      spotId: g.spotId,
      placeKey: g.placeKey,
      photoIds: ids,
      secret: s?.secret,
    });
  }

  const inPeriod = items.filter((it) => overlaps(it.start, it.end, i.from, i.to));
  inPeriod.sort((a, b) => a.start.localeCompare(b.start) || KIND_ORDER[a.kind] - KIND_ORDER[b.kind] || a.end.localeCompare(b.end));

  return { items: inPeriod, ...summarize(inPeriod, i.from, i.to) };
}

/** Days, nights camped and places for a list of items, clipped to the period. */
export function summarize(items: TimelineItem[], from?: ISODate | null, to?: ISODate | null): Omit<Timeline, 'items'> {
  const days = new Set<number>();
  let nights = 0;
  const places = new Set<string>();
  const lo = from ? dayNum(from) : -Infinity, hi = to ? dayNum(to) : Infinity;
  for (const it of items) {
    for (let d = Math.max(dayNum(it.start), lo); d <= Math.min(dayNum(it.end), hi); d++) {
      days.add(d);
      if (it.kind === 'stay') nights++;
    }
    if (it.kind === 'visit' && it.placeKey) places.add(it.placeKey);
    if ((it.kind === 'stay' || it.kind === 'spot') && it.spotId) places.add(`spot:${it.spotId}`);
  }
  return { days: days.size, nights, places: places.size, first: items[0]?.start ?? null, last: items.reduce<ISODate | null>((m, it) => (!m || it.end > m ? it.end : m), null) };
}

/** Points to draw a "where I went" line, in time order (one point per stay/visit/spot). */
export function timelineRoute(items: TimelineItem[], includeSecret = true): { coords: [number, number][]; labels: string[] } {
  const coords: [number, number][] = [];
  const labels: string[] = [];
  for (const it of items) {
    if (it.lat == null || it.lng == null) continue;
    if (!includeSecret && it.secret) continue;
    if (it.kind !== 'stay' && it.kind !== 'visit' && it.kind !== 'spot') continue;
    const last = coords[coords.length - 1];
    if (last && Math.abs(last[0] - it.lng) < 1e-6 && Math.abs(last[1] - it.lat) < 1e-6) continue;
    coords.push([it.lng, it.lat]);
    labels.push(it.title);
  }
  return { coords, labels };
}

/** One row of a shared timeline (no photos, no secret spots; note text only if you allow it). */
export interface ShareTimelineItem {
  kind: TimelineKind;
  start: ISODate;
  end: ISODate;
  title: string;
  subtitle: string;
  lat?: number;
  lng?: number;
  text?: string;
}

const MAX_SHARED = 3000;

/** The public version of a timeline: drops secret spots, photo-only rows and (unless allowed) notes. */
export function publicTimeline(items: TimelineItem[], withNotes: boolean): ShareTimelineItem[] {
  const out: ShareTimelineItem[] = [];
  for (const it of items) {
    if (it.secret || it.kind === 'photos') continue;
    if (it.kind === 'note' && !(withNotes && it.text?.trim())) continue;
    const row: ShareTimelineItem = { kind: it.kind, start: it.start, end: it.end, title: it.title, subtitle: it.subtitle };
    if (it.lat != null && it.lng != null) {
      row.lat = Math.round(it.lat * 1e5) / 1e5;
      row.lng = Math.round(it.lng * 1e5) / 1e5;
    }
    if (it.kind === 'note') row.text = it.text!.slice(0, 2000);
    out.push(row);
  }
  return out.slice(-MAX_SHARED);
}
