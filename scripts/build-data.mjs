#!/usr/bin/env node
// Builds the offline map data bundled with the app (public/data, public/fonts, public/styles).
// Run with `npm run data`. Outputs are committed; CI never runs this.
//
// Flags:
//   --accept-id-changes   allow IDs to disappear from a layer (user data keys off these IDs!)

import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const mapshaper = require('mapshaper');
const topojson = require('topojson-client');

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CACHE = path.join(ROOT, '.cache', 'src');
const OUT = path.join(ROOT, 'public', 'data');
const FONTS_OUT = path.join(ROOT, 'public', 'fonts', 'noto-sans-regular');
const STYLES_OUT = path.join(ROOT, 'public', 'styles');
const SNAPSHOTS = path.join(ROOT, 'scripts', 'id-snapshots');
const ACCEPT_ID_CHANGES = process.argv.includes('--accept-id-changes');

// Pinned sources. Changing these can change IDs — the ID guard below will tell you.
const NE_REF = 'ca96624a56bd078437bca8184e78163e5039ad19';
const NE_BASE = `https://raw.githubusercontent.com/nvkelso/natural-earth-vector/${NE_REF}/geojson`;
const OFM_STYLES_REF = '006ea5796803ba2df4330888836cb0a8f17473b4';
const OFM_STYLE_URL = `https://raw.githubusercontent.com/hyperknot/openfreemap-styles/${OFM_STYLES_REF}/styles/liberty/style.json`;
const FONTS_REF = '028c18f713baecad011301ff7a69acc39bcc2ae7';
const FONTS_BASE = `https://raw.githubusercontent.com/protomaps/basemaps-assets/${FONTS_REF}/fonts`;
const GLYPH_RANGES = ['0-255', '256-511', '8192-8447'];

// Countries whose Natural Earth admin-1 units are too fine-grained to be useful on a
// travel map (e.g. 232 UK council areas). We merge them into the named field instead.
const ADMIN1_DISSOLVE = {
  GBR: { field: 'geonunit', type: 'Country' },
  FRA: { field: 'region', type: 'Region' },
  ITA: { field: 'region', type: 'Region' },
  ESP: { field: 'region', type: 'Autonomous community' },
  SVN: { field: 'region', type: 'Statistical region' },
  LVA: { field: 'region', type: 'Region' },
  PHL: { field: 'region', type: 'Region' },
  MLT: { field: 'region', type: 'Region' },
};

// Raw-size budgets in KB (gzip sizes are printed too). Build fails above 1.25x.
const BUDGET_KB = {
  'world.topo.json': 1500,
  'counties.topo.json': 900,
  'cities.json': 700,
  'parks.json': 15,
  'parks.topo.json': 120,
  'lakes.topo.json': 200,
  'manifest.json': 120,
};

const log = (...a) => console.log('[data]', ...a);
const round = (n, d = 4) => (n == null || Number.isNaN(n) ? null : Math.round(n * 10 ** d) / 10 ** d);
const slug = (s) =>
  String(s)
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');

async function fetchCached(url, file) {
  const dest = path.join(CACHE, file);
  if (fs.existsSync(dest) && fs.statSync(dest).size > 0) return dest;
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  log('downloading', url);
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url} -> HTTP ${res.status}`);
  fs.writeFileSync(dest, Buffer.from(await res.arrayBuffer()));
  return dest;
}

const readJson = (p) => JSON.parse(fs.readFileSync(p, 'utf8'));

// ---------- geometry helpers (full-resolution point-in-polygon for the city join) ----------
function bboxOf(geom) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  const polys = geom.type === 'Polygon' ? [geom.coordinates] : geom.coordinates;
  for (const poly of polys)
    for (const [x, y] of poly[0]) {
      if (x < minX) minX = x;
      if (y < minY) minY = y;
      if (x > maxX) maxX = x;
      if (y > maxY) maxY = y;
    }
  return [minX, minY, maxX, maxY];
}
function ringContains(ring, x, y) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
function geomContains(geom, x, y) {
  const polys = geom.type === 'Polygon' ? [geom.coordinates] : geom.coordinates;
  for (const poly of polys) {
    if (!ringContains(poly[0], x, y)) continue;
    let inHole = false;
    for (let h = 1; h < poly.length; h++) if (ringContains(poly[h], x, y)) inHole = true;
    if (!inHole) return true;
  }
  return false;
}

// ---------- output helpers ----------
const report = [];
function writeOut(name, content) {
  const buf = Buffer.from(typeof content === 'string' ? content : JSON.stringify(content));
  fs.writeFileSync(path.join(OUT, name), buf);
  const gz = zlib.gzipSync(buf, { level: 9 }).length;
  report.push({ name, raw: buf.length, gz });
  return { raw: buf.length, gz };
}

function guardIds(layer, ids) {
  fs.mkdirSync(SNAPSHOTS, { recursive: true });
  const file = path.join(SNAPSHOTS, `${layer}.txt`);
  const sorted = [...new Set(ids)].sort();
  if (sorted.length !== ids.length) throw new Error(`${layer}: duplicate IDs`);
  if (fs.existsSync(file)) {
    const prev = fs.readFileSync(file, 'utf8').split('\n').filter(Boolean);
    const now = new Set(sorted);
    const gone = prev.filter((id) => !now.has(id));
    if (gone.length && !ACCEPT_ID_CHANGES) {
      throw new Error(
        `${layer}: ${gone.length} IDs disappeared (e.g. ${gone.slice(0, 5).join(', ')}). ` +
          'Saved places key off these IDs. Re-run with --accept-id-changes only if you are sure.',
      );
    }
    if (gone.length) log(`WARNING ${layer}: ${gone.length} IDs removed (accepted)`);
  }
  fs.writeFileSync(file, sorted.join('\n') + '\n');
}

// Drop null-valued properties from TopoJSON geometries (saves ~5-10%).
function stripNulls(topo) {
  for (const obj of Object.values(topo.objects))
    for (const g of obj.geometries || [])
      if (g.properties) for (const k of Object.keys(g.properties)) if (g.properties[k] == null) delete g.properties[k];
  return topo;
}

async function ms(commands, input) {
  const out = await mapshaper.applyCommands(commands, input);
  return out;
}

// ---------- layers ----------
function countryType(t) {
  if (t === 'Sovereign country' || t === 'Country' || t === 'Sovereignty') return 's';
  if (t === 'Dependency' || t === 'Lease') return 'd';
  return 'x'; // Disputed / Indeterminate
}

async function buildWorld() {
  const c0 = readJson(await fetchCached(`${NE_BASE}/ne_10m_admin_0_countries.geojson`, 'ne_10m_admin_0_countries.geojson'));
  const a1 = readJson(await fetchCached(`${NE_BASE}/ne_10m_admin_1_states_provinces.geojson`, 'ne_10m_admin_1_states_provinces.geojson'));

  const countries = c0.features.map((f) => {
    const p = f.properties;
    return {
      type: 'Feature',
      properties: {
        id: p.ADM0_A3,
        n: p.NAME,
        sov: p.SOV_A3,
        t: countryType(p.TYPE),
        ct: p.CONTINENT,
        sr: p.SUBREGION,
        lx: round(p.LABEL_X, 3),
        ly: round(p.LABEL_Y, 3),
        ml: p.MIN_LABEL,
      },
      geometry: f.geometry,
    };
  });
  const countryIds = new Set(countries.map((f) => f.properties.id));
  const countryName = Object.fromEntries(countries.map((f) => [f.properties.id, f.properties.n]));

  const origToGid = new Map();
  const admin1 = a1.features.map((f) => {
    const p = f.properties;
    const dis = ADMIN1_DISSOLVE[p.adm0_a3];
    const disVal = dis ? p[dis.field] : null;
    let props;
    if (dis && disVal) {
      props = { gid: `${p.adm0_a3}~${slug(disVal)}`, n: disVal, c: p.adm0_a3, t: dis.type, p: null, fips: null, lx: null, ly: null, ne: null };
    } else {
      const name = p.name || p.name_en || p.gn_name || `${countryName[p.adm0_a3] || p.admin} (other)`;
      props = {
        gid: p.adm1_code,
        n: name,
        c: p.adm0_a3,
        t: p.type_en || p.type || null,
        p: p.postal || null,
        fips: p.adm0_a3 === 'USA' && p.fips ? p.fips.slice(2) : null,
        lx: round(p.longitude, 3),
        ly: round(p.latitude, 3),
        ne: p.ne_id,
      };
    }
    if (!countryIds.has(props.c)) throw new Error(`admin1 ${p.adm1_code} has unknown country ${props.c}`);
    origToGid.set(p.adm1_code, props.gid);
    return { type: 'Feature', properties: props, geometry: f.geometry, _orig: p };
  });

  const input = {
    'countries.json': JSON.stringify({ type: 'FeatureCollection', features: countries }),
    'admin1.json': JSON.stringify({ type: 'FeatureCollection', features: admin1.map(({ _orig, ...f }) => f) }),
  };
  const out = await ms(
    [
      '-i countries.json admin1.json combine-files snap',
      '-dissolve gid target=admin1 copy-fields=n,c,t,p,fips,lx,ly,ne name=admin1',
      `-each "if (lx == null) { lx = Math.round(this.innerX*1000)/1000; ly = Math.round(this.innerY*1000)/1000 }" target=admin1`,
      '-rename-fields id=gid target=admin1',
      '-simplify weighted 4.5% keep-shapes',
      '-o format=topojson quantization=100000 target=countries,admin1 world.topo.json',
    ].join(' '),
    input,
  );
  const topo = stripNulls(JSON.parse(out['world.topo.json']));
  writeOut('world.topo.json', topo);

  const admin1Out = topojson.feature(topo, topo.objects.admin1).features.map((f) => f.properties);
  const countriesOut = topojson.feature(topo, topo.objects.countries).features.map((f) => f.properties);
  guardIds('countries', countriesOut.map((p) => p.id));
  guardIds('admin1', admin1Out.map((p) => p.id));
  return { countries: countriesOut, admin1: admin1Out, admin1Full: admin1, countriesFull: countries, origToGid };
}

async function buildCities(admin1Full, countriesFull, origToGid, countryIds) {
  const countryBoxes = countriesFull.map((f) => ({ f, bbox: bboxOf(f.geometry) }));
  const src = readJson(await fetchCached(`${NE_BASE}/ne_10m_populated_places_simple.geojson`, 'ne_10m_populated_places_simple.geojson'));
  const byCountry = new Map();
  for (const f of admin1Full) {
    const c = f._orig.adm0_a3;
    if (!byCountry.has(c)) byCountry.set(c, []);
    byCountry.get(c).push({ f, bbox: bboxOf(f.geometry) });
  }
  let viaPip = 0, viaName = 0, viaNearest = 0, unknownCountry = 0;
  const rows = [];
  for (const city of src.features) {
    const p = city.properties;
    const [x, y] = city.geometry.coordinates;
    let c = p.adm0_a3;
    if (!countryIds.has(c)) {
      // e.g. South Sudan is SDS in admin-0 but SSD in populated places; Svalbard sits inside NOR.
      unknownCountry++;
      const hit = countryBoxes.find(({ f, bbox }) => x >= bbox[0] && x <= bbox[2] && y >= bbox[1] && y <= bbox[3] && geomContains(f.geometry, x, y));
      c = hit ? hit.f.properties.id : null;
      if (!c) log(`WARNING city ${p.name} (${p.adm0_a3}) matched no country`);
    }
    let a1 = null;
    const cands = (c && byCountry.get(c)) || [];
    for (const { f, bbox } of cands) {
      if (x < bbox[0] || x > bbox[2] || y < bbox[1] || y > bbox[3]) continue;
      if (geomContains(f.geometry, x, y)) {
        a1 = origToGid.get(f._orig.adm1_code);
        viaPip++;
        break;
      }
    }
    if (!a1 && p.adm1name) {
      const hit = cands.find(({ f }) => f._orig.name === p.adm1name || f._orig.name_en === p.adm1name);
      if (hit) {
        a1 = origToGid.get(hit.f._orig.adm1_code);
        viaName++;
      }
    }
    if (!a1 && cands.length) {
      let best = null, bd = Infinity;
      for (const { f } of cands) {
        const lx = f._orig.longitude, ly = f._orig.latitude;
        const d = (lx - x) ** 2 + (ly - y) ** 2;
        if (d < bd) {
          bd = d;
          best = f;
        }
      }
      a1 = origToGid.get(best._orig.adm1_code);
      viaNearest++;
    }
    const cap = p.adm0cap ? 2 : p.featurecla && p.featurecla.startsWith('Admin-1 capital') ? 1 : 0;
    rows.push([String(p.ne_id), p.name, c, a1, round(x, 4), round(y, 4), p.min_zoom, p.pop_max, cap]);
  }
  log(`cities: ${rows.length} (admin-1 by polygon ${viaPip}, by name ${viaName}, nearest ${viaNearest}; country fixed by polygon ${unknownCountry})`);
  writeOut('cities.json', { fields: ['id', 'n', 'c', 'a1', 'lng', 'lat', 'z', 'pop', 'cap'], rows });
  guardIds('cities', rows.map((r) => r[0]));
  return rows;
}

function countyName(fips, name) {
  const st = fips.slice(0, 2);
  const code = Number(fips.slice(2));
  if (st === '22') return `${name} Parish`;
  if (st === '02') return name;
  if (code >= 500 && ['51', '24', '29', '32'].includes(st)) return `${name} (city)`;
  if (['72', '78', '66', '60', '69'].includes(st)) return name; // territories: municipios/districts
  return `${name} County`;
}

async function buildCounties() {
  const us = readJson(path.join(ROOT, 'node_modules', 'us-atlas', 'counties-10m.json'));
  const fc = topojson.feature(us, us.objects.counties);
  const features = fc.features.map((f) => ({
    type: 'Feature',
    properties: { id: String(f.id), n: countyName(String(f.id), f.properties.name), s: String(f.id).slice(0, 2) },
    geometry: f.geometry,
  }));
  const out = await ms(
    '-i counties.json -simplify weighted 75% keep-shapes -o format=topojson quantization=100000 counties.topo.json',
    { 'counties.json': JSON.stringify({ type: 'FeatureCollection', features }) },
  );
  writeOut('counties.topo.json', stripNulls(JSON.parse(out['counties.topo.json'])));
  guardIds('counties', features.map((f) => f.properties.id));
  return features.map((f) => f.properties);
}

async function buildParks() {
  const list = readJson(path.join(ROOT, 'scripts', 'sources', 'us-national-parks.json'));
  if (list.length !== 63) log(`WARNING: national parks list has ${list.length} entries (expected 63)`);
  const codes = new Set(list.map((p) => p.code));
  const src = readJson(await fetchCached(`${NE_BASE}/ne_10m_parks_and_protected_lands_area.geojson`, 'ne_10m_parks_and_protected_lands_area.geojson'));
  const polys = src.features
    .filter((f) => codes.has(f.properties.unit_code))
    .map((f) => ({ type: 'Feature', properties: { id: f.properties.unit_code }, geometry: f.geometry }));
  const out = await ms(
    '-i parks.json -dissolve id -simplify weighted 30% keep-shapes -o format=topojson quantization=100000 parks.topo.json',
    { 'parks.json': JSON.stringify({ type: 'FeatureCollection', features: polys }) },
  );
  writeOut('parks.topo.json', out['parks.topo.json']);
  writeOut(
    'parks.json',
    list.map((p) => ({ id: p.code, n: p.name, st: p.states, lng: p.lng, lat: p.lat, y: p.est, poly: polys.some((f) => f.properties.id === p.code) })),
  );
  guardIds('parks', list.map((p) => p.code));
  log(`parks: ${list.length} points, ${new Set(polys.map((f) => f.properties.id)).size} with polygons`);
  return list;
}

async function buildLakes() {
  const src = readJson(await fetchCached(`${NE_BASE}/ne_50m_lakes.geojson`, 'ne_50m_lakes.geojson'));
  const features = src.features.map((f) => ({ type: 'Feature', properties: {}, geometry: f.geometry }));
  const out = await ms('-i lakes.json -simplify weighted 40% keep-shapes -o format=topojson quantization=50000 lakes.topo.json', {
    'lakes.json': JSON.stringify({ type: 'FeatureCollection', features }),
  });
  writeOut('lakes.topo.json', out['lakes.topo.json']);
}

async function vendorFontsAndStyle() {
  fs.mkdirSync(FONTS_OUT, { recursive: true });
  for (const r of GLYPH_RANGES) {
    const src = await fetchCached(`${FONTS_BASE}/${encodeURIComponent('Noto Sans Regular')}/${r}.pbf`, `fonts/noto-sans-regular/${r}.pbf`);
    fs.copyFileSync(src, path.join(FONTS_OUT, `${r}.pbf`));
  }
  fs.writeFileSync(
    path.join(FONTS_OUT, 'LICENSE.txt'),
    'Noto Sans glyphs (Copyright Google LLC) are licensed under the SIL Open Font License 1.1: https://openfontlicense.org\n' +
      `Glyph PBFs from github.com/protomaps/basemaps-assets @ ${FONTS_REF}\n`,
  );

  fs.mkdirSync(STYLES_OUT, { recursive: true });
  const style = readJson(await fetchCached(OFM_STYLE_URL, 'ofm-liberty.json'));
  const text = JSON.stringify(style).replaceAll('__TILEJSON_DOMAIN__', 'tiles.openfreemap.org');
  const s = JSON.parse(text);
  s.layers = s.layers.filter((l) => l.type !== 'background');
  fs.writeFileSync(path.join(STYLES_OUT, 'ofm-liberty.json'), JSON.stringify(s));
  log(`style: ${s.layers.length} layers, fonts: ${GLYPH_RANGES.join(', ')}`);
}

function buildManifest({ countries, admin1, counties, parks, cities }) {
  const sovereign = countries.filter((c) => c.t === 's');
  const continents = {};
  for (const c of sovereign) continents[c.ct] = (continents[c.ct] || 0) + 1;
  const admin1ByCountry = {};
  for (const a of admin1) admin1ByCountry[a.c] = (admin1ByCountry[a.c] || 0) + 1;
  const fipsToAdmin1 = {};
  const postalToAdmin1 = {};
  for (const a of admin1) {
    if (a.c === 'USA' && a.fips) fipsToAdmin1[a.fips] = a.id;
    if (a.c === 'USA' && a.p) postalToAdmin1[a.p] = a.id;
  }
  const countiesByState = {};
  for (const c of counties) countiesByState[c.s] = (countiesByState[c.s] || 0) + 1;
  const stateFips = Object.keys(fipsToAdmin1);
  const counties50 = counties.filter((c) => stateFips.includes(c.s)).length;
  const manifest = {
    schema: 1,
    sources: { naturalEarth: NE_REF, usAtlas: '3.0.1 (2017 Census counties)', ofmStyles: OFM_STYLES_REF, fonts: FONTS_REF },
    totals: {
      countries: countries.length,
      sovereign: sovereign.length,
      admin1: admin1.length,
      usStates: Object.keys(fipsToAdmin1).length,
      counties: counties.length,
      counties50: counties50,
      parks: parks.length,
      cities: cities.length,
    },
    continents,
    admin1ByCountry,
    countiesByState,
    fipsToAdmin1,
    postalToAdmin1,
  };
  writeOut('manifest.json', manifest);
  return manifest;
}

async function main() {
  fs.mkdirSync(OUT, { recursive: true });
  const t0 = Date.now();
  const world = await buildWorld();
  log(`countries: ${world.countries.length}, admin1: ${world.admin1.length}`);
  const cities = await buildCities(world.admin1Full, world.countriesFull, world.origToGid, new Set(world.countries.map((c) => c.id)));
  const counties = await buildCounties();
  const parks = await buildParks();
  await buildLakes();
  await vendorFontsAndStyle();
  const manifest = buildManifest({ countries: world.countries, admin1: world.admin1, counties, parks, cities });
  log('totals', manifest.totals);

  let over = false;
  console.log('\n  file                      raw KB    gzip KB   budget KB');
  for (const r of report) {
    const b = BUDGET_KB[r.name];
    const flag = b && r.raw / 1024 > b * 1.25 ? '  OVER BUDGET' : '';
    if (flag) over = true;
    console.log(`  ${r.name.padEnd(24)} ${(r.raw / 1024).toFixed(0).padStart(7)} ${(r.gz / 1024).toFixed(0).padStart(9)} ${String(b ?? '-').padStart(10)}${flag}`);
  }
  log(`done in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
  if (over) {
    console.error('One or more files are over budget; adjust simplification.');
    process.exit(1);
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
