import { signal } from '@preact/signals';
import { liveQuery, type Subscription } from 'dexie';
import { db, DEFAULT_SETTINGS, loadSettings, saveSettings } from '../db/db';
import type { Checklist, Entry, Expense, Mark, Photo, SavedArea, Settings, Spot, Stay, Trip } from '../db/types';
import { ensureDefaultChecklist } from '../db/repo';

export const marks = signal<Mark[]>([]);
export const spots = signal<Spot[]>([]);
export const stays = signal<Stay[]>([]);
export const trips = signal<Trip[]>([]);
export const areas = signal<SavedArea[]>([]);
export const checklists = signal<Checklist[]>([]);
export const expenses = signal<Expense[]>([]);
export const entries = signal<Entry[]>([]);
/** Photo/video details without the file data (for the timeline). */
export const mediaIndex = signal<Pick<Photo, 'id' | 'spotId' | 'placeKey' | 'entryId' | 'takenAt' | 'createdAt' | 'caption' | 'kind' | 'updatedAt'>[]>([]);
export const settings = signal<Settings>(DEFAULT_SETTINGS);
export const storeReady = signal(false);

let subs: Subscription[] = [];

/** Subscribe the signals above to the currently open database (call again after switching accounts). */
export async function initStore() {
  subs.forEach((s) => s.unsubscribe());
  subs = [];
  settings.value = await loadSettings();
  await ensureDefaultChecklist().catch(() => undefined);
  const sub = <T>(q: () => Promise<T>, s: { value: T }) => subs.push(liveQuery(q).subscribe({ next: (v) => (s.value = v), error: (e) => console.error(e) }));
  sub(() => db.marks.toArray(), marks);
  sub(() => db.spots.toArray(), spots);
  sub(() => db.stays.toArray(), stays);
  sub(() => db.trips.orderBy('start').reverse().toArray(), trips);
  sub(() => db.areas.orderBy('createdAt').reverse().toArray(), areas);
  sub(() => db.checklists.toArray(), checklists);
  sub(() => db.expenses.orderBy('date').toArray(), expenses);
  sub(() => db.entries.orderBy('start').toArray(), entries);
  sub(async () => {
    const out: Pick<Photo, 'id' | 'spotId' | 'placeKey' | 'entryId' | 'takenAt' | 'createdAt' | 'caption' | 'kind' | 'updatedAt'>[] = [];
    await db.photos.each((p) => out.push({ id: p.id, spotId: p.spotId, placeKey: p.placeKey, entryId: p.entryId, takenAt: p.takenAt, createdAt: p.createdAt, caption: p.caption, kind: p.kind, updatedAt: p.updatedAt }));
    return out;
  }, mediaIndex);
  sub(async () => loadSettings(), settings);
  storeReady.value = true;
}

export async function updateSettings(patch: Partial<Settings>) {
  settings.value = { ...settings.value, ...patch };
  await saveSettings(patch);
}

/** Ask the browser not to evict our data (IndexedDB + offline tiles). */
export async function requestPersistence(): Promise<boolean> {
  try {
    if (!navigator.storage?.persist) return false;
    if (await navigator.storage.persisted()) return true;
    return await navigator.storage.persist();
  } catch {
    return false;
  }
}
