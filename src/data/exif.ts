/** Minimal EXIF reader for JPEG photos: when it was taken and where (no library needed). */

export interface ExifInfo {
  /** "YYYY-MM-DDTHH:MM:SS" in the camera's local time, if present. */
  taken?: string;
  lat?: number;
  lng?: number;
}

export function readExif(buf: ArrayBuffer): ExifInfo {
  const v = new DataView(buf);
  if (v.byteLength < 4 || v.getUint16(0) !== 0xffd8) return {};
  let p = 2;
  while (p + 4 < v.byteLength) {
    const marker = v.getUint16(p);
    const len = v.getUint16(p + 2);
    if (marker === 0xffe1 && v.getUint32(p + 4) === 0x45786966 /* "Exif" */) return parseTiff(v, p + 10);
    if ((marker & 0xff00) !== 0xff00 || marker === 0xffda) break; // start of scan: no more metadata
    p += 2 + len;
  }
  return {};
}

function parseTiff(v: DataView, start: number): ExifInfo {
  const little = v.getUint16(start) === 0x4949;
  const u16 = (o: number) => v.getUint16(start + o, little);
  const u32 = (o: number) => v.getUint32(start + o, little);
  if (u16(2) !== 42) return {};
  const out: ExifInfo = {};

  const readIfd = (off: number) => {
    const entries = new Map<number, { type: number; count: number; valueOff: number }>();
    if (start + off + 2 > v.byteLength) return entries;
    const n = u16(off);
    for (let i = 0; i < n; i++) {
      const e = off + 2 + i * 12;
      if (start + e + 12 > v.byteLength) break;
      entries.set(u16(e), { type: u16(e + 2), count: u32(e + 4), valueOff: e + 8 });
    }
    return entries;
  };
  const ascii = (e: { count: number; valueOff: number }) => {
    const off = e.count > 4 ? u32(e.valueOff) : e.valueOff;
    let s = '';
    for (let i = 0; i < e.count - 1 && start + off + i < v.byteLength; i++) s += String.fromCharCode(v.getUint8(start + off + i));
    return s;
  };
  const rationals = (e: { count: number; valueOff: number }) => {
    const off = u32(e.valueOff);
    const vals: number[] = [];
    for (let i = 0; i < e.count; i++) {
      const num = u32(off + i * 8), den = u32(off + i * 8 + 4);
      vals.push(den ? num / den : 0);
    }
    return vals;
  };

  const ifd0 = readIfd(u32(4));
  const exifPtr = ifd0.get(0x8769);
  if (exifPtr) {
    const exif = readIfd(u32(exifPtr.valueOff));
    const dt = exif.get(0x9003) ?? exif.get(0x9004) ?? ifd0.get(0x0132);
    if (dt) {
      const m = /^(\d{4}):(\d{2}):(\d{2}) (\d{2}):(\d{2}):(\d{2})/.exec(ascii(dt));
      if (m && m[1] !== '0000') out.taken = `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}`;
    }
  } else {
    const dt = ifd0.get(0x0132);
    const m = dt ? /^(\d{4}):(\d{2}):(\d{2}) (\d{2}):(\d{2}):(\d{2})/.exec(ascii(dt)) : null;
    if (m) out.taken = `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}`;
  }
  const gpsPtr = ifd0.get(0x8825);
  if (gpsPtr) {
    const gps = readIfd(u32(gpsPtr.valueOff));
    const latRef = gps.get(1), lat = gps.get(2), lngRef = gps.get(3), lng = gps.get(4);
    if (lat && lng && lat.count === 3 && lng.count === 3) {
      const dms = (a: number[]) => a[0] + a[1] / 60 + a[2] / 3600;
      let la = dms(rationals(lat)), lo = dms(rationals(lng));
      if (latRef && ascii({ ...latRef, count: 2 }) === 'S') la = -la;
      if (lngRef && ascii({ ...lngRef, count: 2 }) === 'W') lo = -lo;
      if (Number.isFinite(la) && Number.isFinite(lo) && (la !== 0 || lo !== 0)) {
        out.lat = Math.round(la * 1e6) / 1e6;
        out.lng = Math.round(lo * 1e6) / 1e6;
      }
    }
  }
  return out;
}

/** When a photo was taken: EXIF date if available, else the file's modified time. */
export async function photoTakenAt(file: Blob & { lastModified?: number }): Promise<{ takenAt: number; lat?: number; lng?: number }> {
  try {
    const head = await file.slice(0, 256 * 1024).arrayBuffer();
    const ex = readExif(head);
    if (ex.taken) return { takenAt: new Date(ex.taken).getTime(), lat: ex.lat, lng: ex.lng };
    return { takenAt: file.lastModified ?? Date.now(), lat: ex.lat, lng: ex.lng };
  } catch {
    return { takenAt: file.lastModified ?? Date.now() };
  }
}
