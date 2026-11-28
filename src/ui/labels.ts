import type { Access, LandManager, SpotKind, SpotStatus } from '../db/types';

export const KIND_LABEL: Record<SpotKind, string> = {
  dispersed: 'Dispersed camping',
  campground: 'Campground',
  parking: 'Overnight parking',
  trailhead: 'Trailhead',
  hotspring: 'Hot spring',
  viewpoint: 'Viewpoint',
  water: 'Water source',
  other: 'Other',
};
export const SPOT_STATUS_LABEL: Record<SpotStatus, string> = { stayed: 'Stayed', scouted: 'Scouted', want: 'Want to try' };
export const LAND_LABEL: Record<LandManager, string> = {
  BLM: 'BLM',
  USFS: 'Forest Service',
  NPS: 'National Park Service',
  FWS: 'Fish & Wildlife',
  BOR: 'Bureau of Reclamation',
  USACE: 'Army Corps',
  State: 'State land',
  Tribal: 'Tribal land',
  Private: 'Private',
  Other: 'Other',
  Unknown: 'Unknown',
};
export const ACCESS_LABEL: Record<Access, string> = {
  paved: 'Paved',
  'gravel-2wd': 'Gravel, any car',
  'high-clearance': 'High clearance',
  '4x4': '4x4 needed',
  'hike-in': 'Hike in',
  unknown: 'Unknown',
};
export const SHADE = ['None', 'Some', 'Good'];
export const LEVEL = ['Sloped', 'OK', 'Flat'];
