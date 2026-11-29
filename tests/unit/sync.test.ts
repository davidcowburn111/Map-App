import 'fake-indexeddb/auto';
import { describe, expect, it, beforeEach } from 'vitest';
import { AppDB } from '../../src/db/db';
import { syncOnce, copyAllData, type PushRow, type RemoteRow, type SyncBackend } from '../../src/sync/engine';

/** In-memory stand-in for the Supabase `records` table + storage, with the same LWW rules. */
class MemoryServer {
  rows = new Map<string, RemoteRow>();
  clock = 0;
  backend(userId: string): SyncBackend {
    const srv = this;
    return {
      userId,
      async pull(since, afterTbl, afterId, limit) {
        const all = [...srv.rows.values()].sort((a, b) => (a.server_updated_at + a.tbl + a.id).localeCompare(b.server_updated_at + b.tbl + b.id));
        return all
          .filter((r) => {
            const s = since ?? '';
            return r.server_updated_at > s || (r.server_updated_at === s && (r.tbl > afterTbl || (r.tbl === afterTbl && r.id > afterId)));
          })
          .slice(0, limit);
      },
      async push(rows: PushRow[]) {
        for (const r of rows) {
          const key = `${r.tbl}:${r.id}`;
          const cur = srv.rows.get(key);
          if (cur && !(cur.client_updated_at < r.client_updated_at)) continue;
          srv.rows.set(key, { ...r, server_updated_at: new Date(Date.UTC(2030, 0, 1) + ++srv.clock).toISOString() });
        }
      },
    };
  }
}

const spot = (id: string, updatedAt: number, name = 'Spot') => ({
  id, lat: 38.6, lng: -109.6, name, autoLabel: 'near Moab', geo: {}, kind: 'dispersed' as const, status: 'stayed' as const,
  landManager: 'BLM' as const, access: 'unknown' as const, signal: [], water: false, shade: 0, level: 1, tags: [], notes: '', photoIds: [], createdAt: updatedAt, updatedAt,
});
const mark = (key: string, status: 'visited' | 'lived', updatedAt: number) => {
  const [layer, placeId] = key.split(':');
  return { key, layer: layer as 'admin1', placeId, name: placeId, status, visits: [], tripIds: [], notes: '', createdAt: updatedAt, updatedAt };
};

let n = 0;
const freshDb = async () => {
  const d = new AppDB(`test-${++n}-${Math.random()}`);
  await d.open();
  return d;
};

describe('sync engine', () => {
  let srv: MemoryServer, phone: AppDB, laptop: AppDB;
  beforeEach(async () => {
    srv = new MemoryServer();
    phone = await freshDb();
    laptop = await freshDb();
  });

  it('moves records between two devices', async () => {
    await phone.spots.put(spot('s1', Date.now()));
    await phone.marks.put(mark('admin1:USA-3526', 'visited', Date.now()));
    const r1 = await syncOnce(phone, srv.backend('u1'));
    expect(r1.pushed).toBe(2);
    const r2 = await syncOnce(laptop, srv.backend('u1'));
    expect(r2.applied).toBe(2);
    expect((await laptop.spots.get('s1'))?.name).toBe('Spot');
    expect((await laptop.marks.get('admin1:USA-3526'))?.status).toBe('visited');
    // Nothing changes when syncing again.
    expect((await syncOnce(laptop, srv.backend('u1'))).pushed).toBe(0);
  });

  it('newest edit wins and older edits are ignored', async () => {
    const t = Date.now();
    await phone.spots.put(spot('s1', t, 'old'));
    await syncOnce(phone, srv.backend('u1'));
    await syncOnce(laptop, srv.backend('u1'));
    await laptop.spots.put(spot('s1', t + 2000, 'laptop edit'));
    await phone.spots.put(spot('s1', t + 1000, 'phone edit (older)'));
    await syncOnce(laptop, srv.backend('u1'));
    await syncOnce(phone, srv.backend('u1'));
    expect((await phone.spots.get('s1'))?.name).toBe('laptop edit');
    expect(srv.rows.get('spots:s1')?.data?.name).toBe('laptop edit');
  });

  it('deletes travel as tombstones, and a later re-create wins over an older delete', async () => {
    const t = Date.now();
    await phone.marks.put(mark('admin1:X', 'visited', t));
    await syncOnce(phone, srv.backend('u1'));
    await syncOnce(laptop, srv.backend('u1'));
    await laptop.transaction('rw', laptop.marks, laptop.tombstones, async () => {
      await laptop.tombstones.put({ key: 'marks:admin1:X', table: 'marks', id: 'admin1:X', deletedAt: t + 1000 });
      await laptop.marks.delete('admin1:X');
    });
    await syncOnce(laptop, srv.backend('u1'));
    await syncOnce(phone, srv.backend('u1'));
    expect(await phone.marks.get('admin1:X')).toBeUndefined();
    // Phone marks it again later: it comes back everywhere.
    await phone.marks.put(mark('admin1:X', 'lived', t + 5000));
    await syncOnce(phone, srv.backend('u1'));
    await syncOnce(laptop, srv.backend('u1'));
    expect((await laptop.marks.get('admin1:X'))?.status).toBe('lived');
  });

  it('syncs photo details but never the files, and keeps each device\'s own files', async () => {
    const t = Date.now();
    await phone.spots.put(spot('s1', t));
    await phone.photos.put({
      id: 'p1', spotId: 's1', kind: 'photo', mime: 'image/jpeg', w: 10, h: 10, caption: 'Sunset', takenAt: t, preview: 'data:image/jpeg;base64,AA',
      original: new Blob(['full']), thumb: new Blob(['th']), galleryId: 'g1', pendingUpload: true,
      store: { provider: 'dropbox', id: 'id:abc', path: '/2026/x.jpg' }, origin: { deviceId: 'phone', deviceName: 'Android app', where: 'gallery' },
      createdAt: t, updatedAt: t,
    });
    await syncOnce(phone, srv.backend('u1'));
    const sent = srv.rows.get('photos:p1')?.data ?? {};
    expect(sent).toMatchObject({ caption: 'Sunset', store: { provider: 'dropbox' }, origin: { where: 'gallery' } });
    for (const k of ['original', 'thumb', 'blob', 'galleryId', 'pendingUpload']) expect(sent).not.toHaveProperty(k);
    await syncOnce(laptop, srv.backend('u1'));
    expect((await laptop.photos.get('p1'))?.caption).toBe('Sunset');
    // A caption edited on the laptop comes back to the phone without losing the phone's own files.
    const lp = (await laptop.photos.get('p1'))!;
    await laptop.photos.put({ ...lp, caption: 'Sunset at camp', updatedAt: t + 5000 });
    await syncOnce(laptop, srv.backend('u1'));
    await syncOnce(phone, srv.backend('u1'));
    const pp = (await phone.photos.get('p1'))!;
    expect(pp.caption).toBe('Sunset at camp');
    expect(pp.galleryId).toBe('g1');
    expect(pp.original).toBeTruthy();
  });

  it('syncs account-wide settings but not per-device ones', async () => {
    await phone.kv.put({ key: 'settings', value: { units: 'km', basemap: 'topo', currency: 'CAD' } });
    await phone.kv.put({ key: 'settingsUpdatedAt', value: Date.now() });
    await syncOnce(phone, srv.backend('u1'));
    await laptop.kv.put({ key: 'settings', value: { basemap: 'offline' } });
    await syncOnce(laptop, srv.backend('u1'));
    expect((await laptop.kv.get('settings'))?.value).toEqual({ basemap: 'offline', units: 'km', currency: 'CAD' });
  });

  it('pages through large pulls', async () => {
    const t = Date.now();
    await phone.marks.bulkPut(Array.from({ length: 2300 }, (_, i) => mark(`county:${String(i).padStart(5, '0')}`, 'visited', t + i)));
    await syncOnce(phone, srv.backend('u1'));
    const r = await syncOnce(laptop, srv.backend('u1'));
    expect(r.pulled).toBe(2300);
    expect(await laptop.marks.count()).toBe(2300);
  });

  it('copies guest data into an account database', async () => {
    await phone.spots.put(spot('g1', 1));
    const n2 = await copyAllData(phone, laptop);
    expect(n2).toBe(1);
    expect((await laptop.spots.get('g1'))!.updatedAt).toBeGreaterThan(1);
  });
});
