-- ── Profile merge (owner ask, 2026-12-12) ─────────────────────────────────────────────────────
-- Problem (owner, verbatim): when someone is manually invited into the app AND also later picked
-- up through the automated LifeLenz roster/bulk-onboarding path (or the other order), you get TWO
-- separate real `profiles` rows -- two separate Supabase auth logins -- for the SAME human.
-- "Bound to happen." Primarily motivated by Time Off (balances/requests/grants split across the
-- two accounts) but explicitly asked to be app-wide, not Time-Off-scoped.
--
-- This is a DIFFERENT problem from the one `time_off_identity_links` already solves
-- (schema-time-off-identity-links.sql): that table links a LifeLenz roster identity that has NO
-- login yet onto an existing real profile -- a link, not a merge. Here BOTH sides already have a
-- real auth.users row and real accumulated history; the only correct fix is reassigning every
-- foreign-key reference from the duplicate profile onto the canonical one.
--
-- ── FK inventory (re-measured directly against every supabase/*.sql file in this repo, not
-- trusted from the dispatch prompt's own 26-file grep count) ──────────────────────────────────
-- `grep -rniE "references[[:space:]]+(public\.)?profiles" supabase/*.sql` found every FK-
-- referencing column consistently spelled `references public.profiles(id)` (no other spelling
-- in use anywhere in this repo, confirmed by a second, looser regex that found nothing extra).
-- 39 tables, 51 columns total. Grouped by how `merge_profiles()` below has to treat them:
--
--   SIMPLE reassignment (not part of any unique/PK constraint on that column -- a plain UPDATE
--   can never violate uniqueness): org_config.updated_by, reviews.owner_id,
--   review_overrides.overridden_by, monthly_targets.updated_by, smg_fullscale.updated_by,
--   store_labor_config.updated_by, lifelenz_labor_week.updated_by,
--   smart_target_adjustments.updated_by, employee_skills.updated_by,
--   custom_metric_targets.updated_by, daypart_tpph_targets.updated_by,
--   sched_retention_marks.updated_by, equipment_survey_links.created_by,
--   gm_monthly_recaps.updated_by, identity_reveal_log.viewer_id, org_assignment_audit.actor_id,
--   panel_access_overrides.created_by, panel_owner_grants.user_id, panel_owner_grants.granted_by,
--   pending_invites.created_by, pull_schedule_config.updated_by,
--   security_finding_actions.created_by, security_rules.created_by, store_assessments.updated_by,
--   target_overrides.updated_by, time_off_balance_change_requests.proposer_id,
--   time_off_balance_change_requests.target_person_id, time_off_balance_change_requests.decided_by,
--   time_off_identity_links.linked_person_id, time_off_identity_links.linked_by,
--   time_off_identity_links.undone_by, time_off_temp_coverage.person_id,
--   time_off_temp_coverage.covering_person_id, time_off_admins.granted_by,
--   time_off_requests.person_id, time_off_requests.awarded_by,
--   time_off_approval_routing.approver_person_id, time_off_approval_steps.approver_person_id,
--   time_off_audit_log.actor_id, time_off_exception_dismissals.dismissed_by,
--   time_off_exception_dismissals.undone_by, time_off_account_status.changed_by,
--   weekly_count_day_overrides.updated_by, yearly_targets.updated_by.
--
--   GUARDED, single-row PK (the FK column itself is the table's primary key -- if the canonical
--   profile already has a row, the duplicate's row is left exactly where it is rather than
--   erroring the whole merge; it stays attached to the now-disabled duplicate profile, which is
--   never deleted, so nothing is lost, just not combined): time_off_admins.person_id,
--   time_off_request_drafts.person_id, time_off_account_status.person_id.
--
--   GUARDED, composite-unique (same "leave it on the duplicate if moving it would collide"
--   posture, checked per-row against the OTHER columns in that table's unique constraint):
--   email_digest_subscriptions.user_id (unique (user_id, digest_key)),
--   push_subscriptions.user_id (unique (user_id, endpoint)),
--   time_off_approval_routing.person_id (unique (loc, person_id, step_order); the check
--   constraint on that table guarantees loc is null whenever person_id is set).
--
--   SPECIAL, numeric merge (the one table where "leave the conflicting row behind" would be a
--   real regression on the motivating case): time_off_balances, PK (person_id, bucket, year).
--   When both profiles already have a balance row for the same bucket/year, their numeric
--   columns are SUMMED into the canonical row and the duplicate's row is removed (the row is
--   gone, but its values live on, added into canonical's -- not silently dropped). When only the
--   duplicate has a row for that bucket/year, it's moved over normally.
--
-- Nothing here ever hard-deletes a profile, and the two SIMPLE/GUARDED categories never delete a
-- row either -- only the numeric time_off_balances merge removes rows, and only after folding
-- their values into the surviving row.
--
-- ── Disable the duplicate's login (owner-confirmed explicitly, not left ambiguous) ────────────
-- "Disable it, so the duplicate can't keep silently drifting with its own activity after the
-- merge" -- the owner's own answer when asked disable-vs-leave-dormant. There is no app-side way
-- to disable a real Supabase auth login without exposing service-role capability to the browser
-- (CLAUDE.md's own PII/credential rules rule that out), so this adds `profiles.merged_into` +
-- `profiles.disabled_at` and enforces them in THREE places, not just one:
--   1. Client UI gate (src/components/AuthGate.js) -- the primary, user-visible block. Checked
--      on BOTH a restored session (INITIAL_SESSION) and a genuine fresh sign-in (SIGNED_IN) --
--      the existing force_relogin_at/timeoff_only gate only ever ran on INITIAL_SESSION, which is
--      right for a one-shot "require a fresh login" nudge but wrong for a PERMANENT block: a
--      disabled account signing in fresh with valid credentials must still be rejected, not
--      waved through because it just proved it knows its own password/OTP.
--   2. `public.get_my_role()` -- returns NULL for a merged/disabled profile instead of its real
--      role. Every RLS policy in this repo that gates a write on `get_my_role() in (...)` (dozens
--      of them) now denies a disabled profile outright, even if its role was 'admin'/'owner' and
--      even if its client-side session somehow weren't signed out (a leaked/replayed JWT).
--   3. `public.my_locs()` -- returns an EMPTY array (not NULL/"unrestricted") for a
--      merged/disabled profile. Every policy keyed on `(select public.my_locs()) is null or loc
--      in (select unnest(...))` now matches nothing for a disabled profile, closing the
--      loc-scoped read/write paths get_my_role() alone doesn't cover.
-- Both functions are re-declared here with `create or replace function`, same convention
-- schema-force-relogin-hierarchy-2026-12-09.sql used to widen admin_force_relogin() without
-- touching schema.sql -- their bodies are the live source of truth regardless of which file last
-- defined them; schema.sql's own copies are not edited (it never re-declares a function this
-- file also touches, matching every prior "ALTER path for the LIVE table" migration's own
-- convention of leaving earlier functions' bodies to whichever migration last owns them).
--
-- ── Reversibility (same convention as time_off_account_status / time_off_exception_dismissals /
-- time_off_identity_links: never hard-delete, mark undone in place, and log automatically) ────
-- `profile_merges` is the audit trail: one row per merge, holding `reassigned_counts` (jsonb,
-- table.column -> rows moved/merged/skipped) so a merge can be forensically reconstructed even
-- though undoing it for REAL cannot be. `undo_profile_merge()` below is honest about this: it
-- re-enables the duplicate's login and clears merged_into/disabled_at (fully reversible), and
-- marks the profile_merges row undone, but it does NOT walk the FK tables back -- there is no
-- way to tell, after the fact, which of a table's rows "used to belong" to the duplicate without
-- a frozen snapshot of every row, which this file deliberately does not take (no per-row
-- snapshot columns -- just a jsonb count, chosen so this migration doesn't need to guess the
-- shape of 39 different tables' full rows). If a merge was a mistake, re-enabling the login and
-- fixing data forward (same way any other correction in this app works) is the real remedy.
--
-- Standing authorization: CLAUDE.md's Dev Rules, "Schema/DDL in a live, attended session" --
-- this is being run against the live Supabase project via the Management API from this session,
-- not left as an unattended-sweep handoff.
--
-- Idempotent -- safe to re-run.

-- ── profiles: merged_into / disabled_at ──────────────────────────────────────────────────────
-- Declared in schema.sql's own `create table` block too (schema-drift test requirement — see
-- that file's own comment on this column pair for the full cross-reference).
alter table public.profiles add column if not exists merged_into uuid references public.profiles(id);
alter table public.profiles add column if not exists disabled_at timestamptz;

comment on column public.profiles.merged_into is
  'Set by merge_profiles() -- non-null means this profile was the DUPLICATE side of a merge and its real data now lives on the profile this points to. Never cleared automatically; undo_profile_merge() clears it (re-enabling login) as a deliberate admin action. NULL = not merged (the common case).';
comment on column public.profiles.disabled_at is
  'Set alongside merged_into by merge_profiles() -- "this login is disabled, do not let it back in" (owner-confirmed: disable at merge time, never leave a merged duplicate dormant-but-live). Enforced in AuthGate.js (both a restored session and a fresh sign-in), and in get_my_role()/my_locs() so RLS itself also denies a disabled profile, not just the client UI. NULL = not disabled.';

-- ── profile_merges: the audit trail ──────────────────────────────────────────────────────────
create table if not exists public.profile_merges (
  id                  uuid primary key default gen_random_uuid(),
  duplicate_profile_id uuid not null references public.profiles(id),
  canonical_profile_id uuid not null references public.profiles(id),
  merged_by           uuid references public.profiles(id),
  merged_at           timestamptz default now(),
  undone_by           uuid references public.profiles(id),
  undone_at           timestamptz,
  -- {"table.column": {"moved": n, "merged": n, "skipped": n}, ...} -- per-table/column outcome,
  -- written by merge_profiles() itself so this row is always a true record of what actually
  -- happened, never what the caller merely asked for.
  reassigned_counts   jsonb not null default '{}'::jsonb,
  check (duplicate_profile_id <> canonical_profile_id)
);
create index if not exists profile_merges_duplicate_idx on public.profile_merges (duplicate_profile_id);
create index if not exists profile_merges_canonical_idx on public.profile_merges (canonical_profile_id);

alter table public.profile_merges enable row level security;
drop policy if exists "profile_merges: admin only" on public.profile_merges;
create policy "profile_merges: admin only" on public.profile_merges for all
  using ( public.get_my_role() in ('admin', 'owner') )
  with check ( public.get_my_role() in ('admin', 'owner') );

comment on table public.profile_merges is
  'Audit trail for merge_profiles()/undo_profile_merge() -- one row per merge. reassigned_counts is a forensic record of what moved (never a guarantee every row DID move -- see the GUARDED-table notes on merge_profiles() itself for the real, honest limits). Never deleted; undone_by/undone_at record a reversal of the LOGIN-DISABLE half only, same "never a one-way door" convention as time_off_account_status/time_off_exception_dismissals/time_off_identity_links.';

-- ── get_my_role() / my_locs(): deny a merged/disabled profile at the RLS layer, not just the
-- client UI (see this file's own header, part 2/3 of the three enforcement points) ────────────
create or replace function public.get_my_role()
returns text language sql security definer stable as $$
  select case when p.merged_into is not null or p.disabled_at is not null then null else p.role end
  from public.profiles p where p.id = auth.uid()
$$;

create or replace function public.my_locs()
returns text[] language sql stable security definer set search_path = public
as $$
  select case
           when p.merged_into is not null or p.disabled_at is not null then '{}'::text[]
           when p.accessible_locs is null then null
           when cardinality(p.accessible_locs) = 0 then null
           else (select array_agg(ltrim(x, '0')) from unnest(p.accessible_locs) as t(x))
         end
  from public.profiles p
  where p.id = auth.uid()
$$;

-- ── merge_profiles(): the real work ───────────────────────────────────────────────────────────
-- SECURITY DEFINER so it can reassign rows across every table regardless of the CALLER's own
-- RLS visibility (same posture as admin_force_relogin()/clear_force_relogin() -- the function's
-- own internal role check is the real authorization boundary, not table-level RLS on the 39
-- target tables, most of which scope writes to an overseeing manager's own accessible_locs, not
-- to "can edit this specific other person's data wholesale").
create or replace function public.merge_profiles(p_duplicate_id uuid, p_canonical_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  caller_role text := public.get_my_role();
  counts      jsonb := '{}'::jsonb;
  n           int;
  merge_row_id uuid;
begin
  -- `is null or` is NOT redundant with `not in (...)` below -- caught live by this file's own
  -- PGlite-embedded verification (no live Supabase access in that session; see
  -- memory/finding-profile-merge-dedup-2026-12-12.md). `NULL not in ('admin','owner')` evaluates
  -- to NULL, and plpgsql's `IF NULL THEN` is treated as FALSE, so a caller whose auth.uid()
  -- resolves to no profile row at all (deleted account, or a genuinely unauthenticated/garbage
  -- session) silently SKIPS the exception and falls through as if authorized. Reproduced directly
  -- (an unresolvable caller fell through to the self-merge check, which only runs after this one)
  -- before being fixed, not a hypothetical worry.
  if caller_role is null or caller_role not in ('admin', 'owner') then
    raise exception 'not authorized';
  end if;
  if p_duplicate_id is null or p_canonical_id is null then
    raise exception 'both duplicate and canonical profile ids are required';
  end if;
  if p_duplicate_id = p_canonical_id then
    raise exception 'cannot merge a profile into itself';
  end if;
  if not exists (select 1 from public.profiles where id = p_duplicate_id) then
    raise exception 'duplicate profile % does not exist', p_duplicate_id;
  end if;
  if not exists (select 1 from public.profiles where id = p_canonical_id) then
    raise exception 'canonical profile % does not exist', p_canonical_id;
  end if;
  if exists (select 1 from public.profiles where id = p_duplicate_id and merged_into is not null) then
    raise exception 'profile % has already been merged into another account', p_duplicate_id;
  end if;
  if exists (select 1 from public.profiles where id = p_canonical_id and merged_into is not null) then
    raise exception 'profile % is itself a merged duplicate -- merge into ITS canonical profile instead', p_canonical_id;
  end if;

  -- ══ SIMPLE reassignment -- no unique constraint on the column being moved ══════════════════
  update public.org_config set updated_by = p_canonical_id where updated_by = p_duplicate_id;
  get diagnostics n = row_count; counts := counts || jsonb_build_object('org_config.updated_by', n);

  update public.reviews set owner_id = p_canonical_id where owner_id = p_duplicate_id;
  get diagnostics n = row_count; counts := counts || jsonb_build_object('reviews.owner_id', n);

  update public.review_overrides set overridden_by = p_canonical_id where overridden_by = p_duplicate_id;
  get diagnostics n = row_count; counts := counts || jsonb_build_object('review_overrides.overridden_by', n);

  update public.monthly_targets set updated_by = p_canonical_id where updated_by = p_duplicate_id;
  get diagnostics n = row_count; counts := counts || jsonb_build_object('monthly_targets.updated_by', n);

  update public.smg_fullscale set updated_by = p_canonical_id where updated_by = p_duplicate_id;
  get diagnostics n = row_count; counts := counts || jsonb_build_object('smg_fullscale.updated_by', n);

  update public.store_labor_config set updated_by = p_canonical_id where updated_by = p_duplicate_id;
  get diagnostics n = row_count; counts := counts || jsonb_build_object('store_labor_config.updated_by', n);

  update public.lifelenz_labor_week set updated_by = p_canonical_id where updated_by = p_duplicate_id;
  get diagnostics n = row_count; counts := counts || jsonb_build_object('lifelenz_labor_week.updated_by', n);

  update public.smart_target_adjustments set updated_by = p_canonical_id where updated_by = p_duplicate_id;
  get diagnostics n = row_count; counts := counts || jsonb_build_object('smart_target_adjustments.updated_by', n);

  update public.employee_skills set updated_by = p_canonical_id where updated_by = p_duplicate_id;
  get diagnostics n = row_count; counts := counts || jsonb_build_object('employee_skills.updated_by', n);

  update public.custom_metric_targets set updated_by = p_canonical_id where updated_by = p_duplicate_id;
  get diagnostics n = row_count; counts := counts || jsonb_build_object('custom_metric_targets.updated_by', n);

  update public.daypart_tpph_targets set updated_by = p_canonical_id where updated_by = p_duplicate_id;
  get diagnostics n = row_count; counts := counts || jsonb_build_object('daypart_tpph_targets.updated_by', n);

  update public.sched_retention_marks set updated_by = p_canonical_id where updated_by = p_duplicate_id;
  get diagnostics n = row_count; counts := counts || jsonb_build_object('sched_retention_marks.updated_by', n);

  update public.equipment_survey_links set created_by = p_canonical_id where created_by = p_duplicate_id;
  get diagnostics n = row_count; counts := counts || jsonb_build_object('equipment_survey_links.created_by', n);

  update public.gm_monthly_recaps set updated_by = p_canonical_id where updated_by = p_duplicate_id;
  get diagnostics n = row_count; counts := counts || jsonb_build_object('gm_monthly_recaps.updated_by', n);

  update public.identity_reveal_log set viewer_id = p_canonical_id where viewer_id = p_duplicate_id;
  get diagnostics n = row_count; counts := counts || jsonb_build_object('identity_reveal_log.viewer_id', n);

  update public.org_assignment_audit set actor_id = p_canonical_id where actor_id = p_duplicate_id;
  get diagnostics n = row_count; counts := counts || jsonb_build_object('org_assignment_audit.actor_id', n);

  update public.panel_access_overrides set created_by = p_canonical_id where created_by = p_duplicate_id;
  get diagnostics n = row_count; counts := counts || jsonb_build_object('panel_access_overrides.created_by', n);

  update public.panel_owner_grants set user_id = p_canonical_id where user_id = p_duplicate_id;
  get diagnostics n = row_count; counts := counts || jsonb_build_object('panel_owner_grants.user_id', n);

  update public.panel_owner_grants set granted_by = p_canonical_id where granted_by = p_duplicate_id;
  get diagnostics n = row_count; counts := counts || jsonb_build_object('panel_owner_grants.granted_by', n);

  update public.pending_invites set created_by = p_canonical_id where created_by = p_duplicate_id;
  get diagnostics n = row_count; counts := counts || jsonb_build_object('pending_invites.created_by', n);

  update public.pull_schedule_config set updated_by = p_canonical_id where updated_by = p_duplicate_id;
  get diagnostics n = row_count; counts := counts || jsonb_build_object('pull_schedule_config.updated_by', n);

  update public.security_finding_actions set created_by = p_canonical_id where created_by = p_duplicate_id;
  get diagnostics n = row_count; counts := counts || jsonb_build_object('security_finding_actions.created_by', n);

  update public.security_rules set created_by = p_canonical_id where created_by = p_duplicate_id;
  get diagnostics n = row_count; counts := counts || jsonb_build_object('security_rules.created_by', n);

  update public.store_assessments set updated_by = p_canonical_id where updated_by = p_duplicate_id;
  get diagnostics n = row_count; counts := counts || jsonb_build_object('store_assessments.updated_by', n);

  update public.target_overrides set updated_by = p_canonical_id where updated_by = p_duplicate_id;
  get diagnostics n = row_count; counts := counts || jsonb_build_object('target_overrides.updated_by', n);

  update public.time_off_balance_change_requests set proposer_id = p_canonical_id where proposer_id = p_duplicate_id;
  get diagnostics n = row_count; counts := counts || jsonb_build_object('time_off_balance_change_requests.proposer_id', n);

  update public.time_off_balance_change_requests set target_person_id = p_canonical_id where target_person_id = p_duplicate_id;
  get diagnostics n = row_count; counts := counts || jsonb_build_object('time_off_balance_change_requests.target_person_id', n);

  update public.time_off_balance_change_requests set decided_by = p_canonical_id where decided_by = p_duplicate_id;
  get diagnostics n = row_count; counts := counts || jsonb_build_object('time_off_balance_change_requests.decided_by', n);

  update public.time_off_identity_links set linked_person_id = p_canonical_id where linked_person_id = p_duplicate_id;
  get diagnostics n = row_count; counts := counts || jsonb_build_object('time_off_identity_links.linked_person_id', n);

  update public.time_off_identity_links set linked_by = p_canonical_id where linked_by = p_duplicate_id;
  get diagnostics n = row_count; counts := counts || jsonb_build_object('time_off_identity_links.linked_by', n);

  update public.time_off_identity_links set undone_by = p_canonical_id where undone_by = p_duplicate_id;
  get diagnostics n = row_count; counts := counts || jsonb_build_object('time_off_identity_links.undone_by', n);

  update public.time_off_temp_coverage set person_id = p_canonical_id where person_id = p_duplicate_id;
  get diagnostics n = row_count; counts := counts || jsonb_build_object('time_off_temp_coverage.person_id', n);

  update public.time_off_temp_coverage set covering_person_id = p_canonical_id where covering_person_id = p_duplicate_id;
  get diagnostics n = row_count; counts := counts || jsonb_build_object('time_off_temp_coverage.covering_person_id', n);

  update public.time_off_admins set granted_by = p_canonical_id where granted_by = p_duplicate_id;
  get diagnostics n = row_count; counts := counts || jsonb_build_object('time_off_admins.granted_by', n);

  update public.time_off_requests set person_id = p_canonical_id where person_id = p_duplicate_id;
  get diagnostics n = row_count; counts := counts || jsonb_build_object('time_off_requests.person_id', n);

  update public.time_off_requests set awarded_by = p_canonical_id where awarded_by = p_duplicate_id;
  get diagnostics n = row_count; counts := counts || jsonb_build_object('time_off_requests.awarded_by', n);

  update public.time_off_approval_routing set approver_person_id = p_canonical_id where approver_person_id = p_duplicate_id;
  get diagnostics n = row_count; counts := counts || jsonb_build_object('time_off_approval_routing.approver_person_id', n);

  update public.time_off_approval_steps set approver_person_id = p_canonical_id where approver_person_id = p_duplicate_id;
  get diagnostics n = row_count; counts := counts || jsonb_build_object('time_off_approval_steps.approver_person_id', n);

  update public.time_off_audit_log set actor_id = p_canonical_id where actor_id = p_duplicate_id;
  get diagnostics n = row_count; counts := counts || jsonb_build_object('time_off_audit_log.actor_id', n);

  update public.time_off_exception_dismissals set dismissed_by = p_canonical_id where dismissed_by = p_duplicate_id;
  get diagnostics n = row_count; counts := counts || jsonb_build_object('time_off_exception_dismissals.dismissed_by', n);

  update public.time_off_exception_dismissals set undone_by = p_canonical_id where undone_by = p_duplicate_id;
  get diagnostics n = row_count; counts := counts || jsonb_build_object('time_off_exception_dismissals.undone_by', n);

  update public.time_off_account_status set changed_by = p_canonical_id where changed_by = p_duplicate_id;
  get diagnostics n = row_count; counts := counts || jsonb_build_object('time_off_account_status.changed_by', n);

  update public.weekly_count_day_overrides set updated_by = p_canonical_id where updated_by = p_duplicate_id;
  get diagnostics n = row_count; counts := counts || jsonb_build_object('weekly_count_day_overrides.updated_by', n);

  update public.yearly_targets set updated_by = p_canonical_id where updated_by = p_duplicate_id;
  get diagnostics n = row_count; counts := counts || jsonb_build_object('yearly_targets.updated_by', n);

  -- ══ GUARDED, single-row PK -- move only if the canonical profile has no row of its own yet;
  -- otherwise canonical's existing row wins and the duplicate's is left exactly where it is
  -- (still attached to the now-disabled duplicate profile -- not lost, just not combined) ═════
  update public.time_off_admins set person_id = p_canonical_id
    where person_id = p_duplicate_id
      and not exists (select 1 from public.time_off_admins x where x.person_id = p_canonical_id);
  get diagnostics n = row_count; counts := counts || jsonb_build_object('time_off_admins.person_id', n);

  update public.time_off_request_drafts set person_id = p_canonical_id
    where person_id = p_duplicate_id
      and not exists (select 1 from public.time_off_request_drafts x where x.person_id = p_canonical_id);
  get diagnostics n = row_count; counts := counts || jsonb_build_object('time_off_request_drafts.person_id', n);

  update public.time_off_account_status set person_id = p_canonical_id
    where person_id = p_duplicate_id
      and not exists (select 1 from public.time_off_account_status x where x.person_id = p_canonical_id);
  get diagnostics n = row_count; counts := counts || jsonb_build_object('time_off_account_status.person_id', n);

  -- ══ GUARDED, composite-unique -- move only the rows that would NOT collide with an existing
  -- canonical row on the same composite key; a colliding row is left on the duplicate ═════════
  update public.email_digest_subscriptions d set user_id = p_canonical_id
    where user_id = p_duplicate_id
      and not exists (select 1 from public.email_digest_subscriptions x
                       where x.user_id = p_canonical_id and x.digest_key = d.digest_key);
  get diagnostics n = row_count; counts := counts || jsonb_build_object('email_digest_subscriptions.user_id', n);

  update public.push_subscriptions ps set user_id = p_canonical_id
    where user_id = p_duplicate_id
      and not exists (select 1 from public.push_subscriptions x
                       where x.user_id = p_canonical_id and x.endpoint = ps.endpoint);
  get diagnostics n = row_count; counts := counts || jsonb_build_object('push_subscriptions.user_id', n);

  -- time_off_approval_routing's own check constraint guarantees loc is null on every row where
  -- person_id is set, so the composite key being guarded is really just (person_id, step_order).
  update public.time_off_approval_routing r set person_id = p_canonical_id
    where person_id = p_duplicate_id
      and not exists (select 1 from public.time_off_approval_routing x
                       where x.person_id = p_canonical_id and x.loc is null and x.step_order = r.step_order);
  get diagnostics n = row_count; counts := counts || jsonb_build_object('time_off_approval_routing.person_id', n);

  -- ══ SPECIAL: time_off_balances -- numeric merge, not just a guarded move. Where both profiles
  -- already have a row for the same (bucket, year), FOLD the duplicate's numbers into the
  -- canonical row (summed, not overwritten -- the whole point is not losing either side's
  -- balance) and remove the now-redundant duplicate row. Where only the duplicate has a row,
  -- move it over unchanged. Order matters: merge-and-delete BEFORE the plain move, so the move's
  -- own WHERE clause only ever sees the genuinely non-conflicting rows left behind. ═══════════
  update public.time_off_balances c
    set granted_days    = c.granted_days + d.granted_days,
        carried_in_days = c.carried_in_days + d.carried_in_days,
        used_days       = c.used_days + d.used_days,
        adjusted_days   = c.adjusted_days + d.adjusted_days,
        updated_at      = now()
    from public.time_off_balances d
    where c.person_id = p_canonical_id and d.person_id = p_duplicate_id
      and c.bucket = d.bucket and c.year = d.year;
  get diagnostics n = row_count; counts := counts || jsonb_build_object('time_off_balances.person_id (merged into existing)', n);

  delete from public.time_off_balances dup
    where dup.person_id = p_duplicate_id
      and exists (select 1 from public.time_off_balances c
                  where c.person_id = p_canonical_id and c.bucket = dup.bucket and c.year = dup.year);
  get diagnostics n = row_count; counts := counts || jsonb_build_object('time_off_balances.person_id (removed after merge)', n);

  update public.time_off_balances set person_id = p_canonical_id, updated_at = now()
    where person_id = p_duplicate_id;
  get diagnostics n = row_count; counts := counts || jsonb_build_object('time_off_balances.person_id (moved, no conflict)', n);

  -- ══ Disable the duplicate's login (owner-confirmed) + record the merge ═══════════════════
  update public.profiles
    set merged_into = p_canonical_id, disabled_at = now()
    where id = p_duplicate_id;

  insert into public.profile_merges (duplicate_profile_id, canonical_profile_id, merged_by, reassigned_counts)
  values (p_duplicate_id, p_canonical_id, auth.uid(), counts)
  returning id into merge_row_id;

  return jsonb_build_object('merge_id', merge_row_id, 'reassigned_counts', counts);
end;
$$;

revoke all on function public.merge_profiles(uuid, uuid) from public;
grant execute on function public.merge_profiles(uuid, uuid) to authenticated;

-- ── undo_profile_merge(): re-enable the login only -- see this file's own header for exactly
-- what this can and can't restore ─────────────────────────────────────────────────────────────
create or replace function public.undo_profile_merge(p_merge_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  dup_id uuid;
  caller_role text := public.get_my_role();
begin
  -- Same `is null or` fix as merge_profiles() above, same reason -- see that function's comment.
  if caller_role is null or caller_role not in ('admin', 'owner') then
    raise exception 'not authorized';
  end if;

  select duplicate_profile_id into dup_id from public.profile_merges where id = p_merge_id and undone_at is null;
  if dup_id is null then
    raise exception 'merge % not found, or already undone', p_merge_id;
  end if;

  update public.profiles set merged_into = null, disabled_at = null where id = dup_id;
  update public.profile_merges set undone_by = auth.uid(), undone_at = now() where id = p_merge_id;
end;
$$;

revoke all on function public.undo_profile_merge(uuid) from public;
grant execute on function public.undo_profile_merge(uuid) to authenticated;
