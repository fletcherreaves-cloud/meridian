-- Add a phone (cell) field to profiles (owner request, 2026-12-05, Time Off conversation): "add
-- phone (cell) to the user profile database so we have that if and when we need it. It can be
-- auto populated if we have the data from lifelenz and made to be verified or entered if we
-- don't." This touches the LIVE `profiles` table, unlike the still-dormant time_off_* tables in
-- schema-time-off.sql -- additive only (new nullable columns, no constraint tightened on an
-- existing column), same low blast-radius shape as the other additive migrations in this repo,
-- but still a live-table change per CLAUDE.md's standing caution: confirm before running.
--
-- MEASURED (2026-12-05), not assumed: queried information_schema.columns across every table in
-- the public schema for anything matching %phone%/%cell%/%mobile% -- zero hits anywhere (the only
-- three matches were unrelated: graded_visits.mobile_app, two qsr_tax_details_monthly tax
-- columns). So there is currently NO cell-phone data anywhere in Supabase to auto-populate FROM --
-- "if we have the data from LifeLenz" is presently false, not because the field doesn't exist at
-- the source, but because Meridian has never pulled it. LifeLenz's `employeeRoster` endpoint does
-- carry `cellPhoneNumber`/`homePhoneNumber` (CLAUDE.md's own PII-handling rules name both fields
-- explicitly), but that whole endpoint is under a standing rule: "Never pull `employeeRoster` at
-- all without an explicit field allow-list" -- its PII surface is wide (ssn, DOB, address, full
-- name, emergency contacts, pay rate, termination reason...), and nothing has ever been pulled
-- from it. Auto-population from LifeLenz is therefore a SEPARATE, deliberate decision: a new,
-- narrowly-scoped pull of just geid + cellPhoneNumber from that endpoint (an explicit allow-list
-- of exactly one field, consistent with the existing rule rather than an exception to it) -- not
-- something this migration does on its own, and not something to start pulling without saying so
-- first, since it is new collection of a field Meridian has deliberately avoided touching so far.
-- Until/unless that pull is built, every phone number here is self-entered.
--
-- Idempotent -- safe to re-run.

alter table public.profiles add column if not exists phone text;

-- Where the value came from, so the app can show "auto-filled from LifeLenz, please confirm" vs.
-- a plain editable field for someone who typed it in themselves.
alter table public.profiles add column if not exists phone_source text
  check (phone_source in ('lifelenz','self_entered'));

-- Null until the person themselves confirms it (or edits and re-confirms it) -- an auto-populated
-- number is unverified by definition until a human says it's right.
alter table public.profiles add column if not exists phone_verified_at timestamptz;
