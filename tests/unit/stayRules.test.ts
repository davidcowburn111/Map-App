import { describe, expect, it } from 'vitest';
import { evaluateStay, nightCount, stayNights, whatIf, RULE_PRESETS, type StayLike, type SpotPos } from '../../src/domain/stayRules';
import { addDays, dayNum } from '../../src/domain/dates';

const BLM = RULE_PRESETS.BLM;
const A: SpotPos = { id: 'A', lat: 38.57, lng: -109.55 }; // near Moab
const B: SpotPos = { id: 'B', lat: 38.65, lng: -109.4 }; // ~10 mi away
const FAR: SpotPos = { id: 'F', lat: 37.0, lng: -110.0 }; // >100 mi away
const spots = [A, B, FAR];
let n = 0;
const stay = (spotId: string, arrive: string, depart: string | null): StayLike => ({ id: `s${n++}`, spotId, arrive, depart });

describe('stayNights', () => {
  it('counts [arrive, depart)', () => {
    expect(nightCount({ arrive: '2026-11-01', depart: '2026-11-05' }, '2026-12-01')).toBe(4);
    expect(stayNights({ arrive: '2026-11-01', depart: '2026-11-02' }, '2026-12-01')).toEqual([dayNum('2026-11-01')]);
  });
  it('counts an ongoing stay through tonight', () => {
    expect(nightCount({ arrive: '2026-11-01', depart: null }, '2026-11-01')).toBe(1);
    expect(nightCount({ arrive: '2026-11-01', depart: null }, '2026-11-10')).toBe(10);
  });
  it('treats a future ongoing stay as its first night only', () => {
    expect(nightCount({ arrive: '2026-11-20', depart: null }, '2026-11-10')).toBe(1);
  });
});

describe('evaluateStay', () => {
  it('is ok with plenty of nights left', () => {
    const today = '2026-11-05';
    const e = evaluateStay({ spot: A, spots, stays: [stay('A', '2026-11-01', null)], settings: BLM, today });
    expect(e.areaNights).toBe(5);
    expect(e.spotNights).toBe(5);
    expect(e.remaining).toBe(9);
    expect(e.level).toBe('ok');
    expect(e.checkedIn).toBe(true);
    // Nights 11/01..11/14 are allowed; the 15th night (11/15) is not -> leave the morning of 11/15.
    expect(e.moveBy).toBe('2026-11-15');
  });

  it('warns when within 3 nights of the limit', () => {
    const e = evaluateStay({ spot: A, spots, stays: [stay('A', '2026-11-01', null)], settings: BLM, today: '2026-11-11' });
    expect(e.areaNights).toBe(11);
    expect(e.level).toBe('warn');
  });

  it('hits the limit on night 14 and is over on night 15', () => {
    const s = [stay('A', '2026-11-01', null)];
    expect(evaluateStay({ spot: A, spots, stays: s, settings: BLM, today: '2026-11-14' }).level).toBe('limit');
    const over = evaluateStay({ spot: A, spots, stays: s, settings: BLM, today: '2026-11-15' });
    expect(over.level).toBe('over');
    expect(over.moveBy).toBe('2026-11-15');
  });

  it('counts nights at nearby spots within the radius, but not far ones', () => {
    const s = [stay('A', '2026-11-01', '2026-11-08'), stay('B', '2026-11-08', null), stay('F', '2026-10-20', '2026-11-01')];
    const e = evaluateStay({ spot: B, spots, stays: s, settings: BLM, today: '2026-11-10' });
    expect(e.areaNights).toBe(7 + 3);
    expect(e.spotNights).toBe(3);
    expect(e.contributing.map((c) => c.spotId).sort()).toEqual(['A', 'B']);
  });

  it('does not double count overlapping nights at two nearby spots', () => {
    const s = [stay('A', '2026-11-01', '2026-11-05'), stay('B', '2026-11-03', '2026-11-06')];
    const e = evaluateStay({ spot: A, spots, stays: s, settings: BLM, today: '2026-11-06', asOf: '2026-11-05' });
    expect(e.areaNights).toBe(5); // 11/01..11/05
  });

  it('respects the rolling window edge', () => {
    // 14 nights ending 28+ days ago no longer count.
    const s = [stay('A', '2026-10-01', '2026-10-15')];
    const inWindow = evaluateStay({ spot: A, spots, stays: s, settings: BLM, today: '2026-10-28' });
    expect(inWindow.areaNights).toBe(14);
    // Window for 11/11 is 10/15..11/11 -> the stay's last night was 10/14, so nothing counts.
    const out = evaluateStay({ spot: A, spots, stays: s, settings: BLM, today: '2026-11-11' });
    expect(out.areaNights).toBe(0);
    // Window for 11/10 is 10/14..11/10 -> one night (10/14) counts.
    expect(evaluateStay({ spot: A, spots, stays: s, settings: BLM, today: '2026-11-10' }).areaNights).toBe(1);
  });

  it('finds the earliest return night after hitting the limit', () => {
    const s = [stay('A', '2026-11-01', '2026-11-15')]; // 14 nights, 11/01..11/14
    const e = evaluateStay({ spot: A, spots, stays: s, settings: BLM, today: '2026-11-15', asOf: '2026-11-14' });
    expect(e.level).toBe('limit');
    // Camping night N needs <=13 other nights in [N-27, N]. Night 11/01 drops out of the window on 11/29.
    expect(e.earliestReturn).toBe('2026-11-29');
  });

  it('uses the configured radius', () => {
    const s = [stay('A', '2026-11-01', '2026-11-08'), stay('B', '2026-11-08', null)];
    const e = evaluateStay({ spot: B, spots, stays: s, settings: { ...BLM, radiusMi: 2 }, today: '2026-11-10' });
    expect(e.areaNights).toBe(3);
  });
});

describe('whatIf', () => {
  it('reports the first night that would break the rule', () => {
    const r = whatIf({ spot: A, spots, stays: [stay('B', '2026-11-01', '2026-11-11')], settings: BLM, today: '2026-11-11', arrive: '2026-11-11', until: addDays('2026-11-11', 7) });
    expect(r.ok).toBe(false);
    expect(r.firstBadNight).toBe('2026-11-15');
  });
  it('is fine for a short stay', () => {
    const r = whatIf({ spot: A, spots, stays: [], settings: BLM, today: '2026-11-11', arrive: '2026-11-11', until: '2026-11-14' });
    expect(r).toEqual({ ok: true, firstBadNight: null, nightsAtEnd: 3 });
  });
});
