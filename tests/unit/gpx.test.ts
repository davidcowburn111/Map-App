// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { spotsToGpx, spotsToKml } from '../../src/data/gpx';
import { findDuplicates, guessKind, guessLand, parseCsv, parseGpx, parseKml, unzipKmz } from '../../src/data/importer';
import type { Spot } from '../../src/db/types';

const spot: Spot = {
  id: 's1', lat: 38.62, lng: -109.68, altitudeM: 1400, autoLabel: '7.8 mi NW of Moab · Grand Co., UT', geo: {}, kind: 'dispersed', status: 'stayed',
  landManager: 'BLM', access: 'high-clearance', maxRigFt: 25, signal: [{ carrier: 'Verizon', bars: 2 }], water: false, shade: 1, level: 2, rating: 4,
  tags: ['views'], notes: 'Watch for "washboard" & ruts <careful>', photoIds: [], createdAt: Date.UTC(2026, 10, 1), updatedAt: 1,
};

describe('export', () => {
  it('writes GPX waypoints that round-trip through the importer', () => {
    const gpx = spotsToGpx([spot, { ...spot, id: 's2', name: 'Secret cove', lat: 37.1, lng: -110.2, status: 'want' }], { route: [{ name: 'Route', coords: [[-109.68, 38.62], [-110.2, 37.1]] }] });
    expect(gpx).toContain('<sym>Campground</sym>');
    expect(gpx).toContain('&quot;washboard&quot; &amp; ruts &lt;careful&gt;');
    expect(gpx).toContain('<trkpt lat="37.100000" lon="-110.200000">');
    const back = parseGpx(gpx);
    expect(back).toHaveLength(2);
    expect(back[0]).toMatchObject({ name: spot.autoLabel, lat: 38.62, lng: -109.68, ele: 1400 });
    expect(back[1].name).toBe('Secret cove');
  });
  it('writes KML placemarks with styles that round-trip', () => {
    const kml = spotsToKml([spot], { extraPoints: [{ name: 'Planned stop', lat: 37, lng: -111 }] });
    expect(kml).toContain('<styleUrl>#stayed</styleUrl>');
    const back = parseKml(kml);
    expect(back.map((p) => p.name)).toEqual([spot.autoLabel, 'Planned stop']);
    expect(back[0].desc).toContain('BLM');
  });
});

describe('import', () => {
  it('reads Google My Maps style KML with HTML descriptions and folders', () => {
    const kml = `<?xml version="1.0"?><kml xmlns="http://www.opengis.net/kml/2.2"><Document><Folder><name>Hot springs</name>
      <Placemark><name>Pool</name><description><![CDATA[Nice soak<br>Free]]></description><Point><coordinates>-115.5,44.1,0</coordinates></Point></Placemark>
      <Placemark><name>No point</name><LineString><coordinates>0,0 1,1</coordinates></LineString></Placemark>
    </Folder></Document></kml>`;
    const pts = parseKml(kml);
    expect(pts).toHaveLength(1);
    expect(pts[0]).toMatchObject({ name: 'Pool', lat: 44.1, lng: -115.5, desc: 'Nice soak\nFree' });
    expect(guessKind(pts[0])).toBe('hotspring');
  });
  it('reads iOverlander-style CSV', () => {
    const csv = 'Location,Name,Category,Description,Latitude,Longitude,Altitude,Water\n"Utah, USA",BLM spot by river,Wild Camping,"Quiet, flat, ""free""",38.71,-109.9,1300,Yes\n,Bad row,x,y,abc,def,,\n';
    const pts = parseCsv(csv);
    expect(pts).toHaveLength(1);
    expect(pts[0]).toMatchObject({ name: 'BLM spot by river', lat: 38.71, lng: -109.9, ele: 1300, water: true, desc: 'Quiet, flat, "free"' });
    expect(guessKind(pts[0])).toBe('dispersed');
    expect(guessLand(pts[0])).toBe('BLM');
  });
  it('unzips a KMZ (deflate)', async () => {
    // Build a one-file zip with CompressionStream to mimic Google My Maps' .kmz export.
    const kml = new TextEncoder().encode('<kml><Placemark><name>Z</name><Point><coordinates>-100,40</coordinates></Point></Placemark></kml>');
    const deflated = new Uint8Array(await new Response(new Response(kml).body!.pipeThrough(new CompressionStream('deflate-raw'))).arrayBuffer());
    const name = new TextEncoder().encode('doc.kml');
    const local = new Uint8Array(30 + name.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(8, 8, true);
    lv.setUint32(18, deflated.length, true);
    lv.setUint32(22, kml.length, true);
    lv.setUint16(26, name.length, true);
    local.set(name, 30);
    const central = new Uint8Array(46 + name.length);
    const cv = new DataView(central.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(10, 8, true);
    cv.setUint32(20, deflated.length, true);
    cv.setUint32(24, kml.length, true);
    cv.setUint16(28, name.length, true);
    cv.setUint32(42, 0, true);
    central.set(name, 46);
    const end = new Uint8Array(22);
    const ev = new DataView(end.buffer);
    ev.setUint32(0, 0x06054b50, true);
    ev.setUint16(8, 1, true);
    ev.setUint16(10, 1, true);
    ev.setUint32(12, central.length, true);
    ev.setUint32(16, local.length + deflated.length, true);
    const zip = new Uint8Array([...local, ...deflated, ...central, ...end]);
    const text = await unzipKmz(zip.buffer);
    expect(parseKml(text)[0]).toMatchObject({ name: 'Z', lat: 40, lng: -100 });
  });
  it('flags points within 40 m of existing spots as duplicates', () => {
    expect(findDuplicates([{ name: 'a', desc: '', lat: 38.62001, lng: -109.68001 }, { name: 'b', desc: '', lat: 38.7, lng: -109.68 }], [spot])).toEqual([true, false]);
  });
  it('rejects files without coordinates', () => {
    expect(() => parseCsv('name,notes\na,b')).toThrow(/latitude/);
  });
});
