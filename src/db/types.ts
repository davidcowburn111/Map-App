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

export interface Trip {
  id: string;
  name: string;
  start: ISODate;
  end?: ISODate | null;
  color: string;
  notes: string;
  createdAt: number;
  updatedAt: number;
}

export interface Photo {
  id: string;
  spotId: string;
  blob: Blob;
  thumb: Blob;
  w: number;
  h: number;
  createdAt: number;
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
}
