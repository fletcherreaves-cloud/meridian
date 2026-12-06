-- ============================================================================================
-- Time Off -- auto grant-calculation provenance + proposed balance-change requests
-- (owner ask, 2026-12-06: build an auto grant-calculation engine off the real 2027 Manager
-- Benefit Guide, without ever clobbering a manual entry, plus a direct-report "propose, OM/DO+
-- approves" path onto Users & Balances).
--
-- NOT APPLIED -- written only, per this dispatch's explicit instruction. The coordinator reviews
-- and runs this (and schema-time-off-balance-change-requests-2026-12-06.sql,
-- schema-add-office-staff-role-2026-12-06.sql) via the Supabase Management API, same as every
-- other schema change in this project goes live.
--
-- Idempotent -- safe to re-run.
-- ============================================================================================

-- ── time_off_balances.grant_source -- auto vs. manual provenance ────────────────────────────────
-- `grantedDays` has been 100% manual up to now (an admin types a number into Users & Balances).
-- The new auto grant-calculation engine (src/engine/time-off-grants.js) computes a SUGGESTED
-- default from the real benefits-manual table, and it must NEVER silently overwrite a value an
-- admin already set by hand -- "once set manually it must never be silently recalculated over"
-- (this dispatch's own instruction). A single column distinguishing the two is simpler and more
-- honest than a parallel "suggested_granted_days" column that the UI has to reconcile against the
-- real one on every render: `grant_source='auto'` means "nobody has touched this row since the
-- engine wrote it -- safe to recompute and overwrite"; `grant_source='manual'` means "a human
-- wrote this -- never touch it again without a new, explicit human action."
--
-- DEFAULT 'manual' on the ALTER (not 'auto') is deliberate: every balance row that already exists
-- in production was typed in by an admin by hand, under today's 100%-manual system. Defaulting
-- existing rows to 'auto' would let the very first run of the new engine silently overwrite real,
-- already-correct admin-entered numbers -- exactly the clobbering this whole design exists to
-- prevent. Only a row the engine itself WRITES (via applyAutoGrant, src/lib/supabase.js) is ever
-- marked 'auto'; saveTimeOffBalance (the existing admin-edit path) always writes 'manual', on
-- every call, including re-saving a value that happens to match what auto would have suggested --
-- the PROVENANCE is "a human saved this," not "the number happens to agree."
alter table public.time_off_balances
  add column if not exists grant_source text not null default 'manual'
    check (grant_source in ('auto', 'manual'));

comment on column public.time_off_balances.grant_source is
  'auto = written by the auto grant-calculation engine and safe to recompute/overwrite; manual = an admin (or an approved balance-change request) set this by hand and it must never be silently recalculated over. Existing rows default to manual (see this file''s header) since every one of them was already hand-typed before this column existed.';
