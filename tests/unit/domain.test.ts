import { describe, expect, it } from 'vitest';
import { describePlace, nearestCity, shortCounty } from '../../src/data/reverseGeocode';
import { rollup, effectiveRank, type Lookups } from '../../src/domain/implied';
import { computeStats } from '../../src/domain/stats';
import { geomContains, buildPolyIndex, findContaining } from '../../src/data/pip';
import { formatDistance, haversineKm, compass8, bearingDeg } from '../../src/domain/geo';
import type { City } from '../../src/data/loader';

const moab: City = { id: '1', n: 'Moab', c: 'USA', a1: 'USA-3526', lng: -109.5492, lat: 38.5737, z: 6, pop: 5730, cap: 0 };
const banff: City = { id: '2', n: 'Banff', c: 'CAN', a1: 'CAN-AB', lng: -115.57, lat: 51.18, z: 7, pop: 8000, cap: 0 };

describe('describePlace', () => {
  it('describes a spot with no name in the US', () => {
    const label = describePlace(
      {
        country: { id: 'USA', n: 'United States of America', sov: 'US1', t: 's', ct: 'North America', sr: 'Northern America', lx: 0, ly: 0 },
        admin1: { id: 'USA-3526', n: 'Utah', c: 'USA', p: 'UT', lx: 0, ly: 0 },
        county: { id: '49019', n: 'Grand County', s: '49' },
        city: moab,
        distKm: 22.5,
        bearing: 'NE',
      },
      'mi',
    );
    expect(label).toBe('14 mi NE of Moab · Grand Co., UT');
  });
  it('uses region and country abroad, and "In" when very close', () => {
    const label = describePlace(
      {
        country: { id: 'CAN', n: 'Canada', sov: 'CAN', t: 's', ct: 'North America', sr: 'Northern America', lx: 0, ly: 0 },
        admin1: { id: 'CAN-AB', n: 'Alberta', c: 'CAN', lx: 0, ly: 0 },
        city: banff,
        distKm: 0.4,
      },
      'km',
    );
    expect(label).toBe('In Banff · Alberta, Canada');
  });
  it('falls back gracefully', () => {
    expect(describePlace({}, 'mi')).toBe('Unnamed spot');
    expect(shortCounty('Orleans Parish')).toBe('Orleans Parish');
  });
  it('finds the nearest city', () => {
    const r = nearestCity(-109.6, 38.6, [banff, moab]);
    expect(r?.city.n).toBe('Moab');
    expect(r!.km).toBeGreaterThan(3);
    expect(r!.km).toBeLessThan(7);
  });
});

describe('geo helpers', () => {
  it('measures distance and direction', () => {
    expect(haversineKm(38.5737, -109.5492, 38.5737, -109.5492)).toBe(0);
    expect(Math.round(haversineKm(0, 0, 0, 1))).toBe(111);
    expect(compass8(bearingDeg(38, -110, 39, -109))).toBe('NE');
    expect(formatDistance(0.1, 'mi')).toBe('330 ft');
    expect(formatDistance(16.09344, 'mi')).toBe('10 mi');
  });
});

describe('point in polygon', () => {
  const square = { type: 'Polygon' as const, coordinates: [[[0, 0], [10, 0], [10, 10], [0, 10], [0, 0]], [[4, 4], [6, 4], [6, 6], [4, 6], [4, 4]]] };
  it('handles holes', () => {
    expect(geomContains(square, 1, 1)).toBe(true);
    expect(geomContains(square, 5, 5)).toBe(false);
    expect(geomContains(square, 11, 5)).toBe(false);
  });
  it('indexes features', () => {
    const idx = buildPolyIndex([{ geometry: square, properties: { id: 'sq' } }]);
    expect(findContaining(idx, 2, 2)?.id).toBe('sq');
    expect(findContaining(idx, 20, 2)).toBeNull();
  });
});

const lk: Lookups = {
  admin1Country: (id) => id.split('-')[0],
  countyAdmin1: (id) => ({ '49': 'USA-3526', '08': 'USA-3522' })[id.slice(0, 2)],
  cityParents: (id) => (id === 'moab' ? { admin1: 'USA-3526', country: 'USA' } : {}),
  parkAdmin1s: (id) => (id === 'YELL' ? ['USA-3520', 'USA-3515'] : []),
};

describe('rollup (implied fills)', () => {
  it('shades parents with the strongest child status, never from want-to-go', () => {
    const r = rollup(
      [
        { layer: 'county', placeId: '49019', status: 'stayed', dates: ['2024-05-01'] },
        { layer: 'city', placeId: 'moab', status: 'visited', dates: [] },
        { layer: 'county', placeId: '08001', status: 'want', dates: [] },
        { layer: 'park', placeId: 'YELL', status: 'visited', dates: ['2019-07-04'] },
      ],
      [],
      lk,
    );
    expect(r.get('admin1:USA-3526')).toMatchObject({ explicit: 0, implied: 4, firstDate: '2024-05-01' });
    expect(r.get('country:USA')?.implied).toBe(4);
    expect(r.get('country:USA')?.firstDate).toBe('2019-07-04');
    expect(r.get('admin1:USA-3522')).toBeUndefined(); // want-to-go does not roll up
    expect(r.get('admin1:USA-3520')?.implied).toBe(3);
    expect(effectiveRank(r.get('county:49019'))).toBe(4);
  });
  it('counts camp spots as stayed/visited for their county, state and country', () => {
    const r = rollup([], [{ status: 'stayed', countryId: 'USA', admin1Id: 'USA-3526', countyId: '49019', dates: ['2026-11-01'] }], lk);
    expect(r.get('county:49019')?.implied).toBe(4);
    expect(r.get('admin1:USA-3526')?.years.has(2026)).toBe(true);
  });
});

describe('computeStats', () => {
  it('counts places, continents and camping nights', () => {
    const r = rollup(
      [
        { layer: 'admin1', placeId: 'USA-3526', status: 'visited', dates: ['2025-06-01'] },
        { layer: 'country', placeId: 'CAN', status: 'want', dates: [] },
        { layer: 'park', placeId: 'ZION', status: 'visited', dates: ['2025-06-02'] },
      ],
      [],
      lk,
    );
    const s = computeStats({
      rollups: r,
      countries: [
        { id: 'USA', t: 's', ct: 'North America' },
        { id: 'CAN', t: 's', ct: 'North America' },
        { id: 'FRA', t: 's', ct: 'Europe' },
        { id: 'GUM', t: 'd', ct: 'Oceania' },
      ],
      usStateIds: ['USA-3526', 'USA-3522'],
      admin1Total: 100,
      countyIds50: new Set(['49019', '08001']),
      parkIds: ['ZION', 'YELL'],
      stays: [{ spotId: 'a', arrive: '2025-06-01', depart: '2025-06-04' }],
      spotLand: new Map([['a', 'BLM']]),
      today: '2026-01-01',
    });
    expect(s.countries).toEqual({ been: 1, want: 1, total: 3 });
    expect(s.usStates.been).toBe(1);
    expect(s.parks.been).toBe(1);
    expect(s.nights).toBe(3);
    expect(s.nightsByLand).toEqual([{ land: 'BLM', nights: 3 }]);
    expect(s.continents.find((c) => c.name === 'North America')).toEqual({ name: 'North America', been: 1, total: 2 });
    expect(s.newByYear.find((y) => y.year === 2025)).toMatchObject({ countries: 1, states: 1, parks: 1, nights: 3 });
  });
});
