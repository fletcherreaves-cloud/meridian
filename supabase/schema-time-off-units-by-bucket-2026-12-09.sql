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
-- ✅ APPLIED LIVE (2026-12-09, coordinating session, Management API) -- confirmed via
-- information_schema.columns that time_off_policies.units_by_bucket exists as jsonb. This file
-- was originally written without running it (an unattended dispatch, out of scope for CLAUDE.md's
-- live-session-only schema/DDL authorization); the coordinating session ran it afterward in a
-- live, attended session. Do not re-run or re-raise this as pending.
--
-- No backfill was needed: a NULL/missing `units_by_bucket` is the correct, intended starting state
-- for every existing row (every bucket inherits the flat setting until explicitly overridden).

alter table public.time_off_policies add column if not exists units_by_bucket jsonb;
comment on column public.time_off_policies.units_by_bucket is
  'Owner ask 2026-12-09: per-bucket display-unit override, { [bucket]: { displayUnit: "days"|"hours", hoursPerDay: number } }. A bucket absent from this map falls back to display_unit/hours_per_day on this same row. Read/written by loadTimeOffPolicies/saveTimeOffPolicies in src/lib/supabase.js; formatted by src/engine/time-off.js.';
