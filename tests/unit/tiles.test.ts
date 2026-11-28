import { describe, expect, it } from 'vitest';
import { countTiles, enumerateTiles, latToTileY, lngToTileX, splitBBox, fillTemplate } from '../../src/offline/tiles';
import { isTileRequest, normalizeTileUrl } from '../../src/offline/cacheKeys';

describe('tile math', () => {
  it('counts the whole world', () => {
    expect(countTiles([-180, -85, 180, 85], 0, 0)).toBe(1);
    expect(countTiles([-180, -85.05, 180, 85.05], 2, 2)).toBe(16);
    expect(countTiles([-180, -85.05, 180, 85.05], 0, 2)).toBe(1 + 4 + 16);
  });
  it('computes known tile coordinates', () => {
    // Moab, UT at z10
    expect(lngToTileX(-109.55, 10)).toBe(200);
    expect(latToTileY(38.57, 10)).toBe(392);
  });
  it('splits bboxes that cross the antimeridian', () => {
    expect(splitBBox([170, -20, -170, -10])).toEqual([
      [170, -20, 180, -10],
      [-180, -20, -170, -10],
    ]);
    const z = 4;
    const n = countTiles([170, -20, -170, -10], z, z);
    expect(n).toBeGreaterThan(0);
    expect(n).toBeLessThan(2 ** z);
  });
  it('enumerates the same number of tiles it counts', () => {
    const b: [number, number, number, number] = [-109.8, 38.4, -109.3, 38.8];
    expect([...enumerateTiles(b, 8, 12)].length).toBe(countTiles(b, 8, 12));
  });
  it('fills templates', () => {
    expect(fillTemplate('https://x/tile/{z}/{y}/{x}', { z: 3, x: 1, y: 2 })).toBe('https://x/tile/3/2/1');
  });
});

describe('cache keys', () => {
  it('drops the OpenFreeMap release segment', () => {
    expect(normalizeTileUrl('https://tiles.openfreemap.org/planet/20251105_001001_pt/14/3000/6000.pbf')).toBe(
      'https://tiles.openfreemap.org/planet/_/14/3000/6000.pbf',
    );
    const other = 'https://gis.blm.gov/arcgis/rest/services/lands/X/MapServer/tile/10/392/200';
    expect(normalizeTileUrl(other)).toBe(other);
  });
  it('recognises tile requests', () => {
    expect(isTileRequest(new URL('https://tiles.openfreemap.org/planet/20251105_001001_pt/1/0/0.pbf'))).toBe(true);
    expect(isTileRequest(new URL('https://tiles.openfreemap.org/planet'))).toBe(false);
    expect(isTileRequest(new URL('https://tiles.openfreemap.org/fonts/Noto%20Sans%20Bold/0-255.pbf'))).toBe(false);
    expect(isTileRequest(new URL('https://basemap.nationalmap.gov/arcgis/rest/services/USGSTopo/MapServer/tile/5/12/6'))).toBe(true);
  });
});
