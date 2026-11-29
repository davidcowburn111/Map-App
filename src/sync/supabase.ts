/** Supabase client (loaded on demand) and the SyncBackend that talks to it. */
import type { SupabaseClient } from '@supabase/supabase-js';
import { SUPABASE_KEY, SUPABASE_URL } from '../config/backend';
import type { PushRow, RemoteRow, SyncBackend } from './engine';

let clientP: Promise<SupabaseClient> | null = null;

export function getClient(): Promise<SupabaseClient> {
  return (clientP ??= import('@supabase/supabase-js').then(({ createClient }) =>
    createClient(SUPABASE_URL, SUPABASE_KEY, {
      auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, storageKey: 'roamlog-auth' },
    }),
  ));
}

export class SupabaseBackend implements SyncBackend {
  constructor(
    private sb: SupabaseClient,
    public userId: string,
  ) {}

  async pull(since: string | null, afterTbl: string, afterId: string, limit: number): Promise<RemoteRow[]> {
    const { data, error } = await this.sb.rpc('pull_records', { since, after_tbl: afterTbl, after_id: afterId, lim: limit });
    if (error) throw new Error(error.message);
    return (data ?? []) as RemoteRow[];
  }

  async push(rows: PushRow[]): Promise<void> {
    if (!rows.length) return;
    const { error } = await this.sb.rpc('push_records', { items: rows });
    if (error) throw new Error(error.message);
  }

}
