-- ═══════════════════════════════════════════════════════════════════════════════
-- Meridian — Supabase schema
-- Run this in the Supabase SQL editor (Dashboard → SQL Editor → New query)
-- ═══════════════════════════════════════════════════════════════════════════════

-- ── Profiles ──────────────────────────────────────────────────────────────────
-- One row per authenticated user. Automatically created by a trigger on signup.
-- role check constraint below is kept in sync with src/engine/permissions.js's DEFAULT_ROLES ids
-- (dispatch #148: the 7-rung reviewer-hierarchy ladder -- owner/vp/do/om/area_supervisor/gm/
-- sm_am_dm -- plus the pre-existing admin/manager utility roles, kept unchanged/unrenamed).
-- 'office_staff' added 2026-12-06 (owner ask, live: "add roles for admin, owner and office
-- staff" to the manual-add-user flow) -- NOT yet applied to the live table; see
-- schema-add-office-staff-role-2026-12-06.sql for the real ALTER the coordinator runs.
create table if not exists public.profiles (
  id               uuid references auth.users on delete cascade primary key,
  name             text,
  email            text,
  role             text not null default 'manager'
                     check (role in ('admin', 'owner', 'vp', 'do', 'om', 'area_supervisor',
                                      'gm', 'sm_am_dm', 'manager', 'office_staff',
                                      'maintenance', 'it_tech', 'people_training', 'store_support')),
  -- accessible_locs: null = all stores; array = restrict to these store location codes
  accessible_locs  text[],
  org              text check (org in ('mcdok', 'emerald')),
  -- person: dispatch #151 (Performance Review continuity, Phase 3b) — admin-set mapping of this
  -- login onto its identity in the staff_assignments reports-to graph (a geid for a
  -- roster-sourced GM/AM/DM/SM role, or a plain supervisor NAME STRING for AS/OM/DO — the SAME
  -- identity space staff_assignments.person/target already use; see that table's own header
  -- comment and src/engine/assignment-graph.js's). Manual, not auto-derived — there is no
  -- reliable Supabase-auth-account -> geid/name link today (confirmed by grep, per
  -- memory/dispatch-151.md). Nullable: every profile that exists before this dispatch has no
  -- mapping yet, which is why the RLS policies below are ADDITIVE alongside the pre-existing
  -- accessible_locs-based ones, not a replacement of them.
  person           text,
  -- notification_consent/_at: task #91 follow-on (2026-11-07) — set once by a brand-new user's
  -- first sign-in (src/components/AuthGate.js's NotificationConsentScreen), never retroactively
  -- for an existing profile. See supabase/schema-notification-consent.sql for the full rationale
  -- and the set_notification_consent() RPC that writes these (profiles' own RLS only grants a
  -- user SELECT on their own row, so a dedicated RPC writes these two columns instead of a
  -- general self-UPDATE policy that would also let a non-admin rewrite role/accessible_locs).
  notification_consent     text check (notification_consent in ('granted', 'declined')),
  notification_consent_at  timestamptz,
  -- phone/phone_source/phone_verified_at: owner request 2026-12-05 (Time Off system). The real
  -- ALTER TABLE lives in schema-profile-phone-2026-12-05.sql, a live-table touch kept in its own
  -- file per this repo's own convention -- these three lines are the schema.sql-side declaration
  -- the schema-drift test requires to stay in sync with that migration. See that file's header
  -- for the full why (measured: no phone data exists anywhere in Supabase yet; LifeLenz's
  -- employeeRoster does carry cellPhoneNumber but under a standing never-pull-without-an-
  -- allow-list rule, so auto-population isn't wired here on its own).
  phone              text,
  phone_source       text check (phone_source in ('lifelenz','self_entered')),
  phone_verified_at  timestamptz,
  -- hire_date/job_title_code/job_title_started_at: owner ask 2026-12-07 (Time Off eligibility
  -- worksheet). The real ALTER TABLE lives in schema-profiles-roster-dates-2026-12-07.sql, same
  -- "live-table touch in its own file, declared here for the schema-drift test" convention as
  -- phone/phone_source/phone_verified_at just above. See that migration's header for the full
  -- why (denormalized off the wage-gated lifelenz_employee_roster, so Time Off eligibility logic
  -- works for any admin, not just Owner/Admin/DO; job_title_started_at is the promotion-date
  -- signal computeAutoGrantEntitlement's eligibilityAnchorDate() prefers over hire_date).
  hire_date              date,
  job_title_code         text,
  job_title_started_at   date,
  -- position_tag: owner ask 2026-12-08 (invite-race-closing work). The real ALTER TABLE lives in
  -- schema-pending-invites-2026-12-08.sql, same "live-table touch in its own file, declared here
  -- for the schema-drift test" convention as the columns just above. Admin-set free-form label
  -- (GM/AM/Office Staff/etc.) -- deliberately independent of role (drives permissions) and of
  -- job_title_code (LifeLenz-roster-driven, hourly-employee-scoped, consumed by
  -- engine/departure.js and eligibility logic -- confirmed via live query that every existing
  -- profile has job_title_code = null, so repurposing it would have broken that consumer).
  position_tag     text,
  -- timeoff_pin_hash/timeoff_pin_fail_count/timeoff_pin_locked_until + force_relogin_at: owner
  -- ask 2026-12-08 (session-security design, confirmed live). The real ALTER TABLEs live in
  -- schema-time-off-pin-2026-12-08.sql and schema-force-relogin-2026-12-08.sql, same "live-table
  -- touch in its own file, declared here for the schema-drift test" convention as every column
  -- just above. See those migrations' own headers for the full why (PIN step-up in front of the
  -- Time Off panel for full-access accounts; a one-shot admin "force fresh login" fail-safe for
  -- any profile, alongside the always-on Time-Off-only forced-fresh-login gate in AuthGate.js,
  -- which uses no new column at all).
  timeoff_pin_hash          text,
  timeoff_pin_fail_count    int not null default 0,
  timeoff_pin_locked_until  timestamptz,
  force_relogin_at          timestamptz,
  new_password_required_at  timestamptz,  -- an admin asked for a new password (schema-timeoff-blackout-block-and-password-2026-12-30.sql)
  work_email       text check (work_email is null or work_email ~ '^[^[:space:]@<>",;]+@[^[:space:]@<>",;]+\.[^[:space:]@<>",;]+$'),  -- where approval emails go; null = email (schema-timeoff-work-email-2026-12-30.sql)
  -- merged_into/disabled_at: owner ask 2026-12-12 (profile merge/dedup -- a manually-invited
  -- account and a LifeLenz-roster/bulk-onboarding-created account both real-logging-in for the
  -- same human, "bound to happen"). The real ALTER TABLEs live in
  -- schema-profile-merge-2026-12-12.sql, same "live-table touch in its own file, declared here
  -- for the schema-drift test" convention as every column just above. See that migration's own
  -- header for the full design: merge_profiles() reassigns every FK reference onto the
  -- canonical profile, then sets these two here and disables the duplicate's login
  -- (AuthGate.js + get_my_role()/my_locs() both deny a profile with either set, not just the
  -- client UI).
  merged_into      uuid references public.profiles(id),
  disabled_at      timestamptz,
  -- is_test: usage-logging Phase 0 (2026-12-17) -- marks demo/test logins so usage reports exclude them
  -- by default. The live ALTER is in schema-usage-logging-phase0.sql (declared here for the drift test).
  is_test          boolean not null default false,
  created_at       timestamptz default now()
);

-- Dispatch #151 (2026-08-26): the ALTER path for the LIVE production table — same reason as
-- every prior dispatch's ALTER block in this file (`create table if not exists` above is a
-- no-op once `profiles` already exists). Idempotent: safe to re-run.
alter table public.profiles add column if not exists person text;

-- Dispatch #148 (2026-08-26): fixes a live 'supervisor' vs 'area_supervisor' string mismatch that
-- predates this table having ever allowed 'area_supervisor' at all -- the ORIGINAL check
-- constraint above only permitted ('admin','supervisor','manager'), so this ALTER is required to
-- actually widen an already-existing production table; editing the CREATE TABLE clause alone does
-- nothing once the table exists (`create table if not exists` is a no-op on a live install).
-- Idempotent: safe to re-run.
alter table public.profiles drop constraint if exists profiles_role_check;
alter table public.profiles add constraint profiles_role_check
  check (role in ('admin', 'owner', 'vp', 'do', 'om', 'area_supervisor', 'gm', 'sm_am_dm', 'manager', 'office_staff',
                   'maintenance', 'it_tech', 'people_training', 'store_support'));

-- Auto-create a profile row whenever a new user signs up
create or replace function public.handle_new_user()
returns trigger as $$
begin
  insert into public.profiles (id, email, name)
  values (
    new.id,
    new.email,
    coalesce(new.raw_user_meta_data->>'name', split_part(new.email, '@', 1))
  )
  on conflict (id) do nothing;
  return new;
end;
$$ language plpgsql security definer;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute procedure public.handle_new_user();

-- ── Org config ────────────────────────────────────────────────────────────────
-- Stores the Customize panel settings (review config, thresholds, weights, etc.)
-- Key format: 'review_config' (shared) or 'review_config_mcdok' / 'review_config_emerald'
create table if not exists public.org_config (
  key        text primary key,
  data       jsonb not null default '{}',
  updated_by uuid references public.profiles(id),
  updated_at timestamptz default now(),
  tenant_id  uuid default '00000000-0000-0000-0000-000000000001'  -- schema-multitenant-phase1.sql
);

-- ── Reviews ───────────────────────────────────────────────────────────────────
-- One row per PERSON PER YEAR (dispatch #152, Performance Review continuity, Phase 4a) --
-- previously one row per (person, HALF): H1 and H2 were two completely separate, unrelated rows
-- for the same person, linked only by a shared id prefix. The full review object is stored in
-- `data` (JSONB) and now carries all four quarters + both half-year rollups + a full-year rollup
-- in one record (review-engine.js's blankReview()/computeScores()/computeScoreBreakdown()) --
-- see memory/dispatch-152.md and memory/plan-performance-review-continuity-2026-08-26.md decision
-- #1 (owner's own words) for the full design. The scalar columns are for filtering/RLS without
-- having to unpack the JSONB.
--
-- `review_half` is DROPPED -- a row is a full year now, so there is no single half value left to
-- carry at the row level. Approval status is no longer a single value either (a year isn't
-- approved as one atomic event; its two halves are, at different points in the year) -- it now
-- lives PER HALF inside `data.periods.h1`/`data.periods.h2` (`{status, statusHistory,
-- statusNotes}` each, written by transitionReview(id, half, newStatus, notes)). The scalar
-- `status` column below stays (nothing needs it removed) but is now populated by
-- reviewSummaryStatus() (review-engine.js) -- an INFORMATIONAL "whichever half is furthest along"
-- summary for coarse filtering only. Never resolve real workflow logic from this column; the
-- authoritative statuses are always `data.periods.h1.status`/`data.periods.h2.status`.
--
-- DESIGN DECISION (dispatch-152.md scope item 1, documented here and in the PR body): the
-- review's person-identity field UNIFIES with the SAME identity space `staff_assignments.person`/
-- `profiles.person` already use (dispatch #150/#151) -- a new nullable `person` key inside `data`
-- (no new scalar column needed; RLS keys off `profiles.person`/`staff_assignments`, not this
-- field). Not auto-derived in this dispatch (same manual-field precedent as `profiles.person`);
-- `id` falls back to a slugified `name` when it's absent, so no existing call site breaks.
--
-- `id` no longer carries an "_H1"/"_H2" suffix (e.g. "ronald_mcdonald_2026", not
-- "ronald_mcdonald_2026_H1") -- see reviewId()/blankReview() in review-engine.js.
create table if not exists public.reviews (
  id             text primary key,           -- e.g. "ronald_mcdonald_2026"
  data           jsonb not null,             -- complete review object (all 4 quarters, both halves, year rollup)
  reviewee_name  text,
  reviewee_loc   text,                       -- store location code, e.g. "3708"
  review_year    integer,
  status         text default 'draft',       -- informational summary only -- see header comment above
  org            text,
  owner_id       uuid references public.profiles(id),
  created_at     timestamptz default now(),
  updated_at     timestamptz default now()
);

-- Dispatch #152 (2026-08-26): the ALTER path for the LIVE production table -- `create table if
-- not exists` above is a no-op once the table already exists (same lesson every prior dispatch's
-- ALTER block has already learned). Idempotent: safe to re-run.
--
-- ⚠️ Measured live 2026-08-26 via the service-role Supabase REST API (per CLAUDE.md's "measure
-- it, don't reason about it" standing rule -- the plan doc's "no reviews in the system" claim is
-- DAYS OLD, not re-verified until now): `reviews` is NOT empty -- 3 rows exist
-- (stacey_hyatt_2026_H1, gonzales_briann_2026_H1, nick_rice_2026_H1 -- "Nick Rice" is literally
-- the plan doc's own motivating example, so these are the owner's own review-system test entries,
-- not real production data). `review_overrides` IS empty (content-range */0). The owner's own
-- blanket permission ("no reviews... have to be saved... they've all been for testing... not
-- worried about losing that data") still applies to these 3 rows on that basis, but a human should
-- positively confirm that before running the DROP below, since the actual count is 3, not 0 as
-- the plan doc's days-old claim stated. These 3 rows' `data` JSONB is in the OLD shape (half-
-- scoped, 6 months, top-level `status`) -- the app code in this PR no longer writes or reads that
-- shape, so they'll simply become inert/unreadable-as-a-real-review once this ships. Recommended:
-- delete them (see the commented DELETE below) rather than leave old-shaped rows sitting in a
-- table whose new code no longer understands them.
alter table public.reviews drop column if exists review_half;

-- OPTIONAL — only run after a human confirms the 3 rows above are still just test data (they were
-- when measured 2026-08-26; re-confirm, don't assume no time has passed):
-- delete from public.reviews where id in ('stacey_hyatt_2026_H1', 'gonzales_briann_2026_H1', 'nick_rice_2026_H1');

-- ── Review overrides (dispatch #149, 2026-08-26) ───────────────────────────────
-- Performance Review continuity, Phase 2: src:'auto' KPI actuals inside a review's `data` JSONB
-- are locked (read-only in the app) so autoPopulateKPIs (review-engine.js) can keep refreshing
-- them freely on every run without ever silently destroying a manual correction (the bug this
-- dispatch fixes — see review-engine.js's own header comment on that function). A correction is
-- instead an APPEND-ONLY record here: one row per override event, never updated or deleted
-- (no UPDATE/DELETE policy is defined below — RLS with zero matching policies denies by
-- default), so the table IS its own audit trail. The effective actual for a (review, month,
-- metric) cell = the most recent row here for that triple if one exists, else whatever's in
-- reviews.data (resolved client-side by applyReviewOverrides(), review-engine.js).
--
-- Per the plan doc's "Recommended data-shape approach": this is a real, row-level thing RLS can
-- gate cleanly, which a plain policy on `reviews` (one giant JSONB blob) cannot do for a single
-- key inside it.
create table if not exists public.review_overrides (
  id                 uuid primary key default gen_random_uuid(),
  review_id          text not null references public.reviews(id) on delete cascade,
  month              integer not null check (month between 1 and 12),
  metric_key         text not null,
  value              numeric not null,
  previous_value     numeric,                 -- audit trail only; resolution never reads this back
  reason             text not null check (reason in ('inaccurate_data', 'incomplete_data', 'something_else')),
  note               text,
  -- 'something_else' requires a real explanation -- mirrors review-engine.js's
  -- validateOverrideInput() so a client that skips the JS check still can't get past the DB.
  constraint review_overrides_note_required_check
    check (reason <> 'something_else' or (note is not null and length(trim(note)) > 0)),
  -- Who/when are set BY THE DATABASE, not supplied by the client -- a caller cannot spoof another
  -- user's identity or role on an override record.
  overridden_by      uuid references public.profiles(id) default auth.uid(),
  overridden_by_role text default public.get_my_role(),
  overridden_at      timestamptz not null default now()
);

-- ── Staff assignments — general reports-to graph (dispatch #150, 2026-08-26) ──────────────────
-- Performance Review continuity, Phase 3a (data layer only — memory/dispatch-150.md,
-- memory/plan-performance-review-continuity-2026-08-26.md decision #2). Was a stub — "track
-- which manager/supervisor was responsible for which store" — with ZERO code references
-- anywhere in src/; this dispatch is what finally wires it up, generalized from a single
-- store-only column to a full {person, role, target, start} reports-to graph: an Area
-- Supervisor's target is several STORES, an Ops Manager's target is several AS's (i.e. other
-- PEOPLE), a District Operator's targets can be a MIX of OMs/AS's/stores directly. Resolution
-- (recursive union at a point in time) lives in src/engine/assignment-graph.js — read that
-- file's header comment for the full algorithm and identity-space notes.
--
-- Two real design decisions this dispatch had to make (not specified by the dispatch itself —
-- documented here AND in the PR body):
--
-- 1. `person` (text) REPLACES the old `profile_id` (uuid FK to profiles). Most people this graph
--    needs to describe — GM/AM/DM/SM, most AS/OM/DO — do NOT hold a Meridian login (a `profiles`
--    row) at all; review-engine.js's own `reviews.data.geid` field already keys a reviewed
--    person by their QSRSoft `geid`, not a profile_id, for exactly this reason. So `person` holds
--    EITHER a `geid` (roster-sourced GM/AM/DM/SM rows, matching review.geid) OR a plain
--    supervisor NAME STRING (AS/OM/DO rows seeded from src/constants.js's existing
--    orgAssignments()/DEF_SETTINGS.supervisorGroups, which has never had anything richer than a
--    name for a supervisor identity) — never a uuid. The old profile_id FK is dropped, not kept
--    alongside, to avoid two parallel "who is this row about" answers. ✅ The Phase 3b mapping
--    this paragraph used to describe as future work is BUILT — dispatch #151 (2026-08-26) adds
--    `profiles.person` (admin-set, editable in src/views/admin.js) and wires it through
--    `person_oversees_loc()`/`reviews_write_allowed()` into `reviews`' RLS below. This paragraph
--    previously said the mapping was "real, un-built future work, not solved here" — that was
--    true until #151 shipped; leaving it unfixed after would repeat the exact
--    describes-code-that-no-longer-exists trap CLAUDE.md's `kind:`/`section:` rule already warns
--    about elsewhere in this project.
-- 2. `end_date` is KEPT (untouched) but is NOT consulted by the resolution engine. orgAssignments()
--    — the exact pattern this dispatch was told to generalize, not reinvent — is explicitly a
--    "start-only model: the next assignment implicitly ends the prior one" (its own header
--    comment, src/constants.js). Extending that SAME rule here means a person's assignment to a
--    target ends the moment a NEWER row names the same target, with no need to read `end_date` at
--    all — resolveScope()/currentHolderOfTarget() never look at it. `end_date` stays as an
--    optional/advisory field only (e.g. a known departure date, useful to the future
--    auto-finalize-on-departure feature in the plan doc's decision #6-B), never load-bearing for
--    "who holds this target right now." Full reasoning in this dispatch's PR body.
create table if not exists public.staff_assignments (
  id          uuid default gen_random_uuid() primary key,
  person      text not null,                -- geid (GM/AM/DM/SM) or supervisor name (AS/OM/DO) — see header
  role        text not null
                check (role in ('admin', 'owner', 'vp', 'do', 'om', 'area_supervisor',
                                 'gm', 'sm_am_dm', 'manager')),   -- DEFAULT_ROLES ladder id, not review-engine.js ROLE_KEYS — see PR body
  target_type text not null check (target_type in ('store', 'person')),
  target      text not null,                -- a store loc code (target_type='store') or another row's `person` value (target_type='person')
  start_date  date not null,
  end_date    date,                         -- advisory only — NOT consulted by resolution, see header
  notes       text,
  created_at  timestamptz default now(),
  updated_at  timestamptz default now(),   -- egress Phase 2 (2026-11-21) — set explicitly on every write (setPrimaryStaffAssignment), no DB trigger bumps it
  constraint staff_assignments_unique unique (person, role, target_type, target, start_date)
);
-- Migration: add updated_at to existing table (safe to re-run) — supabase/schema-egress-phase2-watermarks.sql
alter table public.staff_assignments add column if not exists updated_at timestamptz default now();
update public.staff_assignments set updated_at = created_at where updated_at is null and created_at is not null;

-- Dispatch #150 (2026-08-26): the ALTER path for the LIVE production table — `create table if
-- not exists` above is a no-op once the table already exists (same lesson dispatch #148 already
-- learned the hard way for `profiles`). Idempotent: safe to re-run. This session has no live
-- Supabase access from which to confirm the table is actually empty in production (it very
-- likely is — zero code references anywhere in src/ means nothing has ever written to it — but
-- "very likely" is not a measurement); see this dispatch's PR body for exactly what a human
-- should verify before/after running this block, and why the NOT NULL enforcement below is
-- split into a separate, clearly-flagged final step rather than folded into the ADD COLUMN
-- statements themselves.
alter table public.staff_assignments add column if not exists person text;
-- Guarded: on a database where staff_assignments was just CREATED fresh by the `create table if
-- not exists` above (never had the old profile_id/store_loc shape at all), `profile_id` is not a
-- real column and a bare UPDATE referencing it fails at plan time with 42703 regardless of row
-- count -- `alter ... drop column if exists` further down is safe this way, but a plain UPDATE
-- has no "if exists" form, so it needs an explicit existence check instead. Hit live 2026-11-13.
do $$
begin
  if exists (select 1 from information_schema.columns
             where table_schema = 'public' and table_name = 'staff_assignments' and column_name = 'profile_id') then
    update public.staff_assignments set person = profile_id::text where person is null and profile_id is not null;
  end if;
end $$;
alter table public.staff_assignments add column if not exists role text;
alter table public.staff_assignments add column if not exists target_type text;
update public.staff_assignments set target_type = 'store' where target_type is null;
alter table public.staff_assignments add column if not exists target text;
do $$
begin
  if exists (select 1 from information_schema.columns
             where table_schema = 'public' and table_name = 'staff_assignments' and column_name = 'store_loc') then
    update public.staff_assignments set target = store_loc where target is null and store_loc is not null;
  end if;
end $$;

alter table public.staff_assignments drop constraint if exists staff_assignments_role_check;
alter table public.staff_assignments add constraint staff_assignments_role_check
  check (role in ('admin', 'owner', 'vp', 'do', 'om', 'area_supervisor', 'gm', 'sm_am_dm', 'manager'));
alter table public.staff_assignments drop constraint if exists staff_assignments_target_type_check;
alter table public.staff_assignments add constraint staff_assignments_target_type_check
  check (target_type in ('store', 'person'));
alter table public.staff_assignments drop constraint if exists staff_assignments_unique;
alter table public.staff_assignments add constraint staff_assignments_unique
  unique (person, role, target_type, target, start_date);

alter table public.staff_assignments drop constraint if exists staff_assignments_profile_id_fkey;
alter table public.staff_assignments drop column if exists profile_id;
alter table public.staff_assignments drop column if exists store_loc;

-- ⚠️ Run this final step ONLY after confirming (see PR body) there are no live rows left with a
-- null `person`/`target_type`/`target` — i.e. every pre-existing row (expected: zero) had a
-- profile_id/store_loc value the UPDATE statements above could actually backfill from. `role`
-- has NO legacy source column at all, so any pre-existing row needs it set by hand first.
-- alter table public.staff_assignments alter column person set not null;
-- alter table public.staff_assignments alter column target_type set not null;
-- alter table public.staff_assignments alter column target set not null;
-- alter table public.staff_assignments alter column role set not null;

-- Dual-role RBAC fix (2026-11-13) — the new Roles & Assignments editor (admin.js) needs to mark
-- which of a person's several rows is their PRIMARY one (drives default landing altitude/label
-- only — their real resolved store SCOPE is always the union of every row they hold, via
-- resolveScope()/assignment-graph.js, never narrowed to just the primary row). Idempotent, same
-- style as every ALTER above. "Exactly one primary per person" is enforced by the editor's own
-- write path (clear-then-set, two statements), not a DB constraint — not worth a partial unique
-- index for a UI-level invariant with no RLS/security consequence either way.
alter table public.staff_assignments add column if not exists is_primary boolean not null default false;
-- The RLS policies below ("assignments: own or above" / "assignments: admin/supervisor write")
-- are updated further down this file (dual-role RBAC fix, 2026-11-13) to also admit `owner`, not
-- just `admin` — see that block's own comment for why. Not repeated here to avoid defining the
-- same two policies twice in one file, where order-of-execution would make the LATER definition
-- win regardless of which one carries the explanatory comment.

-- ═══════════════════════════════════════════════════════════════════════════════
-- ROW LEVEL SECURITY
-- ═══════════════════════════════════════════════════════════════════════════════
-- All policies use get_my_role() — a SECURITY DEFINER function that reads
-- profiles WITHOUT triggering RLS, preventing infinite recursion.

-- ── SECURITY DEFINER helper (run before any policies) ─────────────────────────
create or replace function public.get_my_role()
returns text language sql security definer stable as $$
  select role from public.profiles where id = auth.uid();
$$;

-- ── Reviewer-hierarchy ladder helpers (dispatch #149, 2026-08-26) ──────────────
-- SQL-side mirrors of two JS mappings (src/engine/permissions.js) so the review_overrides RLS
-- insert policy, below, can enforce the SAME hierarchy-distance rule the client UI already
-- checks via canOverrideLockedActual()/levelsAbove() — this is the actual enforcement boundary;
-- the client check only mirrors it for the UI. NOT auto-generated from the JS source — this is
-- exactly the SQL/JS de-sync risk the plan doc's "Recommended data-shape approach" section
-- flags for a trigger-based approach; it applies here too, just to two small lookup functions
-- instead of a trigger. If DEFAULT_ROLES' levels or REVIEW_ROLE_TO_LADDER ever change, update
-- both functions in the SAME commit or authorization silently drifts between client and server.
create or replace function public.role_level(role_id text)
returns integer language sql immutable as $$
  select case role_id
    when 'owner'           then 1
    when 'admin'           then 1
    when 'vp'               then 2
    when 'do'               then 3
    when 'manager'          then 7  -- was 3 (owner decision 2026-12-15): the default sign-up role is the bottom rung, not DO's peer
    when 'om'               then 4
    when 'area_supervisor'  then 5
    when 'gm'               then 6
    when 'sm_am_dm'         then 7
    -- Department / support roles (card 5(1), 2026-12-15): level 7, same as sm_am_dm and the same
    -- level DEFAULT_ROLES gives them in src/engine/permissions.js, so every check that compares
    -- levels treats them identically. Was null for these five (a level comparison against null is
    -- never true). Keep in sync with permissions.js DEFAULT_ROLES.
    when 'office_staff'     then 7
    when 'maintenance'      then 7
    when 'it_tech'          then 7
    when 'people_training'  then 7
    when 'store_support'    then 7
    else null
  end;
$$;

-- Maps a review's ROLE_KEYS value (review-engine.js: GM/AM/DM/SM/AS/OM) to the ladder id
-- role_level() above understands. AM/DM/SM all collapse onto 'sm_am_dm' — same functional rung,
-- split by pay classification (plan doc decision #5), matching permissions.js's
-- REVIEW_ROLE_TO_LADDER exactly.
create or replace function public.review_role_to_ladder(review_role text)
returns text language sql immutable as $$
  select case review_role
    when 'GM' then 'gm'
    when 'AM' then 'sm_am_dm'
    when 'DM' then 'sm_am_dm'
    when 'SM' then 'sm_am_dm'
    when 'AS' then 'area_supervisor'
    when 'OM' then 'om'
    else null
  end;
$$;

-- ── person_oversees_loc() — SQL mirror of whoOversees() (dispatch #151, 2026-08-26) ────────────
-- Performance Review continuity, Phase 3b. RLS policies run inside Postgres and cannot call
-- src/engine/assignment-graph.js's JS functions directly — same constraint dispatch #149 hit for
-- levelsAbove(), resolved there by writing role_level()/review_role_to_ladder() as parallel SQL
-- functions; same pattern here for the store->oversight-chain walk whoOversees(loc, date, rows)
-- does in JS: store -> its current holder -> that holder's current holder -> ... , "latest
-- start_date <= asof wins" at each rung (currentHolderOfTarget()'s rule, generalized from
-- src/constants.js's whoRan()). Reads staff_assignments directly.
--
-- ⚠️ CYCLE SAFETY DELIBERATELY DIVERGES FROM whoOversees()'s JS BEHAVIOR — documented here, not
-- silently assumed. whoOversees() throws AssignmentCycleError on a cycle (A reports to B who
-- reports to A) -- correct for application code, but an RLS policy function cannot throw a
-- friendly error per-row without breaking every query that touches a cyclic record. So this
-- function instead caps the walk at a fixed depth (10 -- the real hierarchy is at most 5 rungs:
-- GM is the store-level leaf so store->GM is not even a hop, then GM->AS->OM->DO->VP->Owner is 5)
-- and simply STOPS, returning false, if the cap is hit -- a malformed cyclic assignment record
-- silently fails to grant extra access via this path rather than crashing or hanging every query
-- against `reviews`. See src/engine/assignment-graph.js's personOversees() for the JS-side
-- sibling used for client-side UI gating, and that function's own header comment for how IT
-- diverges from whoOversees() in the opposite direction (no depth cap, catches the thrown error
-- instead) -- the two are NOT byte-identical and CAN DRIFT if one changes without the other.
--
-- SECURITY DEFINER: staff_assignments' own RLS (below) restricts SELECT to admin/area_supervisor
-- logins only, so a caller of any other role invoking this function through the `reviews` RLS
-- policies below would see zero staff_assignments rows without this -- same reason get_my_role()
-- above is SECURITY DEFINER.
--
-- Target normalization: store targets are stored UNPADDED (unpadLoc()) by every writer in this
-- codebase (scripts/backfill-staff-assignments-2026.mjs, src/engine/assignment-graph.js), same
-- convention reviews.reviewee_loc already uses -- so `loc` and `sa.target` compare directly here,
-- matching how reviewee_loc = any(accessible_locs) already compares directly elsewhere in this
-- file with no re-normalization. Not re-deriving unpadLoc()'s parseInt-based normalization in SQL
-- for a value that is, by construction, already in the same unpadded form on both sides.
create or replace function public.person_oversees_loc(caller_person text, loc text, asof date default current_date)
returns boolean
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  cur_type   text := 'store';
  cur_target text := loc;
  holder     text;
  depth      int  := 0;
begin
  if caller_person is null or trim(caller_person) = '' or loc is null then
    return false;
  end if;

  loop
    depth := depth + 1;
    if depth > 10 then
      return false;  -- cycle-safety cap -- see header comment above
    end if;

    select sa.person into holder
    from public.staff_assignments sa
    where sa.target_type = cur_type
      and sa.target = cur_target
      and sa.start_date <= asof
    order by sa.start_date desc
    limit 1;

    if holder is null then
      return false;  -- nobody currently assigned at this rung
    end if;

    if trim(holder) = trim(caller_person) then
      return true;
    end if;

    cur_type   := 'person';
    cur_target := holder;
  end loop;
end;
$$;

-- ── reviews_write_allowed() — the shared write-scope check (dispatch #151, 2026-08-26) ─────────
-- One helper used by BOTH "reviews: authenticated write" (insert) and "reviews: authenticated
-- update" below, so the three-way OR isn't duplicated (and can't drift) across the two policies.
-- Implements all three options dispatch-151.md's step 3 named, combined with OR (see this
-- dispatch's PR body for why all three, not just one):
--   (a) admin/owner -- unconditional, matching every other override escape hatch this feature has
--       built so far (review_overrides' hierarchy-gated insert, canOverrideLockedActual client-side).
--   (b) the caller's profiles.person oversees this specific review's store, per the real
--       reports-to graph (person_oversees_loc(), above) -- the actual fix for #148's deferred gap:
--       "does THIS caller have anything to do with THIS SPECIFIC review's store."
--   (c) a caller with NO person mapping yet (every profile before this dispatch, and any future
--       profile an admin hasn't gotten to) falls back to the SAME accessible_locs-based scope
--       check the pre-existing read policies already use, PLUS the original coarse
--       role-on-the-ladder check dispatch #148 already required -- so a caller who legitimately
--       has accessible_locs covering the store does not regress just because `person` isn't set.
create or replace function public.reviews_write_allowed(loc text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select
    public.get_my_role() in ('admin', 'owner')
    or exists (
      select 1 from public.profiles p
      where p.id = auth.uid()
        and p.person is not null and trim(p.person) <> ''
        and public.person_oversees_loc(p.person, loc)
    )
    or exists (
      select 1 from public.profiles p
      where p.id = auth.uid()
        and (p.person is null or trim(p.person) = '')
        and public.get_my_role() in
          ('admin', 'owner', 'vp', 'do', 'om', 'area_supervisor', 'gm', 'manager')
        and (p.accessible_locs is null or loc = any(p.accessible_locs))
    );
$$;

-- ── profiles RLS ──────────────────────────────────────────────────────────────
alter table public.profiles enable row level security;

drop policy if exists "profiles: own read"  on public.profiles;
drop policy if exists "profiles: admin all" on public.profiles;

create policy "profiles: own read" on public.profiles
  for select using (auth.uid() = id);

create policy "profiles: admin all" on public.profiles
  for all using (get_my_role() = 'admin');

-- ── org_config RLS ────────────────────────────────────────────────────────────
alter table public.org_config enable row level security;

drop policy if exists "config: authenticated read"     on public.org_config;
drop policy if exists "config: admin/supervisor write" on public.org_config;

create policy "config: authenticated read" on public.org_config
  for select using (auth.uid() is not null);

create policy "config: admin/supervisor write" on public.org_config
  for all using (get_my_role() in ('admin', 'area_supervisor'));

-- ── reviews RLS ───────────────────────────────────────────────────────────────
alter table public.reviews enable row level security;

drop policy if exists "reviews: admin all"            on public.reviews;
drop policy if exists "reviews: supervisor read"      on public.reviews;
drop policy if exists "reviews: manager read own locs" on public.reviews;
drop policy if exists "reviews: hierarchy scope read" on public.reviews;
drop policy if exists "reviews: authenticated write"  on public.reviews;
drop policy if exists "reviews: authenticated update" on public.reviews;
drop policy if exists "reviews: admin delete"         on public.reviews;

create policy "reviews: admin all" on public.reviews
  for all using (get_my_role() = 'admin');

-- Dispatch #148 (2026-08-26): fixed string mismatch -- was 'supervisor', but the real role id
-- (src/engine/permissions.js DEFAULT_ROLES) has always been 'area_supervisor'. This policy has
-- likely never matched a real logged-in supervisor before this fix.
--
-- ⚠️ Dispatch #151 (2026-08-26): fixed a SEPARATE, pre-existing, real bug found while live-testing
-- THIS dispatch's own new RLS against a real Postgres 16 instance (per CLAUDE.md's "measure it,
-- don't reason about it" standing rule) -- `x = any((select ...))` is ALWAYS parsed by Postgres's
-- grammar as the quantified-SUBQUERY form of ANY (comparing x against each ROW the subquery
-- returns, as a whole value of the subquery's OWN type), never as "is x a member of the array the
-- subquery returns" -- regardless of what type that subquery actually returns. Confirmed directly
-- (`create policy` with the ORIGINAL unfixed text fails outright: `ERROR: operator does not exist:
-- text = text[]`), and confirmed NOT an artifact of the test harness by reproducing the identical
-- failure with a bare literal (`select 'a'::text = any((select array['a','b']::text[]));`) --
-- pure Postgres grammar, not this dispatch's stubs. So BOTH of these two policies, exactly as
-- written before this fix, would fail to even CREATE on a real Postgres/Supabase instance -- this
-- predates dispatch #151 entirely (unchanged since #148) and is unrelated to this dispatch's own
-- design, but blocks verifying this dispatch's own additive read policy sits correctly alongside
-- these two, so it's fixed here rather than left broken one section below new work that depends on
-- this table's RLS being installable at all. Minimal, isolated fix: an explicit `::text[]` cast
-- immediately after the subquery's closing paren stops the parser from matching the "ANY
-- (subquery)" production at all (the next token is no longer a bare `select`), so it falls through
-- to the array-ANY form instead -- confirmed working the same way. No other change to either
-- policy's logic. **A human must verify live whether these two policies currently even EXIST in
-- production** (see this dispatch's PR body) -- if this bug meant they silently failed to create
-- when the schema was first pasted into the Supabase SQL editor, `area_supervisor`/`manager`
-- logins may have had ZERO read access to `reviews` via this path (independent of whatever
-- `accessible_locs`/`person`-hierarchy access this dispatch's own new policy separately grants).
create policy "reviews: supervisor read" on public.reviews
  for select using (
    get_my_role() = 'area_supervisor' and (
      (select accessible_locs from public.profiles where id = auth.uid()) is null
      or reviewee_loc = any((select accessible_locs from public.profiles where id = auth.uid())::text[])
    )
  );

create policy "reviews: manager read own locs" on public.reviews
  for select using (
    get_my_role() = 'manager' and
    reviewee_loc = any((select accessible_locs from public.profiles where id = auth.uid())::text[])
  );

-- Dispatch #151 (2026-08-26): ADDITIVE hierarchy-scoped read, alongside (not replacing) the two
-- accessible_locs-based policies above -- multiple PERMISSIVE policies on the same table OR
-- together in Postgres by default (confirmed: reviews uses no RESTRICTIVE policies anywhere in
-- this file), so a profile with no `person` mapping yet (every profile before this dispatch, per
-- profiles' own header comment above) keeps whatever access accessible_locs already granted it --
-- this policy only ever ADDS visibility, never removes it. Grants SELECT when the caller's
-- profiles.person is set AND the real reports-to graph (person_oversees_loc(), above) says that
-- person oversees this review's store -- e.g. a DO sees every review under every OM/AS/store in
-- their resolved scope without accessible_locs having to be hand-flattened to match.
create policy "reviews: hierarchy scope read" on public.reviews
  for select using (
    exists (
      select 1 from public.profiles p
      where p.id = auth.uid()
        and p.person is not null and trim(p.person) <> ''
        and public.person_oversees_loc(p.person, reviews.reviewee_loc)
    )
  );

-- Dispatch #148 (2026-08-26) closed the first half of this gap: these two policies previously
-- checked only `auth.uid() is not null`, meaning ANY authenticated user, of ANY role, could
-- insert or overwrite ANY review row. #148's fix was coarse on purpose -- role-on-the-ladder only,
-- explicitly NOT scoped to "can THIS caller edit THIS SPECIFIC review's store" (that comment
-- named THIS dispatch, #151, as the fix).
--
-- Dispatch #151 (2026-08-26) closes the second half: both policies now go through
-- reviews_write_allowed() (above), which requires admin/owner OR a real hierarchy relationship to
-- THIS row's specific reviewee_loc (person_oversees_loc()) OR, for a caller with no `person`
-- mapping yet, the same accessible_locs-based scope the read policies already use (so a caller
-- covered by accessible_locs but not yet migrated to the person graph doesn't regress). See this
-- dispatch's PR body for which of the three options was implemented and why (all three, combined).
create policy "reviews: authenticated write" on public.reviews
  for insert with check ( public.reviews_write_allowed(reviewee_loc) );

create policy "reviews: authenticated update" on public.reviews
  for update using ( public.reviews_write_allowed(reviewee_loc) );

create policy "reviews: admin delete" on public.reviews
  for delete using (get_my_role() = 'admin');

-- ── review_overrides RLS (dispatch #149, 2026-08-26) ────────────────────────────
alter table public.review_overrides enable row level security;

drop policy if exists "review_overrides: read via parent review" on public.review_overrides;
drop policy if exists "review_overrides: hierarchy-gated insert" on public.review_overrides;

-- Read access mirrors whatever the `reviews` policies above already grant on the PARENT review
-- — this subquery is itself subject to `reviews`' own RLS (Postgres does not bypass RLS on a
-- referenced table just because the reference is inside another table's policy), so it can never
-- grant override-history visibility a caller doesn't already have on the review itself. No
-- separate hierarchy check is duplicated here on purpose — one visibility rule, not two.
create policy "review_overrides: read via parent review" on public.review_overrides
  for select using (
    exists (select 1 from public.reviews r where r.id = review_overrides.review_id)
  );

-- THE real enforcement boundary for "who may override a locked actual" (dispatch-149.md's exact
-- mechanism): levelsAbove(reviewedRole, callerRole) >= 2 on the reviewer-hierarchy ladder, PLUS
-- an unconditional admin/owner escape hatch — identical rule to permissions.js's
-- canOverrideLockedActual(), which the client UI uses only to decide whether to SHOW the
-- override affordance at all; this policy is what actually stops a bypass of that UI (e.g. a
-- direct REST call). No update/delete policy exists below on purpose — with RLS enabled and zero
-- matching policies, both are denied by default, keeping this table a true append-only audit
-- trail (an override is corrected by adding a NEW row, never by editing an old one).
create policy "review_overrides: hierarchy-gated insert" on public.review_overrides
  for insert with check (
    get_my_role() in ('admin', 'owner')
    or exists (
      select 1 from public.reviews r
      where r.id = review_overrides.review_id
        and public.role_level(public.review_role_to_ladder(r.data->>'role')) is not null
        and public.role_level(get_my_role()) is not null
        and public.role_level(public.review_role_to_ladder(r.data->>'role')) - public.role_level(get_my_role()) >= 2
    )
  );

-- ── staff_assignments RLS ─────────────────────────────────────────────────────
alter table public.staff_assignments enable row level security;

-- Dispatch #150 (2026-08-26): the old "own assignments" clause (`profile_id = auth.uid()`) is
-- gone because `profile_id` is gone — `person` (its replacement) usually holds a geid or a
-- supervisor name string, not the caller's own uuid, so "is this row about me" has no defined
-- answer yet (mapping a logged-in user onto their own `person` identity in this graph is real,
-- un-built Phase 3b work — see the CREATE TABLE header comment above). Read access is therefore
-- ADMIN/OWNER/AREA_SUPERVISOR ONLY for now, same role check the write policy below already used —
-- narrower than before for a non-admin/non-owner/non-AS caller (previously: nothing, since
-- `profile_id` was never populated by any code path either — this is a behavior change in
-- principle, not in practice, on a table with zero writers to date).
--
-- ⚠️ `owner` added 2026-11-13 (dual-role RBAC fix) — this policy originally checked only
-- `('area_supervisor', 'admin')`. CLAUDE.md's own RBAC table documents `admin` and `owner` as the
-- SAME top tier (level 1, "Owner/Developer" — not a separate lesser role), but this table's RLS
-- never got `owner` added when dispatch #148 established that ladder, so an `'owner'`-role
-- account could not read or write this table at all. Confirmed by reading the policy text
-- directly, not inferred. Harmless for the real owner's own account to date (its profiles.role is
-- `'admin'`, confirmed live) — but the new Roles & Assignments editor (admin.js) is gated to admit
-- BOTH ids, matching every other admin-tier surface in this app, so RLS must actually admit both
-- too, or an `'owner'`-role account would see the editor render with every write silently
-- rejected underneath it.
drop policy if exists "assignments: own or above" on public.staff_assignments;
create policy "assignments: own or above" on public.staff_assignments
  for select using (
    exists (
      select 1 from public.profiles p
      where p.id = auth.uid() and p.role in ('area_supervisor', 'admin', 'owner')
    )
  );

-- (dispatch #148, 2026-08-26: same 'supervisor' -> 'area_supervisor' string fix as reviews RLS
-- above.) `owner` added 2026-11-13, same reasoning as the select policy immediately above.
drop policy if exists "assignments: admin/supervisor write" on public.staff_assignments;
create policy "assignments: admin/supervisor write" on public.staff_assignments
  for all using (
    exists (
      select 1 from public.profiles p
      where p.id = auth.uid() and p.role in ('area_supervisor', 'admin', 'owner')
    )
  );

-- ═══════════════════════════════════════════════════════════════════════════════
-- INDEXES (performance on common query patterns)
-- ═══════════════════════════════════════════════════════════════════════════════
create index if not exists reviews_loc_idx  on public.reviews (reviewee_loc);
-- Dispatch #152: dropped the `review_half` column from this index -- a row is a full year now,
-- so `review_year` alone is the query key (the old composite index becomes a plain single-column
-- one; if Postgres already has an index literally named reviews_year_idx from before this
-- dispatch, `create index if not exists` is a no-op and leaves the STALE 2-column definition in
-- place, so drop it explicitly first).
drop index if exists reviews_year_idx;
create index if not exists reviews_year_idx on public.reviews (review_year);
create index if not exists reviews_org_idx  on public.reviews (org);
-- Dispatch #151: the new RLS policies' own profiles lookup ("what is THIS auth.uid()'s person
-- value") is already covered by profiles' primary key (id), so this index isn't on that path --
-- it's for the REVERSE lookup ("which profile maps to this person value"), useful for an
-- admin-facing "who does person X log in as" query and matching assign_person_idx's role one
-- table over (staff_assignments.person).
create index if not exists profiles_person_idx on public.profiles (person);
-- Dispatch #150: profile_id -> person (see staff_assignments' own header comment); the old
-- index name/definition is dropped and replaced, plus a new index on the target side (needed by
-- currentHolderOfTarget()/whoOversees() -- src/engine/assignment-graph.js -- which scans "every
-- row naming this target", the mirror-image query direction from "every row about this person").
drop index if exists assign_profile_idx;
create index if not exists assign_person_idx on public.staff_assignments (person, start_date);
create index if not exists assign_target_idx on public.staff_assignments (target_type, target, start_date);
-- Dispatch #149: the resolution query is always "every override for one review, newest first
-- per (month, metric_key)" — see effectiveOverrideFor()/applyReviewOverrides() (review-engine.js).
create index if not exists review_overrides_review_idx on public.review_overrides (review_id, month, metric_key, overridden_at desc);

-- ═══════════════════════════════════════════════════════════════════════════════
-- QSRSoft EMAIL INGEST PIPELINE (v4.240+)
-- Run this block after the main schema above.
-- ═══════════════════════════════════════════════════════════════════════════════

-- ── Storage bucket for raw Excel report files ─────────────────────────────────
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'qsr-reports',
  'qsr-reports',
  false,   -- private: requires auth
  52428800, -- 50 MB max per file
  array[
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'application/vnd.ms-excel',
    'application/octet-stream',
    'application/pdf'
  ]
) on conflict (id) do nothing;

-- Public read — file contents are CSV business reports (no PII).
-- Matches the localhost bypass pattern used for pending_reports.
-- Anyone with the anon key and the exact storage path can download.
drop policy if exists "qsr-reports: public read" on storage.objects;
create policy "qsr-reports: public read"
  on storage.objects for select
  using (bucket_id = 'qsr-reports');

-- ── Storage bucket for manually uploaded files (cross-device sync) ───────────
-- Receives files uploaded via the Load button on any device.
-- Other devices discover them via pending_reports and auto-ingest on startup.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'reports',
  'reports',
  false,
  52428800,
  array[
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'application/vnd.ms-excel',
    'application/vnd.ms-excel.sheet.macroenabled.12',
    'text/csv',
    'application/pdf',
    'application/octet-stream'
  ]
) on conflict (id) do nothing;

drop policy if exists "reports: public read" on storage.objects;
create policy "reports: public read"
  on storage.objects for select
  using (bucket_id = 'reports');

drop policy if exists "reports: public insert" on storage.objects;
create policy "reports: public insert"
  on storage.objects for insert
  with check (bucket_id = 'reports');

-- ── pending_reports — tracks files waiting to be parsed by Meridian ───────────
create table if not exists public.pending_reports (
  id           uuid default gen_random_uuid() primary key,
  filename     text not null,
  storage_path text not null unique,  -- YYYY-MM-DD/filename.xlsx
  report_type  text,                  -- 'sales-ledger' | 'labor' | 'cash-sheet' | etc.
  source       text default 'email',  -- 'email' | 'manual'
  uploaded_at  timestamptz default now(),
  processed    boolean default false,
  processed_at timestamptz,
  org          text,
  made_at      timestamptz,           -- creation time inside the file (scripts/report-made-at.mjs); null = not read or none
  file_data    text                   -- base64-encoded file content for cross-device sync
);

alter table public.pending_reports enable row level security;

-- Public read — file metadata only, no sensitive data.
-- Auto-ingest runs before Supabase auth is established on localhost.
drop policy if exists "pending_reports: public read" on public.pending_reports;
create policy "pending_reports: public read" on public.pending_reports
  for select using (true);

-- Public update — auto-ingest marks reports processed before Supabase auth is established on localhost.
drop policy if exists "pending_reports: public update" on public.pending_reports;
create policy "pending_reports: public update" on public.pending_reports
  for update using (true);

-- Service role only for insert (Edge Function uses service key, bypasses RLS)

create index if not exists pending_reports_processed_idx
  on public.pending_reports (processed, uploaded_at desc);

-- ═══════════════════════════════════════════════════════════════════════════════
-- MONTHLY TARGETS (v4.243+)
-- Per-store targets sent to stores/supervisors each month.
-- Parsed from the Restaurant Projections XLSM workbook and persisted here
-- so they survive across sessions without re-uploading the file.
-- Primary key: (loc, year, month) — one row per store per period.
-- ═══════════════════════════════════════════════════════════════════════════════

create table if not exists public.monthly_targets (
  loc               text not null,           -- store number, e.g. '3708'
  year              integer not null,
  month             integer not null check (month between 1 and 12),
  -- Sales
  sales_proj        float,                   -- Sales Projection ($)
  comp_sales_pct    float,                   -- Comp Sales %
  -- Labor
  crew_labor_pct    float,                   -- Crew Labor % (authoritative, see GH #164)
  bonus_crew_pct    float,                   -- Bonus Crew Labor %
  labor_pct         float,                   -- Combined Labor % (legacy; see GH #164)
  tpph_target       float,                   -- TPPH Target
  -- Food Over Base components
  base_food_pct     float,                   -- Base Food %
  disc_coup_pct     float,                   -- Disc Coup %
  comp_waste_pct    float,                   -- Comp Waste %
  raw_waste_pct     float,                   -- Raw Waste %
  condiment_pct     float,                   -- Condiment %
  emp_food_pct      float,                   -- Emp Food %
  stat_loss_pct     float,                   -- Stat Loss %
  unex_diff_pct     float,                   -- Unex Diff %
  fob_target_pct    float,                   -- FOB Target w/o Disc Coup
  total_food_cost_pct float,                 -- Total Food Cost %
  paper_cost_pct    float,                   -- P&L Paper Cost %
  op_supply_target  float,                   -- Op Supply Target ($)
  fob_bonus_base_pct float,                  -- Bonus Food Over Base Target
  data_source       text,                    -- null = real upload; else a reconstruction tag (see schema-monthly-targets-data-source-flag.sql)
  source            text not null default 'upload' check (source in ('upload','smart_targets')), -- who wrote the row (see schema-targets-source-audit-2026-12-16.sql)
  -- Audit
  updated_at        timestamptz default now(),
  updated_by        uuid references public.profiles(id),
  primary key (loc, year, month)
);

alter table public.monthly_targets enable row level security;

-- Public read — targets are operational data, no PII
drop policy if exists "monthly_targets: public read" on public.monthly_targets;
create policy "monthly_targets: public read" on public.monthly_targets
  for select using (true);

-- Public write — localhost bypass has no auth session; tighten after Vercel auth is live
drop policy if exists "monthly_targets: public write" on public.monthly_targets;
create policy "monthly_targets: public write" on public.monthly_targets
  for all using (true);

create index if not exists monthly_targets_year_month_idx
  on public.monthly_targets (year, month);

-- ── SMG FullScale Results ──────────────────────────────────────────────────────
-- Aggregate SMG Voice scores per store per month (from FullScale_Report.xlsx)
create table if not exists public.smg_fullscale (
  loc              text not null,
  year             integer not null,
  month            integer not null check (month between 1 and 12),
  report_start     text,                -- e.g. "6/1/2026"
  report_end       text,                -- e.g. "6/30/2026"
  -- Overall Satisfaction (1-5 scale, % based)
  osat_top2        float,               -- % giving 4 or 5 (top-2-box, higher=better)
  osat_5           float,               -- % giving 5 only (top-1-box, = Voice OSAT on the reviews)
  osat_1           float,               -- % giving 1 only (worst box, = OSAT B2B on the reviews; lower=better)
  osat_avg         float,               -- weighted average score 1-5
  -- Best-to-Best benchmarks (higher=better)
  osat_b2b         float,               -- % meeting Overall Satisfaction B2B standard
  accuracy_b2b     float,               -- % meeting Accuracy B2B standard
  -- Problem rates (lower=better)
  dt_problem       float,               -- % Drive-Thru customers experiencing a problem
  overall_problem  float,               -- % any customer experiencing a problem
  n                integer,             -- OSAT response count, for n-weighted roll-ups (schema-smg-n.sql)
  updated_at       timestamptz default now(),
  updated_by       uuid references public.profiles(id),
  primary key (loc, year, month)
);

alter table public.smg_fullscale enable row level security;

-- Public read — SMG scores are operational data, no PII
drop policy if exists "smg_fullscale: public read" on public.smg_fullscale;
create policy "smg_fullscale: public read" on public.smg_fullscale
  for select using (true);

-- Public write — localhost bypass has no auth session; tighten after Vercel auth is live
drop policy if exists "smg_fullscale: public write" on public.smg_fullscale;
create policy "smg_fullscale: public write" on public.smg_fullscale
  for all using (true);

create index if not exists smg_fullscale_year_month_idx
  on public.smg_fullscale (year, month);

-- ── QSRSoft FOB (Food Over Base) ─────────────────────────────────────────────
-- Monthly per-store FOB data synced daily via scripts/qsrsoft-pull.mjs.
-- One row per store (loc = padded NSN) per date (daily granularity).
-- Includes current-period and last-year (ly_*) fields.
-- Weekly/monthly aggregates are derived in-app from these daily rows.
-- Requires QSRSOFT_TOKEN or QSRSOFT_USERNAME+PASSWORD GitHub Secrets.

create table if not exists public.qsr_fob (
  loc                          text        not null,
  date                         date        not null,
  prod_sales_amt               numeric,
  comp_waste_amt               numeric,
  raw_waste_amt                numeric,
  condiments_amt               numeric,
  emp_mgr_meals_amt            numeric,
  discount_coupons_amt         numeric,
  stat_variance_amt            numeric,
  unexplained_amt              numeric,
  total_base_food              numeric,
  pnl_food_cost_begin          numeric,
  pnl_food_cost_purchases      numeric,
  pnl_food_cost_adjustments    numeric,
  pnl_food_cost_transfers      numeric,
  pnl_food_cost_promotions     numeric,
  pnl_food_cost_end            numeric,
  pnl_paper_cost_begin         numeric,
  pnl_paper_cost_purchases     numeric,
  pnl_paper_cost_adjustments   numeric,
  pnl_paper_cost_transfers     numeric,
  pnl_paper_cost_promotions    numeric,
  pnl_paper_cost_end           numeric,
  ly_prod_sales_amt            numeric,
  ly_comp_waste_amt            numeric,
  ly_raw_waste_amt             numeric,
  ly_condiments_amt            numeric,
  ly_emp_mgr_meals_amt         numeric,
  ly_discount_coupons_amt      numeric,
  ly_stat_variance_amt         numeric,
  ly_unexplained_amt           numeric,
  ly_total_base_food           numeric,
  ly_pnl_food_cost_begin       numeric,
  ly_pnl_food_cost_purchases   numeric,
  ly_pnl_food_cost_adjustments numeric,
  ly_pnl_food_cost_transfers   numeric,
  ly_pnl_food_cost_promotions  numeric,
  ly_pnl_food_cost_end         numeric,
  ly_pnl_paper_cost_begin      numeric,
  ly_pnl_paper_cost_purchases  numeric,
  ly_pnl_paper_cost_adjustments numeric,
  ly_pnl_paper_cost_transfers  numeric,
  ly_pnl_paper_cost_promotions numeric,
  ly_pnl_paper_cost_end        numeric,
  updated_at                   timestamptz default now(),
  primary key (loc, date)
);

alter table public.qsr_fob enable row level security;

drop policy if exists "qsr_fob: public read" on public.qsr_fob;
create policy "qsr_fob: public read" on public.qsr_fob
  for select using (true);

drop policy if exists "qsr_fob: public write" on public.qsr_fob;
create policy "qsr_fob: public write" on public.qsr_fob
  for all using (true);

create index if not exists qsr_fob_date_idx
  on public.qsr_fob (date desc);

-- ── LifeLenz Schedule (Labor Analysis Summary) ───────────────────────────────
-- Daily per-store scheduling rows from LifeLenz Labor Analysis Summary Report.
-- One row per store per date. Upserted on upload so re-syncing is safe.
create table if not exists public.lifelenz_schedule (
  loc             text not null,           -- store number, e.g. '0003708'
  date            date not null,
  fcst_sales      float,
  adj_fcst_sales  float,
  sales           float,
  sales_diff      float,
  fcst_tcs        float,
  tcs             float,
  tcs_diff        float,
  labor_pct       float,
  proj_vlh        float,
  sch_vlh         float,
  need_vlh        float,
  vlh_diff        float,
  fix_guide_hrs   float,
  sch_fix_hrs     float,
  proj_floor      float,
  sch_floor       float,
  need_floor      float,
  ideal_tot_hrs   float,
  sal_mgr_hrs     float,
  crew_hrs        float,
  tot_hrs_diff    float,
  tpmh            float,
  updated_at      timestamptz default now(),
  primary key (loc, date)
);

alter table public.lifelenz_schedule enable row level security;

-- Public read/write — schedule data is operational, no PII; matches localhost bypass pattern
drop policy if exists "lifelenz_schedule: public read" on public.lifelenz_schedule;
create policy "lifelenz_schedule: public read" on public.lifelenz_schedule
  for select using (true);

drop policy if exists "lifelenz_schedule: public write" on public.lifelenz_schedule;
create policy "lifelenz_schedule: public write" on public.lifelenz_schedule
  for all using (true);

create index if not exists lifelenz_schedule_date_idx
  on public.lifelenz_schedule (date desc);

-- ── LifeLenz per-job (business-role / station) hours + cost, per store-week ───
-- The right-panel "per-job" breakdown on the LifeLenz weekly-schedule screen
-- (Drive Thru / Grill / Lobby / Maintenance / …) — one row per store × week ×
-- business role. Source: ShiftsForSchedulePeriod GraphQL, pre-aggregated by
-- scripts/lifelenz-pull.mjs using src/engine/lifelenz-shift-jobs.js (zero-drift
-- with the client engine). week_start is the WEDNESDAY that anchors the LifeLenz
-- business week (WEEK_START_DOW=3), matching the Weekly Schedule Summary panel.
create table if not exists public.lifelenz_job_hours (
  loc              text not null,          -- store number, e.g. '0006838'
  week_start       date not null,          -- Wednesday anchor of the business week
  business_role_id text not null,          -- LifeLenz businessRoleId (station)
  role_name        text,                   -- resolved station name (Drive Thru, …)
  category         text,                   -- Variable | Floor | Fixed
  code             text,                   -- LifeLenz short code (D, G, L, …)
  hours            float,                  -- Σ pivotMetrics.seconds / 3600
  cost             float,                  -- Σ pivotMetrics.earnings ($)
  reg_hours        float,                  -- regular-pay hours
  ot_hours         float,                  -- overtime-pay hours
  n_shifts         integer,                -- committed shifts touching this role
  updated_at       timestamptz default now(),
  primary key (loc, week_start, business_role_id)
);

alter table public.lifelenz_job_hours enable row level security;

-- Public read/write — operational, no PII; matches the lifelenz_schedule pattern.
-- drop-if-exists first so this block is safe to re-run (create policy has no IF NOT EXISTS).
drop policy if exists "lifelenz_job_hours: public read" on public.lifelenz_job_hours;
create policy "lifelenz_job_hours: public read" on public.lifelenz_job_hours
  for select using (true);

drop policy if exists "lifelenz_job_hours: public write" on public.lifelenz_job_hours;
create policy "lifelenz_job_hours: public write" on public.lifelenz_job_hours
  for all using (true);

create index if not exists lifelenz_job_hours_week_idx
  on public.lifelenz_job_hours (week_start desc);

-- ── SMG VOICE Operator Performance (monthly PDF reports) ─────────────────────
-- One row per store × period × report_type.
-- Source: McDonalds_VOICE_Operator_Performance_<operatorId>.PDF
-- Parser: src/parsers/voice-performance.js
create table if not exists public.smg_voice_performance (
  id              bigserial primary key,
  period          text not null,          -- '2026-06'
  report_type     text not null,          -- 'monthly' | 'trailing90' | 'ytd'
  operator_id     text not null,          -- '1000015842'
  operator_name   text,                   -- 'THORLEY, RICK'
  loc             text not null,          -- '05985'
  loc_name        text,                   -- 'DURANT-US HWY 70'
  dt_sat          smallint,               -- Drive Thru Overall Satisfaction %
  dt_dissat       smallint,               -- Drive Thru Dissatisfaction B2B %
  ir_sat          smallint,               -- In Restaurant Satisfaction %
  ir_dissat       smallint,               -- In Restaurant Dissatisfaction B2B %
  accuracy_b2b    smallint,               -- Accuracy B2B %
  quality_b2b     smallint,               -- Overall Quality B2B %
  fries_b2b       smallint,               -- Fries Quality B2B %
  snack_wrap_b2b  smallint,               -- Snack Wrap Quality B2B % (NULL = N/A)
  source_file     text,
  created_at      timestamptz default now(),
  -- Identity is the STORE within a period, not the operator: a store is covered by
  -- several overlapping operator reports and a re-upload under a different filename
  -- carries a different operator_id. operator_* is descriptive metadata only.
  unique(period, report_type, loc)
);

-- ── Migration (safe to re-run): re-key existing table from
-- (period, report_type, operator_id, loc) → (period, report_type, loc).
-- 1) Collapse duplicate rows, keeping the most-populated per store (tie → newest).
delete from public.smg_voice_performance where id in (
  select id from (
    select id, row_number() over (
      partition by period, report_type, loc
      order by (
        (dt_sat is not null)::int + (dt_dissat is not null)::int +
        (ir_sat is not null)::int + (ir_dissat is not null)::int +
        (accuracy_b2b is not null)::int + (quality_b2b is not null)::int +
        (fries_b2b is not null)::int + (snack_wrap_b2b is not null)::int
      ) desc, id desc
    ) as rn
    from public.smg_voice_performance
  ) t where t.rn > 1
);
-- 2) Swap the unique constraint.
alter table public.smg_voice_performance
  drop constraint if exists smg_voice_performance_period_report_type_operator_id_loc_key;
do $$ begin
  alter table public.smg_voice_performance
    add constraint smg_voice_performance_period_report_type_loc_key
    unique (period, report_type, loc);
exception when duplicate_table then null; when duplicate_object then null; end $$;

alter table public.smg_voice_performance enable row level security;

drop policy if exists "smg_voice_performance: public read" on public.smg_voice_performance;
create policy "smg_voice_performance: public read" on public.smg_voice_performance
  for select using (true);

drop policy if exists "smg_voice_performance: public write" on public.smg_voice_performance;
create policy "smg_voice_performance: public write" on public.smg_voice_performance
  for all using (true);

create index if not exists smg_voice_perf_period_idx
  on public.smg_voice_performance (period desc, report_type);

create index if not exists smg_voice_perf_loc_idx
  on public.smg_voice_performance (loc, period desc);

-- ── SMG VOICE Daypart / Time-of-Day (per-store) ──────────────────────────────
-- One row per store × report window × daypart from the per-store VOICE
-- Performance PDF's "Time of Day Performance" grid. Powers the Daypart deep-dive
-- heatmap. Identity = (period, report_type, loc, daypart).
create table if not exists public.smg_voice_daypart (
  id              bigserial primary key,
  period          text not null,          -- '2026-05'
  report_type     text not null,          -- 'monthly' | 'trailing90' | 'ytd'
  loc             text not null,          -- '03708'
  daypart         text not null,          -- '5am-11am' … '12am-5am'
  loc_name        text,
  dt_sat          smallint,               -- Drive Thru Overall Satisfaction %
  dt_dissat       smallint,               -- Drive Thru Dissatisfaction B2B %
  ir_sat          smallint,               -- In Restaurant Satisfaction %
  ir_dissat       smallint,               -- In Restaurant Dissatisfaction B2B %
  accuracy_b2b    smallint,               -- Accuracy B2B %
  quality_b2b     smallint,               -- Overall Quality B2B %
  fries_b2b       smallint,               -- Fries Quality B2B %
  snack_wrap_b2b  smallint,               -- Snack Wrap Quality B2B %
  source_file     text,
  created_at      timestamptz default now(),
  unique(period, report_type, loc, daypart)
);
alter table public.smg_voice_daypart enable row level security;
drop policy if exists "smg_voice_daypart: public read" on public.smg_voice_daypart;
create policy "smg_voice_daypart: public read"  on public.smg_voice_daypart for select using (true);
drop policy if exists "smg_voice_daypart: public write" on public.smg_voice_daypart;
create policy "smg_voice_daypart: public write" on public.smg_voice_daypart for all using (true);
create index if not exists smg_voice_daypart_loc_idx on public.smg_voice_daypart (loc, period desc, report_type);

-- ── Labor Analysis Rows (daily per-store data for forecasting / DI calibration) ──
-- Each row = one store's daily metrics from a QSRSoft Labor Analysis report.
-- Persisted here so history accumulates across browser cache clears and devices.
-- unique(loc, report_date) deduplicates re-uploads automatically.
-- Run `select count(*), min(report_date), max(report_date) from labor_rows;`
-- to verify coverage after upload.
create table if not exists public.labor_rows (
  id          bigserial primary key,
  loc         text not null,          -- store number, e.g. '3708'
  report_date date not null,          -- calendar date of the labor row
  sales       float,                  -- net sales ($)
  labor_pct   float,                  -- crew labor % (decimal, e.g. 0.2142)
  tpph        float,                  -- transactions per person-hour
  ot_hrs      float,                  -- overtime hours
  ot_dollar   float,                  -- overtime dollars
  uploaded_at timestamptz default now(),
  unique(loc, report_date)
);

alter table public.labor_rows enable row level security;

drop policy if exists "labor_rows: public read" on public.labor_rows;
create policy "labor_rows: public read" on public.labor_rows
  for select using (true);

drop policy if exists "labor_rows: public write" on public.labor_rows;
create policy "labor_rows: public write" on public.labor_rows
  for all using (true);

create index if not exists labor_rows_loc_date_idx
  on public.labor_rows (loc, report_date desc);

create index if not exists labor_rows_date_idx
  on public.labor_rows (report_date desc);

-- ── FOB / Food Over Base rows ─────────────────────────────────────────────────
-- Per-period per-store food cost breakdown from QSRSoft Operations Report FOB sheet.
-- Primary key: (loc, date) — one row per store per reporting period.
create table if not exists public.fob_rows (
  loc                  text not null,
  date                 date not null,
  sales                float,
  base_food_pct        float,
  fob_pct              float,
  comp_waste           float,
  raw_waste            float,
  condiment            float,
  emp_meal             float,
  stat_var             float,
  unexplained          float,
  disc_coupon          float,
  pl_food_promo        float,
  pl_paper_promo       float,
  pl_paper_pct         float,
  pl_food_pct          float,
  labor_pct            float,
  tpph                 float,
  sales_vs_ly          float,
  ops_supplies         float,
  fob_dollar           float,
  fob_wo_unexp_pct     float,
  fob_wo_unexp_dollar  float,
  pl_food_cost_dollar  float,
  pl_paper_cost_dollar float,
  as_of_date           date,
  report_from          date,
  report_to            date,
  source               text,
  uploaded_at          timestamptz,
  updated_at           timestamptz default now(),
  primary key (loc, date)
);

alter table public.fob_rows enable row level security;
drop policy if exists "fob_rows: public read" on public.fob_rows;
create policy "fob_rows: public read"  on public.fob_rows for select using (true);
drop policy if exists "fob_rows: public write" on public.fob_rows;
create policy "fob_rows: public write" on public.fob_rows for all    using (true);
create index if not exists fob_rows_date_idx on public.fob_rows (date desc);

-- ── Operations / Service rows ─────────────────────────────────────────────────
-- Daily per-store service metrics (OEPE, park, KVS, R2P) from Operations Report.
-- Primary key: (loc, date).
create table if not exists public.ops_rows (
  loc        text not null,
  date       date not null,
  oepe       float,
  park       float,
  kvst       float,
  kvsu       float,
  r2p        float,
  report_asof_date date,   -- 2026-12-17: date of the report the values came from (newest report wins)
  updated_at timestamptz default now(),
  primary key (loc, date)
);

alter table public.ops_rows enable row level security;
drop policy if exists "ops_rows: public read" on public.ops_rows;
create policy "ops_rows: public read"  on public.ops_rows for select using (true);
drop policy if exists "ops_rows: public write" on public.ops_rows;
create policy "ops_rows: public write" on public.ops_rows for all    using (true);
create index if not exists ops_rows_date_idx on public.ops_rows (date desc);

-- ── Controls rows ─────────────────────────────────────────────────────────────
-- Daily per-store cash/controls metrics from QSRSoft Operations Report Controls sheet.
-- Primary key: (loc, date).
create table if not exists public.ctrl_rows (
  loc              text not null,
  date             date not null,
  cash_os_pct      float,
  cash_os_amt      float,
  t_red_a_pct      float,
  t_red_a_cnt      float,
  t_red_b_pct      float,
  t_red_b_cnt      float,
  pos_over_cnt     float,
  pos_over_amt     float,
  ot_hrs           float,
  ot_dollar        float,
  labor_pct        float,
  act_vs_need      float,
  disc_pct         float,
  disc_amt         float,
  disc_cnt         float,
  promo_pct        float,
  promo_amt        float,
  promo_cnt        float,
  cash_ref_cnt     float,
  cash_ref_amt     float,
  cashless_ref_cnt float,
  cashless_ref_amt float,
  manual_ref_amt   float,
  drawer_opens     float,
  tpph             float,
  spph             float,
  avg_rate         float,
  emp_meal_amt     float,
  mgr_meal_amt     float,
  act_hrs          float,
  crew_hrs         float,
  salary_mgr_hrs   float,
  petty_amt        float,
  deposit_amt      float,
  t_red_a_amt      numeric,   -- 2026-12-17: Controls sheet 'T-Red After Amt'
  t_red_b_amt      numeric,   -- 'T-Red Before Amt'
  crew_labor_dollars numeric, -- 'Punched Labor $'
  report_asof_date date,      -- date of the report the values came from; an older report never overwrites a newer one
  updated_at       timestamptz default now(),
  primary key (loc, date)
);

alter table public.ctrl_rows enable row level security;
drop policy if exists "ctrl_rows: public read" on public.ctrl_rows;
create policy "ctrl_rows: public read"  on public.ctrl_rows for select using (true);
drop policy if exists "ctrl_rows: public write" on public.ctrl_rows;
create policy "ctrl_rows: public write" on public.ctrl_rows for all    using (true);
create index if not exists ctrl_rows_date_idx on public.ctrl_rows (date desc);

-- ── 3 Peaks rows (speed-of-service + daypart sales) ─────────────────────────
-- Daypart-level per-store data from the 3 Peaks report.
-- Service rows (is_svc=true): OEPE, KVS, park stats.
-- Sales rows (is_svc=false): net sales, GC, avg check, TPPH.
-- Primary key: (loc, date, slice, is_svc).
create table if not exists public.peaks_rows (
  loc           text    not null,
  date          date    not null,
  slice         text    not null,  -- daypart label ('Breakfast', 'Lunch', etc.)
  is_svc        boolean not null,  -- true = service row, false = sales row
  oepe          numeric,
  r2p           numeric,
  avg_ctp       numeric,
  kvst          numeric,
  kvsu          numeric,
  dt_gc         numeric,
  dt_order_time numeric,
  dt_line_time  numeric,
  dt_win1       numeric,
  dt_win2       numeric,
  park_cnt      numeric,
  park_pct      numeric,
  park_time     numeric,
  avg_dt_ttl    numeric,
  net_sales     numeric,
  prod_sales    numeric,
  gc            numeric,
  avg_check     numeric,
  tpph          numeric,
  spph          numeric,
  updated_at    timestamptz default now(),
  primary key (loc, date, slice, is_svc)
);
alter table public.peaks_rows enable row level security;
drop policy if exists "peaks_rows: public read" on public.peaks_rows;
create policy "peaks_rows: public read"  on public.peaks_rows for select using (true);
drop policy if exists "peaks_rows: public write" on public.peaks_rows;
create policy "peaks_rows: public write" on public.peaks_rows for all    using (true);
create index if not exists peaks_rows_date_idx on public.peaks_rows (date desc);

-- ── Register Audit rows ───────────────────────────────────────────────────────
-- Per-employee per-day (per-register-type as of dispatch #59) register audit data from the
-- QSRSoft Register Audit report. Primary key: (loc, date, emp, register_type) -- see
-- schema-audit-rows-register-type.sql for the migration this column/PK came from on a table
-- that was already live and populated; this CREATE TABLE reflects the current true shape for a
-- fresh install, it does not itself migrate an existing one (create table if not exists is a
-- no-op against a table that already exists).
create table if not exists public.audit_rows (
  loc             text not null,
  date            date not null,
  emp             text not null,
  register_type   text not null default 'cashier', -- 'cashier' | 'manager' | 'preparer' (dispatch #59)
  emp_id          text,                          -- Register Audit API's own employee ID (empID), dispatch #51.
                                                 -- Additive alongside the name-keyed emp column; nullable, since
                                                 -- manual uploads never carry it. NOT part of the PK and NOT used
                                                 -- for token keying -- only dispatch #49's Phase 0 gate reads it.
  drawer_sales    numeric,
  avg_check       numeric,
  drawer_opens    numeric,
  drawer_gc       numeric,
  emp_meal_disc   numeric,
  emp_meal_ch     numeric,
  manual_ref_amt  numeric,
  manual_ref_cnt  numeric,
  refund_cnt      numeric,
  refund_cash     numeric,
  refund_cashless numeric,
  mgr_meal_amt    numeric,
  mgr_meal_cnt    numeric,
  cash_os_dollar  numeric,
  cash_os_pct     numeric,
  pos_over_amt    numeric,
  pos_over_cnt    numeric,
  promo_amt       numeric,
  promo_cnt       numeric,
  promo_pct       numeric,
  t_red_b_cnt     numeric,
  t_red_b_pct     numeric,
  t_red_b_avg     numeric,
  t_red_b_dollar  numeric,
  t_red_a_cnt     numeric,
  t_red_a_pct     numeric,
  t_red_a_avg     numeric,
  t_red_a_dollar  numeric,
  emp_token       uuid references public.employee_identity_vault(id),  -- schema-identity-vault.sql
  updated_at      timestamptz default now(),
  primary key (loc, date, emp, register_type)
);
alter table public.audit_rows enable row level security;
drop policy if exists "audit_rows: public read" on public.audit_rows;
create policy "audit_rows: public read"  on public.audit_rows for select using (true);
drop policy if exists "audit_rows: public write" on public.audit_rows;
create policy "audit_rows: public write" on public.audit_rows for all    using (true);
create index if not exists audit_rows_date_idx on public.audit_rows (date desc);

-- ── Daily Activity Report rows ────────────────────────────────────────────────
-- Hourly per-store service/sales data from the Daily Activity Report (DAR).
-- Primary key: (loc, date, hour) — multiple rows per store per day.
create table if not exists public.dar_rows (
  loc        text not null,
  date       date not null,
  hour       text not null,       -- e.g. '10:00 AM'
  oepe       float,
  oepe_pk    float,
  r2p        float,
  ctp        float,
  sales      float,
  gc         float,
  check_avg  float,
  updated_at timestamptz default now(),
  primary key (loc, date, hour)
);

alter table public.dar_rows enable row level security;
drop policy if exists "dar_rows: public read" on public.dar_rows;
create policy "dar_rows: public read"  on public.dar_rows for select using (true);
drop policy if exists "dar_rows: public write" on public.dar_rows;
create policy "dar_rows: public write" on public.dar_rows for all    using (true);
create index if not exists dar_rows_date_idx on public.dar_rows (date desc);

-- ── Feature Requests ─────────────────────────────────────────────────────────
create table if not exists public.feature_requests (
  id               uuid primary key default gen_random_uuid(),
  title            text not null,
  description      text,
  category         text default 'General',
  status           text default 'idea',         -- idea | planned | in-progress | completed | declined
  priority         text default 'medium',        -- low | medium | high
  submitted_by     text,
  dev_notes        text,
  completed_version text,
  votes            int default 0,
  is_seed          boolean default false,
  created_at       timestamptz default now(),
  updated_at       timestamptz default now()
);

alter table public.feature_requests enable row level security;
drop policy if exists "feature_requests: public read" on public.feature_requests;
create policy "feature_requests: public read"  on public.feature_requests for select using (true);
drop policy if exists "feature_requests: public write" on public.feature_requests;
create policy "feature_requests: public write" on public.feature_requests for all    using (true);
create index if not exists feature_requests_status_idx on public.feature_requests (status);

-- ── Custom Signals (Signal Lab) ───────────────────────────────────────────────
create table if not exists public.custom_signals (
  id           uuid primary key default gen_random_uuid(),
  name         text not null,
  x_metric     text not null,
  y_metric     text not null,
  granularity  text not null default 'daily',   -- 'daily' | 'monthly'
  scope        text not null default 'district', -- 'district' | store loc string
  status       text not null default 'active',   -- 'active' | 'promoted' | 'graveyard'
  promoted_to  text[] default '{}',              -- subset of: 'projections','morning_brief','sage'
  latest_r     numeric,
  latest_n     int,
  history      jsonb default '[]',               -- [{date,r,n}] last 50 computations
  note         text,
  votes        int default 0,
  x_condition  text not null default 'all',         -- 'all'|'high'|'low'|'positive'|'negative'
  x_reference  text not null default 'median',      -- 'median'|'average'
  y_condition  text not null default 'all',
  y_reference  text not null default 'median',
  created_by   uuid references auth.users(id),
  created_at   timestamptz default now(),
  updated_at   timestamptz default now()   -- egress Phase 2 (2026-11-21) — set explicitly on every write (updateCustomSignal/appendCustomSignalHistory), no DB trigger bumps it
);
-- Migration: add condition columns to existing table (safe to re-run)
alter table public.custom_signals add column if not exists x_condition text not null default 'all';
alter table public.custom_signals add column if not exists x_reference text not null default 'median';
alter table public.custom_signals add column if not exists y_condition text not null default 'all';
alter table public.custom_signals add column if not exists y_reference text not null default 'median';
-- Migration: add updated_at to existing table (safe to re-run) — supabase/schema-egress-phase2-watermarks.sql
alter table public.custom_signals add column if not exists updated_at timestamptz default now();
update public.custom_signals set updated_at = created_at where updated_at is null and created_at is not null;
alter table public.custom_signals enable row level security;
drop policy if exists "custom_signals: public read" on public.custom_signals;
create policy "custom_signals: public read"  on public.custom_signals for select using (true);
drop policy if exists "custom_signals: public write" on public.custom_signals;
create policy "custom_signals: public write" on public.custom_signals for all    using (true);

-- ── QSR eBOS Purchases (daily store purchase ledger) ─────────────────────────
-- Aggregated daily purchase totals from prod.ebos.qsrsoft.com store_ledger endpoint.
-- One row per store per date. Auto-synced via qsrsoft-ebos-pull.mjs GitHub Action.
-- Excludes Credits and inter-store Transfers — Purchase records only.
create table if not exists public.qsr_ebos_daily (
  loc              text    not null,  -- 7-digit padded NSN, e.g. '0003708'
  date             date    not null,
  food_purchases   numeric,           -- sum of food_sub for Purchase records
  paper_purchases  numeric,           -- sum of paper_sub
  ops_purchases    numeric,           -- sum of ops_sub (cleaning, supplies, smallwares)
  hm_purchases     numeric,           -- sum of happy_meal_sub
  other_purchases  numeric,           -- sum of other_sub
  primary key (loc, date)
);
alter table public.qsr_ebos_daily enable row level security;
drop policy if exists "qsr_ebos_daily: public read" on public.qsr_ebos_daily;
create policy "qsr_ebos_daily: public read" on public.qsr_ebos_daily
  for select using (true);
drop policy if exists "qsr_ebos_daily: public write" on public.qsr_ebos_daily;
create policy "qsr_ebos_daily: public write" on public.qsr_ebos_daily
  for all using (true);
create index if not exists qsr_ebos_daily_date_idx
  on public.qsr_ebos_daily (date desc);

-- ─────────────────────────────────────────────────────────────────────────────
-- forecast_snapshots — per-day forecast vs actual accuracy record
-- Written by ForecastAccuracyPanel.runBacktest; queried by SAGE tool use.
-- PK: (loc, dt, source). source ∈ {ai, ly, blend, di, qsr}
-- ─────────────────────────────────────────────────────────────────────────────
create table if not exists public.forecast_snapshots (
  id              uuid    primary key default gen_random_uuid(),
  loc             text    not null,   -- numeric NSN, e.g. '3708' (no zero-padding)
  dt              date    not null,
  source          text    not null,   -- 'ai' | 'ly' | 'blend' | 'di' | 'qsr'
  forecast_sales  numeric,
  actual_sales    numeric,
  mape            numeric,            -- |actual - forecast| / actual * 100
  created_at      timestamptz default now(),
  unique(loc, dt, source)
);
alter table public.forecast_snapshots enable row level security;
drop policy if exists "forecast_snapshots: public read" on public.forecast_snapshots;
create policy "forecast_snapshots: public read" on public.forecast_snapshots
  for select using (true);
drop policy if exists "forecast_snapshots: public write" on public.forecast_snapshots;
create policy "forecast_snapshots: public write" on public.forecast_snapshots
  for all using (true);
create index if not exists forecast_snapshots_loc_dt_idx
  on public.forecast_snapshots (loc, dt desc);

-- qsr_field_definitions — field info-icon definitions scraped from QSRSoft UI
-- Written by scripts/qsrsoft-field-scraper.mjs; powers tooltips + SAGE context.
-- ─────────────────────────────────────────────────────────────────────────────
create table if not exists public.qsr_field_definitions (
  id          uuid    primary key default gen_random_uuid(),
  page_key    text    not null,   -- 'dar' | 'fob' | 'pnl' | 'ebos' | 'cash'
  field_label text    not null,   -- display label from QSRSoft column header
  description text,               -- tooltip / info-icon text
  db_col      text,               -- optional: maps to our Supabase column name
  created_at  timestamptz default now(),
  updated_at  timestamptz default now(),
  unique(page_key, field_label)
);
alter table public.qsr_field_definitions enable row level security;
drop policy if exists "qsr_field_definitions: public read" on public.qsr_field_definitions;
create policy "qsr_field_definitions: public read" on public.qsr_field_definitions
  for select using (true);
drop policy if exists "qsr_field_definitions: service write" on public.qsr_field_definitions;
create policy "qsr_field_definitions: service write" on public.qsr_field_definitions
  for all using (true);

-- ═══════════════════════════════════════════════════════════════════════════════
-- QSRSoft emailed reports — server-side parsed (cloud-first, cross-device)
-- Populated by scripts/qsrsoft-email-parse.mjs (GitHub Action): reads the CSVs
-- ingested to the qsr-reports storage bucket, parses with src/parsers, upserts
-- here. Previously these were parsed client-side on login into device-local IDB
-- only. One row per store per date. loc = numeric NSN as parsed (e.g. '3708').
-- ═══════════════════════════════════════════════════════════════════════════════

-- Sales Ledger — channel sales mix (DT, breakfast, McDelivery, MOP, kiosk, etc.)
create table if not exists public.sales_ledger_daily (
  loc                text not null,
  date               date not null,
  all_net_sales      numeric,
  all_net_sales_ly   numeric,
  sales_vs_ly_pct    numeric,
  gc                 numeric,
  avg_check          numeric,
  dt_sales           numeric,
  dt_gc              numeric,
  dt_avg_chk         numeric,
  dt_pct_total       numeric,
  bf_sales           numeric,
  bf_gc              numeric,
  bf_avg_chk         numeric,
  bf_pct_total       numeric,
  deliv_sales        numeric,
  deliv_gc           numeric,
  deliv_avg_chk      numeric,
  deliv_pct_total    numeric,
  mop_sales          numeric,
  mop_gc             numeric,
  mop_avg_chk        numeric,
  mop_pct_total      numeric,
  kiosk_sales        numeric,
  kiosk_gc           numeric,
  kiosk_avg_chk      numeric,
  kiosk_pct_total    numeric,
  fc_sales           numeric,
  fc_gc              numeric,
  fc_pct_total       numeric,
  in_store_sales     numeric,
  in_store_gc        numeric,
  in_store_pct_total numeric,
  eat_in_sales       numeric,
  eat_in_gc          numeric,
  updated_at         timestamptz default now(),
  primary key (loc, date)
);
alter table public.sales_ledger_daily enable row level security;
drop policy if exists "sales_ledger_daily: public read" on public.sales_ledger_daily;
create policy "sales_ledger_daily: public read"  on public.sales_ledger_daily for select using (true);
drop policy if exists "sales_ledger_daily: public write" on public.sales_ledger_daily;
create policy "sales_ledger_daily: public write" on public.sales_ledger_daily for all    using (true);
create index if not exists sales_ledger_daily_date_idx on public.sales_ledger_daily (date desc);

-- Daily Glimpse — controls + service scorecard (OEPE, KVS, cash O/S, T-reds, promo, daypart)
create table if not exists public.daily_glimpse_daily (
  loc                 text not null,
  date                date not null,
  all_net_sales       numeric,
  sales_vs_prior      numeric,
  sales_vs_prior_pct  numeric,
  dt_sales            numeric,
  dt_gc               numeric,
  dt_avg_check        numeric,
  gc                  numeric,
  avg_check           numeric,
  labor_pct           numeric,
  promo_amt           numeric,
  promo_pct           numeric,
  pos_over_cnt        numeric,
  pos_over_amt        numeric,
  cash_os             numeric,
  cash_os_pct         numeric,
  t_red_void_cnt      numeric,
  t_red_deleted_cnt   numeric,
  oepe                numeric,
  oepe_full           numeric,
  parked_pct          numeric,
  kvst                numeric,
  kvs_items           numeric,
  kvs_healthy         numeric,
  brk_car_cnt         numeric,
  lu_car_cnt          numeric,
  dn_car_cnt          numeric,
  digital_pct_sales   numeric,
  app_pct_sales       numeric,
  emp_meal_amt        numeric,          -- schema-glimpse-meals.sql
  mgr_meal_amt        numeric,          -- schema-glimpse-meals.sql
  emp_meal_cnt        numeric,          -- schema-glimpse-meal-counts.sql
  mgr_meal_cnt        numeric,          -- schema-glimpse-meal-counts.sql
  updated_at          timestamptz default now(),
  primary key (loc, date)
);
alter table public.daily_glimpse_daily enable row level security;
drop policy if exists "daily_glimpse_daily: public read" on public.daily_glimpse_daily;
create policy "daily_glimpse_daily: public read"  on public.daily_glimpse_daily for select using (true);
drop policy if exists "daily_glimpse_daily: public write" on public.daily_glimpse_daily;
create policy "daily_glimpse_daily: public write" on public.daily_glimpse_daily for all    using (true);
create index if not exists daily_glimpse_daily_date_idx on public.daily_glimpse_daily (date desc);

-- Cash Sheet — cash management + 3PO delivery platform breakdown
create table if not exists public.cash_sheet_daily (
  loc                text not null,
  date               date not null,
  all_net_sales      numeric,
  gc                 numeric,
  avg_check          numeric,
  doordash_sales     numeric,
  doordash_gc        numeric,
  ubereats_sales     numeric,
  ubereats_gc        numeric,
  grubhub_sales      numeric,
  grubhub_gc         numeric,
  total_3po_sales    numeric,
  total_3po_gc       numeric,
  mop_eat_in         numeric,
  mop_takeout        numeric,
  kiosk_eat_in       numeric,
  kiosk_takeout      numeric,
  cash_os            numeric,
  cash_os_pct        numeric,
  cash_ref_cnt       numeric,
  cash_ref_amt       numeric,
  cashless_ref_cnt   numeric,
  cashless_ref_amt   numeric,
  pos_over_cnt       numeric,
  pos_over_amt       numeric,
  t_red_void_cnt     numeric,
  t_red_deleted_cnt  numeric,
  updated_at         timestamptz default now(),
  primary key (loc, date)
);
alter table public.cash_sheet_daily enable row level security;
drop policy if exists "cash_sheet_daily: public read" on public.cash_sheet_daily;
create policy "cash_sheet_daily: public read"  on public.cash_sheet_daily for select using (true);
drop policy if exists "cash_sheet_daily: public write" on public.cash_sheet_daily;
create policy "cash_sheet_daily: public write" on public.cash_sheet_daily for all    using (true);
create index if not exists cash_sheet_daily_date_idx on public.cash_sheet_daily (date desc);

-- ═══════════════════════════════════════════════════════════════════════════════
-- INITIAL SEED (run manually after schema)
-- ═══════════════════════════════════════════════════════════════════════════════
-- After creating your first user account, promote it to admin:
--   update public.profiles set role = 'admin' where email = 'your@email.com';
--
-- Emerald Arches supervisor setup example:
--   update public.profiles
--     set role = 'area_supervisor',
--         org  = 'emerald',
--         accessible_locs = array['6178','6838','10034','35242','37566','38609','43701']
--     where email = 'brad@example.com';

-- ── Labor Analysis: Store Config (Fixed-Labor-Hours worksheet) ──────────────────
-- Slowly-changing per-store config for the weekly FLH labor analysis. Seeded from
-- the MBI Labor Analysis worksheet, then maintained via the in-app editor.
-- hours_json = canonical 7-weekday model:
--   { "mon": {"open":0.2292,"close":0.9167,"hours":16.5}, ... "sun": {...} }
-- (open/close are Excel time fractions of a day; hours = resolved hours open.)
create table if not exists public.store_labor_config (
  loc              text primary key,          -- store number, e.g. '3708'
  is_24hr          boolean default false,      -- open 24h every day
  is_24_note       text,                       -- preserves nuance e.g. "24 HR W/E"
  maint_hours      float,                      -- Total Maintenance Hours/Wk
  maint_people     float,                      -- Number of Maint. People Scheduled
  maint_days_off   text,                        -- Primary Maint. Days Off
  prep_hours       float,                      -- Total Prep Hours/Wk
  lobby_hours      float,                      -- Total Lobby Hours/Wk
  hours_json       jsonb,                       -- 7-weekday open/close/hours
  updated_at       timestamptz default now(),
  updated_by       uuid references public.profiles(id)
);

alter table public.store_labor_config enable row level security;

drop policy if exists "store_labor_config: public read" on public.store_labor_config;
create policy "store_labor_config: public read" on public.store_labor_config
  for select using (true);
drop policy if exists "store_labor_config: public write" on public.store_labor_config;
create policy "store_labor_config: public write" on public.store_labor_config
  for all using (true);

-- ── Labor Analysis: Weekly LifeLenz Inputs (Band 1) ─────────────────────────────
-- One row per store per week — the LifeLenz-sourced labor projection inputs the
-- FLH report is built from. Interim source: parsed from the MBI worksheet upload;
-- future: scraped from LifeLenz live scheduling pages. Derived efficiency columns
-- (scheduled/target labor $, projected hours, variances, recommended fixed/floor)
-- are computed in src/engine/labor-analysis.js, NOT stored.
create table if not exists public.lifelenz_labor_week (
  loc                text not null,             -- store number, e.g. '3708'
  week_start         date not null,             -- Monday/period start, e.g. 2026-07-15
  week_end           date,                      -- period end, e.g. 2026-07-21
  month_tag          text,                      -- label from the sheet, e.g. 'June'
  proj_sales_month   float,                     -- Proj Sales for Month (optional)
  sales_fcst         float,                     -- Sales Forecast (week)
  labor_pct_actual   float,                     -- Labor % of Sales (actual scheduled)
  gc_fcst            float,                     -- GC Forecast
  hours_fcst         float,                     -- Hours Forecast
  hours_sched        float,                     -- Hours Scheduled
  sched_fixed_pct    float,                     -- Scheduled Fixed Labor %
  tpph               float,                     -- Scheduled TPMH (TPPH)
  rate               float,                     -- Current Avg Rate of Pay
  labor_target_org   float,                     -- Labor Target (Organization) %
  actual_hours       float,                     -- Actual Hours (optional)
  source             text default 'mbi_upload', -- 'mbi_upload' | 'lifelenz_scrape'
  updated_at         timestamptz default now(),
  updated_by         uuid references public.profiles(id),
  primary key (loc, week_start)
);

alter table public.lifelenz_labor_week enable row level security;

drop policy if exists "lifelenz_labor_week: public read" on public.lifelenz_labor_week;
create policy "lifelenz_labor_week: public read" on public.lifelenz_labor_week
  for select using (true);
drop policy if exists "lifelenz_labor_week: public write" on public.lifelenz_labor_week;
create policy "lifelenz_labor_week: public write" on public.lifelenz_labor_week
  for all using (true);

create index if not exists lifelenz_labor_week_week_idx
  on public.lifelenz_labor_week (week_start);

-- ── Smart Targets: per-store known-event adjustments ────────────────────────────
-- Lets the owner (a) drop one-off days from the learning history (holidays, remodels,
-- outages, freak weather) so anomalies don't bias the target, and (b) add a signed
-- known-event delta to the projected period total (e.g. +$8k for a local event next
-- month). Consumed by src/views/smart-targets.js via the engine's excludeDates /
-- eventDelta hooks. One row per (loc, metric_key).
create table if not exists public.smart_target_adjustments (
  loc            text not null,               -- store number, e.g. '3708'
  metric_key     text not null,               -- 'sales' | 'laborpct' | 'oepe' | …
  exclude_dates  jsonb default '[]'::jsonb,   -- ISO 'YYYY-MM-DD' one-off days to drop
  event_delta    float default 0,             -- signed units added to the projection (sales $)
  event_note     text,                        -- free-text reason (shown on hover)
  updated_at     timestamptz default now(),
  updated_by     uuid references public.profiles(id),
  primary key (loc, metric_key)
);

alter table public.smart_target_adjustments enable row level security;

drop policy if exists "smart_target_adjustments: public read" on public.smart_target_adjustments;
create policy "smart_target_adjustments: public read" on public.smart_target_adjustments
  for select using (true);
drop policy if exists "smart_target_adjustments: public write" on public.smart_target_adjustments;
create policy "smart_target_adjustments: public write" on public.smart_target_adjustments
  for all using (true);

-- ── SAGE: saved prompt library ──────────────────────────────────────────────────
-- Reusable SAGE prompts the owner saves for quick re-run (and, in Phase 2, for
-- scheduled auto-runs). Consumed by src/views/sage.js.
create table if not exists public.sage_prompts (
  id                uuid primary key default gen_random_uuid(),
  title             text not null,
  prompt_text       text not null,
  tags              text,                        -- optional comma-separated labels
  created_by        text,
  created_at        timestamptz default now(),
  updated_at        timestamptz default now(),
  -- Phase 2 scheduling (schema-pending-optional.sql) -- also see that file's own header for the
  -- freq/dow/hour contract this drives sage-run.mjs's cron matching against.
  schedule_enabled  boolean default false,
  schedule_hour     int,
  schedule_freq     text,
  schedule_dow      int,
  last_run_at       timestamptz,
  -- Private-by-default + Admin/Developer sharing (schema-sage-prompts-sharing.sql). See that
  -- file's own header for the sage_prompts_guard trigger that actually enforces this -- RLS
  -- alone can't restrict which column a row-owner is allowed to change.
  created_by_id     uuid references auth.users(id),
  shared            boolean not null default false,
  shared_by         text,
  shared_at         timestamptz
);

alter table public.sage_prompts enable row level security;

drop policy if exists "sage_prompts: public read" on public.sage_prompts;
create policy "sage_prompts: public read" on public.sage_prompts
  for select using (true);
drop policy if exists "sage_prompts: public write" on public.sage_prompts;
create policy "sage_prompts: public write" on public.sage_prompts
  for all using (true);

-- ── SAGE: scheduled-prompt run history ──────────────────────────────────────────
-- One row per auto-run (scripts/sage-run.mjs). Feeds the At-A-Glance "Scheduled
-- Runs" tile and the prompt-library run log.
create table if not exists public.sage_prompt_runs (
  id          uuid primary key default gen_random_uuid(),
  prompt_id   uuid references public.sage_prompts(id) on delete cascade,
  title       text,                        -- snapshot of the prompt title at run time
  ran_at      timestamptz default now(),
  ok          boolean default true,
  result_md   text,                        -- SAGE's answer (markdown)
  error       text
);

alter table public.sage_prompt_runs enable row level security;

drop policy if exists "sage_prompt_runs: public read" on public.sage_prompt_runs;
create policy "sage_prompt_runs: public read" on public.sage_prompt_runs
  for select using (true);
drop policy if exists "sage_prompt_runs: public write" on public.sage_prompt_runs;
create policy "sage_prompt_runs: public write" on public.sage_prompt_runs
  for all using (true);

create index if not exists sage_prompt_runs_ran_idx on public.sage_prompt_runs (ran_at desc);

-- ── Crew Skills Matrix (LifeLenz People List, Simple CSV) ───────────────────────
-- One row per employee per ROSTER store (keyed by roster store + name) — a person
-- rostered at a shared/transition store shows under THAT store, not their home.
-- skills_json = the exploded
-- "SCHEDULE JOBS" map, e.g. {"DRIVE THRU":3,"BEVERAGE SPECIALIST":5,...} rated 1-5.
-- Rendered as the "Skill Levels" matrix. Interim source: parsed from the People
-- List Simple CSV upload; future: scraped from the LifeLenz people page per store.
create table if not exists public.employee_skills (
  loc              text not null,             -- home store number, e.g. '11657'
  employee         text not null,             -- employee full name
  home_store       text,                      -- store name, e.g. 'PURCELL'
  role             text,                      -- primary role, e.g. 'CREW PERSON'
  role_code        text,                      -- role code, e.g. '00650'
  is_primary_role  boolean default true,
  school_calendar  text,
  skills_json      jsonb,                     -- { job: rating(1-5) }
  source           text default 'lifelenz_people_csv',
  updated_at       timestamptz default now(),
  updated_by       uuid references public.profiles(id),
  primary key (loc, employee)
);

alter table public.employee_skills enable row level security;

drop policy if exists "employee_skills: public read" on public.employee_skills;
create policy "employee_skills: public read"  on public.employee_skills for select using (true);
drop policy if exists "employee_skills: public write" on public.employee_skills;
create policy "employee_skills: public write" on public.employee_skills for all using (true);

-- ── saved_correlations (v4.540) ─────────────────────────────────────────────
-- Curated knowledge base of validated CSAT/correlation drivers, with decay
-- tracking. The CSAT Drivers scan's ★ Track writes here; the saved list shows
-- each driver's saved strength vs the latest scan so weakening ones surface.
create table if not exists public.saved_correlations (
  id             uuid primary key default gen_random_uuid(),
  kind           text default 'csat',
  outcome_key    text not null,
  outcome_label  text,
  driver_key     text not null,
  driver_label   text,
  granularity    text default 'monthly',
  scope          text default 'district',
  within_r       numeric,
  pooled_r       numeric,
  partial_r      numeric,
  spearman       numeric,
  n              integer,
  eff_n          integer,
  q_value        numeric,
  tier           text,
  direction      text,
  note           text,
  status         text default 'watching',   -- watching | confirmed | dismissed
  history        jsonb default '[]'::jsonb,  -- [{date, withinR, n, tier}]
  created_by     uuid,
  created_at     timestamptz default now(),
  updated_at     timestamptz default now(),
  unique (kind, outcome_key, driver_key, granularity, scope)
);

alter table public.saved_correlations enable row level security;
drop policy if exists "saved_correlations: public read" on public.saved_correlations;
create policy "saved_correlations: public read"  on public.saved_correlations for select using (true);
drop policy if exists "saved_correlations: public write" on public.saved_correlations;
create policy "saved_correlations: public write" on public.saved_correlations for all using (true);

-- ── smg_comments (v4.546) ───────────────────────────────────────────────────
-- Cloud-persist SMG VOICE customer comments (previously device-local OPFS only,
-- so they never showed cross-device / on preview). Feeds the Guest Voice Comments
-- tab and a per-location opportunity ranking. dedup_key makes re-uploads
-- idempotent.
create table if not exists public.smg_comments (
  id                 uuid primary key default gen_random_uuid(),
  loc                text,
  store_name         text,
  comment_date       date,
  visit_date         date,
  nsn                text,
  satisfaction_label text,
  score              numeric,
  text               text,
  report_start       date,
  report_end         date,
  source_file        text,
  dedup_key          text unique,
  created_at         timestamptz default now()
);
alter table public.smg_comments enable row level security;
drop policy if exists "smg_comments: public read" on public.smg_comments;
create policy "smg_comments: public read"  on public.smg_comments for select using (true);
drop policy if exists "smg_comments: public write" on public.smg_comments;
create policy "smg_comments: public write" on public.smg_comments for all using (true);
create index if not exists smg_comments_loc_date_idx on public.smg_comments (loc, comment_date);

-- ═══════════════════════════════════════════════════════════════════════════
-- EOM Inventory / Food-Cost automation (Notes 29, 2026-07-26)
-- Auto-pulled QSRSoft inventory reports for the End-Of-Month close.
-- `period` = the EOM month as 'YYYY-MM' (the month being counted/closed).
-- On-Hand is pulled hourly on the last 3 days of the month → count-progress
-- signal. Variance Stat + Inventory Summary/Usage feed the diagnosis engine.
-- Row shapes mirror the client-side parsers in src/views/fob-eom.js exactly.
-- ═══════════════════════════════════════════════════════════════════════════

-- On-Hand Inventory — the count-progress signal (last_counted / last_submitted)
create table if not exists public.qsr_onhand (
  loc            text    not null,
  period         text    not null,          -- 'YYYY-MM' EOM month
  wrin           text    not null,
  descr          text,
  cls            text,                       -- inventory class (Food/Condiment/Paper/Non-Product)
  cases          numeric,
  packs          numeric,
  loose          numeric,
  total_units    numeric,
  unit_price     numeric,
  on_hand_amt    numeric,
  last_counted   date,                       -- when the item was last physically counted
  last_submitted date,                       -- when the count was submitted
  active         boolean,                    -- On-Hand API active_in_recipe flag (schema-onhand-active-flag.sql)
  recipe_item    boolean,                    -- On-Hand API recipe_item flag, Topic 6 rescue (schema-onhand-active-flag.sql)
  updated_at     timestamptz default now(),
  primary key (loc, period, wrin)
);
alter table public.qsr_onhand enable row level security;
drop policy if exists "qsr_onhand: public read" on public.qsr_onhand;
create policy "qsr_onhand: public read"  on public.qsr_onhand for select using (true);
drop policy if exists "qsr_onhand: public write" on public.qsr_onhand;
create policy "qsr_onhand: public write" on public.qsr_onhand for all using (true);
create index if not exists qsr_onhand_period_idx on public.qsr_onhand (period, loc);

-- Variance Stat / Yields — diagnosis fuel (items needing follow-up)
create table if not exists public.qsr_variance_stat (
  loc         text    not null,
  period      text    not null,
  wrin        text    not null,
  cls         text,
  descr       text,
  raw_waste   numeric,
  comp_waste  numeric,
  exp_usage   numeric,
  act_usage   numeric,
  variance    numeric,
  dol_diff    numeric,                       -- $ difference (the actionable number)
  updated_at  timestamptz default now(),
  primary key (loc, period, wrin)
);
alter table public.qsr_variance_stat enable row level security;
drop policy if exists "qsr_variance_stat: public read" on public.qsr_variance_stat;
create policy "qsr_variance_stat: public read"  on public.qsr_variance_stat for select using (true);
drop policy if exists "qsr_variance_stat: public write" on public.qsr_variance_stat;
create policy "qsr_variance_stat: public write" on public.qsr_variance_stat for all using (true);
create index if not exists qsr_variance_stat_period_idx on public.qsr_variance_stat (period, loc);

-- DAR-manual (2026-12-01, manual-pull-folder expansion) — deliberately NOT written into
-- qsr_daily_activity: that table stores raw service-time components (dt_untilserve/dt_trans_cnt/
-- etc.), while the manual "Daily Activity Report" export's existing client parser (parseDARData)
-- only produces already-computed ratios (OEPE/R2P/CTP/sales/GC/check) -- there is nowhere in
-- qsr_daily_activity's real schema to put a computed ratio, and a partial upsert of only these
-- few fields would silently leave ~55 other columns null/stale while never actually populating
-- what metric-source.js's oepe/r2p derive chains read. This table mirrors parseDARData's own
-- narrow shape instead, and is registered as a last-resort fallback source in metric-source.js's
-- oepe/r2p/sales/gc/avgCheck srcs arrays (darManualRows) -- never overrides qsr_daily_activity,
-- only fills a day/hour that table has nothing for. See memory/finding-manual-pull-folder-
-- expansion-2026-12-01.md.
create table if not exists public.qsr_dar_manual (
  loc        text    not null,
  date       date    not null,
  hour       text    not null,          -- end-time slot, e.g. '06:00' (matches qsr_daily_activity's hour_slot convention)
  oepe       numeric,                    -- WITH parked/held cars
  oepe_pk    numeric,                    -- WITHOUT parked/held cars ("OEPE W/O Parked")
  r2p        numeric,
  ctp        numeric,
  sales      numeric,
  gc         numeric,
  check_avg  numeric,                    -- avg check -- 'check' alone is a reserved-adjacent word, named like audit_rows' avg_check
  updated_at timestamptz default now(),
  primary key (loc, date, hour)
);
alter table public.qsr_dar_manual enable row level security;
drop policy if exists "qsr_dar_manual: public read" on public.qsr_dar_manual;
create policy "qsr_dar_manual: public read"  on public.qsr_dar_manual for select using (true);
drop policy if exists "qsr_dar_manual: public write" on public.qsr_dar_manual;
create policy "qsr_dar_manual: public write" on public.qsr_dar_manual for all using (true);
create index if not exists qsr_dar_manual_date_idx on public.qsr_dar_manual (date, loc);

-- Product Mix manual (2026-12-01, same pass) — deliberately NOT written into qsr_product_mix:
-- that table's real onConflict/PK is (loc, date, item, price) and the manual export's existing
-- client parser (parsePMixData) does not extract a price column at all (built for a client-side
-- family/discount aggregate view that never needed one). Rather than fabricate a price value to
-- satisfy a key it was never measured against, this table keys on (loc, date, item) only --
-- sidesteps the uncertainty entirely instead of guessing. Read by ds.pmixManualRows as a
-- gap-fill alongside (never instead of) the auto-pulled ds.pmixRows -- see the Product Mix panel
-- wiring for how the two are merged. See memory/finding-manual-pull-folder-expansion-2026-12-01.md.
create table if not exists public.qsr_pmix_manual (
  loc        text    not null,
  date       date    not null,
  item       text    not null,
  units      numeric,
  disc       numeric,
  disc_amt   numeric,
  desc_      text,
  family_group text,
  updated_at timestamptz default now(),
  primary key (loc, date, item)
);
alter table public.qsr_pmix_manual enable row level security;
drop policy if exists "qsr_pmix_manual: public read" on public.qsr_pmix_manual;
create policy "qsr_pmix_manual: public read"  on public.qsr_pmix_manual for select using (true);
drop policy if exists "qsr_pmix_manual: public write" on public.qsr_pmix_manual;
create policy "qsr_pmix_manual: public write" on public.qsr_pmix_manual for all using (true);
create index if not exists qsr_pmix_manual_date_idx on public.qsr_pmix_manual (date, loc);

-- Inventory Summary & Usage — usage / days-supply context for recount tips
create table if not exists public.qsr_inventory_summary (
  loc           text    not null,
  period        text    not null,
  wrin          text    not null,
  descr         text,
  cls           text,
  uom           text,
  case_sz       numeric,
  cost          numeric,
  start_inv     numeric,
  purchases     numeric,
  end_inv       numeric,
  actual_usage  numeric,
  usage_per_day numeric,
  days_supply   numeric,
  rng           text,                        -- 'range' flag from the report
  source        text default 'auto',         -- 'auto' = retired QSRSoft pull, 'manual' = uploaded file
  updated_at    timestamptz default now(),
  primary key (loc, period, wrin)
);
alter table public.qsr_inventory_summary enable row level security;
drop policy if exists "qsr_inventory_summary: public read" on public.qsr_inventory_summary;
create policy "qsr_inventory_summary: public read"  on public.qsr_inventory_summary for select using (true);
drop policy if exists "qsr_inventory_summary: public write" on public.qsr_inventory_summary;
create policy "qsr_inventory_summary: public write" on public.qsr_inventory_summary for all using (true);
create index if not exists qsr_inventory_summary_period_idx on public.qsr_inventory_summary (period, loc);

-- Variance Stat extra columns (yield-band cause overlay + raw-item drill link).
-- Safe to re-run; alter-add-column no-ops if the column already exists.
alter table public.qsr_variance_stat add column if not exists yield_val    numeric;
alter table public.qsr_variance_stat add column if not exists pct_sales    numeric;
alter table public.qsr_variance_stat add column if not exists raw_item_id  bigint;
-- Yield STANDARD band (lo/hi) → lets the diagnosis show actual-vs-standard yield %
-- (CoachQ-style over-portioning fingerprint). Backfills on the next variance pull.
alter table public.qsr_variance_stat add column if not exists yield_lo     numeric;
alter table public.qsr_variance_stat add column if not exists yield_hi     numeric;

-- Auto-vs-manual priority (2026-12-01, save-on-upload for the On-Hand/Variance Stat compliance-
-- pause fallback). qsr_onhand/qsr_variance_stat's RLS write policy was already open to the client
-- (same "public write" shape as audit_rows/fob_rows, measured live 2026-12-01 -- the earlier
-- "session-only, don't write from the app" call in finding-onhand-variance-manual-upload-2026-11-28.md
-- rested on an RLS/blast-radius worry that didn't hold up once actually checked). The real
-- QSRSoft API pull (qsrsoft-onhand-pull.mjs/qsrsoft-variance-pull.mjs) always tags its own rows
-- `source:'auto'`; every manual-export path -- the in-app Data Manager upload AND the monitored-
-- folder/email-parse route -- tags `source:'manual'`. DEFAULT 'auto' backfills every existing
-- row (all written by the real pull historically) without a separate UPDATE.
alter table public.qsr_onhand        add column if not exists source text default 'auto';
alter table public.qsr_variance_stat add column if not exists source text default 'auto';

-- Waste events (raw_waste_promo) — per-entry, manager-attributed. PK is the eBOS
-- event id so re-pulls are idempotent. type: 'raw' | 'completed'.
create table if not exists public.qsr_waste (
  loc         text    not null,
  period      text    not null,
  event_id    bigint  not null,
  busn_dt     date,
  busn_tm     text,
  wtype       text,                            -- 'raw' | 'completed'
  amount      numeric,                         -- $ value
  manager     text,                            -- eID
  wsource     text,                            -- 'BOS' | 'MobileApp'
  edited      boolean default false,
  reason      text,
  emp_token   uuid references public.employee_identity_vault(id),  -- schema-identity-vault-qsr-waste.sql
  updated_at  timestamptz default now(),
  primary key (loc, event_id)
);
alter table public.qsr_waste enable row level security;
drop policy if exists "qsr_waste: public read" on public.qsr_waste;
create policy "qsr_waste: public read"  on public.qsr_waste for select using (true);
drop policy if exists "qsr_waste: public write" on public.qsr_waste;
create policy "qsr_waste: public write" on public.qsr_waste for all using (true);
create index if not exists qsr_waste_period_idx on public.qsr_waste (period, loc);

-- Transfers (transfers) — one row per line item; transfer_id groups a transfer.
create table if not exists public.qsr_transfers (
  loc           text    not null,
  period        text    not null,
  transfer_id   bigint  not null,
  wrin          text    not null,
  dir           text,                          -- 'In' | 'Out'
  counterparty  text,                          -- other store NSN
  busn_dt       date,
  status        text,                          -- 'approved' | 'rejected'
  line_amt      numeric,
  transfer_amt  numeric,                       -- whole-transfer header total
  manager       text,
  descr         text,
  cls           text,
  units         numeric,
  updated_at    timestamptz default now(),
  primary key (loc, transfer_id, wrin)
);
alter table public.qsr_transfers enable row level security;
drop policy if exists "qsr_transfers: public read" on public.qsr_transfers;
create policy "qsr_transfers: public read"  on public.qsr_transfers for select using (true);
drop policy if exists "qsr_transfers: public write" on public.qsr_transfers;
create policy "qsr_transfers: public write" on public.qsr_transfers for all using (true);
create index if not exists qsr_transfers_period_idx on public.qsr_transfers (period, loc);

-- Raw-item forensic register (raw_detail/{itemId}) — the transaction-by-transaction
-- "life of the product" for a flagged WRIN, so the Diagnose drill-down can attribute
-- a variance to the count event where it occurred (early-cascaded vs late-recountable).
-- Pulled only for the actionable WRINs (|$| >= threshold) per store to bound volume.
-- history = jsonb array of mapped events (dt, source, qtyChange, variance, difference, manager, isCount).
create table if not exists public.qsr_raw_item_detail (
  loc         text    not null,
  period      text    not null,
  wrin        text    not null,
  descr       text,
  item_class  text,
  history     jsonb   not null default '[]'::jsonb,
  updated_at  timestamptz default now(),
  primary key (loc, period, wrin)
);
alter table public.qsr_raw_item_detail enable row level security;
drop policy if exists "qsr_raw_item_detail: public read" on public.qsr_raw_item_detail;
create policy "qsr_raw_item_detail: public read"  on public.qsr_raw_item_detail for select using (true);
drop policy if exists "qsr_raw_item_detail: public write" on public.qsr_raw_item_detail;
create policy "qsr_raw_item_detail: public write" on public.qsr_raw_item_detail for all using (true);
create index if not exists qsr_raw_item_detail_period_idx on public.qsr_raw_item_detail (period, loc);

-- Per-store EOM status row (dashboard + notification + comms verification)
create table if not exists public.eom_count_status (
  loc              text    not null,
  period           text    not null,
  items_total      integer,
  items_counted    integer,
  pct_counted      numeric,
  food_done        boolean default false,
  condiment_done   boolean default false,
  paper_done       boolean default false,
  nonproduct_done  boolean default false,
  -- dispatch #209 (schema-eom-count-notifications.sql) — stamped the FIRST time each class's
  -- `done` flips true; never overwritten once set (same fire-once spirit as notified_90 below).
  food_done_at       timestamptz,
  condiment_done_at  timestamptz,
  paper_done_at      timestamptz,
  nonproduct_done_at timestamptz,
  -- dispatch #209 — fire-once marker: trigger-kind strings already notified this period
  -- (e.g. '["paper"]'), consumed by detectCountNotifications()'s alreadyFired() guard.
  notified_classes jsonb default '[]'::jsonb,
  last_activity_at timestamptz,             -- max(last_counted/last_submitted) across items
  notified_90      boolean default false,   -- has the ~90-95% "believes done" alert fired
  notified_at      timestamptz,
  diagnosis_status text    default 'pending',   -- pending | in_review | diagnosed | cleared
  comms_status     text    default 'none',      -- none | drafted | sent | verified
  comms_recipient  text,
  comms_sent_at    timestamptz,
  comms_note       text,
  fob_pct          numeric,                 -- snapshot for dashboard convenience
  total_fc_pct     numeric,
  updated_at       timestamptz default now(),
  primary key (loc, period)
);
alter table public.eom_count_status enable row level security;
drop policy if exists "eom_count_status: public read" on public.eom_count_status;
create policy "eom_count_status: public read"  on public.eom_count_status for select using (true);
drop policy if exists "eom_count_status: public write" on public.eom_count_status;
create policy "eom_count_status: public write" on public.eom_count_status for all using (true);

-- ── Operations Report auto-pull (owner req 2026-07-30, #37) ───────────────────
-- The QSRSoft Operations Report as store-level daily REST pulls (scripts/qsrsoft-ops-pull.mjs).
-- Each table stores one row per store/day with a `metrics` JSONB (all selectCols + ly_/ybl_ twins,
-- snake_cased) — avoids a 300-column schema and lets new fields land with no migration. Replaces
-- the manual Operations Report / Controls upload + adds official LY. See
-- memory/reference-operations-report-apis.md.
create table if not exists public.qsr_cash_sheet (       -- Controls: discount, T-Reds, meals, drawer, refunds
  loc text not null, dt date not null, metrics jsonb, updated_at timestamptz default now(),
  primary key (loc, dt));
create table if not exists public.qsr_labor_summary (    -- OT hours/$, crew labor, salaried mgr, gross (+ needed hrs)
  loc text not null, dt date not null, metrics jsonb, needed jsonb, updated_at timestamptz default now(),
  primary key (loc, dt));
create table if not exists public.qsr_service_stats (    -- CTP/OEPE/DT/MFY/KVS/RTP/Bev (summary segment)
  loc text not null, dt date not null, metrics jsonb, updated_at timestamptz default now(),
  primary key (loc, dt));
create table if not exists public.qsr_sales_mix (        -- channel sales breakdown + ly + ybl
  loc text not null, dt date not null, metrics jsonb, updated_at timestamptz default now(),
  primary key (loc, dt));
create table if not exists public.qsr_peaks_sales (      -- 3 Peaks daypart sales by channel
  loc text not null, dt date not null, time_slice text not null, metrics jsonb, updated_at timestamptz default now(),
  primary key (loc, dt, time_slice));
do $$ declare t text; begin
  foreach t in array array['qsr_cash_sheet','qsr_labor_summary','qsr_service_stats','qsr_sales_mix','qsr_peaks_sales'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists "%s: public read" on public.%I', t, t);
    execute format('create policy "%s: public read" on public.%I for select using (true)', t, t);
    execute format('drop policy if exists "%s: public write" on public.%I', t, t);
    execute format('create policy "%s: public write" on public.%I for all using (true)', t, t);
    execute format('create index if not exists %I on public.%I (dt desc)', t||'_dt_idx', t);
  end loop;
end $$;

-- EOM item disposition (owner req #38) — the manager's decision on each obsolete / discontinued /
-- inactive item carrying a residual on-hand, logged before close: verified-&-counted, wrote-off
-- (waste to zero), or kept (still usable). A tracked verify-&-clear workflow so nothing rides into
-- next period's opening unresolved. Does NOT write back to QSRSoft (v1) — records the decision only.
create table if not exists public.eom_item_disposition (
  loc          text not null,
  period       text not null,
  wrin         text not null,
  disposition  text,                    -- counted | wrote_off | kept_usable | pending
  cls          text,
  descr        text,
  on_hand_amt  numeric,
  note         text,
  decided_at   timestamptz default now(),
  decided_by   uuid,
  primary key (loc, period, wrin)
);
alter table public.eom_item_disposition enable row level security;
drop policy if exists "eom_item_disposition: public read" on public.eom_item_disposition;
create policy "eom_item_disposition: public read"  on public.eom_item_disposition for select using (true);
drop policy if exists "eom_item_disposition: public write" on public.eom_item_disposition;
create policy "eom_item_disposition: public write" on public.eom_item_disposition for all using (true);
create index if not exists eom_item_disposition_period_idx on public.eom_item_disposition (period, loc);

-- Per-location completion LOG (owner req 2026-07-30) — a timestamped snapshot of each store's
-- count completion (overall + per class) appended by the On-Hand pull, deduped to one row per
-- store per hour. Builds a trajectory of WHEN each store counts each class through the EOM cycle
-- (start/finish times, class order, pace) — insightful for coaching + padding/pattern detection.
create table if not exists public.eom_count_progress_log (
  loc             text        not null,
  period          text        not null,
  snapshot_hour   text        not null,          -- "YYYY-MM-DDTHH" dedup key (≤1 row/store/hour)
  snapshot_at     timestamptz not null,
  pct_counted     numeric,
  items_counted   integer,
  items_total     integer,
  believes_done   boolean,
  food_pct        numeric,
  condiment_pct   numeric,
  paper_pct       numeric,
  nonproduct_pct  numeric,
  food_done       boolean,
  condiment_done  boolean,
  paper_done      boolean,
  nonproduct_done boolean,
  primary key (loc, period, snapshot_hour)
);
create index if not exists eom_count_progress_log_period_idx on public.eom_count_progress_log (period, loc, snapshot_at);
alter table public.eom_count_progress_log enable row level security;
drop policy if exists "eom_count_progress_log: public read" on public.eom_count_progress_log;
create policy "eom_count_progress_log: public read"  on public.eom_count_progress_log for select using (true);
drop policy if exists "eom_count_progress_log: public write" on public.eom_count_progress_log;
create policy "eom_count_progress_log: public write" on public.eom_count_progress_log for all using (true);

-- Flexible notification settings (jsonb — channels, recipients, thresholds).
-- Single owner today (key='default'); keyed for future per-user flexibility.
create table if not exists public.eom_notification_settings (
  key        text primary key,             -- 'default' or a user id
  settings   jsonb   not null default '{}'::jsonb,
  updated_at timestamptz default now()
);
alter table public.eom_notification_settings enable row level security;
drop policy if exists "eom_notification_settings: public read" on public.eom_notification_settings;
create policy "eom_notification_settings: public read"  on public.eom_notification_settings for select using (true);
drop policy if exists "eom_notification_settings: public write" on public.eom_notification_settings;
create policy "eom_notification_settings: public write" on public.eom_notification_settings for all using (true);

-- ── EOM baseline lock + day-2 change monitor ────────────────────────────────────
-- A point-in-time LOCK of a store's FULL EOM state so we can watch what changes after comms go out
-- and judge whether each move HELPED (variance toward $0 / FOB down) or HURT. Captures FOB + all 6
-- components, per-item count qty / on-hand $ / variance / last-counted, and per-class completion —
-- all as jsonb (owner directive: "err on saving too much; we can weed it out later"). APPEND-ONLY:
-- one row per (loc, snapshot); we keep every baseline + intraday checkpoint for the full trajectory.
create table if not exists public.eom_snapshots (
  id        bigint generated always as identity primary key,
  loc       text        not null,
  period    text        not null,            -- 'YYYY-MM'
  kind      text        not null default 'baseline',   -- 'baseline' | 'checkpoint'
  label     text,                            -- 'auto-4am' | 'manual' | free text
  taken_at  timestamptz not null default now(),
  taken_by  uuid,                            -- auth uid (null for the cron/service account)
  fob       jsonb,                           -- { sales, fob, fobPct, comp, raw, cond, emp, statv, unex, asOf }
  count     jsonb,                           -- { pctCounted, earlyPctCounted, believesDone, byClass }
  items     jsonb,                           -- [{ wrin, descr, cls, qty, onHandAmt, dolDiff, variance, lastCounted }]
  meta      jsonb                            -- anything else worth retaining
);
create index if not exists eom_snapshots_period_loc_idx on public.eom_snapshots (period, loc, taken_at desc);
create index if not exists eom_snapshots_kind_idx        on public.eom_snapshots (period, kind, taken_at desc);
alter table public.eom_snapshots enable row level security;
drop policy if exists "eom_snapshots: public read" on public.eom_snapshots;
create policy "eom_snapshots: public read"  on public.eom_snapshots for select using (true);
drop policy if exists "eom_snapshots: public write" on public.eom_snapshots;
create policy "eom_snapshots: public write" on public.eom_snapshots for all using (true);

-- Per-store secondary-review status for day-2 (owner marks stores as re-reviewed with a note).
create table if not exists public.eom_secondary_review (
  loc         text not null,
  period      text not null,
  status      text default 'pending',        -- 'pending' | 'reviewed' | 'flagged'
  note        text,
  reviewed_at timestamptz,
  reviewed_by uuid,
  updated_at  timestamptz default now(),
  primary key (loc, period)
);
alter table public.eom_secondary_review enable row level security;
drop policy if exists "eom_secondary_review: public read" on public.eom_secondary_review;
create policy "eom_secondary_review: public read"  on public.eom_secondary_review for select using (true);
drop policy if exists "eom_secondary_review: public write" on public.eom_secondary_review;
create policy "eom_secondary_review: public write" on public.eom_secondary_review for all using (true);

-- ── QSRSoft Zendesk Knowledge Base (#41) ────────────────────────────────────────
-- The QSRSoft help center (qsrsoft.zendesk.com), pulled via the authenticated session (SSO from the
-- normal QSRSoft login). Grounds SAGE + our diagnostics in QSRSoft's OWN methodology (how Variance/Stat
-- posts, deactivated-item timing, retention, report definitions) instead of reverse-engineered guesses.
create table if not exists public.qsrsoft_kb (
  id          bigint primary key,          -- Zendesk article id
  title       text,
  body_html   text,
  body_text   text,                        -- tag-stripped, for search + LLM context
  section_id  bigint,
  category    text,
  section     text,
  locale      text,
  html_url    text,
  labels      text[],
  updated_at  timestamptz,
  pulled_at   timestamptz default now()
);
create index if not exists qsrsoft_kb_title_idx on public.qsrsoft_kb using gin (to_tsvector('english', coalesce(title,'') || ' ' || coalesce(body_text,'')));
alter table public.qsrsoft_kb enable row level security;
drop policy if exists "qsrsoft_kb: public read" on public.qsrsoft_kb;
create policy "qsrsoft_kb: public read"  on public.qsrsoft_kb for select using (true);
drop policy if exists "qsrsoft_kb: public write" on public.qsrsoft_kb;
create policy "qsrsoft_kb: public write" on public.qsrsoft_kb for all using (true);

-- ── EOM count-date exceptions (owner 2026-07-31) ────────────────────────────────
-- Accept a store's EARLY count as its EOM count (e.g., Ponce counted 07/28 and won't recount). Logged +
-- attributed so the workaround is tracked, not hidden. The engine's acceptEarly path treats that store's
-- early-counted items as counted. accepted_date supports the future "accept a specific date" variant (b).
create table if not exists public.eom_count_exceptions (
  loc           text not null,
  period        text not null,
  kind          text not null default 'early-count-accepted',
  accepted_date date,
  approved_by   text,
  note          text,
  created_at    timestamptz default now(),
  created_by    uuid,
  primary key (loc, period, kind)
);
alter table public.eom_count_exceptions enable row level security;
drop policy if exists "eom_count_exceptions: public read" on public.eom_count_exceptions;
create policy "eom_count_exceptions: public read"  on public.eom_count_exceptions for select using (true);
drop policy if exists "eom_count_exceptions: public write" on public.eom_count_exceptions;
create policy "eom_count_exceptions: public write" on public.eom_count_exceptions for all using (true);

-- ── EOM share links (Phase 1 — opaque, scoped, read-only, no-login access) ───────────────────────
-- A shareable link that shows ONE store's EOM report for ONE period, read-only. The recap/full report
-- + FOB strip are SNAPSHOTTED into the row at creation (no live app behind the link). Public reads go
-- through the eom-share edge function (service role) — NOT anon RLS — so a token only ever returns its
-- own row. Scoped + expiring + revocable; acknowledge is the only write-back (view + reviewed tracking).
create table if not exists public.eom_share_links (
  token        uuid primary key default gen_random_uuid(),
  loc          text not null,
  period       text not null,
  store_name   text,
  title        text,
  fob          jsonb,           -- the FOB-strip tiles
  recap_md     text,            -- the abbreviated recap (markdown)
  full_md      text,            -- the full report (markdown)
  created_by   uuid,
  created_at   timestamptz default now(),
  expires_at   timestamptz,
  revoked      boolean default false,
  view_count   integer default 0,
  last_viewed_at   timestamptz,
  acknowledged_at  timestamptz,
  acknowledged_note text
);
create index if not exists eom_share_links_loc_period_idx on public.eom_share_links (loc, period, created_at desc);
alter table public.eom_share_links enable row level security;
-- Only signed-in users manage links; anonymous/public access is ONLY via the eom-share edge function.
drop policy if exists "eom_share_links: authenticated" on public.eom_share_links;
create policy "eom_share_links: authenticated"  on public.eom_share_links for all
  using (auth.role() = 'authenticated') with check (auth.role() = 'authenticated');

-- ── EOM integrity flags (v4.706) ─────────────────────────────────────────────
-- Pre-computed integrity findings (e.g. implausible recount-swing batches from the forensic scan) so
-- the Needs-Attention panel can surface them without loading raw item detail district-wide. Written by
-- scripts/recount-forensics-scan.mjs (service role); read RLS-scoped by accessible_locs.
create table if not exists public.eom_integrity_flags (
  loc          text not null,
  period       text not null,
  kind         text not null,        -- e.g. 'recount-timing'
  ref          text not null default '',  -- disambiguator within (loc,period,kind), e.g. manager|day
  severity     text default 'warn',
  title        text,
  detail       text,
  dollars      numeric default 0,
  meta         jsonb,
  created_at   timestamptz default now(),
  primary key (loc, period, kind, ref)
);
create index if not exists eom_integrity_flags_period_idx on public.eom_integrity_flags (period, created_at desc);
alter table public.eom_integrity_flags enable row level security;
drop policy if exists "eom_integrity_flags: read scoped" on public.eom_integrity_flags;
create policy "eom_integrity_flags: read scoped" on public.eom_integrity_flags for select
  using (exists (
    select 1 from public.profiles p
    where p.id = auth.uid()
      and (p.accessible_locs is null or public.eom_integrity_flags.loc = any (p.accessible_locs))
  ));
drop policy if exists "eom_integrity_flags: service write" on public.eom_integrity_flags;
create policy "eom_integrity_flags: service write" on public.eom_integrity_flags for all
  using (auth.role() = 'service_role') with check (auth.role() = 'service_role');

-- ── Person attribution + count-status history (v4.707) ───────────────────────
-- Owner directive 2026-07-31: capture the NAME of the person + supporting info wherever possible.
alter table if exists public.eom_integrity_flags add column if not exists person text;

-- One row per store per period: the longitudinal spine for count-timing, accountability, and trend
-- surfacing. Written by scripts/eom-snapshot-pull.mjs (nightly, service role). Names included.
create table if not exists public.eom_count_status_history (
  loc                  text not null,
  period               text not null,
  pct_counted          numeric,
  early_pct_counted    numeric,        -- Food+Condiment+Paper (today's target)
  believes_done        boolean,
  full_count_date      date,           -- the perceived bulk-count day (mode)
  last_activity_at     timestamptz,
  count_began_tm       text,
  count_ended_tm       text,
  count_duration_ms    bigint,
  count_days           int,
  timing               text,           -- 'on-time' | 'late' (Food/Cond/Paper on the last day) | null
  late_bulk            boolean,
  primary_counter      text,           -- main counting manager (name)
  counters             text[],         -- everyone who counted (names) — supporting attribution
  n_exceptions         int default 0,
  exception_date       date,
  exception_approved_by text,
  n_integrity_flags    int default 0,
  integrity_dollars    numeric default 0,
  integrity_persons    text[],         -- who the integrity flags are attributed to
  fob_pct              numeric,
  fob_dollars          numeric,
  fob_target           numeric,
  captured_at          timestamptz default now(),
  primary key (loc, period)
);
create index if not exists eom_count_status_history_period_idx on public.eom_count_status_history (period, captured_at desc);
alter table public.eom_count_status_history enable row level security;
drop policy if exists "eom_count_status_history: read scoped" on public.eom_count_status_history;
create policy "eom_count_status_history: read scoped" on public.eom_count_status_history for select
  using (exists (
    select 1 from public.profiles p
    where p.id = auth.uid()
      and (p.accessible_locs is null or public.eom_count_status_history.loc = any (p.accessible_locs))
  ));
drop policy if exists "eom_count_status_history: service write" on public.eom_count_status_history;
create policy "eom_count_status_history: service write" on public.eom_count_status_history for all
  using (auth.role() = 'service_role') with check (auth.role() = 'service_role');

-- ── store_dt_hours (card req-1797474900004, 2026-12-17) -- same DDL as schema-store-dt-hours-2026-12-17.sql ──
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

-- ═══ Appended 2026-12-17: scoped target overrides (supabase/schema-target-overrides-scope-2026-12-17.sql, NOT yet applied) ═══
-- Scoped target overrides (card req-1797474900011, 2026-12-17). NOT YET APPLIED -- owner reviews and applies.
--
-- What this changes on public.target_overrides (measured 2026-12-17 with the service role: 0 rows):
--   1. Adds year (int) and month (int 1-12). Every override is tied to one scope (store/patch/state/
--      company) AND one year + month, so an override set for January 2027 has no effect on February
--      2027 or January 2028. Columns are nullable so the ALTER cannot fail on an existing row; the
--      app ignores any row without both (never reads it as "all periods").
--   2. New rows must carry a valid year + month (CHECK ... NOT VALID: enforced on every insert/update,
--      existing rows are not re-validated).
--   3. A bonus field can never be stored: field must not contain 'bonus' (CHECK ... NOT VALID, same
--      mechanics). Bonus targets come only from the yearly file.
--   4. Unique key becomes (tenant, scope_type, scope_id, field, year, month) instead of without the
--      period. The saveTargetOverride upsert uses exactly these columns for onConflict.
--   5. Writes sit behind the official-targets gate: only a user holding an active 'official-targets'
--      panel_owner_grants row (can_edit_official_targets()) may insert/update/delete. RESTRICTIVE
--      policies AND with the existing permissive tenant policy, so reads for every tenant user are
--      unchanged (a GM must still see a patch-wide override that applies to their store). Service-role
--      writers bypass RLS and are unaffected.
-- App code works before and after: before, rows have no year/month so no override applies and saving
-- shows a "database update needed" message; after, scoped overrides work.

alter table public.target_overrides add column if not exists year  integer;
alter table public.target_overrides add column if not exists month integer;

alter table public.target_overrides drop constraint if exists target_overrides_period_valid;
alter table public.target_overrides add constraint target_overrides_period_valid
  check (year is not null and month is not null and year between 2000 and 2100 and month between 1 and 12) not valid;

alter table public.target_overrides drop constraint if exists target_overrides_no_bonus;
alter table public.target_overrides add constraint target_overrides_no_bonus
  check (field !~* 'bonus') not valid;

alter table public.target_overrides drop constraint if exists target_overrides_tenant_id_scope_type_scope_id_field_key;
alter table public.target_overrides drop constraint if exists target_overrides_scope_period_key;
alter table public.target_overrides add constraint target_overrides_scope_period_key
  unique (tenant_id, scope_type, scope_id, field, year, month);

-- Same function the monthly/yearly gate uses (schema-targets-editor-rls-2026-12-16.sql); re-stated so
-- this file stands alone. Idempotent.
create or replace function public.can_edit_official_targets()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.panel_owner_grants g
    where g.tenant_id = public.current_tenant_id()
      and g.panel_id = 'official-targets'
      and g.user_id = auth.uid()
      and g.revoked_at is null
  );
$$;
revoke all on function public.can_edit_official_targets() from public;
grant execute on function public.can_edit_official_targets() to authenticated;

drop policy if exists target_overrides_editor_insert on public.target_overrides;
create policy target_overrides_editor_insert on public.target_overrides
  as restrictive for insert to public with check (public.can_edit_official_targets());
drop policy if exists target_overrides_editor_update on public.target_overrides;
create policy target_overrides_editor_update on public.target_overrides
  as restrictive for update to public
  using (public.can_edit_official_targets()) with check (public.can_edit_official_targets());
drop policy if exists target_overrides_editor_delete on public.target_overrides;
create policy target_overrides_editor_delete on public.target_overrides
  as restrictive for delete to public using (public.can_edit_official_targets());

create index if not exists target_overrides_period_idx on public.target_overrides (year, month);

comment on column public.target_overrides.year  is 'Year this override applies to (with month). Rows without year+month are ignored by the app.';
comment on column public.target_overrides.month is 'Month 1-12 this override applies to (with year).';

-- ═══ Appended 2026-12-17: scoring cutoffs (supabase/schema-scoring-cutoffs-2026-12-17.sql, NOT yet applied) ═══
-- Scoring cutoffs (card req-1797474900005, first slice, 2026-12-17). APPLIED LIVE 2026-12-17 ~03:30 UTC by Mise (Management API): 4 policies, RLS on; no-grant insert refused 42501, editor insert allowed (rolled back).
--
-- What this adds: ONE new table, public.scoring_cutoffs. It holds the "Yellow up to" column of the monthly
-- workbook's Settings tab, one row per (metric, year, month). The value is stored exactly as the workbook
-- shows it (percent metrics in points, TPPH as a number, Ops Supplies as percent over target dollars);
-- src/engine/scoring-rulebook.js converts to the app's units when it reads. A NULL yellow_up_to means the
-- workbook cell is blank: that metric then has NO yellow band (green or red only).
--
-- Nothing existing is altered. The app works before and after: until this table exists, loadScoringCutoffs
-- returns nothing and every cutoff reads as "not uploaded" (the rulebook's own starting bands, or no yellow).
--
-- Writes sit behind the same official-targets gate as the target tables: only a user holding an active
-- 'official-targets' panel_owner_grants row (can_edit_official_targets()) may insert/update/delete.
-- RESTRICTIVE policies AND with the permissive tenant policy, so reads for every tenant user are unchanged.
-- Service-role writers bypass RLS.

create table if not exists public.scoring_cutoffs (
  id            uuid primary key default gen_random_uuid(),
  tenant_id     uuid not null default '00000000-0000-0000-0000-000000000001',
  metric        text not null,                    -- rulebook metric id (e.g. 'labor', 'tpph') or 'label:<slug>' when unmapped
  year          integer not null check (year between 2000 and 2100),
  month         integer not null check (month between 1 and 12),
  yellow_up_to  double precision,                 -- NULL = blank cell = no yellow
  source_label  text,                             -- the Settings-tab row label as uploaded
  source        text not null default 'upload',
  updated_at    timestamptz default now(),
  updated_by    uuid references public.profiles(id),
  unique (tenant_id, metric, year, month)
);

alter table public.scoring_cutoffs enable row level security;

drop policy if exists scoring_cutoffs_tenant on public.scoring_cutoffs;
create policy scoring_cutoffs_tenant on public.scoring_cutoffs
  for all to authenticated
  using (tenant_id = '00000000-0000-0000-0000-000000000001'::uuid)
  with check (tenant_id = '00000000-0000-0000-0000-000000000001'::uuid);

-- Same function the target tables use (schema-targets-editor-rls-2026-12-16.sql); re-stated so this file
-- stands alone. Idempotent.
create or replace function public.can_edit_official_targets()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.panel_owner_grants g
    where g.tenant_id = public.current_tenant_id()
      and g.panel_id = 'official-targets'
      and g.user_id = auth.uid()
      and g.revoked_at is null
  );
$$;
revoke all on function public.can_edit_official_targets() from public;
grant execute on function public.can_edit_official_targets() to authenticated;

drop policy if exists scoring_cutoffs_editor_insert on public.scoring_cutoffs;
create policy scoring_cutoffs_editor_insert on public.scoring_cutoffs
  as restrictive for insert to public with check (public.can_edit_official_targets());
drop policy if exists scoring_cutoffs_editor_update on public.scoring_cutoffs;
create policy scoring_cutoffs_editor_update on public.scoring_cutoffs
  as restrictive for update to public
  using (public.can_edit_official_targets()) with check (public.can_edit_official_targets());
drop policy if exists scoring_cutoffs_editor_delete on public.scoring_cutoffs;
create policy scoring_cutoffs_editor_delete on public.scoring_cutoffs
  as restrictive for delete to public using (public.can_edit_official_targets());

create index if not exists scoring_cutoffs_period_idx on public.scoring_cutoffs (year, month);

comment on table public.scoring_cutoffs is
  'Settings-tab "Yellow up to" cutoffs from the monthly workbook, one row per metric and month. NULL = blank = no yellow. Read by src/engine/scoring-rulebook.js. Card req-1797474900005.';
