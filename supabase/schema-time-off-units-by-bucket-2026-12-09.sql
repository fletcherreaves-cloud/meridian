-- ── time_off_policies.units_by_bucket (owner ask, 2026-12-09) ────────────────────────────────────
-- "For Display units in Time Off settings, make it for each time off type (vacation, PTO and
-- holiday) I will probably change PTO to hourly. But want flexibility to do so on any."
--
-- `time_off_policies` is a FLAT-COLUMN table (not a JSONB policy blob), confirmed by reading this
-- same file's own `create table` above before writing this migration -- so there was no existing
-- JSON sub-object to extend. Rather than adding six new flat columns (vacation_display_unit/
-- vacation_hours_per_day, pto_*, holiday_*), this adds ONE new JSONB column holding a map of
-- { [bucket]: { displayUnit: 'days'|'hours', hoursPerDay: number } } for just the buckets an
-- admin has actually overridden -- a bucket missing from the map (including every bucket, until
-- an admin visits the new per-bucket Settings UI) is not an error: every formatter in
-- src/engine/time-off.js (`fmtDaysAmount`/`fmtDaysCount`/`displayUnitLabel`/`toDisplayAmount`,
-- all now taking an optional third `bucket` argument) falls back to the pre-existing flat
-- `display_unit`/`hours_per_day` columns for exactly that bucket, so an org that never touches
-- this new UI keeps seeing exactly what it saw before -- nothing resets to 'days' silently.
--
-- ⚠️ THIS FILE HAS NOT BEEN RUN AGAINST THE LIVE DATABASE. Per this dispatch's own instructions
-- (unattended background dispatch, no live owner present to confirm context -- this repo's
-- CLAUDE.md standing schema/DDL authorization is explicitly scoped to a LIVE session with the
-- owner watching, which this is not), the SQL below is written to this file only. The
-- coordinating session (or the owner directly) needs to run it via the Supabase Management API
-- before `unitsByBucket`/`units_by_bucket` round-trips for real -- until then,
-- `loadTimeOffPolicies()` reads `data.units_by_bucket` as `undefined` (PostgREST simply omits an
-- unknown column from `select('*')` -- it does not error), which `|| {}` already treats as "no
-- overrides yet", so the app keeps working, just with every bucket on the flat fallback.
--
-- No backfill needed: a NULL/missing `units_by_bucket` is the correct, intended starting state
-- for every existing row (every bucket inherits the flat setting until explicitly overridden).

alter table public.time_off_policies add column if not exists units_by_bucket jsonb;
comment on column public.time_off_policies.units_by_bucket is
  'Owner ask 2026-12-09: per-bucket display-unit override, { [bucket]: { displayUnit: "days"|"hours", hoursPerDay: number } }. A bucket absent from this map falls back to display_unit/hours_per_day on this same row. Read/written by loadTimeOffPolicies/saveTimeOffPolicies in src/lib/supabase.js; formatted by src/engine/time-off.js.';
