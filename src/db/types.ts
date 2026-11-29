import type { ISODate } from '../domain/dates';
import type { Status } from '../domain/status';
import type { StayRuleSettings } from '../domain/stayRules';
import type { BasemapId, OverlayId } from '../config/sources';
import type { Units } from '../domain/geo';

export type LayerId = 'country' | 'admin1' | 'county' | 'city' | 'park';

export interface Visit {
  /** First day you were there. */
  date: ISODate;
  /** Last day (inclusive) for multi-day visits. */
  end?: ISODate;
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

export type ProviderId = 'gphotos' | 'gdrive' | 'dropbox' | 'onedrive' | 'webdav';
export type LocalStore = 'device' | 'gallery' | 'folder';

/** Where the shared copy of a photo/video lives in the person's own cloud storage. */
export interface MediaRef {
  provider: ProviderId;
  /** File / media item id (Google Drive, Google Photos, OneDrive). */
  id?: string;
  /** File path (Dropbox, WebDAV). */
  path?: string;
  /** Our small thumbnail next to it (not needed for Google Photos). */
  thumbId?: string;
  thumbPath?: string;
}

/** A photo or video. Files live on the device and/or in the person's own cloud — never in Supabase. */
export interface Photo {
  id: string;
  /** What it belongs to: a camp spot, a place (`${layer}:${id}`), and/or a journal note. */
  spotId?: string;
  placeKey?: string;
  entryId?: string;
  kind?: 'photo' | 'video';
  mime?: string;
  size?: number;
  w: number;
  h: number;
  durationSec?: number;
  caption?: string;
  /** When it was taken (camera EXIF / video metadata, else file date), ms since 1970. */
  takenAt?: number;
  lat?: number;
  lng?: number;
  /** Tiny inline preview (~1–2 KB) so other devices show something before the thumbnail loads. */
  preview?: string;
  /** Shared copy in the person's cloud storage (synced). */
  store?: MediaRef;
  /** Which device has the original and where (synced, for "on David's phone"). */
  origin?: { deviceId: string; deviceName: string; where: LocalStore };
  // ---- device-only (never synced) ----
  /** The untouched original file kept inside the app. */
  original?: Blob;
  /** Legacy high-quality copy from v1.1 (treated like an original). */
  blob?: Blob;
  thumb?: Blob;
  /** Android gallery item id when the original stays in the phone's gallery. */
  galleryId?: string;
  /** File name inside the chosen computer folder. */
  folderFile?: string;
  /** Needs uploading to the chosen cloud storage from this device. */
  pendingUpload?: boolean;
  uploadError?: string;
  createdAt: number;
  updatedAt: number;
}

/** A note tied to when you were somewhere: a day or a date range, optionally a time. */
export interface Entry {
  id: string;
  start: ISODate;
  end?: ISODate | null;
  time?: string; // 'HH:MM'
  text: string;
  spotId?: string;
  placeKey?: string;
  tripId?: string;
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
  /** Cloud storage new photos/videos are uploaded to (account-wide). */
  mediaCloud: ProviderId | null;
  /** Where originals are kept on this device. */
  mediaLocal: LocalStore;
  /** Keep originals on this device after they are uploaded to the cloud. */
  keepLocalCopies: boolean;
  /** Include the text of your notes in shared timeline links. */
  shareNotes: boolean;
}
