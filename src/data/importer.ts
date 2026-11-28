/** Import spots from GPX, KML, KMZ (Google My Maps) and CSV (iOverlander and similar) files. */
import type { LandManager, Spot, SpotKind } from '../db/types';
import { haversineKm } from '../domain/geo';

export interface ImportedPoint {
  name: string;
  desc: string;
  lat: number;
  lng: number;
  ele?: number;
  time?: string;
  category?: string;
  water?: boolean;
}

const childText = (el: Element, name: string): string => {
  for (const c of Array.from(el.children)) if (c.localName === name) return (c.textContent ?? '').trim();
  return '';
};
const allByLocalName = (doc: Document | Element, name: string): Element[] => Array.from(doc.getElementsByTagName('*')).filter((e) => e.localName === name);

function parseXml(text: string): Document {
  const doc = new DOMParser().parseFromString(text, 'application/xml');
  if (doc.getElementsByTagName('parsererror').length) throw new Error('The file is not valid XML.');
  return doc;
}

/** Turn HTML descriptions (common in KML) into plain text. */
export function htmlToText(s: string): string {
  if (!/[<&]/.test(s)) return s.trim();
  const withBreaks = s.replace(/<br\s*\/?>/gi, '\n').replace(/<\/(p|div|li|tr)>/gi, '\n');
  const doc = new DOMParser().parseFromString(`<body>${withBreaks}</body>`, 'text/html');
  return (doc.body.textContent ?? '').replace(/\n{3,}/g, '\n\n').trim();
}

export function parseGpx(text: string): ImportedPoint[] {
  const doc = parseXml(text);
  const pts = [...allByLocalName(doc, 'wpt')];
  // Some apps export saved places as a route; use route points if there are no waypoints.
  if (!pts.length) pts.push(...allByLocalName(doc, 'rtept'));
  return pts
    .map((w) => {
      const ele = Number(childText(w, 'ele'));
      return {
        name: childText(w, 'name'),
        desc: htmlToText([childText(w, 'desc'), childText(w, 'cmt')].filter(Boolean).filter((v, i, a) => a.indexOf(v) === i).join('\n')),
        lat: Number(w.getAttribute('lat')),
        lng: Number(w.getAttribute('lon')),
        ele: Number.isFinite(ele) && childText(w, 'ele') ? ele : undefined,
        time: childText(w, 'time') || undefined,
        category: [childText(w, 'type'), childText(w, 'sym')].filter(Boolean).join(' '),
      };
    })
    .filter(validPoint);
}

export function parseKml(text: string): ImportedPoint[] {
  const doc = parseXml(text);
  const out: ImportedPoint[] = [];
  for (const pm of allByLocalName(doc, 'Placemark')) {
    const point = allByLocalName(pm, 'Point')[0];
    if (!point) continue;
    const coords = childText(point, 'coordinates').split(/[\s]+/)[0]?.split(',').map(Number) ?? [];
    const [lng, lat, ele] = coords;
    const data: Record<string, string> = {};
    for (const d of allByLocalName(pm, 'Data')) data[(d.getAttribute('name') ?? '').toLowerCase()] = childText(d, 'value');
    const folder = pm.parentElement?.localName === 'Folder' ? childText(pm.parentElement, 'name') : '';
    out.push({
      name: childText(pm, 'name'),
      desc: htmlToText(childText(pm, 'description')),
      lat,
      lng,
      ele: Number.isFinite(ele) ? ele : undefined,
      category: [data.category, data.kind, data.type, folder].filter(Boolean).join(' '),
      water: data.water ? /^(yes|true|1)$/i.test(data.water) : undefined,
    });
  }
  return out.filter(validPoint);
}

/** Minimal CSV parser (quotes, escaped quotes, newlines in quotes). */
export function parseCsvRows(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [], field = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"' && text[i + 1] === '"') {
        field += '"';
        i++;
      } else if (c === '"') q = false;
      else field += c;
    } else if (c === '"') q = true;
    else if (c === ',') {
      row.push(field);
      field = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else field += c;
  }
  if (field || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter((r) => r.some((x) => x.trim()));
}

export function parseCsv(text: string): ImportedPoint[] {
  const rows = parseCsvRows(text.replace(/^﻿/, ''));
  if (rows.length < 2) return [];
  const head = rows[0].map((h) => h.trim().toLowerCase());
  const find = (...re: RegExp[]) => {
    for (const r of re) {
      const i = head.findIndex((h) => r.test(h));
      if (i >= 0) return i;
    }
    return -1;
  };
  const iLat = find(/^lat(itude)?$/, /^y$/, /lat/);
  const iLng = find(/^(lon|lng|long|longitude)$/, /^x$/, /lon/);
  if (iLat < 0 || iLng < 0) throw new Error('The CSV needs latitude and longitude columns.');
  const iName = find(/^name$/, /^title$/, /^location$/, /name/);
  const iDesc = find(/^description$/, /notes?/, /desc/, /comment/);
  const iCat = find(/^category$/, /^type$/, /categor/);
  const iEle = find(/^(altitude|elevation|ele)$/);
  const iWater = find(/^water$/);
  return rows
    .slice(1)
    .map((r) => ({
      name: (r[iName] ?? '').trim(),
      desc: htmlToText(r[iDesc] ?? ''),
      lat: Number(r[iLat]),
      lng: Number(r[iLng]),
      ele: iEle >= 0 && r[iEle] ? Number(r[iEle]) : undefined,
      category: iCat >= 0 ? (r[iCat] ?? '').trim() : '',
      water: iWater >= 0 ? /^(yes|true|1)/i.test(r[iWater] ?? '') : undefined,
    }))
    .filter(validPoint);
}

function validPoint(p: ImportedPoint) {
  return Number.isFinite(p.lat) && Number.isFinite(p.lng) && Math.abs(p.lat) <= 90 && Math.abs(p.lng) <= 180 && !(p.lat === 0 && p.lng === 0);
}

/** Read the first .kml file out of a .kmz (zip) archive. */
export async function unzipKmz(buf: ArrayBuffer): Promise<string> {
  const v = new DataView(buf);
  let eocd = -1;
  for (let i = buf.byteLength - 22; i >= Math.max(0, buf.byteLength - 66000); i--)
    if (v.getUint32(i, true) === 0x06054b50) {
      eocd = i;
      break;
    }
  if (eocd < 0) throw new Error('Not a valid KMZ file.');
  const count = v.getUint16(eocd + 10, true);
  let p = v.getUint32(eocd + 16, true);
  const entries: { name: string; method: number; size: number; offset: number }[] = [];
  const dec = new TextDecoder();
  for (let n = 0; n < count; n++) {
    if (v.getUint32(p, true) !== 0x02014b50) break;
    const method = v.getUint16(p + 10, true);
    const size = v.getUint32(p + 20, true);
    const nameLen = v.getUint16(p + 28, true);
    const extraLen = v.getUint16(p + 30, true);
    const commentLen = v.getUint16(p + 32, true);
    const offset = v.getUint32(p + 42, true);
    const name = dec.decode(new Uint8Array(buf, p + 46, nameLen));
    entries.push({ name, method, size, offset });
    p += 46 + nameLen + extraLen + commentLen;
  }
  const entry = entries.find((e) => /(^|\/)doc\.kml$/i.test(e.name)) ?? entries.find((e) => /\.kml$/i.test(e.name));
  if (!entry) throw new Error('No KML file inside the KMZ.');
  const lh = entry.offset;
  const start = lh + 30 + v.getUint16(lh + 26, true) + v.getUint16(lh + 28, true);
  const data = new Uint8Array(buf, start, entry.size);
  if (entry.method === 0) return dec.decode(data);
  if (entry.method !== 8) throw new Error('Unsupported KMZ compression.');
  const stream = new Response(data).body!.pipeThrough(new DecompressionStream('deflate-raw'));
  return dec.decode(await new Response(stream).arrayBuffer());
}

export async function parseImportFile(file: File): Promise<ImportedPoint[]> {
  const name = file.name.toLowerCase();
  if (name.endsWith('.kmz')) return parseKml(await unzipKmz(await file.arrayBuffer()));
  const text = await file.text();
  if (name.endsWith('.gpx') || /<gpx[\s>]/.test(text.slice(0, 2000))) return parseGpx(text);
  if (name.endsWith('.kml') || /<kml[\s>]/.test(text.slice(0, 2000))) return parseKml(text);
  if (name.endsWith('.csv') || name.endsWith('.txt')) return parseCsv(text);
  throw new Error('Choose a .gpx, .kml, .kmz or .csv file.');
}

export function guessKind(p: ImportedPoint): SpotKind {
  const t = `${p.category ?? ''} ${p.name} ${p.desc}`.toLowerCase();
  if (/hot ?spring/.test(t)) return 'hotspring';
  if (/wild ?camp|dispersed|informal|boondock|free camp|primitive/.test(t)) return 'dispersed';
  if (/campground|established camp|rv park|camp ?site|campsite/.test(t)) return 'campground';
  if (/trail ?head/.test(t)) return 'trailhead';
  if (/parking|walmart|rest area|truck stop|overnight/.test(t)) return 'parking';
  if (/view ?point|vista|overlook|scenic/.test(t)) return 'viewpoint';
  if (/\bwater\b|spring|fountain|potable/.test(t)) return 'water';
  if (/camp/.test(t)) return 'dispersed';
  return 'other';
}

export function guessLand(p: ImportedPoint): LandManager {
  const t = `${p.name} ${p.desc} ${p.category ?? ''}`;
  if (/\bBLM\b|bureau of land management/i.test(t)) return 'BLM';
  if (/national forest|\bUSFS\b|forest service|\bNF\b/i.test(t)) return 'USFS';
  if (/national park|\bNPS\b/i.test(t)) return 'NPS';
  if (/state (park|land|trust|forest)/i.test(t)) return 'State';
  return 'Unknown';
}

/** Points within 40 m of an existing spot count as duplicates. */
export function findDuplicates(points: ImportedPoint[], existing: Pick<Spot, 'lat' | 'lng'>[]): boolean[] {
  return points.map((p) => existing.some((s) => haversineKm(p.lat, p.lng, s.lat, s.lng) < 0.04));
}
