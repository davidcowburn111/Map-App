/**
 * Stay-limit tracking for dispersed camping (BLM's "14 days in any 28-day period, then move
 * at least 25 miles" rule and similar). Pure functions — no DB, no DOM — so they are unit tested.
 *
 * A stay covers the nights [arrive, depart): arriving 11/01 and leaving 11/05 is 4 nights
 * (11/01, 11/02, 11/03, 11/04). An ongoing stay (depart = null) counts through tonight.
 */
import { addDays, dayNum, fromDayNum, type ISODate } from './dates';
import { haversineKm, miToKm } from './geo';

export interface StayRuleSettings {
  limitNights: number;
  windowDays: number;
  radiusMi: number;
  warnWithin: number;
}

export const RULE_PRESETS: Record<'BLM' | 'USFS', StayRuleSettings> = {
  BLM: { limitNights: 14, windowDays: 28, radiusMi: 25, warnWithin: 3 },
  USFS: { limitNights: 14, windowDays: 30, radiusMi: 5, warnWithin: 3 },
};
export const DEFAULT_RULES = RULE_PRESETS.BLM;

export interface StayLike {
  id: string;
  spotId: string;
  arrive: ISODate;
  depart: ISODate | null;
}
export interface SpotPos {
  id: string;
  lat: number;
  lng: number;
}

export type StayLevel = 'ok' | 'warn' | 'limit' | 'over';

export interface StayEvaluation {
  asOf: ISODate;
  /** Distinct nights in the window at any spot within the radius (including asOf if it is a stay night). */
  areaNights: number;
  /** Nights in the window at this exact spot. */
  spotNights: number;
  remaining: number;
  level: StayLevel;
  /** True if there is an ongoing stay in the area. */
  checkedIn: boolean;
  /** If you stay every night from asOf on: the morning you must leave by (first night that would break the rule). */
  moveBy: ISODate | null;
  /** If at/over the limit: the first night you could camp in this area again. */
  earliestReturn: ISODate | null;
  /** Nights per nearby spot that count toward areaNights. */
  contributing: { spotId: string; nights: number }[];
  windowStart: ISODate;
}

/** Night day-numbers covered by a stay. `today` bounds an ongoing stay. */
export function stayNights(stay: Pick<StayLike, 'arrive' | 'depart'>, today: ISODate): number[] {
  const start = dayNum(stay.arrive);
  let endExclusive: number;
  if (stay.depart) endExclusive = dayNum(stay.depart);
  else endExclusive = Math.max(dayNum(today), start) + 1;
  const out: number[] = [];
  for (let n = start; n < endExclusive; n++) out.push(n);
  return out;
}

export const nightCount = (stay: Pick<StayLike, 'arrive' | 'depart'>, today: ISODate) => stayNights(stay, today).length;

export function spotsWithinRadius(center: SpotPos, spots: SpotPos[], radiusMi: number): Set<string> {
  const rKm = miToKm(radiusMi);
  const ids = new Set<string>([center.id]);
  for (const s of spots) if (haversineKm(center.lat, center.lng, s.lat, s.lng) <= rKm) ids.add(s.id);
  return ids;
}

function countInWindow(nights: Set<number>, endNight: number, windowDays: number): number {
  let c = 0;
  for (let n = endNight - windowDays + 1; n <= endNight; n++) if (nights.has(n)) c++;
  return c;
}

export function evaluateStay(args: {
  spot: SpotPos;
  spots: SpotPos[];
  stays: StayLike[];
  settings: StayRuleSettings;
  today: ISODate;
  /** The night being evaluated (defaults to today). */
  asOf?: ISODate;
}): StayEvaluation {
  const { spot, spots, stays, settings, today } = args;
  const asOf = args.asOf ?? today;
  const near = spotsWithinRadius(spot, spots, settings.radiusMi);
  const asOfN = dayNum(asOf);
  const windowStartN = asOfN - settings.windowDays + 1;

  const areaAll = new Set<number>();
  const perSpot = new Map<string, Set<number>>();
  let checkedIn = false;
  for (const st of stays) {
    if (!near.has(st.spotId)) continue;
    if (!st.depart && dayNum(st.arrive) <= dayNum(today)) checkedIn = true;
    for (const n of stayNights(st, today)) {
      areaAll.add(n);
      if (n >= windowStartN && n <= asOfN) {
        if (!perSpot.has(st.spotId)) perSpot.set(st.spotId, new Set());
        perSpot.get(st.spotId)!.add(n);
      }
    }
  }

  const areaNights = countInWindow(areaAll, asOfN, settings.windowDays);
  const spotNights = perSpot.get(spot.id)?.size ?? 0;
  const remaining = settings.limitNights - areaNights;
  const level: StayLevel =
    areaNights > settings.limitNights ? 'over' : areaNights === settings.limitNights ? 'limit' : remaining <= settings.warnWithin ? 'warn' : 'ok';

  // moveBy: simulate staying every night from asOf onward until a window would exceed the limit.
  let moveBy: ISODate | null = null;
  {
    const sim = new Set(areaAll);
    for (let n = asOfN; n < asOfN + settings.windowDays * 3; n++) {
      sim.add(n);
      if (countInWindow(sim, n, settings.windowDays) > settings.limitNights) {
        moveBy = fromDayNum(n); // must not camp night n -> leave that morning
        break;
      }
    }
  }

  // earliestReturn: first night >= asOf you could camp here without exceeding the limit.
  let earliestReturn: ISODate | null = null;
  if (level === 'limit' || level === 'over') {
    for (let n = asOfN + 1; n < asOfN + settings.windowDays * 3; n++) {
      const trial = new Set(areaAll);
      // nights after asOf that are already planned/ongoing are ignored for the "return" question
      for (const x of [...trial]) if (x > asOfN) trial.delete(x);
      trial.add(n);
      if (countInWindow(trial, n, settings.windowDays) <= settings.limitNights) {
        earliestReturn = fromDayNum(n);
        break;
      }
    }
  }

  const contributing = [...perSpot.entries()]
    .map(([spotId, set]) => ({ spotId, nights: set.size }))
    .sort((a, b) => b.nights - a.nights);

  return {
    asOf,
    areaNights,
    spotNights,
    remaining,
    level,
    checkedIn,
    moveBy,
    earliestReturn,
    contributing,
    windowStart: fromDayNum(windowStartN),
  };
}

/** Would checking in tonight (and staying until `until`, exclusive) break the rule? Used for the check-in warning and "what if". */
export function whatIf(args: {
  spot: SpotPos;
  spots: SpotPos[];
  stays: StayLike[];
  settings: StayRuleSettings;
  today: ISODate;
  arrive: ISODate;
  until: ISODate;
}): { ok: boolean; firstBadNight: ISODate | null; nightsAtEnd: number } {
  const hypothetical: StayLike = { id: '__whatif', spotId: args.spot.id, arrive: args.arrive, depart: args.until };
  const stays = [...args.stays.filter((s) => !(s.spotId === args.spot.id && !s.depart)), hypothetical];
  const near = spotsWithinRadius(args.spot, args.spots, args.settings.radiusMi);
  const all = new Set<number>();
  for (const st of stays) if (near.has(st.spotId)) for (const n of stayNights(st, args.today)) all.add(n);
  let firstBadNight: ISODate | null = null;
  for (let n = dayNum(args.arrive); n < dayNum(args.until); n++) {
    if (countInWindow(all, n, args.settings.windowDays) > args.settings.limitNights) {
      firstBadNight = fromDayNum(n);
      break;
    }
  }
  const lastNight = dayNum(addDays(args.until, -1));
  return { ok: !firstBadNight, firstBadNight, nightsAtEnd: countInWindow(all, lastNight, args.settings.windowDays) };
}
