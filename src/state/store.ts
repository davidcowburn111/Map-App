import { signal } from '@preact/signals';
import { liveQuery } from 'dexie';
import { db, DEFAULT_SETTINGS, loadSettings, saveSettings } from '../db/db';
import type { Mark, SavedArea, Settings, Spot, Stay, Trip } from '../db/types';

export const marks = signal<Mark[]>([]);
export const spots = signal<Spot[]>([]);
export const stays = signal<Stay[]>([]);
export const trips = signal<Trip[]>([]);
export const areas = signal<SavedArea[]>([]);
export const settings = signal<Settings>(DEFAULT_SETTINGS);
export const storeReady = signal(false);

export async function initStore() {
  settings.value = await loadSettings();
  const sub = <T>(q: () => Promise<T>, s: { value: T }) => liveQuery(q).subscribe({ next: (v) => (s.value = v), error: (e) => console.error(e) });
  sub(() => db.marks.toArray(), marks);
  sub(() => db.spots.toArray(), spots);
  sub(() => db.stays.toArray(), stays);
  sub(() => db.trips.orderBy('start').reverse().toArray(), trips);
  sub(() => db.areas.orderBy('createdAt').reverse().toArray(), areas);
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
