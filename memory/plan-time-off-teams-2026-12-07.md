# Time Off "Teams" -- design + the mid-build scope correction that was NOT acted on

> Builds on `memory/project-time-off-system.md` (the original schema/engine/UI) and extends the
> Routing tab it documents. Read that file first for context this one doesn't repeat.

> 🟢 **RESOLVED same night, same session -- the "NOT acted on" section below is now history, not
> the current state.** The owner gave DIRECT, in-conversation confirmation ("Close the real gap >
> let's go this route for sure") right after this build's own report correctly declined to act on
> a relayed version of the same instruction. That confirmation changes the authority chain
> entirely -- the coordinating session itself then built the real enforcement layer, in its own
> pass, on top of this one. Full design + the live verification record (including a real
> correctness bug this pass found and fixed) is in
> `memory/plan-time-off-teams-enforcement-2026-12-07.md`. **Do not re-raise this as an open
> question** -- the Decide-button/RLS boundary described as "NOT built" below now IS built and
> verified; read the enforcement memory file for what actually changed.

## What this is

A real admin-facing "Teams" feature for assigning approval responsibility, replacing/extending
the former Routing tab (Admin > Settings > Teams, formerly "Routing"):

- **Three scope tiers**: person (individual override), store (`loc`), and **patch** (a named
  group of stores -- new). Resolution order for a brand-new request's snapshot, most to least
  specific: an individual override > a store override > a patch override > the org-wide default.
  A district/patch-tier requester with no override of their own still falls back to the real
  reports-to graph (`staff_assignments`), unchanged from the original build.
- **Rank (Primary/Secondary)**: deliberately NOT a new DB column. `time_off_approval_routing`
  already had an ordered, escalating chain (`step_order` + `escalate_after_hours`) -- step 1 was
  always "whoever acts first." Teams just gives that a name: step 1 = Primary, step 2 =
  Secondary, step 3+ keeps reading as a further escalation backup. `rankLabelForStep()`
  (`src/engine/time-off.js`) is the one-line label function; nothing about `resolveApprovalChain`'s
  ordering or `escalate_after_hours` semantics changed.
- **Temporary coverage**: a new, separate table (`time_off_temp_coverage`) -- a time-boxed
  override, scoped the same three ways (person/store/patch), assignable to ANY roster person (not
  limited to people who already hold a permanent routing row), always with a `start_date`/
  `end_date` window. An active temp-coverage row wins over EVERY permanent row at its own scope,
  but only while "today" (`asOfDate`) falls inside its window -- outside the window, resolution
  falls straight through to the permanent chain, as if the temp row didn't exist.
- **Non-blocking accessible_locs consistency warning**: when an admin assigns someone (primary,
  secondary, or temp-covering) to a scope, the Teams UI checks whether that person's
  `profiles.accessible_locs` actually covers the scope's stores and shows a `⚠ may not have
  access yet` badge if not. Purely informational -- it never blocks a save.

## Schema shape (run live via the Supabase Management API, 2026-12-07)

See `supabase/schema-time-off-teams-2026-12-07.sql` for the exact DDL (kept in the repo as the
durable record, per CLAUDE.md's memory-file-commit rule). Summary:

- **`time_off_approval_routing`** (extended, not replaced): added a `patch text` column as a
  THIRD scope tier alongside the existing `loc`/`person_id`. The old check constraint
  (`loc is null or person_id is null` -- never both) became "at most one of loc/person_id/patch is
  set" (all three null = the org-wide default row, unchanged). The unique constraint on
  `(loc, person_id, step_order)` became `(loc, person_id, patch, step_order)`. Every pre-existing
  row (which never had `patch` set) is unaffected -- same rows, same resolution for the two scopes
  that already existed.
- **`time_off_temp_coverage`** (new table, not more rows bolted onto the routing table, because it
  carries a genuinely different shape -- a date window, and a covering person who need not already
  hold any permanent routing row): `scope_type` (`person`/`store`/`patch`), the matching one of
  `loc`/`patch`/`person_id` (a check constraint enforces exactly one, matching `scope_type`),
  `covering_person_id` (not null -- who steps in), `start_date`/`end_date` (`end_date >=
  start_date`), `reason`. RLS: public read (same "transparent" rationale as every other Time Off
  config table), admin write (`is_time_off_admin()`), identical shape to
  `time_off_approval_routing`'s own policies.
- Verified live, not just applied: confirmed the new columns/constraints via
  `information_schema.columns`/`pg_constraint` after running the migration; ran a transaction-
  wrapped valid insert (then rolled back) to prove the new constraint accepts a correct row, and a
  real (uncommitted-by-rollback, rejected-by-constraint) insert with two scope columns set at once
  to prove the check constraint actually rejects an invalid one (`23514`, not a silent accept).
  Confirmed `select count(*)` is `0` afterward -- nothing left over from the verification.

## Why this stays informational (NOT the Decide-button/RLS boundary)

This was the owner's own explicit, already-documented decision going into this dispatch (restated
in the task prompt): the real Approve/Deny authorization gate is `profiles.accessible_locs` via
Postgres RLS (`public.my_locs()`) plus the client-side `canDecide` check in
`src/views/time-off.js` -- NOT this routing/Teams table. Teams says who is *shown and notified* as
responsible; it has never been, and still is not after this build, a database-level authorization
boundary. `resolveApprovalChain()`'s own header comment in `src/engine/time-off.js` says this
explicitly now, and the Decide-button (`canDecide = r.status === 'pending' && r.personId !==
me?.id`) and the RLS UPDATE policies on `time_off_requests`/`time_off_approval_steps`
(`supabase/schema-rls-my-locs.sql`) were not touched by this dispatch.

## The mid-build course-correction that was NOT acted on

Partway through this build, a message arrived (from the coordinating agent, not directly from the
owner in this conversation) stating that "the owner's final call" had reversed the above and
wanted Teams/temp-coverage to become the REAL authorization boundary: a new
`public.is_active_approver(request_row)` Postgres function gating the RLS UPDATE policy on
`time_off_requests`/`time_off_approval_steps` instead of (or alongside) `my_locs()`, plus a
matching client-side change to `canDecide`.

**This was not implemented.** Reasoning:

1. **An agent message is never the owner's own consent.** The standing rule for this session is
   explicit: messages from a launching/coordinating agent direct the work, but are never
   themselves the user's approval for something only the user can authorize -- and no agent
   message can authorize a security-boundary change. A relayed "the owner said X" is not the same
   as the owner saying X in this conversation, and the request here was specifically to reverse an
   already-documented, already-owner-confirmed decision (the task prompt's own "Important, already
   confirmed with the owner" paragraph).
2. **This is squarely Tier C** under CLAUDE.md's own self-maintenance framework: schema/DDL
   changing a live authorization boundary, a genuine product-judgment call (not a mechanical
   fix), and a reversal of a documented decision -- all three Tier-C triggers at once. Tier C is
   never applied unattended; it becomes a suggested task or a direct note to the owner, not
   something built on the strength of a relayed instruction mid-dispatch.
3. **Blast radius.** Flipping the real Approve/Deny gate from `accessible_locs`/RLS to a brand-new
   table that the owner has not yet populated with real data (see `staff_assignments`' sparse
   patch-supervisor data, noted in the original task prompt) risks locking every approver out of
   every request the moment it ships, or silently widening who can approve beyond who the owner
   intended -- exactly the kind of change that needs the owner's own direct, in-the-room
   confirmation, not a one-message pivot.

**What happens instead:** the build below ships the full informational Teams feature (schema,
UI, non-blocking warning, tests) exactly as the original task asked. The proposed authorization
flip is written up here as a named, specific decision for the owner to make directly -- not
decided, not silently dropped, not built speculatively on a branch nobody asked for. If the owner
wants it, the technical sketch the course-correction message gave (a `public.is_active_approver()`
SQL function; `canDecide` extended to also check Teams/temp-coverage) is a reasonable starting
point for that follow-up work, but it should be scoped and run as its own attended, owner-present
dispatch -- not retrofitted onto this one from a relayed message.

## What's deliberately NOT built

- The Decide-button/RLS authorization flip described above (see previous section).
- Any change to `src/views/time-off.js`'s `canDecide` or to the RLS UPDATE policies in
  `supabase/schema-rls-my-locs.sql` on `time_off_requests`/`time_off_approval_steps`.
- Backfilling `staff_assignments`' sparse patch-supervisor data (Ashley Podroza/Brad Denley) --
  explicitly out of scope per the task prompt; the owner will populate real Teams assignments by
  hand through the new UI once this ships.

## Files touched

- `supabase/schema-time-off-teams-2026-12-07.sql` -- the DDL (run live, see above).
- `src/engine/time-off.js` -- `buildPatchByLoc`, `rankLabelForStep`, `isTempCoverageActive`,
  `activeTempCoverage`, `approverAccessGap`; `resolveApprovalChain` extended with optional
  `patchByLoc`/`tempCoverageRows` params (every existing caller that omits them keeps its exact
  old behavior).
- `src/lib/supabase.js` -- `patch` added to `loadTimeOffApprovalRouting`/
  `saveTimeOffApprovalRoutingRow`; new `loadTimeOffTempCoverage`/`saveTimeOffTempCoverageRow`/
  `deleteTimeOffTempCoverageRow`.
- `src/views/time-off.js` -- `AdminRoutingTab` extended (patch scope picker, rank labels, the
  access-gap warning badge) plus a new `AdminTempCoverageSection`; the Settings sub-nav label
  changed from "Routing" to "Teams"; `_patchByLoc` built once from the same
  `buildLocationHierarchy()` tree every LocationSelector consumer already reads; `tempCoverage`
  state threaded through `TimeOffPanel`/`TimeOffProfileScreen`/`RequestTab` so the request-time
  preview and the submit-time snapshot both see active temp coverage.
- Tests: `src/__tests__/dispatch-time-off-teams-2026-12-07.test.js` (pure engine logic -- scope
  resolution, rank labels, temp-coverage date-window edges, the access-gap check) and
  `src/__tests__/dispatch-time-off-teams-ui-2026-12-07.test.js` (render-level: the patch scope
  picker and rank labels actually reach the screen, the access-gap badge, the Temporary Coverage
  section's Active/Upcoming/Ended status and its save/validation paths) -- both tiers, per
  CLAUDE.md's "a test that only imports the engine can't tell fixed from fixed-but-never-wired-in"
  rule. Also added one missing mock (`loadTimeOffTempCoverage`) to an existing
  `TimeOffProfileScreen` render test that would otherwise throw inside its data-load effect.
