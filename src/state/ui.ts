import { signal } from '@preact/signals';
import type { LayerId, Mark } from '../db/types';
import type { Status } from '../domain/status';
import type { MapController } from '../map/controller';

export type Tab = 'map' | 'timeline' | 'trips' | 'stats' | 'more';

export type Sheet =
  | { type: 'place'; layer: LayerId; id: string; name: string }
  | { type: 'spot'; id: string }
  | { type: 'spotForm'; id?: string; lng: number; lat: number; accuracyM?: number; altitudeM?: number; fromGps?: boolean }
  | { type: 'layers' }
  | { type: 'search' }
  | { type: 'saveArea' }
  | { type: 'legend' };

export const tab = signal<Tab>('map');
/** Computer-sized screen: screens open as a side panel and the map stays usable next to them. */
const wideQuery = typeof matchMedia !== 'undefined' ? matchMedia('(min-width: 900px)') : null;
export const isWide = signal(!!wideQuery?.matches);
wideQuery?.addEventListener('change', (e) => (isWide.value = e.matches));
export const sheet = signal<Sheet | null>(null);
export type FillMode = 'auto' | 'country' | 'admin1' | 'county';
export const fillMode = signal<FillMode>('auto');
/** Paint mode: tapping a region sets this status directly. */
export const paint = signal<Status | null>(null);
export const zoom = signal(3);
export const routeTripId = signal<string | null>(null);
/** Trip whose day-by-day plan is drawn on the map. */
export const planTripId = signal<string | null>(null);
export const showAreas = signal(false);
/** True while the user positions a new/moved spot under the fixed center pin. */
export const pinPlacing = signal(false);
/** Increments when bundled map layers finish loading (place names become available). */
export const dataVersion = signal(0);

export interface Toast {
  id: number;
  msg: string;
  action?: { label: string; run: () => void };
  ms?: number;
}
export const toast = signal<Toast | null>(null);
let toastSeq = 0;
export function showToast(msg: string, action?: Toast['action'], ms = 4000) {
  const t = { id: ++toastSeq, msg, action, ms };
  toast.value = t;
  setTimeout(() => {
    if (toast.value?.id === t.id) toast.value = null;
  }, ms);
}

export const mapRef: { current: MapController | null } = { current: null };

/** Open the "share image" screen. */
export const shareImageReq = signal<{ extent: 'world' | 'usa' | 'view' | 'trip' | 'timeline'; tripId?: string; from?: string | null; to?: string | null } | null>(null);

/** Period shown in the Timeline tab (and drawn on the map when "Show on map" is used). */
export const timelinePeriod = signal<{ from: string | null; to: string | null; label: string }>({ from: null, to: null, label: 'All time' });
export const timelineOnMap = signal(false);

/** Remember what a mark looked like before a paint tap, for undo. */
export const lastPaint = signal<{ key: string; prev: Mark | null } | null>(null);

export function resolveFillTarget(z: number, mode: FillMode, countiesOn: boolean): 'country' | 'admin1' | 'county' {
  if (mode !== 'auto') return mode;
  if (z < 3.6) return 'country';
  if (z < 6.3 || !countiesOn) return 'admin1';
  return 'county';
}
