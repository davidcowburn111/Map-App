import Dexie, { type EntityTable } from 'dexie';
import type { Checklist, Entry, Expense, KV, Mark, Photo, SavedArea, Settings, Spot, Stay, Tombstone, Trip, WeatherCache } from './types';
import { DEFAULT_RULES } from '../domain/stayRules';

export class AppDB extends Dexie {
  marks!: EntityTable<Mark, 'key'>;
  spots!: EntityTable<Spot, 'id'>;
  stays!: EntityTable<Stay, 'id'>;
  trips!: EntityTable<Trip, 'id'>;
  photos!: EntityTable<Photo, 'id'>;
  areas!: EntityTable<SavedArea, 'id'>;
  kv!: EntityTable<KV, 'key'>;
  tombstones!: EntityTable<Tombstone, 'key'>;
  checklists!: EntityTable<Checklist, 'id'>;
  expenses!: EntityTable<Expense, 'id'>;
  weather!: EntityTable<WeatherCache, 'key'>;
  entries!: EntityTable<Entry, 'id'>;

  constructor(name = GUEST_DB) {
    super(name);
    this.version(1).stores({
      marks: '&key, layer, status, *tripIds, updatedAt',
      spots: '&id, status, landManager, *tags, createdAt, updatedAt',
      stays: '&id, spotId, arrive, depart, tripId',
      trips: '&id, start, end',
      photos: '&id, spotId, createdAt',
      areas: '&id, createdAt',
      kv: '&key',
    });
    this.version(2)
      .stores({
        stays: '&id, spotId, arrive, depart, tripId, updatedAt',
        trips: '&id, start, end, updatedAt',
        photos: '&id, spotId, createdAt, updatedAt',
        tombstones: '&key, deletedAt',
        checklists: '&id, tripId, updatedAt',
        expenses: '&id, tripId, date, updatedAt',
        weather: '&key, fetchedAt',
      })
      .upgrade((tx) =>
        tx
          .table('photos')
          .toCollection()
          .modify((p: Photo) => {
            p.updatedAt ??= p.createdAt;
          }),
      );
    this.version(3)
      .stores({
        photos: '&id, spotId, placeKey, entryId, takenAt, createdAt, updatedAt',
        entries: '&id, start, spotId, placeKey, tripId, updatedAt',
      })
      .upgrade((tx) =>
        tx
          .table('photos')
          .toCollection()
          .modify((p: Photo) => {
            p.takenAt ??= p.createdAt;
          }),
      );
  }
}

/** Data for people who have not signed in lives here. */
export const GUEST_DB = 'roamlog';
export const userDbName = (userId: string) => `roamlog-u-${userId}`;

/**
 * The open database. It is a live binding: signing in or out swaps it for that account's
 * database, and every module that imports `db` sees the new one.
 */
export let db = new AppDB(GUEST_DB);

export function useDatabase(name: string): AppDB {
  if (db.name === name) return db;
  db.close();
  db = new AppDB(name);
  return db;
}

/** Tables that sync to your account (areas, weather and kv stay on this device). */
export const SYNC_TABLES = ['marks', 'spots', 'stays', 'trips', 'photos', 'checklists', 'expenses', 'entries'] as const;
export type SyncTable = (typeof SYNC_TABLES)[number];
export const keyField = (t: SyncTable) => (t === 'marks' ? 'key' : 'id');

/** Note a deletion so it reaches your other devices. Call inside a transaction that includes db.tombstones. */
export function tomb(table: SyncTable, id: string) {
  return db.tombstones.put({ key: `${table}:${id}`, table, id, deletedAt: Date.now() });
}

export const DEFAULT_SETTINGS: Settings = {
  implied: true,
  units: 'mi',
  stayRules: DEFAULT_RULES,
  basemap: 'offline',
  overlay: 'none',
  overlayOpacity: 0.55,
  layers: { country: true, admin1: true, county: false, city: true, park: true, spots: true },
  carriers: ['Verizon', 'AT&T', 'T-Mobile'],
  lastBackupAt: null,
  backupReminderDays: 30,
  activeTripId: null,
  currency: 'USD',
  displayName: '',
  exportSkipSecret: false,
  mediaCloud: null,
  mediaLocal: 'device',
  keepLocalCopies: true,
  shareNotes: false,
};

export async function loadSettings(): Promise<Settings> {
  const row = await db.kv.get('settings');
  const v = (row?.value ?? {}) as Partial<Settings>;
  return {
    ...DEFAULT_SETTINGS,
    ...v,
    stayRules: { ...DEFAULT_SETTINGS.stayRules, ...(v.stayRules ?? {}) },
    layers: { ...DEFAULT_SETTINGS.layers, ...(v.layers ?? {}) },
  };
}

/** Settings that follow your account to other devices (the rest, like the base map, are per device). */
export const SYNCED_SETTINGS = ['implied', 'units', 'stayRules', 'carriers', 'backupReminderDays', 'activeTripId', 'currency', 'displayName', 'exportSkipSecret', 'mediaCloud', 'shareNotes'] as const;

export async function saveSettings(patch: Partial<Settings>, opts: { fromSync?: number } = {}): Promise<Settings> {
  const next = { ...(await loadSettings()), ...patch };
  await db.kv.put({ key: 'settings', value: next });
  if (opts.fromSync) await db.kv.put({ key: 'settingsUpdatedAt', value: opts.fromSync });
  else if (Object.keys(patch).some((k) => (SYNCED_SETTINGS as readonly string[]).includes(k))) await db.kv.put({ key: 'settingsUpdatedAt', value: Date.now() });
  return next;
}

export const uid = () =>
  typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
