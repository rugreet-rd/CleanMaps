-- CleanMaps Locked Schema Snapshot (RPC-backed writes, SELECT-only RLS)
-- Direct INSERT, UPDATE, and DELETE on sites, site_updates, and cleanup_events
-- are revoked for anon and authenticated; use security definer RPCs instead.

create table if not exists public.sites (
  id text primary key,
  name text not null,
  category text not null check (category in ('litter', 'drainage', 'dumping', 'dustbin')),
  landmark text,
  area text,
  address text,
  lat double precision not null,
  lng double precision not null,
  initial_photo_path text,
  status text not null default 'reported' check (status in ('reported', 'cleaned')),
  submitted_by uuid references auth.users(id),
  submitted_by_name text,
  submitted_by_handle text,
  created_at timestamptz not null default now()
);

create table if not exists public.site_updates (
  id uuid primary key default gen_random_uuid(),
  site_id text not null references public.sites(id) on delete cascade,
  update_kind text not null default 'condition',
  stage text,
  cleanup_session_id text,
  condition text not null check (condition in ('reported', 'uncleaned', 'cleaned', 'overflowing')),
  photo_path text not null,
  meta jsonb not null default '{}'::jsonb,
  submitted_by uuid references auth.users(id),
  submitted_by_name text,
  submitted_by_handle text,
  created_at timestamptz not null default now()
);

create table if not exists public.cleanup_events (
  id text primary key,
  site_id text not null references public.sites(id) on delete cascade,
  site_name text,
  site_lat double precision,
  site_lng double precision,
  org_user_id uuid not null,
  org_name text,
  org_handle text,
  org_category text,
  source_type text,
  scheduled_at timestamptz not null,
  volunteer_capacity integer,
  notes text,
  status text not null default 'scheduled' check (status in ('scheduled', 'completed', 'cancelled')),
  completed_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists idx_site_updates_site_session
  on public.site_updates (site_id, cleanup_session_id);

create index if not exists idx_cleanup_events_site_status
  on public.cleanup_events (site_id, status);

alter table public.sites enable row level security;
alter table public.site_updates enable row level security;
alter table public.cleanup_events enable row level security;

drop policy if exists "public read sites" on public.sites;
create policy "public read sites" on public.sites for select to anon, authenticated using (true);

drop policy if exists "public read updates" on public.site_updates;
create policy "public read updates" on public.site_updates for select to anon, authenticated using (true);

drop policy if exists "cleanup_events_public_read" on public.cleanup_events;
create policy "cleanup_events_public_read" on public.cleanup_events for select to anon, authenticated using (true);

revoke insert, update, delete on table public.sites from anon, authenticated;
revoke insert, update, delete on table public.site_updates from anon, authenticated;
revoke insert, update, delete on table public.cleanup_events from anon, authenticated;

create or replace function public.auto_complete_expired_cleanup_events()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_updated integer := 0;
begin
  update public.cleanup_events
  set
    status = 'completed',
    completed_at = coalesce(completed_at, now())
  where status = 'scheduled'
    and (scheduled_at at time zone 'Asia/Kolkata')::date
        < (now() at time zone 'Asia/Kolkata')::date;

  get diagnostics v_updated = row_count;
  return v_updated;
end;
$$;

alter function public.auto_complete_expired_cleanup_events() owner to postgres;
revoke all on function public.auto_complete_expired_cleanup_events() from public, anon, authenticated;

-- Note: apply your latest create_site_pin_guarded, submit_site_condition_update,
-- submit_cleanup_stage, create_cleanup_event_guarded, and set_cleanup_event_status_guarded
-- definitions in Supabase SQL Editor and keep REVOKE/GRANT aligned on each overload.

create extension if not exists pg_cron;
select cron.schedule(
  'cleanmaps-auto-complete-schedules-ist',
  '30 18 * * *',
  $$select public.auto_complete_expired_cleanup_events();$$
);

notify pgrst, 'reload schema';
