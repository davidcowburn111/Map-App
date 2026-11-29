/**
 * Runs against the real Supabase project. Skipped unless test accounts are provided:
 *   E2E_EMAIL_A=… E2E_EMAIL_B=… E2E_PASSWORD=… npx vitest run tests/integration
 */
import 'fake-indexeddb/auto';
import { describe, expect, it, afterAll } from 'vitest';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { AppDB } from '../../src/db/db';
import { syncOnce } from '../../src/sync/engine';
import { SupabaseBackend } from '../../src/sync/supabase';

const URL = 'https://mnyyixprcboanzqaltgn.supabase.co';
const KEY = 'sb_publishable_RBRunuBiYJmzWHufaoFcBg_e9HOfMt2';
const { E2E_EMAIL_A, E2E_EMAIL_B, E2E_PASSWORD } = process.env;

async function client(email: string): Promise<{ sb: SupabaseClient; uid: string }> {
  const sb = createClient(URL, KEY, { auth: { persistSession: false } });
  const { data, error } = await sb.auth.signInWithPassword({ email, password: E2E_PASSWORD! });
  if (error) throw error;
  return { sb, uid: data.user!.id };
}

describe.skipIf(!E2E_EMAIL_A || !E2E_PASSWORD)('Supabase sync (live)', () => {
  const cleanup: (() => PromiseLike<unknown>)[] = [];
  afterAll(async () => {
    for (const c of cleanup) await Promise.resolve(c()).catch(() => undefined);
  });

  it('syncs between two devices on one account, and keeps accounts private', async () => {
    const a = await client(E2E_EMAIL_A!);
    cleanup.push(() => a.sb.from('records').delete().eq('user_id', a.uid));
    const phone = new AppDB(`int-phone-${Date.now()}`);
    const laptop = new AppDB(`int-laptop-${Date.now()}`);
    const t = Date.now();
    await phone.spots.put({
      id: `int-${t}`, lat: 38.6, lng: -109.6, name: 'Integration spot', autoLabel: 'near Moab', geo: {}, kind: 'dispersed', status: 'stayed',
      landManager: 'BLM', access: 'unknown', signal: [], water: false, shade: 0, level: 1, tags: [], notes: '', photoIds: ['p1'], createdAt: t, updatedAt: t,
    });
    await phone.photos.put({ id: `p-${t}`, spotId: `int-${t}`, caption: 'cap', original: new Blob([new Uint8Array([1, 2, 3])]), w: 1, h: 1, createdAt: t, updatedAt: t });

    const pushed = await syncOnce(phone, new SupabaseBackend(a.sb, a.uid));
    expect(pushed.pushed).toBeGreaterThanOrEqual(2);
    const pulled = await syncOnce(laptop, new SupabaseBackend(a.sb, a.uid));
    expect(pulled.applied).toBeGreaterThanOrEqual(2);
    expect((await laptop.spots.get(`int-${t}`))?.name).toBe('Integration spot');
    const p = await laptop.photos.get(`p-${t}`);
    expect(p?.caption).toBe('cap');
    expect(p?.original).toBeUndefined(); // files never go through Supabase

    // Account B sees none of A's records or photos.
    if (E2E_EMAIL_B) {
      const b = await client(E2E_EMAIL_B);
      const { data } = await b.sb.from('records').select('id').eq('user_id', a.uid);
      expect(data ?? []).toHaveLength(0);
      const { data: pulledB } = await b.sb.rpc('pull_records', { since: null, after_tbl: '', after_id: '', lim: 100 });
      expect((pulledB as { user_id: string }[]).every((r) => r.user_id === b.uid)).toBe(true);
      const { error: pushErr } = await b.sb.from('records').insert({ user_id: a.uid, tbl: 'spots', id: 'evil', data: {}, client_updated_at: 1 });
      expect(pushErr).not.toBeNull();
    }

    // Older writes do not overwrite newer ones.
    await a.sb.rpc('push_records', { items: [{ tbl: 'spots', id: `int-${t}`, data: { name: 'stale' }, deleted: false, client_updated_at: t - 1000 }] });
    const { data: row } = await a.sb.from('records').select('data').eq('tbl', 'spots').eq('id', `int-${t}`).single();
    expect((row as { data: { name: string } }).data.name).toBe('Integration spot');
  });

  it('share links can be read without signing in, and stop working when revoked', async () => {
    const a = await client(E2E_EMAIL_A!);
    const id = `int${Date.now()}abcdefgh`;
    const { error } = await a.sb.from('shares').insert({ id, kind: 'map', title: 'Test', snapshot: { v: 1, title: 'Test' } });
    expect(error).toBeNull();
    cleanup.push(() => a.sb.from('shares').delete().eq('id', id));
    const anon = createClient(URL, KEY, { auth: { persistSession: false } });
    const { data } = await anon.rpc('get_share', { share_id: id });
    expect((data as { title: string }).title).toBe('Test');
    const { data: list } = await anon.from('shares').select('id');
    expect(list ?? []).toHaveLength(0); // nobody can list shares
    await a.sb.from('shares').delete().eq('id', id);
    const { data: gone } = await anon.rpc('get_share', { share_id: id });
    expect(gone).toBeNull();
  });
});
