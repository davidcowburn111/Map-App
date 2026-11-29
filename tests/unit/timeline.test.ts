import { describe, expect, it } from 'vitest';
import { buildTimeline, publicTimeline, summarize, timelineRoute, type TimelineInput } from '../../src/domain/timeline';

const at = (iso: string) => new Date(`${iso}T12:00:00`).getTime();

function input(over: Partial<TimelineInput> = {}): TimelineInput {
  return {
    marks: [
      { key: 'admin1:USA-3526', layer: 'admin1', placeId: 'USA-3526', name: 'Utah', status: 'visited', visits: [{ date: '2026-05-02', end: '2026-05-06' }] },
      { key: 'park:ZION', layer: 'park', placeId: 'ZION', name: 'Zion', status: 'visited', visits: [{ date: '2026-05-04' }] },
    ],
    spots: [
      { id: 'a', name: 'Lone Mesa', autoLabel: '5 mi NW of Moab', lat: 38.6, lng: -109.6, status: 'stayed', landManager: 'BLM', createdAt: at('2026-05-02') },
      { id: 'b', autoLabel: '12 mi S of Hanksville', lat: 38.2, lng: -110.7, status: 'stayed', landManager: 'BLM', createdAt: at('2026-05-05'), secret: true },
      { id: 'c', autoLabel: 'Near Torrey', lat: 38.3, lng: -111.4, status: 'want', landManager: 'USFS', createdAt: at('2026-06-10') },
    ],
    stays: [
      { id: 's1', spotId: 'a', arrive: '2026-05-02', depart: '2026-05-05' },
      { id: 's2', spotId: 'b', arrive: '2026-05-05', depart: '2026-05-07' },
    ],
    entries: [{ id: 'e1', start: '2026-05-03', text: 'Arches at sunrise', spotId: 'a' }],
    media: [
      { id: 'p1', spotId: 'a', takenAt: at('2026-05-03'), createdAt: at('2026-05-10') },
      { id: 'p2', entryId: 'e1', takenAt: at('2026-05-03'), createdAt: at('2026-05-10') },
      { id: 'p3', placeKey: 'park:ZION', takenAt: at('2026-05-04'), createdAt: at('2026-05-10') },
      { id: 'p4', takenAt: at('2026-07-01'), createdAt: at('2026-07-01') },
    ],
    place: (key) => (key === 'park:ZION' ? { name: 'Zion', kindLabel: 'National park', lat: 37.3, lng: -113 } : { name: 'Utah', kindLabel: 'State', lat: 39.3, lng: -111.7 }),
    landLabel: (c) => (c === 'BLM' ? 'BLM land' : c),
    today: '2026-11-29',
    ...over,
  };
}

describe('timeline', () => {
  it('orders stays, visits, notes and photos by date and attaches photos to the right item', () => {
    const tl = buildTimeline(input());
    const ids = tl.items.map((i) => i.id);
    expect(ids[0]).toBe('stay:s1');
    expect(ids[1]).toBe('visit:admin1:USA-3526:0');
    const stay = tl.items.find((i) => i.id === 'stay:s1')!;
    expect(stay.end).toBe('2026-05-04'); // last night, depart is exclusive
    expect(stay.nights).toBe(3);
    expect(stay.subtitle).toContain('BLM land');
    expect(stay.photoIds).toEqual(['p1']);
    const note = tl.items.find((i) => i.kind === 'note')!;
    expect(note.photoIds).toEqual(['p2']);
    expect(note.text).toBe('Arches at sunrise');
    expect(tl.items.find((i) => i.id === 'visit:park:ZION:0')!.photoIds).toEqual(['p3']);
    // Unattached photo gets its own day; a spot with no stay shows on the day it was added.
    expect(tl.items.find((i) => i.kind === 'photos')!.photoIds).toEqual(['p4']);
    expect(tl.items.find((i) => i.id === 'spot:c')!.start).toBe('2026-06-10');
    expect(tl.nights).toBe(5);
    expect(tl.first).toBe('2026-05-02');
  });

  it('pulls out a period and clips the summary to it', () => {
    const tl = buildTimeline(input({ from: '2026-05-04', to: '2026-05-05' }));
    expect(tl.items.some((i) => i.id === 'spot:c')).toBe(false);
    expect(tl.items.some((i) => i.id === 'stay:s1')).toBe(true); // overlaps May 4
    expect(tl.days).toBe(2);
    expect(tl.nights).toBe(2); // May 4 at Lone Mesa + May 5 at the secret spot
    const one = buildTimeline(input({ from: '2026-06-10', to: '2026-06-10' }));
    expect(one.items.map((i) => i.id)).toEqual(['spot:c']);
  });

  it('draws a route in time order and can leave secret spots out', () => {
    const tl = buildTimeline(input({ to: '2026-05-31' }));
    const all = timelineRoute(tl.items);
    expect(all.labels[0]).toBe('Lone Mesa');
    expect(all.labels).toContain('12 mi S of Hanksville');
    const pub = timelineRoute(tl.items, false);
    expect(pub.labels).not.toContain('12 mi S of Hanksville');
    expect(pub.coords.length).toBe(all.coords.length - 1);
  });

  it('makes a public version without secret spots, photo rows or (by default) notes', () => {
    const tl = buildTimeline(input());
    const pub = publicTimeline(tl.items, false);
    expect(pub.some((i) => i.title === '12 mi S of Hanksville')).toBe(false);
    expect(pub.some((i) => i.kind === 'photos')).toBe(false);
    expect(pub.some((i) => i.kind === 'note')).toBe(false);
    expect(publicTimeline(tl.items, true).find((i) => i.kind === 'note')!.text).toBe('Arches at sunrise');
    expect(JSON.stringify(pub)).not.toContain('photoIds');
  });

  it('totals for sharing can leave secret spots out', () => {
    const tl = buildTimeline(input());
    const shared = summarize(tl.items.filter((i) => !i.secret));
    expect(tl.nights).toBe(5);
    expect(shared.nights).toBe(3);
    expect(shared.places).toBe(tl.places - 1);
  });
});
