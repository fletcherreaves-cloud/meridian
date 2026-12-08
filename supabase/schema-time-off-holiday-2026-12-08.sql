-- ── Holiday bucket (owner ask, 2026-12-08) ──────────────────────────────────────────────────────
-- A third accrual bucket alongside vacation/pto, per the real 2027 MCDOK Manager Benefit Guide's
-- "Holiday policy" page (PDF attached by the owner this same session -- see HOLIDAY_MONTHS' own
-- header in src/engine/time-off-grants.js for the exact verbatim quote this migration enforces):
--   - 3 named holidays: Memorial Day, Thanksgiving, Christmas -- each pinned to its fixed month
--     (May/November/December), never a moving calendar date.
--   - "An extra day off within the month of the holiday" -- exactly 1 day, taken ANY day in that
--     month, not the literal holiday date.
--   - "Must be used in the month in which they occur and may not be carried over... If they are
--     not used, they are forfeited" -- enforced structurally: a request can't be backdated into a
--     closed month through ordinary app UX, so nothing needs to actively expire anything.
--   - "Holidays cannot be used in adjacent to Vacation or PTO days" -- a real cross-row rule, so
--     it needs a trigger, not a plain CHECK.
--   - Eligibility: GM / Area Supervisor (Dept 30) only, per time-off-grants.js's
--     GRANT_TABLE_BY_JOB_CODE -- same JTCs (00045/00541/00641) already granting 2wk vacation + 5
--     PTO days. No new eligibility mechanism; Apply Auto Grants writes this bucket the same way it
--     already writes vacation/pto.

-- Both bucket CHECK constraints widened to admit 'holiday' (exact live constraint names confirmed
-- via the Management API before writing this, not guessed).
alter table public.time_off_balances drop constraint if exists time_off_balances_bucket_check;
alter table public.time_off_balances add constraint time_off_balances_bucket_check
  check (bucket in ('vacation','pto','holiday'));

alter table public.time_off_requests drop constraint if exists time_off_requests_bucket_check;
alter table public.time_off_requests add constraint time_off_requests_bucket_check
  check (bucket in ('vacation','pto','unpaid','holiday'));

-- "An extra day off" -- exactly 1 day, never a range, for the holiday bucket specifically. Other
-- buckets are untouched (the condition is vacuously true for them).
alter table public.time_off_requests drop constraint if exists time_off_requests_holiday_one_day_check;
alter table public.time_off_requests add constraint time_off_requests_holiday_one_day_check
  check (bucket <> 'holiday' or (start_date = end_date and days_requested = 1));

-- "Must be used in the month in which they occur" -- May (Memorial Day), November (Thanksgiving),
-- December (Christmas) only. A holiday request dated outside these 3 months is rejected outright.
alter table public.time_off_requests drop constraint if exists time_off_requests_holiday_month_check;
alter table public.time_off_requests add constraint time_off_requests_holiday_month_check
  check (bucket <> 'holiday' or extract(month from start_date) in (5, 11, 12));

-- "May not be carried over... if not used, forfeited" -- one allowance per NAMED holiday per
-- year, not a fungible 3-day pool (so May's Memorial Day day can't be "saved" and used twice in
-- December alongside Christmas's own day). A partial unique index, not a trigger -- Postgres
-- indexes can include expressions, and this needs no cross-bucket lookup, just "no two holiday
-- rows for the same person in the same (year, month)" among live (pending/approved) requests.
drop index if exists time_off_requests_holiday_one_per_month_idx;
create unique index time_off_requests_holiday_one_per_month_idx on public.time_off_requests
  (person_id, extract(year from start_date), extract(month from start_date))
  where (bucket = 'holiday' and status in ('pending','approved'));

-- "Holidays cannot be used in adjacent to Vacation or PTO days" -- a real cross-row check (does
-- ANOTHER row for this same person, in vacation/pto, fall on the day immediately before or after
-- this holiday request), so it needs a trigger rather than a CHECK. Only fires for bucket='holiday'
-- rows -- this is a restriction on using the holiday near vacation/PTO, not the reverse (approving
-- a vacation request is never blocked by an existing holiday day next to it).
create or replace function public.enforce_holiday_adjacency()
returns trigger
language plpgsql
as $$
begin
  if NEW.bucket <> 'holiday' or NEW.status not in ('pending','approved') then
    return NEW;
  end if;
  if exists (
    select 1 from public.time_off_requests r
    where r.person_id = NEW.person_id
      and r.id <> NEW.id
      and r.bucket in ('vacation','pto')
      and r.status in ('pending','approved')
      and r.start_date <= (NEW.end_date + 1)
      and r.end_date >= (NEW.start_date - 1)
  ) then
    raise exception 'Holiday requests cannot be adjacent to a vacation or PTO request';
  end if;
  return NEW;
end;
$$;

drop trigger if exists time_off_requests_holiday_adjacency on public.time_off_requests;
create trigger time_off_requests_holiday_adjacency
  before insert or update on public.time_off_requests
  for each row execute function public.enforce_holiday_adjacency();

-- time_off_benefit_tiers (schema-time-off-benefit-tiers-2026-12-07.sql) -- the admin-manageable
-- per-title table jobCodeTableFromTiers() reads instead of the hardcoded GRANT_TABLE_BY_JOB_CODE
-- fallback once seeded. Widened the same way that table's own vacation/pto columns already are;
-- seeded for the one real tier the benefit guide names (GM / Area Supervisor, Dept 30) -- every
-- other existing tier defaults to 0, matching GRANT_TABLE_BY_JOB_CODE's own holidaysPerYear:0.
alter table public.time_off_benefit_tiers add column if not exists holiday_days_per_year numeric not null default 0;
update public.time_off_benefit_tiers set holiday_days_per_year = 3
  where label = 'GM / Area Supervisor (Dept 30)' and holiday_days_per_year = 0;
