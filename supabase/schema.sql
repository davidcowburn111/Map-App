-- Roamlog backend schema for Supabase (accounts, sync, share links, photo storage).
-- Already applied to project mnyyixprcboanzqaltgn. To set up a new project, run this in the SQL editor,
-- then put the new project's URL and publishable key in src/config/backend.ts (or VITE_SUPABASE_URL / VITE_SUPABASE_KEY).

-- 1. Every synced record (places, spots, stays, trips, photo metadata, checklists, expenses, settings)
create table public.records (
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  tbl text not null check (tbl in ('marks', 'spots', 'stays', 'trips', 'photos', 'checklists', 'expenses', 'settings')),
  id text not null check (char_length(id) between 1 and 200),
  data jsonb,
  deleted boolean not null default false,
  client_updated_at bigint not null,
  server_updated_at timestamptz not null default now(),
  primary key (user_id, tbl, id)
);
create index records_user_server_updated_idx on public.records (user_id, server_updated_at);

alter table public.records enable row level security;
create policy "records: read own" on public.records for select to authenticated using ((select auth.uid()) = user_id);
create policy "records: insert own" on public.records for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "records: update own" on public.records for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "records: delete own" on public.records for delete to authenticated using ((select auth.uid()) = user_id);

-- Last-write-wins upsert of a batch (only strictly newer writes win). RLS applies (security invoker).
create or replace function public.push_records(items jsonb)
returns integer
language plpgsql
security invoker
set search_path = ''
as $$
declare
  n integer;
begin
  if (select auth.uid()) is null then
    raise exception 'not signed in';
  end if;
  insert into public.records as r (user_id, tbl, id, data, deleted, client_updated_at, server_updated_at)
  select (select auth.uid()), x.tbl, x.id, x.data, coalesce(x.deleted, false), x.client_updated_at, clock_timestamp()
  from jsonb_to_recordset(items) as x (tbl text, id text, data jsonb, deleted boolean, client_updated_at bigint)
  on conflict (user_id, tbl, id) do update
    set data = excluded.data,
        deleted = excluded.deleted,
        client_updated_at = excluded.client_updated_at,
        server_updated_at = clock_timestamp()
    where r.client_updated_at < excluded.client_updated_at;
  get diagnostics n = row_count;
  return n;
end;
$$;
revoke execute on function public.push_records(jsonb) from public, anon;
grant execute on function public.push_records(jsonb) to authenticated;

-- Keyset-paginated pull: rows changed after (since, after_tbl, after_id), oldest first.
create or replace function public.pull_records(since timestamptz, after_tbl text default '', after_id text default '', lim integer default 1000)
returns setof public.records
language sql
stable
security invoker
set search_path = ''
as $$
  select r.*
  from public.records r
  where r.user_id = (select auth.uid())
    and (r.server_updated_at, r.tbl, r.id) > (coalesce(since, '-infinity'::timestamptz), coalesce(after_tbl, ''), coalesce(after_id, ''))
  order by r.server_updated_at, r.tbl, r.id
  limit least(greatest(lim, 1), 2000);
$$;
revoke execute on function public.pull_records(timestamptz, text, text, integer) from public, anon;
grant execute on function public.pull_records(timestamptz, text, text, integer) to authenticated;

-- Live updates between your devices
alter publication supabase_realtime add table public.records;

-- 2. Read-only share links (a snapshot of your map or a trip)
create table public.shares (
  id text primary key check (char_length(id) between 12 and 64),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  kind text not null check (kind in ('map', 'trip')),
  trip_id text,
  title text not null default '',
  snapshot jsonb not null,
  revoked boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index shares_user_idx on public.shares (user_id);

alter table public.shares enable row level security;
create policy "shares: read own" on public.shares for select to authenticated using ((select auth.uid()) = user_id);
create policy "shares: insert own" on public.shares for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "shares: update own" on public.shares for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "shares: delete own" on public.shares for delete to authenticated using ((select auth.uid()) = user_id);

-- Anyone with the (unguessable) link can read that one share; nobody can list shares.
-- (The Supabase advisor flags this SECURITY DEFINER function as callable without signing in — that is intended.)
create or replace function public.get_share(share_id text)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object('id', s.id, 'kind', s.kind, 'title', s.title, 'snapshot', s.snapshot, 'updated_at', s.updated_at)
  from public.shares s
  where s.id = share_id and not s.revoked;
$$;
revoke execute on function public.get_share(text) from public;
grant execute on function public.get_share(text) to anon, authenticated;

-- Called by .github/workflows/keepalive.yml so the free project is not paused.
create or replace function public.ping()
returns text
language sql
stable
security invoker
set search_path = ''
as $$ select 'ok'::text $$;
revoke execute on function public.ping() from public;
grant execute on function public.ping() to anon, authenticated;

-- 3. Private photo storage: photos/<user id>/<photo id>.webp
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('photos', 'photos', false, 5242880, array['image/webp', 'image/jpeg', 'image/png'])
on conflict (id) do nothing;

create policy "photos: read own" on storage.objects for select to authenticated
  using (bucket_id = 'photos' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "photos: upload own" on storage.objects for insert to authenticated
  with check (bucket_id = 'photos' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "photos: update own" on storage.objects for update to authenticated
  using (bucket_id = 'photos' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "photos: delete own" on storage.objects for delete to authenticated
  using (bucket_id = 'photos' and (storage.foldername(name))[1] = (select auth.uid())::text);
