import type { ISODate } from '../domain/dates';
import type { Status } from '../domain/status';
import type { StayRuleSettings } from '../domain/stayRules';
import type { BasemapId, OverlayId } from '../config/sources';
import type { Units } from '../domain/geo';

export type LayerId = 'country' | 'admin1' | 'county' | 'city' | 'park';

export interface Visit {
  date: ISODate;
  tripId?: string;
  note?: string;
}

export interface Mark {
  key: string; // `${layer}:${placeId}`
  layer: LayerId;
  placeId: string;
  /** Snapshot of the name when marked, so nothing is lost if map data changes. */
  name: string;
  status: Status;
  visits: Visit[];
  tripIds: string[];
  notes: string;
  createdAt: number;
  updatedAt: number;
}

export type SpotKind = 'dispersed' | 'campground' | 'parking' | 'trailhead' | 'hotspring' | 'viewpoint' | 'water' | 'other';
export type SpotStatus = 'stayed' | 'scouted' | 'want';
export type LandManager = 'BLM' | 'USFS' | 'NPS' | 'FWS' | 'BOR' | 'USACE' | 'State' | 'Tribal' | 'Private' | 'Other' | 'Unknown';
export type Access = 'paved' | 'gravel-2wd' | 'high-clearance' | '4x4' | 'hike-in' | 'unknown';

export interface SignalReport {
  carrier: string;
  bars: number; // 0-4
  data?: boolean;
}

export interface SpotGeo {
  countryId?: string;
  admin1Id?: string;
  countyId?: string;
  cityId?: string;
  cityName?: string;
  distKm?: number;
  bearing?: string;
}

export interface Spot {
  id: string;
  lat: number;
  lng: number;
  accuracyM?: number;
  altitudeM?: number;
  name?: string;
  autoLabel: string;
  geo: SpotGeo;
  kind: SpotKind;
  status: SpotStatus;
  landManager: LandManager;
  access: Access;
  maxRigFt?: number;
  signal: SignalReport[];
  water: boolean;
  shade: number; // 0 none, 1 some, 2 good
  level: number; // 0 sloped, 1 ok, 2 flat
  rating?: number; // 1-5
  tags: string[];
  notes: string;
  photoIds: string[];
  tripId?: string;
  /** Secret spots are left out of share links, shared images and (optionally) exports. */
  secret?: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface Stay {
  id: string;
  spotId: string;
  arrive: ISODate;
  depart: ISODate | null;
  tripId?: string;
  note?: string;
  createdAt: number;
  updatedAt: number;
}

export interface PlanStop {
  id: string;
  kind: 'spot' | 'place' | 'pin';
  /** spot id, or `${layer}:${placeId}` for places */
  ref?: string;
  name: string;
  lat: number;
  lng: number;
  note?: string;
  done?: boolean;
}

export interface PlanDay {
  id: string;
  title?: string;
  stops: PlanStop[];
}

export interface Trip {
  id: string;
  name: string;
  start: ISODate;
  end?: ISODate | null;
  color: string;
  notes: string;
  plan?: PlanDay[];
  createdAt: number;
  updatedAt: number;
}

export interface Photo {
  id: string;
  spotId: string;
  /** Missing until downloaded when the photo was synced from another device. */
  blob?: Blob;
  thumb?: Blob;
  w: number;
  h: number;
  /** True when the image files live in the cloud and have not been uploaded/downloaded yet. */
  pendingUpload?: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface ChecklistItem {
  id: string;
  text: string;
  checked: boolean;
}

export interface Checklist {
  id: string;
  name: string;
  /** Template lists are reusable; trip lists belong to one trip. */
  tripId: string | null;
  items: ChecklistItem[];
  createdAt: number;
  updatedAt: number;
}

export type ExpenseCategory = 'gas' | 'food' | 'fees' | 'lodging' | 'gear' | 'repairs' | 'other';

export interface Expense {
  id: string;
  tripId: string | null;
  date: ISODate;
  category: ExpenseCategory;
  amount: number;
  currency: string;
  note: string;
  createdAt: number;
  updatedAt: number;
}

/** Record of a deletion, so other devices delete it too when syncing. */
export interface Tombstone {
  key: string; // `${table}:${id}`
  table: string;
  id: string;
  deletedAt: number;
}

export interface WeatherCache {
  key: string;
  lat: number;
  lng: number;
  fetchedAt: number;
  data: unknown;
}

export interface SavedArea {
  id: string;
  name: string;
  bbox: [number, number, number, number];
  sources: string[]; // 'ofm' | raster source ids
  minZoom: number;
  maxZoom: number;
  tileCount: number;
  done: number;
  failed: number;
  bytes: number;
  status: 'downloading' | 'complete' | 'partial' | 'paused';
  createdAt: number;
  updatedAt: number;
}

export interface KV {
  key: string;
  value: unknown;
}

export interface Settings {
  implied: boolean;
  units: Units;
  stayRules: StayRuleSettings;
  basemap: BasemapId;
  overlay: OverlayId;
  overlayOpacity: number;
  layers: Record<'country' | 'admin1' | 'county' | 'city' | 'park' | 'spots', boolean>;
  carriers: string[];
  lastBackupAt: number | null;
  backupReminderDays: number;
  activeTripId: string | null;
  currency: string;
  displayName: string;
  /** Leave secret spots out of GPX/KML exports. */
  exportSkipSecret: boolean;
}
