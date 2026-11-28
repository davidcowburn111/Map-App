import Dexie, { type EntityTable } from 'dexie';
import type { KV, Mark, Photo, SavedArea, Settings, Spot, Stay, Trip } from './types';
import { DEFAULT_RULES } from '../domain/stayRules';

export class AppDB extends Dexie {
  marks!: EntityTable<Mark, 'key'>;
  spots!: EntityTable<Spot, 'id'>;
  stays!: EntityTable<Stay, 'id'>;
  trips!: EntityTable<Trip, 'id'>;
  photos!: EntityTable<Photo, 'id'>;
  areas!: EntityTable<SavedArea, 'id'>;
  kv!: EntityTable<KV, 'key'>;

  constructor(name = 'roamlog') {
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
  }
}

export const db = new AppDB();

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

export async function saveSettings(patch: Partial<Settings>): Promise<Settings> {
  const next = { ...(await loadSettings()), ...patch };
  await db.kv.put({ key: 'settings', value: next });
  return next;
}

export const uid = () =>
  typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
