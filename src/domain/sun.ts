/** Sunrise/sunset, twilight and moon for a spot, shown in the spot's own time zone. */
import * as SunCalc from 'suncalc';
import tzlookup from '@photostructure/tz-lookup';
import { dayNum, fromDayNum, type ISODate } from './dates';

export function timeZoneAt(lat: number, lng: number): string {
  try {
    return tzlookup(lat, lng);
  } catch {
    return Intl.DateTimeFormat().resolvedOptions().timeZone;
  }
}

/** A moment near local solar noon on the given calendar date at this longitude. */
function solarNoon(date: ISODate, lng: number): Date {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d, 12) - (lng / 15) * 3600e3);
}

const valid = (d: Date | undefined) => (d && !Number.isNaN(d.getTime()) ? d : null);

export interface SunMoon {
  timeZone: string;
  sunrise: Date | null;
  sunset: Date | null;
  dawn: Date | null; // civil
  dusk: Date | null;
  goldenHour: Date | null; // evening golden hour starts
  goldenHourEnd: Date | null; // morning golden hour ends
  nightStart: Date | null; // astronomical night (dark sky)
  nightEnd: Date | null;
  dayLengthMin: number | null;
  polar: 'day' | 'night' | null;
  moon: { fraction: number; phase: number; name: string; emoji: string; rise: Date | null; set: Date | null };
  nextNewMoon: ISODate;
  nextFullMoon: ISODate;
}

export function moonPhaseName(phase: number): { name: string; emoji: string } {
  const p = ((phase % 1) + 1) % 1;
  if (p < 0.03 || p > 0.97) return { name: 'New moon', emoji: '🌑' };
  if (p < 0.22) return { name: 'Waxing crescent', emoji: '🌒' };
  if (p < 0.28) return { name: 'First quarter', emoji: '🌓' };
  if (p < 0.47) return { name: 'Waxing gibbous', emoji: '🌔' };
  if (p < 0.53) return { name: 'Full moon', emoji: '🌕' };
  if (p < 0.72) return { name: 'Waning gibbous', emoji: '🌖' };
  if (p < 0.78) return { name: 'Last quarter', emoji: '🌗' };
  return { name: 'Waning crescent', emoji: '🌘' };
}

/** First date on/after `from` whose moon phase is closest to target (0 = new, 0.5 = full). */
function nextPhase(from: ISODate, target: number): ISODate {
  const start = dayNum(from);
  let best = start, bestDist = Infinity;
  for (let n = start; n < start + 31; n++) {
    const p = SunCalc.getMoonIllumination(new Date(n * 864e5 + 12 * 3600e3)).phase;
    const dist = Math.min(Math.abs(p - target), 1 - Math.abs(p - target));
    if (dist < bestDist) {
      bestDist = dist;
      best = n;
    }
    // stop once we passed the closest point by a few days
    if (bestDist < 0.02 && n - best > 3) break;
  }
  return fromDayNum(best);
}

/** Moonrise/moonset within the spot's local day (approximated by longitude), independent of the phone's time zone. */
function moonTimes(lat: number, lng: number, date: ISODate): { rise: Date | null; set: Date | null } {
  const [y, m, d] = date.split('-').map(Number);
  const start = Date.UTC(y, m - 1, d) - (lng / 15) * 3600e3;
  const end = start + 864e5;
  let rise: Date | null = null, set: Date | null = null;
  for (const off of [-1, 0, 1]) {
    const mt = SunCalc.getMoonTimes(new Date(Date.UTC(y, m - 1, d + off)), lat, lng, true);
    const r = valid(mt.rise), s = valid(mt.set);
    if (r && r.getTime() >= start && r.getTime() < end && (!rise || r < rise)) rise = r;
    if (s && s.getTime() >= start && s.getTime() < end && (!set || s < set)) set = s;
  }
  return { rise, set };
}

export function sunMoon(lat: number, lng: number, date: ISODate): SunMoon {
  const noon = solarNoon(date, lng);
  const t = SunCalc.getTimes(noon, lat, lng);
  const sunrise = valid(t.sunrise), sunset = valid(t.sunset);
  let polar: SunMoon['polar'] = null;
  if (!sunrise || !sunset) polar = SunCalc.getPosition(noon, lat, lng).altitude > 0 ? 'day' : 'night';
  const ill = SunCalc.getMoonIllumination(noon);
  const mt = moonTimes(lat, lng, date);
  return {
    timeZone: timeZoneAt(lat, lng),
    sunrise,
    sunset,
    dawn: valid(t.dawn),
    dusk: valid(t.dusk),
    goldenHour: valid(t.goldenHour),
    goldenHourEnd: valid(t.goldenHourEnd),
    nightStart: valid(t.night),
    nightEnd: valid(t.nightEnd),
    dayLengthMin: sunrise && sunset ? Math.round((sunset.getTime() - sunrise.getTime()) / 60000) : null,
    polar,
    moon: { fraction: ill.fraction, phase: ill.phase, ...moonPhaseName(ill.phase), rise: mt.rise, set: mt.set },
    nextNewMoon: nextPhase(date, 0),
    nextFullMoon: nextPhase(date, 0.5),
  };
}

export function formatTime(d: Date | null, timeZone: string): string {
  if (!d) return '—';
  return d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit', timeZone });
}

export function tzAbbrev(timeZone: string, at = new Date()): string {
  const part = new Intl.DateTimeFormat('en-US', { timeZone, timeZoneName: 'short' }).formatToParts(at).find((p) => p.type === 'timeZoneName');
  return part?.value ?? timeZone;
}

export const formatDuration = (min: number) => `${Math.floor(min / 60)}h ${String(min % 60).padStart(2, '0')}m`;
