-- One move a day, step 2 (owner go 2027-01-01): speed by rush, and one saved pick per store each morning.
-- Additive. Four new tables that nothing else reads. Only the developer login can read them (public.is_my_active_developer(),
-- already live); only scripts/qsrsoft-mcp-pull.mjs (service role) writes them, except the on/off switch.
--   speed_rush_days   QSRSoft Service Time Statistics by rush, one row per store, day and rush. Used to see whether a week is all in.
--   speed_rush_weeks  The same report asked for by week (Monday to Sunday). The pick uses these, so it matches the report.
--   one_move_picks    One row per store per morning. Never changed or deleted once saved (trigger). A store's answer, when that
--                     is built, goes in its own table beside the pick.
--   one_move_settings The switch: off hides the list and stops new picks. Nothing is deleted.
-- ROLLBACK: update public.one_move_settings set enabled = false;
--   or, to remove it: drop table public.one_move_picks, public.speed_rush_weeks, public.speed_rush_days, public.one_move_settings;
--   drop function public.one_move_picks_locked();

create table if not exists public.speed_rush_days (
  tenant_id     uuid not null default '00000000-0000-0000-0000-000000000001',
  loc           text not null,
  dt            date not null,
  rush          smallint not null check (rush in (1, 2, 3)),
  cars          integer not null,
  seconds       numeric,
  seconds_total numeric,
  line_time     numeric,
  win1_time     numeric,
  win2_time     numeric,
  parked_cars   integer,
  updated_at    timestamptz not null default now(),
  primary key (loc, dt, rush)
);
create index if not exists speed_rush_days_dt_idx on public.speed_rush_days (dt desc);

create table if not exists public.speed_rush_weeks (
  tenant_id     uuid not null default '00000000-0000-0000-0000-000000000001',
  loc           text not null,
  week_start    date not null check (extract(isodow from week_start) = 1),
  rush          smallint not null check (rush in (1, 2, 3)),
  cars          integer not null,
  seconds       numeric,
  seconds_total numeric,
  line_time     numeric,
  win1_time     numeric,
  win2_time     numeric,
  parked_cars   integer,
  updated_at    timestamptz not null default now(),
  primary key (loc, week_start, rush)
);

create table if not exists public.one_move_picks (
  id           bigint generated always as identity primary key,
  tenant_id    uuid not null default '00000000-0000-0000-0000-000000000001',
  kind         text not null default 'speed',
  loc          text not null,
  pick_date    date not null,
  status       text not null check (status in ('pick', 'nothing')),
  rush         smallint check (rush in (1, 2, 3)),
  seconds      numeric,
  target       numeric,
  weeks        date[] not null default '{}',
  numbers      jsonb not null default '{}'::jsonb,
  rule_version text not null,
  created_at   timestamptz not null default now(),
  unique (kind, loc, pick_date),
  check ((status = 'pick') = (rush is not null))
);
create index if not exists one_move_picks_date_idx on public.one_move_picks (pick_date desc);

create or replace function public.one_move_picks_locked() returns trigger language plpgsql set search_path = public as $$
begin
  raise exception 'A saved pick is never changed or deleted';
end $$;
drop trigger if exists one_move_picks_locked on public.one_move_picks;
create trigger one_move_picks_locked before update or delete on public.one_move_picks
  for each row execute function public.one_move_picks_locked();

create table if not exists public.one_move_settings (
  tenant_id  uuid primary key default '00000000-0000-0000-0000-000000000001',
  enabled    boolean not null default true,
  updated_at timestamptz not null default now()
);
insert into public.one_move_settings (tenant_id) values ('00000000-0000-0000-0000-000000000001') on conflict do nothing;

do $$
declare t text;
begin
  foreach t in array array['speed_rush_days', 'speed_rush_weeks', 'one_move_picks', 'one_move_settings'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
    execute format('grant all on public.%I to service_role', t);
    execute format('drop policy if exists "%s: developer read" on public.%I', t, t);
    execute format('create policy "%s: developer read" on public.%I for select to authenticated using (tenant_id = ''00000000-0000-0000-0000-000000000001''::uuid and (select public.is_my_active_developer()))', t, t);
  end loop;
end $$;
grant update (enabled, updated_at) on public.one_move_settings to authenticated;
drop policy if exists "one_move_settings: developer update" on public.one_move_settings;
create policy "one_move_settings: developer update" on public.one_move_settings for update to authenticated
  using ((select public.is_my_active_developer())) with check (tenant_id = '00000000-0000-0000-0000-000000000001'::uuid and (select public.is_my_active_developer()));
