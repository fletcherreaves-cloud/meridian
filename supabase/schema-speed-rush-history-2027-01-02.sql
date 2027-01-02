-- Speed report (owner go 2027-01-02): the weeks before the speed picks began, so a store can be compared with its own trend and last year.
-- Kept apart from speed_rush_weeks on purpose: the picks and their grading read that table and never this one.
-- Same QSRSoft report, same weekly question and same reader as speed_rush_weeks. Weeks of 2025-10-06 to 2026-11-09 only.
-- Additive. Filled once. Only the developer login reads it; only the service role writes it.
-- ROLLBACK: drop table public.speed_rush_history;

create table if not exists public.speed_rush_history (
  tenant_id     uuid not null default '00000000-0000-0000-0000-000000000001',
  loc           text not null,
  week_start    date not null check (extract(isodow from week_start) = 1 and week_start < date '2026-11-16'),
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
alter table public.speed_rush_history enable row level security;
revoke all on public.speed_rush_history from anon, authenticated;
grant select on public.speed_rush_history to authenticated;
grant all on public.speed_rush_history to service_role;
drop policy if exists "speed_rush_history: developer read" on public.speed_rush_history;
create policy "speed_rush_history: developer read" on public.speed_rush_history for select to authenticated
  using (tenant_id = '00000000-0000-0000-0000-000000000001'::uuid and (select public.is_my_active_developer()));
