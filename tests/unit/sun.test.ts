import { describe, expect, it } from 'vitest';
import { formatTime, moonPhaseName, sunMoon, timeZoneAt } from '../../src/domain/sun';

describe('sun & moon', () => {
  it('finds the spot time zone offline', () => {
    expect(timeZoneAt(38.57, -109.55)).toBe('America/Denver'); // Moab
    expect(timeZoneAt(36.1, -112.1)).toBe('America/Phoenix'); // Grand Canyon (no DST)
  });
  it('computes sunrise and sunset in the spot time zone', () => {
    const s = sunMoon(38.57, -109.55, '2026-06-21');
    expect(s.timeZone).toBe('America/Denver');
    // Moab around the solstice: sunrise ~5:55 am, sunset ~8:45 pm MDT
    expect(formatTime(s.sunrise, s.timeZone)).toMatch(/^5:5\d/);
    expect(formatTime(s.sunset, s.timeZone)).toMatch(/^8:[34]\d/);
    expect(s.dayLengthMin).toBeGreaterThan(14 * 60);
    expect(s.polar).toBeNull();
  });
  it('handles midnight sun', () => {
    const s = sunMoon(78.2, 15.6, '2026-06-21'); // Svalbard
    expect(s.polar).toBe('day');
  });
  it('names moon phases and finds the next new moon', () => {
    expect(moonPhaseName(0).name).toBe('New moon');
    expect(moonPhaseName(0.5).name).toBe('Full moon');
    const s = sunMoon(38.57, -109.55, '2026-11-28');
    expect(s.nextNewMoon >= '2026-11-28').toBe(true);
    expect(s.moon.fraction).toBeGreaterThanOrEqual(0);
  });
});
