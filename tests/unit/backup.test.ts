import 'fake-indexeddb/auto';
import { describe, expect, it, beforeEach } from 'vitest';
import { db } from '../../src/db/db';
import { buildBackup, parseBackup, restoreBackup } from '../../src/db/backup';
import { addVisit, checkIn, checkOut, createSpot, saveTrip, setMarkStatus, deleteTrip } from '../../src/db/repo';
import { todayISO } from '../../src/domain/dates';

const spotData = {
  lat: 38.6, lng: -109.6, autoLabel: '5 mi NW of Moab · Grand Co., UT', geo: { admin1Id: 'USA-3526' }, kind: 'dispersed' as const,
  status: 'scouted' as const, landManager: 'BLM' as const, access: 'high-clearance' as const, signal: [], water: false, shade: 0, level: 2, tags: ['views'], notes: '',
};

describe('repo + backup', () => {
  beforeEach(async () => {
    await Promise.all(db.tables.map((t) => t.clear()));
  });

  it('marks places, links visits to trips and round-trips a backup', async () => {
    const trip = await saveTrip({ name: 'Utah', start: '2026-05-01', end: '2026-05-10' });
    await setMarkStatus('admin1', 'USA-3526', 'Utah', 'visited');
    await addVisit('admin1:USA-3526', '2026-05-03');
    const m = await db.marks.get('admin1:USA-3526');
    expect(m?.tripIds).toEqual([trip.id]);

    const spot = await createSpot(spotData);
    const stay = await checkIn(spot.id, todayISO());
    expect((await db.spots.get(spot.id))?.status).toBe('stayed');
    await checkOut(stay.id, todayISO()); // same-day checkout keeps it as one night
    expect((await db.stays.get(stay.id))?.depart).not.toBeNull();

    const file = parseBackup(JSON.stringify(await buildBackup(false)));
    expect(file.marks).toHaveLength(1);
    expect(file.spots).toHaveLength(1);

    await Promise.all(db.tables.map((t) => t.clear()));
    const r = await restoreBackup(file, 'merge');
    expect(r.added).toBe(4); // mark + spot + stay + trip
    expect(await db.marks.count()).toBe(1);

    // Merging again changes nothing; a newer copy wins.
    expect((await restoreBackup(file, 'merge')).added).toBe(0);
    const newer = { ...file, marks: [{ ...file.marks[0], status: 'lived' as const, updatedAt: Date.now() + 1000 }] };
    expect((await restoreBackup(newer, 'merge')).updated).toBe(1);
    expect((await db.marks.get('admin1:USA-3526'))?.status).toBe('lived');
  });

  it('unlinks items when a trip is deleted', async () => {
    const trip = await saveTrip({ name: 'T', start: '2026-01-01' });
    await setMarkStatus('country', 'CAN', 'Canada', 'visited');
    await addVisit('country:CAN', '2026-01-02');
    await deleteTrip(trip.id);
    expect((await db.marks.get('country:CAN'))?.tripIds).toEqual([]);
    expect(await db.trips.count()).toBe(0);
  });

  it('rejects files that are not backups', () => {
    expect(() => parseBackup('{"hello":1}')).toThrow();
  });
});
