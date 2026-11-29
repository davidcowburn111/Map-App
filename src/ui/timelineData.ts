import { buildTimeline, type Timeline } from '../domain/timeline';
import { entries, marks, mediaIndex, spots, stays } from '../state/store';
import { placeInfo, LAYER_LABEL } from './places';
import { LAND_LABEL } from './labels';
import type { LandManager, LayerId } from '../db/types';
import { todayISO } from '../domain/dates';

/** The timeline from current app data, limited to a period. */
export function currentTimeline(from: string | null, to: string | null): Timeline {
  return buildTimeline({
    marks: marks.value,
    spots: spots.value,
    stays: stays.value,
    entries: entries.value,
    media: mediaIndex.value,
    place: (key) => {
      const i = key.indexOf(':');
      const layer = key.slice(0, i) as LayerId;
      const info = placeInfo(layer, key.slice(i + 1));
      return { name: info.name, kindLabel: LAYER_LABEL[layer] ?? 'Place', lat: info.lat, lng: info.lng };
    },
    landLabel: (c) => LAND_LABEL[c as LandManager] ?? c,
    today: todayISO(),
    from,
    to,
  });
}
