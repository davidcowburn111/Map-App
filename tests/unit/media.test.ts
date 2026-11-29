import { describe, expect, it } from 'vitest';
import { readExif } from '../../src/data/exif';
import { mp4CreationTime } from '../../src/media/process';

/** A tiny big-endian JPEG with an EXIF date and GPS position. */
function jpegWithExif(date: string, lat: [number, number, number], latRef: 'N' | 'S', lng: [number, number, number], lngRef: 'E' | 'W'): ArrayBuffer {
  const tiff = new DataView(new ArrayBuffer(178));
  let o = 0;
  const u16 = (v: number) => (tiff.setUint16(o, v), (o += 2));
  const u32 = (v: number) => (tiff.setUint32(o, v), (o += 4));
  const entry = (tag: number, type: number, count: number, value: number) => (u16(tag), u16(type), u32(count), u32(value));
  // Header
  u16(0x4d4d), u16(42), u32(8);
  // IFD0 @8: Exif pointer, GPS pointer
  u16(2), entry(0x8769, 4, 1, 38), entry(0x8825, 4, 1, 56), u32(0);
  // Exif IFD @38: DateTimeOriginal
  u16(1), entry(0x9003, 2, 20, 110), u32(0);
  // GPS IFD @56
  u16(4);
  u16(1), u16(2), u32(2), tiff.setUint8(o, latRef.charCodeAt(0)), (o += 4);
  entry(2, 5, 3, 130);
  u16(3), u16(2), u32(2), tiff.setUint8(o, lngRef.charCodeAt(0)), (o += 4);
  entry(4, 5, 3, 154);
  u32(0);
  // @110 date string
  for (const ch of `${date}\0`) tiff.setUint8(o++, ch.charCodeAt(0));
  // @130 / @154 rationals
  for (const v of [...lat, ...lng]) u32(Math.round(v * 100)), u32(100);
  const head = [0xff, 0xd8, 0xff, 0xe1];
  const app1Len = 2 + 6 + tiff.byteLength;
  const out = new Uint8Array(head.length + app1Len + 2);
  out.set(head, 0);
  out[4] = app1Len >> 8;
  out[5] = app1Len & 0xff;
  out.set([0x45, 0x78, 0x69, 0x66, 0, 0], 6);
  out.set(new Uint8Array(tiff.buffer), 12);
  out.set([0xff, 0xd9], 12 + tiff.byteLength);
  return out.buffer;
}

describe('photo and video dates', () => {
  it('reads when and where a photo was taken from EXIF', () => {
    const buf = jpegWithExif('2026:07:04 18:30:05', [38, 34, 21.6], 'N', [109, 33, 0], 'W');
    const ex = readExif(buf);
    expect(ex.taken).toBe('2026-07-04T18:30:05');
    expect(ex.lat).toBeCloseTo(38.572667, 5);
    expect(ex.lng).toBeCloseTo(-109.55, 4);
  });

  it('ignores files that are not JPEGs or have no EXIF', () => {
    expect(readExif(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 0]).buffer)).toEqual({});
    expect(readExif(new Uint8Array([0xff, 0xd8, 0xff, 0xda, 0, 4, 0, 0]).buffer)).toEqual({});
  });

  it('reads the recording time of an MP4 video', () => {
    const when = Date.UTC(2026, 4, 3, 15, 20, 0);
    const b = new Uint8Array(64);
    const v = new DataView(b.buffer);
    b.set([0, 0, 0, 16, 0x66, 0x74, 0x79, 0x70], 0); // ftyp
    b.set([0, 0, 0, 40, 0x6d, 0x6f, 0x6f, 0x76], 16); // moov
    b.set([0, 0, 0, 32, 0x6d, 0x76, 0x68, 0x64], 24); // mvhd, version 0
    v.setUint32(36, when / 1000 + 2082844800);
    expect(mp4CreationTime(b.buffer)).toBe(when);
    expect(mp4CreationTime(new Uint8Array(64).buffer)).toBeNull();
  });
});
