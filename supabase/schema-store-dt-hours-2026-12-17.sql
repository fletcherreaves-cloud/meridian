-- ═══════════════════════════════════════════════════════════════════════════════
-- STORE DRIVE-THRU HOURS (card req-1797474900004, Open-to-11pm OEPE + Bonus Scoreboard, 2026-12-17)
--
-- The bonus OEPE window runs from each store's drive-thru opening time through the 10-11pm hour,
-- ending earlier on a day the store closes early. Fletcher's call: those hours live in a list he
-- edits in the app, never in code. Source of the seed: his QSRSoft "Open Late Close Early" report
-- (Nov 2026, drive-thru settings, not lobby). Read by src/engine/bonus-oepe.js (resolveHours),
-- edited in the Bonus Scoreboard panel (src/views/bonus-scoreboard.js).
--
-- One row = one rule. Resolution for (loc, date), most specific wins:
--     on_date row  >  dow row  >  default row (dow and on_date both null)  >  engine default 05:00-23:00
--   dow: 0 = Sunday ... 6 = Saturday.
--   open_time / close_time: 'HH:MM' on the 24-hour clock; a close ending in :59 means the next full
--   hour (21:59 is a 10:00 PM close) -- the engine normalises it, the list may keep the report's text.
--   is_24h: the store runs 24 hours that day. The bonus window still starts at 5:00 AM on those days
--   (Fletcher, Dec 16: the business day starts at 5:00 AM), so the overnight hours are not counted;
--   the flag exists so the scoreboard can show the day as 24-hour.
--   is_closed: the store is closed (leave it out of the scoreboard entirely).
--
-- tenant_id uses public.current_tenant_id() through the set_tenant_id trigger (same shape as
-- daypart_tpph_targets), not a hard-coded literal. Everyone in the tenant reads; only admin and owner
-- write. NOT applied live by the author -- the migration is reviewed and applied separately.
-- ═══════════════════════════════════════════════════════════════════════════════

create table if not exists public.store_dt_hours (
  id          uuid primary key default gen_random_uuid(),
  loc         text not null,                 -- unpadded store NSN, e.g. '3708'
  dow         smallint check (dow between 0 and 6),
  on_date     date,
  open_time   text check (open_time  is null or open_time  ~ '^[0-2][0-9]:[0-5][0-9]$'),
  close_time  text check (close_time is null or close_time ~ '^[0-3][0-9]:[0-5][0-9]$'),
  is_24h      boolean not null default false,
  is_closed   boolean not null default false,
  note        text,
  tenant_id   uuid,
  updated_at  timestamptz default now(),
  updated_by  uuid references public.profiles(id),
  check (dow is null or on_date is null)
);

create unique index if not exists store_dt_hours_rule_uniq
  on public.store_dt_hours (tenant_id, loc, coalesce(dow, -1), coalesce(on_date, date '0001-01-01'));
create index if not exists store_dt_hours_loc_idx on public.store_dt_hours (loc);

alter table public.store_dt_hours enable row level security;

drop trigger if exists set_tenant_id_trg on public.store_dt_hours;
create trigger set_tenant_id_trg before insert on public.store_dt_hours
  for each row execute function public.set_tenant_id();

drop policy if exists "store_dt_hours: tenant select" on public.store_dt_hours;
drop policy if exists "store_dt_hours: admin owner insert" on public.store_dt_hours;
drop policy if exists "store_dt_hours: admin owner update" on public.store_dt_hours;
drop policy if exists "store_dt_hours: admin owner delete" on public.store_dt_hours;
create policy "store_dt_hours: tenant select" on public.store_dt_hours
  for select using (tenant_id = public.current_tenant_id());
create policy "store_dt_hours: admin owner insert" on public.store_dt_hours
  for insert with check (tenant_id = public.current_tenant_id() and public.get_my_role() in ('admin','owner'));
create policy "store_dt_hours: admin owner update" on public.store_dt_hours
  for update using (tenant_id = public.current_tenant_id() and public.get_my_role() in ('admin','owner'))
  with check (tenant_id = public.current_tenant_id() and public.get_my_role() in ('admin','owner'));
create policy "store_dt_hours: admin owner delete" on public.store_dt_hours
  for delete using (tenant_id = public.current_tenant_id() and public.get_my_role() in ('admin','owner'));

comment on table public.store_dt_hours is
  'Drive-thru opening/closing rules per store (bonus OEPE Open-to-11pm window). Resolution: on_date > dow > default. Seeded from the QSRSoft Open Late Close Early report (Nov 2026); edited in the Bonus Scoreboard panel by admin/owner. See src/engine/bonus-oepe.js.';

-- ── Seed (idempotent; a rule that already exists is left alone, so an edit is never overwritten) ──
-- Default rule for every store: opens 5:00 AM, window runs through the 10-11pm hour (close 23:00).
-- 6838 and 33222 open the lobby at 6:00 but the drive-thru at 5:00; 31357 opens at 5:00 on Sunday -- all
-- three are the 5:00 default here (drive-thru settings, not lobby). 18213 is closed.
insert into public.store_dt_hours (loc, open_time, close_time, is_24h, is_closed, note)
select s.loc, s.open_time, s.close_time, s.is_24h, s.is_closed, s.note
from (values
  ('3708','05:00','23:00',false,false,null),
  ('5183','05:00','23:00',false,false,null),
  ('5985','05:00','23:00',false,false,null),
  ('6178','05:00','23:00',false,false,null),
  ('6838','05:00','23:00',false,false,'lobby opens 6:00, drive-thru 5:00'),
  ('6972','05:00','23:00',false,false,null),
  ('10034','05:00','23:00',false,false,null),
  ('10422','05:00','23:00',false,false,null),
  ('10915','05:00','23:00',false,false,null),
  ('11657','05:00','23:00',false,false,null),
  ('13113','05:00','23:00',false,false,null),
  ('18213','05:00','23:00',false,true,'closed -- left out of the scoreboard'),
  ('20475','05:00','23:00',false,false,null),
  ('24471','05:00','23:00',false,false,null),
  ('29760','05:00','23:00',false,false,null),
  ('31357','05:00','23:00',false,false,'opens 5:00 on Sunday'),
  ('32525','06:00','23:00',false,false,null),
  ('33109','05:00','23:00',false,false,null),
  ('33222','05:00','23:00',false,false,'lobby opens 6:00, drive-thru 5:00'),
  ('33704','05:00','23:00',false,false,null),
  ('34222','06:00','23:00',false,false,null),
  ('35064','06:00','23:00',false,false,null),
  ('35242','05:00','23:00',false,false,null),
  ('37566','05:00','23:00',false,false,null),
  ('38609','05:00','23:00',false,false,null),
  ('43380','06:00','23:00',false,false,null),
  ('43701','00:00','23:00',true, false,'24 hours every day; bonus window still starts 5:00 AM'),
  ('44689','00:00','23:00',true, false,'24 hours every day for its first year (opened Nov 16, 2026); bonus window still starts 5:00 AM')
) as s(loc, open_time, close_time, is_24h, is_closed, note)
where not exists (
  select 1 from public.store_dt_hours h where h.loc = s.loc and h.dow is null and h.on_date is null
);

-- Day-of-week exceptions (dow 0 = Sunday, 6 = Saturday).
insert into public.store_dt_hours (loc, dow, open_time, close_time, is_24h, note)
select s.loc, s.dow, s.open_time, s.close_time, s.is_24h, s.note
from (values
  ('20475', 6::smallint, '06:00', '23:00', false, '6:00 AM Saturday'),
  ('20475', 0::smallint, '06:00', '23:00', false, '6:00 AM Sunday'),
  ('11657', 0::smallint, '06:00', '23:00', false, '6:00 AM Sunday'),
  ('33704', 0::smallint, '06:00', '23:00', false, '6:00 AM Sunday'),
  ('5183',  6::smallint, '00:00', '23:00', true,  '24 hours on Saturday; bonus window still starts 5:00 AM')
) as s(loc, dow, open_time, close_time, is_24h, note)
where not exists (
  select 1 from public.store_dt_hours h where h.loc = s.loc and h.dow = s.dow and h.on_date is null
);
