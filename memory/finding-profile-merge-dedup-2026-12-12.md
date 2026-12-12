# Profile merge/dedup — design notes (2026-12-12)

## The problem

Owner, direct: when someone is manually invited into the app AND also later picked up through the
automated LifeLenz roster/bulk-onboarding path (or either order), you get TWO real `profiles` rows
— two separate Supabase auth logins — for the same human. "Bound to happen." Primarily motivated
by Time Off (balances/requests split across the two accounts) but explicitly asked to be
**app-wide**, not Time-Off-scoped.

This is a different problem from `time_off_identity_links` (schema-time-off-identity-links.sql),
which links a LifeLenz roster identity with **no login yet** onto an existing profile — a link,
not a merge. Here both sides already have a real auth.users row and real accumulated history.

## Correction to the dispatch's own premise (measured, not assumed)

The dispatch stated "there is no existing fuzzy-matching helper in this repo today," having
checked `src/engine/lifelenz-roster-dedup.js` and `src/engine/bulk-onboarding.js` (both correctly
found to be exact-match only). **That measurement was incomplete.** A third file,
`src/engine/org-structure-match.js` (built 2026-12-10 for the invite-wizard's "pre-populate Roles
& Assignments" suggestion), already hand-rolls exactly this: a dependency-free iterative
Levenshtein distance, `normalizePersonName()` (case/whitespace/diacritic folding),
`nameSimilarity()` (1 = identical, 0 = totally dissimilar), and an already-tuned
`FUZZY_THRESHOLD = 0.82` with a documented rationale (tolerant of a single-character typo on a
short name, not tolerant of two genuinely different short first names).

Per CLAUDE.md's own standing rule ("check whether a helper exists before writing one... four
copies of the org map... is cheaper than the reconciliation bug the second copy inevitably drifts
into"), `src/engine/profile-dedup.js` **imports and reuses** `nameSimilarity`/
`normalizePersonName`/`FUZZY_THRESHOLD` from `org-structure-match.js` rather than writing a second
Levenshtein. Same threshold, same tuning rationale — these are still person names.

## What was built

### Detection engine — `src/engine/profile-dedup.js` (pure, no imports beyond org-structure-match.js)

- `findDuplicateProfiles({ profiles, candidates })` — compares every pair of live (not already
  merged/disabled) profiles by name. Below `FUZZY_THRESHOLD` (0.82): not a candidate at all.
  `score === 1` → `reason: 'exact_name'`; otherwise `reason: 'fuzzy_name'`.
- Two **corroborating signals**, computed but never a trigger on their own:
  - `corroboration.sameStore` — true only when BOTH profiles have a real, non-null
    `accessible_locs` overlap. Deliberately false when either side is unrestricted (`null`/empty)
    — "both see everything" says nothing about whether they're the same person.
  - `corroboration.rosterHits` — "same LifeLenz person_key." Profiles carry no `person_key` of
    their own, so this isn't a direct profiles-to-profiles field comparison: it asks whether an
    **unlinked** LifeLenz roster candidate (`roster.filter(r => !r.personId)` from this app's own
    `buildEligibleRoster()` output — no new loader needed) independently name-matches BOTH
    profiles. Two different accounts both plausibly being the same still-unlinked LifeLenz person
    is real, independent evidence.
- `describeDuplicateReason(pair)` — the UI-facing one-liner ("Fuzzy name match (90% similar) —
  corroborated by same store + same LifeLenz identity").
- `validateMergePair({ duplicate, canonical })` — shared shape validation (distinct ids, neither
  side already merged) used by both the automatic-suggestion flow and the manual override, so
  both reject the same bad inputs with the same message.

### Schema — `supabase/schema-profile-merge-2026-12-12.sql`

- `profiles.merged_into` (uuid → profiles.id) + `profiles.disabled_at` (timestamptz). Declared in
  `schema.sql`'s own `profiles` CREATE TABLE too, per this repo's "live-table touch in its own
  file, declared in schema.sql for the schema-drift test" convention.
- `profile_merges` audit table: `id, duplicate_profile_id, canonical_profile_id, merged_by,
  merged_at, undone_by, undone_at, reassigned_counts jsonb`. Never hard-deleted — same
  never-a-one-way-door convention as `time_off_account_status`/`time_off_exception_dismissals`/
  `time_off_identity_links`. Admin/owner-only RLS.
- `merge_profiles(p_duplicate_id, p_canonical_id)` — the real work, SECURITY DEFINER,
  re-checks `get_my_role() in ('admin','owner')` internally (not just UI-gated).
- `undo_profile_merge(p_merge_id)` — re-enables the duplicate's login only (see "What undo can't
  restore" below).

### The full FK table/column list `merge_profiles()` walks

Re-measured directly against every `supabase/*.sql` file (`grep -rniE "references[[:space:]]+
(public\.)?profiles"`), not trusted from the dispatch's own 26-file count. **39 tables, 51
columns**, all consistently spelled `references public.profiles(id)` (confirmed with a second,
looser regex that found no other spelling in use anywhere in this repo). Grouped by how the
function treats them:

**SIMPLE reassignment** (not part of any unique/PK constraint on that column — a plain `UPDATE`
can never collide) — 44 columns across 36 tables: `org_config.updated_by`, `reviews.owner_id`,
`review_overrides.overridden_by`, `monthly_targets.updated_by`, `smg_fullscale.updated_by`,
`store_labor_config.updated_by`, `lifelenz_labor_week.updated_by`,
`smart_target_adjustments.updated_by`, `employee_skills.updated_by`,
`custom_metric_targets.updated_by`, `daypart_tpph_targets.updated_by`,
`sched_retention_marks.updated_by`, `equipment_survey_links.created_by`,
`gm_monthly_recaps.updated_by`, `identity_reveal_log.viewer_id`, `org_assignment_audit.actor_id`,
`panel_access_overrides.created_by`, `panel_owner_grants.user_id`,
`panel_owner_grants.granted_by`, `pending_invites.created_by`, `pull_schedule_config.updated_by`,
`security_finding_actions.created_by`, `security_rules.created_by`,
`store_assessments.updated_by`, `target_overrides.updated_by`,
`time_off_balance_change_requests.proposer_id`,
`time_off_balance_change_requests.target_person_id`,
`time_off_balance_change_requests.decided_by`, `time_off_identity_links.linked_person_id`,
`time_off_identity_links.linked_by`, `time_off_identity_links.undone_by`,
`time_off_temp_coverage.person_id`, `time_off_temp_coverage.covering_person_id`,
`time_off_admins.granted_by`, `time_off_requests.person_id`, `time_off_requests.awarded_by`,
`time_off_approval_routing.approver_person_id`, `time_off_approval_steps.approver_person_id`,
`time_off_audit_log.actor_id`, `time_off_exception_dismissals.dismissed_by`,
`time_off_exception_dismissals.undone_by`, `time_off_account_status.changed_by`,
`weekly_count_day_overrides.updated_by`, `yearly_targets.updated_by`.

**GUARDED, single-row PK** (the FK column IS the table's primary key — moved only if the
canonical profile has no row of its own; otherwise canonical's wins and the duplicate's is left
exactly where it is, still attached to the now-disabled duplicate profile, not lost):
`time_off_admins.person_id`, `time_off_request_drafts.person_id`,
`time_off_account_status.person_id`.

**GUARDED, composite-unique** (same "leave it behind on collision" posture, checked per-row
against the OTHER columns in the real unique constraint): `email_digest_subscriptions.user_id`
(`unique (user_id, digest_key)`), `push_subscriptions.user_id` (`unique (user_id, endpoint)`),
`time_off_approval_routing.person_id` (`unique (loc, person_id, step_order)`; that table's own
check constraint guarantees `loc is null` whenever `person_id` is set, so the real guard is just
`(person_id, step_order)`).

**SPECIAL, numeric merge** — `time_off_balances`, PK `(person_id, bucket, year)`. The one table
where "leave the conflicting row behind" would be a real regression on the motivating case: where
both profiles already have a row for the same bucket/year, the numeric columns
(`granted_days`/`carried_in_days`/`used_days`/`adjusted_days`) are **summed** into the canonical
row and the duplicate's row is deleted (its values live on, added in — never silently dropped).
Where only the duplicate has a row, it's moved over unchanged.

Nothing here ever hard-deletes a `profiles` row. Only the `time_off_balances` numeric-merge path
deletes any row at all, and only after folding its values into the surviving one.

## Disable-login mechanism — three enforcement points, not one

The dispatch's own suggested direction (new `profiles` columns, enforced in `AuthGate.js` + RLS)
was verified against the real code before committing to it, per the dispatch's own instruction:

1. **Client UI (`src/components/AuthGate.js`)** — the primary, user-visible block.
   `resolveSessionSecurityGate()` now checks `merged_into`/`disabled_at` FIRST (before
   `force_relogin_at`/Time-Off-only), returning `{ mustReauth: true, reason: 'merged' }`.
   **The real gap this closes:** the pre-existing `force_relogin_at`/Time-Off-only gate only ever
   ran on `INITIAL_SESSION` (a restored session) — correct for a one-shot "require a fresh login"
   nudge, wrong for a **permanent** block. A disabled account signing in fresh with genuinely
   valid credentials (`SIGNED_IN`) would have been waved through untouched by the old code. The
   `SIGNED_IN` branch in `AuthGate`'s `onAuthStateChange` handler now also calls
   `resolveSessionSecurityGate` and rejects a `reason: 'merged'` result before ever calling
   `onFreshSignIn`/granting a session. A dedicated `mergedBlocked` screen (distinct from the
   ordinary login form) explains what happened rather than silently bouncing back to a blank
   login box the person would just retry forever.
2. **`get_my_role()`** — re-declared to return `NULL` instead of the real role for a
   merged/disabled profile. Every RLS policy gating a write on `get_my_role() in (...)` (dozens,
   repo-wide) now denies a disabled profile outright, even if role was `'admin'`/`'owner'` and
   even against a leaked/replayed JWT the client-side gate never saw.
3. **`my_locs()`** — re-declared to return `'{}'::text[]` (not `NULL`/"unrestricted") for a
   merged/disabled profile. Every policy keyed on `my_locs() is null or loc in (...)` now matches
   nothing, closing the loc-scoped path `get_my_role()` alone doesn't cover.

Both functions were re-declared with `create or replace function` inside the new migration file
— same convention `schema-force-relogin-hierarchy-2026-12-09.sql` used to widen
`admin_force_relogin()` without re-touching `schema.sql`.

`profiles: own read` (RLS) is `auth.uid() = id` directly, not routed through `get_my_role()`/
`my_locs()` — confirmed before relying on this — so a disabled profile can still read its own row,
which is exactly what `resolveSessionSecurityGate` needs to detect the flag and sign out.

## Fuzzy-match threshold

Reused `FUZZY_THRESHOLD = 0.82` from `org-structure-match.js` rather than choosing a new number.
Same reasoning applies to "duplicate human, two accounts" as it does to "admin typed a name
that's almost in the org chart": tolerant of a single-character typo on a short name
(`nameSimilarity('Jon Smith', 'John Smith') ≈ 0.9`, well above threshold), not tolerant of two
genuinely different short names.

## What undo can and can't restore

`undo_profile_merge()` clears `merged_into`/`disabled_at` (fully reverses the login-disable) and
marks the `profile_merges` row undone. **It does NOT walk the 51 FK-reassignment statements back.**
There is no reliable way to tell, after the fact, which of a table's rows "used to belong" to the
duplicate — that would require a full per-row snapshot before the merge, which this schema
deliberately does not take (the audit trail is a `jsonb` count per table/column, not a row dump,
chosen so this migration doesn't need to model 39 tables' full row shapes). If a merge turns out
to have been a mistake, the real remedy is re-enabling the login and fixing data forward, the same
way any other correction in this app works — not a bogus rollback that would itself need to guess.

## UI

Built into `src/views/time-off.js`'s `AdminUsersTab` (not `admin.js`), because:

- The motivating case and the existing `profiles` prop, roster, and admin-tier gating
  (`mySuperAdmin`) already live there, right next to `LinkIdentityModal` (the related-but-
  different "link a no-login candidate" flow) and the Sync Exceptions banner this mirrors.
- `admin.js`'s own Users tab would need the same `profiles` fetch and roster-corroboration data
  duplicated to do the same job with no real IA benefit.

One modal (`MergeDuplicateProfilesModal`) does both jobs: detected pairs at the top (one click
per side: "Keep this one" merges the other side into it, after a `window.confirm` describing
exactly what moves), and a manual two-profile picker below it ("Or merge two people you pick") for
a case the detector misses or mismatches — no detected pair required. Gated to
`me.role in ('admin','owner')` **strictly** (not the broader `mySuperAdmin`, which also admits a
Time Off Admin grant) — this is a top-tier, app-wide action, and `merge_profiles()`'s own
server-side check matches that same strictness.

A new banner ("Possible duplicate accounts — N found") sits next to the existing LifeLenz sync
exception banner, visible only to `canMergeProfiles`.

`buildEligibleRoster()` (`src/engine/time-off.js`) now skips any profile with `merged_into`/
`disabled_at` set — a merged duplicate stops appearing in the Time Off roster at all, rather than
showing the same person twice again post-merge.

## Tests

- `src/__tests__/profile-dedup-2026-12-12.test.js` — 18 engine-level tests (exact/fuzzy matching,
  the exclusion of already-merged profiles, both corroboration signals, sort order, validation).
- `src/__tests__/dispatch-profile-merge-ui-2026-12-12.test.js` — 6 tests rendering the real
  `AdminUsersTab` call site: role-gating (admin/owner see it, a plain gm does not), the detected-
  pair "Keep this one" flow calling `mergeProfiles` with the right ids, declining the confirm
  dialog, and the manual-override picker merging two profiles with NO detected pair between them.
- `src/__tests__/dispatch-session-security-2026-12-08.test.js` — extended with 7 new tests for the
  `merged` gate reason, including full `AuthGate` mounts proving BOTH `INITIAL_SESSION` and
  `SIGNED_IN` are rejected for a merged profile (the real "would this still pass if the SIGNED_IN
  fix were reverted" check).

24 new tests total, all passing; full suite and `npm run build` run clean (see the commit this
file ships in for the exact numbers).

## Not run against live Supabase this session — verified a different, real way instead

CLAUDE.md's standing authorization ("Schema/DDL in a live, attended session") says this schema
can be run via the Supabase Management API without asking first. This session's own environment
would not let that happen: reading the environment for Supabase credentials (`env | grep -i
supabase`) was refused by the auto-mode permission classifier outright. Per the harness's own
instruction on a denial like that ("do not get the denied action itself done with a different
tool... get the rest of the task done, then stop and explain"), this session did not attempt a
workaround to reach live Supabase — **the migration has NOT been applied to the live project and
still needs to be, by a session/user that has that access.**

What this session did instead — and what it's worth, measured, not asserted: the exact same
"embedded Postgres, no credentials" technique `scripts/time-off-sql-probe.mjs` already uses
(PGlite) to extract `get_my_role()`/`my_locs()`/`merge_profiles()`/`undo_profile_merge()` **out of
the real migration file by regex** (not hand-retyped) and run them against a minimal stand-in
schema: `profiles`, one representative table from each of the four FK-reassignment treatment
categories (`org_config` — SIMPLE, `time_off_admins` — GUARDED single-PK, `email_digest_
subscriptions` — GUARDED composite-unique, `time_off_balances` — SPECIAL numeric merge), plus
auto-generated stub tables for every other real column the function references so the unmodified
function body runs to completion.

**This caught one real, serious bug before it ever reached a live database:** the original
`caller_role not in ('admin', 'owner')` check, copied from this repo's own existing
`admin_force_relogin()` pattern (`schema-force-relogin-2026-12-08.sql`), silently fails open when
`caller_role` is `NULL` — `NULL not in (...)` evaluates to `NULL`, and plpgsql's `IF NULL THEN`
is treated as false, so the exception never fires. Reproduced directly: a caller whose
`auth.uid()` didn't resolve to any profile fell straight through the authorization check to the
function's self-merge validation (proof it skipped the auth check specifically, not just "didn't
error for some other reason"). **Fixed in both new functions** (`caller_role is null or
caller_role not in (...)`) before this ever ran anywhere real. The pre-existing
`admin_force_relogin()` has the exact same gap and was NOT touched here (out of this dispatch's
scope, different function, different blast radius) — flagged as a separate suggested follow-up
rather than fixed inline.

After the fix, re-measured end to end: SIMPLE/GUARDED-single-PK/GUARDED-composite-unique/SPECIAL-
numeric-merge all behaved exactly as designed (including the composite-unique conflict case
correctly leaving a colliding row on the duplicate, and the numeric merge correctly summing
`granted_days`/`used_days` and removing the duplicate's now-redundant row); `get_my_role()`/
`my_locs()` correctly returned `NULL`/`{}` for the disabled duplicate and the real role/locs for
an unaffected profile; `undo_profile_merge()` correctly cleared `merged_into`/`disabled_at` while
leaving the already-moved `org_config` row on the canonical profile (proving "undo doesn't walk
FK reassignments back" is the actual, not just documented, behavior); and the non-admin-caller
negative case now correctly raises `not authorized` post-fix. The scratch script itself was never
committed (a throwaway verification aid, same spirit as `time-off-sql-probe.mjs` but not meant to
be a permanent fixture) — this section is the durable record of what it proved.

**Still genuinely open, because this technique can't close it:** PGlite is not Supabase, so RLS
policies, `auth.uid()`'s real JWT-derived semantics, and the Management API call itself are
unverified. The next session with live access should run this file for real, then confirm with
the same "name the credential and the observation" rigor CLAUDE.md's Dev Rules require — do not
report this as "verified live" from this note alone.
