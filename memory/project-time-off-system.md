# Time Off (Vacation + PTO) system

> Referenced by `supabase/schema-time-off.sql`'s own header comment since the schema was first
> drafted (2026-12-05) -- this file did not actually exist until 2026-12-06, when the real build
> landed. If a future session finds this reference dangling again, that is exactly the "commit
> every memory file in the same commit as the work that cites it" trap CLAUDE.md's Dev Rules
> section warns about -- this file is being created specifically to close that gap, not just to
> document the feature.

## Status (2026-12-06)

- **Schema: LIVE in production Supabase** (owner go-ahead given 2026-12-05/06). 11 tables, RLS on
  all of them, 5 functions, 3 triggers, `profiles.phone`/`phone_source`/`phone_verified_at`.
- **Real application code: LIVE** -- `src/engine/time-off.js` (pure logic), ~40 new loader/
  mutation functions in `src/lib/supabase.js`, `src/views/time-off.js` (the panel), registered in
  `panel-registry.js` as `kind:'test-kitchen'`, `section:'people'`, `route:true`.
- Mockup (Artifact, built earlier in the same overall effort) is now superseded by the real build
  -- kept only as the original visual reference, not the thing to extend going forward.

## Design decisions (owner, 2026-12-05 -- all still the source of truth)

- **Front-loaded annual grants**, not accrual-per-period. Two separate buckets: vacation and PTO.
  A third bucket, `unpaid`, exists only for the admin-award exception path (never self-service,
  never balance-backed).
- **Carryover is configurable**: `use_it_or_lose_it` / `capped_carryover` (with a cap) /
  `unlimited_carryover`. New-hire proration is also configurable (`full_grant_day_one` /
  `prorated_by_month` / `prorated_by_day`), with `adjusted_days` on `time_off_balances` as a
  deliberate manual-override escape hatch on top of whichever formula runs -- "allow a simple
  override or input to establish awarded time off values."
- **The balance is the balance.** No approval can push a balance below zero -- enforced by a DB
  trigger (`enforce_time_off_balance()`), not left to the app to remember on every approval path.
  The ONE exception is an admin-awarded request (`awarded_by is not null`), which bypasses the
  floor entirely and can be marked paid or unpaid.
- **N-level approval chain**, snapshotted from `time_off_approval_routing` onto
  `time_off_approval_steps` AT SUBMIT TIME, so a later routing edit never rewrites a request
  already in flight. Resolution order: an individual (`person_id`) override > a store (`loc`)
  override > the org-wide default (both null). A district/patch-tier person (AS/OM/DO) with no
  explicit override resolves through the real reports-to graph (`staff_assignments` /
  `assignment-graph.js`), not a second org map -- flagged in the schema's own header as depending
  on `omGroups` actually being populated, which it isn't yet (a pre-existing gap, not something
  this build introduced or can close alone).
- **Blackout dates** are store-scoped or org-wide (`loc` null), each carrying a `requires_level`
  -- the minimum role seniority allowed to override that window. Transparent by design (public
  read), same as approval routing.
- **Time Off Admin is its own authority tier**, separate from the main RBAC ladder: "Only Time
  Off Admin should be allowed to make those decisions [policy/routing/blackout edits]... I want my
  primary role to simply remain able to access everything." `is_time_off_admin()` mirrors the
  existing level-1 (admin/owner) bypass server-side rather than re-deriving a second "who's the
  boss" rule; everyone else needs an explicit `time_off_admins` grant from an existing admin or a
  `super_admin`.
- **Privacy, not just UI cosmetics**: the requester never sees who else is off on their dates,
  only a count ("2 teammates already off these dates"). This is enforced by
  `time_off_overlap_count()`, a `SECURITY DEFINER` SQL function that returns an `int`, never rows
  -- a UI label alone would not have been sufficient, since the requester's own `accessible_locs`
  almost certainly already covers their own store (that's what the team calendar feature needs),
  so a raw `select` against `time_off_requests` would already return other people's names to
  them. The approver's path is unchanged -- full rows, names included, by design.
- **Eligible-candidate sourcing is a two-source union, done in the app layer, not SQL**: LifeLenz
  (`lifelenz_employee_roster`/`lifelenz_employee_contact`) union `staff_assignments` (the app's
  own org-assignment system of record), each person tagged with a provenance ("lifelenz" /
  "staff_assignment" / "both") shown as an info-hover in Users & Balances. Deliberately NOT a SQL
  view -- `staff_assignments`' "current holder" resolution (latest `start_date` wins, a recursive
  reports-to graph for AS/OM/DO) already exists in `src/engine/assignment-graph.js`; re-deriving
  it in SQL would be exactly the "two files that can disagree" trap CLAUDE.md's Dev Rules warn
  about. **Real constraint found while building this (2026-12-06), not anticipated when the
  schema was drafted**: `lifelenz_employee_roster`'s RLS is wage-data-gated to Owner/Admin/DO only
  (same tier as the pay-rate table it sits next to) -- a GM-tier Time Off Admin querying it gets
  ZERO rows back, not a subset. `lifelenz_employee_contact` (email/phone) has no such gate and is
  loc-scoped like everything else. So for any caller who isn't admin/owner/DO, the LifeLenz half
  of the union legitimately contributes nothing beyond contact info -- `profiles`/
  `staff_assignments` are the reliable source of name/role for everyone else. This is documented
  behavior, not a bug to "fix" by loosening that table's RLS.
- **✅ RESOLVED 2026-12-06 -- `lifelenz_employee_contact`'s migration itself had never been run,
  despite merging weeks earlier with the rest of the Time Off schema (#2177).** Found this from
  the owner's own screenshot of a persistent-across-reloads "DATA INCOMPLETE:
  lifelenz_employee_contact" banner -- reproduced directly (PostgREST `42P01`/`PGRST205`, "relation
  does not exist"), not assumed. The whole time, both reads (the Users & Balances contact-prefill
  loader) and writes (the daily LifeLenz pull's `upsertEmployeeContact`) had been silently failing
  against a table that was never actually created. Run live via the Management API, same
  verification pattern as every other migration here: `rowsecurity: true`, exactly the 2 expected
  policies, all 6 columns present, PostgREST confirmed able to see the table post-run. Row count
  0 at that moment is expected -- the next daily pull populates it.
- **✅ FIXED 2026-12-06 -- real, currently-live RLS infinite recursion on `time_off_admins`,
  found by actually running the app end-to-end, not by code review.** Owner directive that
  night: "test it end to end... poke holes in it... find opportunities or issues and correct
  and retest as you go." Added `e2e/time-off.spec.js` (Playwright, drives the real dev server)
  as part of that push, and its console output showed every plain, unauthenticated SELECT
  against `time_off_admins` throwing `infinite recursion detected in policy for relation
  "time_off_admins"` (Postgres `42P17`) -- meaning every Time Off Admin permission check in
  the whole app had been silently broken since the schema shipped. Root cause:
  `schema-time-off.sql`'s `"time_off_admins: super admin writes"` policy is `for all` (so it
  gates SELECT too) and its USING/WITH CHECK clause queries `time_off_admins` itself. The
  inner SELECT must itself pass `time_off_admins`' own RLS -- including this same policy --
  forcing it to re-evaluate forever; the sibling "public read" policy (`using(true)`) being
  trivially permissive does NOT save it, since Postgres evaluates every applicable policy's
  qual to OR together, and it's that per-policy evaluation that recurses, not the final
  boolean. Fix (`schema-fix-time-off-admins-rls-recursion-2026-12-06.sql`): two
  `SECURITY DEFINER` functions (`is_time_off_admin`, `is_time_off_super_admin`) whose internal
  queries against `time_off_admins` bypass RLS, breaking the loop -- the standard, documented
  fix for a policy that references its own table. `is_time_off_admin()` had the identical
  latent bug (a plain, non-definer self-select) and was fixed in the same migration even
  though no caller had yet been observed hitting recursion through it. Reproduced BOTH ways,
  not assumed: direct `curl` against the real anon-key REST path, before (`42P17`, HTTP 500)
  and after (clean, HTTP 200) running the fix live via the Management API; then re-ran the new
  e2e test and confirmed the console error is gone. This is exactly the class of bug unit
  tests can't catch (they never go through a real RLS-enforced connection) -- the "test it
  end to end" directive is what found it.
- **Sync Exceptions guardrails** (owner decision, 2026-12-05): "I want to make sure if someone is
  marked inactive by mistake it is easily recoverable by admin and all other actions logged
  appropriately" -- applied to BOTH exception directions (new/possibly-eligible AND flagged-
  inactive), not just one. Nothing is a one-way door: deactivating someone flips a status field
  that flips back exactly as easily (`time_off_account_status`, never deleted, only
  reactivated-in-place); dismissing a new-candidate suggestion just hides it until undone
  (`time_off_exception_dismissals`, same never-deleted convention). Logging is structural, not a
  convention the app has to remember: a DB trigger on each table writes to `time_off_audit_log`
  automatically. The one action neither trigger covers -- "Mark as transfer" (no status change at
  all, by design) -- gets an explicit app-side `writeTimeOffAuditLog()` call instead; found and
  fixed while building the real UI (2026-12-06), not caught when the schema was drafted.

## Two real bugs found while wiring the schema to real code (2026-12-06), both fixed live

1. **RLS policies used the wrong array-membership syntax.** `ltrim(loc,'0') = any((select
   public.my_locs()))` fails with `ERROR 42883: operator does not exist: text = text[]` --
   Postgres treats `= ANY (subquery)` as subquery-ROW semantics, not array semantics, even when
   the subquery returns a single `text[]` value. `schema-rls-phase2-loc.sql` (the file that built
   `my_locs()` in the first place) already documents this exact trap and its fix: `in (select
   unnest((select public.my_locs())))`. The draft schema's own header comment claimed to follow
   "this repo's own proven pattern" but didn't actually use it -- fixed across all 7 occurrences.
   First run failed and rolled back cleanly (confirmed zero `time_off_*` tables existed before
   the fix), so there was no partial-apply cleanup needed.
2. **`time_off_requests` had no INSERT policy an admin could use to award time off to someone
   else.** The only INSERT policy was `with check (person_id = auth.uid())` -- self-insert only.
   The owner's own "leave the ability to award provisional or additional time off to admin"
   requirement needs an admin inserting a row with `person_id` = the AWARDEE, not themselves.
   Added an additive `"time_off_requests: admin insert"` policy (`with check
   (public.is_time_off_admin())`) -- both policies are PERMISSIVE, so either satisfies the INSERT
   check; nothing about the existing self-insert path changed.

## Known gap, deliberately not fixed in this pass (flagged, not silent)

**None of the 11 `time_off_*` tables carry `tenant_id`**, unlike every other tenant-scoped table
in this schema (CLAUDE.md standing rule: "tenant_id + tenant-scoped RLS from day one"; see
`schema-multitenant-phase1.sql`'s retrofit of every pre-existing table). Found while writing the
loaders, not before. Deliberately NOT retrofitted in this pass: the real combined tenant+loc RLS
pattern on a mature table (`qsr_fob`) turned out to stack THREE separate policy sets per command
(a permissive `public read`/`write` pair, a loc-scope `ALL` policy, and RESTRICTIVE
`tenant_select`/`tenant_insert`/`tenant_update`/`tenant_delete` policies keyed off
`current_tenant_id()`) -- materially more involved than "add a column," and getting the
RESTRICTIVE-vs-PERMISSIVE semantics wrong in a security-sensitive area is a worse outcome than
leaving a single-tenant-only gap for now. Functionally identical either way today (there is
exactly one tenant in production), and multi-tenant deployment is an explicit FUTURE roadmap item
(CLAUDE.md's P4), not a current requirement. **Close this before onboarding a second real
tenant** -- not before then.

## Blackout Dates admin editor shipped (2026-12-06, same session as the Routing editor)

Same gap shape Approval Routing had: `saveTimeOffBlackoutDate`/`deleteTimeOffBlackoutDate`
already existed in `src/lib/supabase.js`, but the Policies tab only ever displayed existing rows
as plain text. Now a real add/remove editor (org-wide or a specific store, start/end dates, an
optional reason, and a "who can override this window" picker built from
`src/engine/permissions.js`'s `DEFAULT_ROLES` -- deduped by level, since several role ids share a
level and `requires_level` gates by level, not by a specific role id).

## Approval Routing admin UI shipped (2026-12-06, same day as the real build)

`Admin > Routing` is now a real editor, not a read-only list -- add/remove an org-wide default,
a store override, or an individual-person override, each with a step order and an optional
escalation hour count. A banner flags plainly when NO org-wide default exists yet (the one
configuration gap that leaves every store/person without their own override submitting with no
resolvable approver at all) rather than letting an admin discover that by submitting a test
request. This was the single most load-bearing gap in the 2026-12-06 build -- the whole
approval-chain feature (`resolveApprovalChain`, `time_off_approval_steps`) was unusable without
a way to actually populate `time_off_approval_routing`.

**`nextOverseerOf()` is now wired in (2026-12-06, same day).** `resolveApprovalChain()` gained
an optional `personKey`/`staffAssignments`/`asOfDate` branch: for a requester with no single
store (`loc` falsy -- an AS/OM/DO submitting their OWN time off) and no explicit `person_id`
override, it now resolves through the reports-to graph (`nextOverseerOf`) before falling back to
the org-wide default, exactly matching schema-time-off.sql's documented design. A graph-resolved
step carries `approverPersonKey` (a geid/name) instead of `approverPersonId` -- the engine stays
pure and makes no DB-shape assumption -- so `RequestTab`'s submit flow resolves that key to a
real profile id through the already-loaded eligible roster before snapshotting
`time_off_approval_steps`; an overseer with no Meridian login yet resolves to a null
`approverPersonId` (still a real, named step, just without a specific person wired up). Existing
person/loc/org-default behavior is unchanged for any caller that doesn't pass the new params.
Still low real-world impact today since `omGroups` is seeded empty (the graph has nothing to
resolve against yet) -- but the plumbing is correct and tested (5 new cases in
`time-off-engine.test.js`), so it activates automatically the day that data exists, no further
code change needed.

## What the real build covers (2026-12-06)

- `src/engine/time-off.js`: `buildEligibleRoster`, `resolveApprovalChain`, `nextOverseerOf`,
  `availableDays`, `blackoutConflicts`, `daysRequested`. Pure logic, no Supabase calls -- tested
  in `src/__tests__/time-off-engine.test.js` (28 tests).
- `src/lib/supabase.js`: full I/O layer -- every table has a loader, every write path logs to
  `time_off_audit_log` (either via its own DB trigger, for the two tables that have one, or an
  explicit `writeTimeOffAuditLog()` call otherwise).
- `src/views/time-off.js`: My Time Off (balances, request form with overlap-count + blackout
  warnings, draft autosave/resume, my request list with cancel), Approvals (pending decisions
  scoped to who the caller oversees, full names, approve/deny), Admin (Users & Balances with
  provenance badges and inline balance editing, Sync Exceptions with the reversibility
  guardrails above -- detection itself moved to `detectSyncExceptions()` on 2026-12-06, see the
  dedicated section below, Policies with org defaults + read-only routing/blackout/admin lists).

## Deferred to a documented follow-up (not silently dropped)

- ✅ **Escalation timers -- SHIPPED 2026-12-06 (v5.925), do not re-build.**
  `scripts/time-off-escalate.mjs`, run hourly at :17 by `.github/workflows/time-off-escalate.yml`
  ("Time Off Escalation Timers" -- watched by `sync-failure-watch.yml`, catalogued in
  `src/engine/pull-catalog.js` as `selfGated`, pause-only). Same shape as `sage-run.mjs`:
  service-role client (`VITE_SUPABASE_URL` + `SUPABASE_SERVICE_ROLE_KEY`, via
  `scripts/lib/safe-supabase-client.mjs`), no new secrets. All decision logic is the pure
  `planEscalations()` / `stepActiveSince()` in `src/engine/time-off.js` (16 tests in
  `time-off-engine.test.js`); the script only does I/O. How it works:
  - **Only the ACTIVE step's clock runs** (`step_order = time_off_requests.current_step`). A
    step's clock starts when it became active: the request's `created_at` for the first step, else
    the previous step's `escalated_at` (or `decided_at`). So each new approver gets a full fresh
    window, and a long job outage escalates at most ONE step per request per run, never a cascade.
  - On escalate: step -> `decision='escalated'`, `escalated_at=now` (guarded `decision='pending'`);
    audit row `action:'request.escalate'`, `target_type:'time_off_requests'`, `actor_id:null`
    (system), `device_info:'github-actions:time-off-escalate'`; then `current_step` advances to
    the next EXISTING step_order (gaps tolerated), guarded on the old `current_step`. **This job is
    the first and only writer of `current_step` in the app.**
  - Idempotent: an escalated step is never re-planned; both writes are compare-and-swap. If a run
    dies between the step write and the `current_step` write, the next run sees an already-
    escalated active step and does an advance-only repair (no second audit row).
  - **Exhausted chain** (last step's window elapsed, nothing after it): deliberately NOT marked
    `escalated` -- the schema defines that as "moved on to the next step" -- logged as
    `exhausted` in the job output, no write.
  - `workflow_dispatch` takes `dry_run=1` (plan + print, no writes) -- the sensible first run.
  - **Real limitation: never run against production.** No live Supabase run happened in the
    session that built it (by instruction), so the step-walking is unit-tested but has not yet
    touched a real `time_off_approval_steps` row -- in particular the PostgREST embedded select
    (`time_off_requests` -> `time_off_approval_steps(...)` via the `request_id` FK) is unexercised.
    First real run should be a manual `dry_run=1` dispatch.
  - **Known interaction, not a bug in this job:** the Approvals tab still decides at the REQUEST
    level (`decideTimeOffRequest`) and never reads `current_step` or per-step decisions, so an
    escalation is visible in the audit log and on the step rows, but the Approvals queue doesn't
    yet route by `current_step` / `approver_person_id`. Wiring the queue to the active step is the
    natural follow-up.
- **A separate mobile layout.** The one panel is responsive instead of the mockup's separate
  `Request-Mobile.dc.html` page.
- ~~Sync Exceptions detection reads a single snapshot field~~ -- **CLOSED 2026-12-06 (v5.925)**,
  see "Sync Exceptions: real day-over-day detection" below. ✅ **The migration itself is now also
  LIVE (same day, owner go-ahead)** -- do not re-raise this as pending.

## Sync Exceptions: real day-over-day detection (2026-12-06, v5.925)

✅ **`supabase/schema-lifelenz-roster-status-changes.sql` is LIVE -- run against production
2026-12-06, owner go-ahead, confirmed via the Management API** (`pg_tables.rowsecurity: true`,
exactly the 3 expected policies in `pg_policy`, all 11 columns in `information_schema.columns`,
a deliberately wrong column name returning a real `42703` rather than a silent empty result --
the same three-way calibration this file's own standing rule requires). Row count was 0 at the
moment it was measured -- that is expected, not a failure: the daily LifeLenz pull populates it
going forward, so re-measure before citing a row count later. Do not re-raise this as a pending
owner decision. Before it ran, everything below describes how the code degraded safely with the
table absent -- that fallback path is unchanged and still real, it just isn't the live path now.

**What was measured live before designing anything** (service-role read, 2026-12-06,
`lifelenz_employee_roster`, `content-range: 0-0/1924`):
- **Real `status` values are `Active` (1415) / `Terminated` (507) / `LOA` (2).** The old view
  compared against a lowercase `'inactive'`, which never appears. So "Flagged inactive" could
  **never** fire, and "New or possibly eligible" let terminated people through (`'Terminated' !==
  'inactive'`). This was a real live bug, not just a missing feature.
- **`updated_at` cannot distinguish "just flipped" from "always been that way".** The roster pull
  only requests people with a shift in the last 60 days (`getRecentShiftIdentities`), so a
  terminated person keeps getting re-reported, and their `updated_at` keeps refreshing, for up to
  ~60 days. 170 of the 12-05 run's 866 refreshed rows were already non-Active. That ruled out the
  "just use `updated_at` recency" option and made a change log necessary.
- **The table is not manager-tier only.** 978 of the 1415 Active rows are job code `00650` (Crew
  Person). The old "New or possibly eligible" list therefore offered roughly every active
  employee, mostly crew, as a Time Off invite candidate.
- **1924 rows vs PostgREST's 1000-row cap.** Both the pull's prior-state read
  (`detectAndRecordLifelenzRosterChanges`, unscoped `select`) and the app's
  `loadLifelenzEmployeeRoster`/`loadLifelenzEmployeeContact` were silently truncated to 1000
  rows. For the pull, that means pay-rate changes for roughly half the people were never compared
  against a prior rate. Fixed in the same pass: the pull's read is now `.in('loc', locs)` (one
  store per batch, max 123 rows per store measured), and the loaders use `fetchAll`.

**What was built:**
- `src/engine/lifelenz-roster-status.js` (zero imports, shared by the Node pull and the browser):
  `normalizeLifelenzStatus` (active / inactive / leave / unknown -- unknown is never treated as
  inactive) and `computeRosterStatusChanges(rows, priorRows, today)`. That function is the status
  twin of `computePayRateChanges`: `status_change` when a real prior status differs;
  `first_seen` for a person_key the store never held. Two exceptions: a person_key that merely
  churned (synthetic `name:` key ↔ real id, matched by normalized name at the same loc) is not
  "new", and a store's very first pull is a baseline, not a flood of events.
- `scripts/lifelenz-pull.mjs`'s `detectAndRecordLifelenzRosterChanges`: ONE loc-scoped prior read
  now feeds both diffs (pay rate → `employee_pay_rate_changes`, unchanged logic; status →
  `lifelenz_roster_status_changes`), still strictly before `upsertEmployeeRoster`. If the status
  insert fails (the table doesn't exist yet), it warns once per run and nothing else is affected.
- `src/lib/supabase.js`'s `loadLifelenzRosterStatusChanges()` returns **`null`** (not `[]`) when
  the table is unreachable or a page failed. That is what lets the engine tell "no history
  exists" apart from "history exists and nobody changed".
- `src/engine/time-off.js`'s `detectSyncExceptions({ roster, statusChanges, accountStatus,
  dismissals })` returns `{ mode, newOrEligible, flaggedInactive, baselineCount }`.
  `buildEligibleRoster` rows now also carry `lifelenzPersonKey` (the matched roster row's own key,
  which differs from `personKey` for a profile matched by name) and `jobTitleCode`. Rules:
  - **Flagged inactive:** has an account, effective status is inactive, and the person is not
    already deactivated. Effective status = the roster snapshot when readable, else the latest
    change-log event. This matters: the change log's RLS audience is **Time Off Admins +
    admin/owner/do, loc-scoped** (it carries no wage data). The wage-gated roster returns zero
    rows to a GM-tier Time Off Admin, so for them the log is the only LifeLenz signal at all.
    Someone inactive since before tracking began is still flagged (signal `snapshot`). LOA is
    never flagged.
  - **New or possibly eligible:** no account, not inactive, not dismissed, plus one of:
    - an org-assigned seat (always listed);
    - in `change_log` mode, LifeLenz-only people need a real `first_seen` event or a rehire;
      pre-tracking people are baseline, shown only as a count;
    - in `snapshot` mode (log unavailable), LifeLenz-only people are listed as before.

    Known non-manager codes `00650`/`00648`/`00670` are never suggested. Unknown codes stay
    listed. **This crew exclusion is a product-judgment call**, consistent with
    `ELIGIBLE_ROLES` (manager tiers only) but worth the owner confirming.
- The view (`AdminSyncTab`) just renders `detectSyncExceptions`' output. Each row shows why it
  is listed and when ("LifeLenz: Active → Terminated 2026-12-04", "New in LifeLenz 2026-12-05").
  A warn banner appears in snapshot mode. The change log is only fetched for admins.
- Tests: `src/__tests__/time-off-sync-exceptions.test.js` (28). They include source-level wiring
  checks, so reverting the pull's insert or the panel's use of the engine fails the suite.

**Not covered, flagged:** a person who simply stops appearing in the pull (no shift in 60 days,
so never re-reported) produces no event, because the diff only sees rows the run actually
fetched. Their roster row just goes stale (98 Active rows measured with `updated_at` older than
the latest run). A "dropped out of the pull for N days" signal would need a separate pass over
the roster table, not this diff. Promotions (crew → swing manager, which is a job-code change)
are also not logged yet. That would be the same diff moment and a cheap follow-up if wanted.

---

## Visual-design-language pass (v5.928, 2026-12-06) -- the WHOLE build, not just two tabs

v5.926 adopted the mockup-derived visual language (see
`memory/plan-visual-design-language-2026-12-06.md`) in `AdminUsersTab` and a touch of
`ApprovalsTab`. This pass finishes the remaining five screens of `src/views/time-off.js`.
Screen-by-screen, what changed (all translated to Meridian's real theme tokens, never the
mockup's own standalone palette, same rule as the first pass):

- **RequestTab ("My Time Off"):** `SegmentedPills` (new shared component) for the Vacation/PTO
  toggle, each option showing its live `availableDays()` count; a "Current balance → If approved"
  preview box that recomputes from `availableDays()`/`daysRequested()` as the user edits dates; a
  numbered approval-chain **stepper** (`StepCircle` + `Avatar` per step) that calls
  `resolveApprovalChain()` read-only, ahead of submit, so the requester sees who will review it
  before sending -- same resolution the submit path snapshots, just previewed. "My requests" rows
  now use `StatusPill` + the new `DateChip`.
- **ApprovalsTab:** a Pending-approvals / Off-this-week KPI row -- both real numbers computed from
  `requests` already loaded (the second via `thisWeek()`/`dKey()` from `utils/date.js`, no new
  query); `IconButton` check/x in place of text Approve/Deny; a blackout-conflict treatment --
  `blackoutOverrideInfo()` (new, pure, exported from this file) checks the request's dates against
  `blackoutConflicts()` (engine, unchanged) and compares `roleLevel(me.role)` to the window's own
  `requiresLevel` (no new engine function needed -- the data and `roleLevel()` both already
  existed). A senior-enough viewer gets an "Override & Approve" button (still calls the same
  `decideTimeOffRequest()`, plus an explicit `request.override_approve` audit log entry); a
  not-senior-enough viewer gets a plain explanation instead. "Who else is off" is read straight off
  the SAME `requests`/`profilesById` the approver's queue already has -- the requester never sees
  this (unchanged privacy design), the approver always could.
- **AdminSyncTab:** Eyebrow+PageTitle header with a real "Last compared" timestamp (the change
  log's own most recent `detectedAt`, or "today" in snapshot mode when there's no log to read a
  timestamp from -- never a fabricated precise time); each list as a bordered card with a count
  `StatusPill` and a real Name/Store/Why-listed grid-table (`Avatar` per row); "Recently actioned"
  unchanged (its Reactivate/Undo buttons already existed and already worked -- `setTimeOffAccountStatus`
  for reactivate, `undoTimeOffExceptionDismissal` for undo -- this pass only restyled, per the task's
  explicit instruction not to fabricate a gap that isn't there).
- **AdminRoutingTab:** the scope selector is now `SegmentedPills` (it already had the 3-tier
  concept -- org/store/person -- so this is a pure restyle, not a restructure, per the task's own
  instruction). Each store/person/org routing group is now rendered as its OWN numbered-circle
  chain (grouped by loc/personId, sorted by `stepOrder`) instead of one flat text list per scope --
  `StepCircle` + `Avatar` + name/role + escalation window per step, connected by a line, same
  visual idiom as the Request stepper. **Mass Edit (bulk reassignment) stayed out of scope**, per
  the task's own instruction: `saveTimeOffApprovalRoutingRow` only writes one row at a time, and
  batch-write UI would be new scope, not a restyle.
- **AdminBlackoutsTab:** card wrapper + a real Dates/Scope/Reason/Requires grid-table (`StatusPill`
  for the override-level column) in place of the old plain-text list. Scope selector restyled to
  `SegmentedPills`. The "Add Blackout Date" button now uses the accent color per the mockup.
- **AdminPoliciesTab ("Grant & Carryover"):** this pass found that `loadTimeOffPolicies`/
  `saveTimeOffPolicies` (`src/lib/supabase.js`) already round-tripped `grantMonth`/`grantDay`/
  `prorationMethod`/`carryoverCapDays` -- real schema columns (`supabase/schema-time-off.sql`'s
  `time_off_policies` table) -- but the form never surfaced them. Added a grant-date (month + day)
  picker, a new-hire-proration `SegmentedPills` toggle, and a carryover-cap input (shown only for
  `capped_carryover`). This is exposing already-wired backend fields through the UI, not inventing
  new ones -- the task's "never invent data you can't back" rule is satisfied because every field
  added here already existed in the schema and the load/save functions before this pass.

**New shared components, `src/components/PersonBadge.js`:** `SegmentedPills` (a row of pill
options, exactly one active, wraps on narrow widths), `StepCircle` (a numbered circle for a chain
step -- filled+checkmark when `state:'done'`, filled+number when `'active'`, outlined when
`'pending'`; the caller draws the connecting line, since its orientation differs between the
Request stepper (horizontal) and would differ for a future vertical use), `DateChip` (a small
month/day block for a request row), `IconButton` (a circular check/x button).

**A real, pre-existing bug found and fixed in this pass:** `Banner` (this file's own banner
helper) was written as a genuine React component -- `function Banner({ tone = 'info', children })`,
destructuring `children` straight off its props object -- but every call site in the file invokes
it the SAME `(props, ...children)` way `card()`/`div()`/`span()` are called (`Banner({tone:'warn'},
'message text')`), never via `h(Banner, {...}, 'text')`. Calling a real React component as a plain
JS function means React never merges a second argument into `props.children` -- so `children` was
always `undefined`, and **every banner in this entire panel rendered as an empty colored box with
no message**, including ones already shipped before this pass (RequestTab's overlap/blackout
banners, AdminSyncTab's two instructional banners, AdminRoutingTab's resolution-order banner).
Measured directly: ran the app in a real headless browser against the dev server and read the
actual rendered DOM text before touching anything -- the banner `<div>`s were there, with zero
text content. Fixed by changing `Banner`'s signature to `(props = {}, children)` and reading
whichever of `children` (the second argument) or `props.children` is actually present, so it works
either way it's called. Regression test:
`src/__tests__/dispatch-time-off-visual-polish-2026-12-06.test.js`.

**Also found, NOT a bug, just a precedent trap avoided:** this app has no `--accent` CSS custom
property actually defined in the loaded stylesheet (`src/meridian.css` only defines
`--mcdok-accent`/`--ea-accent`/`--acc2`; `--accent` is only ever DEFINED in `src/index.css`, which
is unused Vite-boilerplate dead code never imported by the real entry point, `src/meridian.js` →
`src/main.tsx` → nothing). `var(--accent)` with no fallback (the literal string ~20 OTHER real
shipped files in `src/views/` already use) resolves to nothing in the real app -- measured
directly: a button styled `background: 'var(--accent)'` rendered with a transparent/invisible
background in the live dev server. `src/app/App.js`'s own "Done" button already uses the safe
form, `var(--accent,#f5bc00)`, and that's what this pass's own new buttons use. **Not fixed
project-wide** (that's ~20 unrelated files, out of scope for this dispatch) -- flagged here as a
real, measured, pre-existing visual bug worth a follow-up sweep.

**Deliberately left out of scope, explained:**
- Mass Edit / bulk reassignment in Approval Routing (see above -- would need new batch-write UI).
- A precise "Last compared" time in Sync Exceptions' snapshot mode (no log means no timestamp to
  read; it says "today" rather than fabricate one).
- A project-wide fix of the `var(--accent)`-with-no-fallback bug in the ~20 other files that share
  it (flagged above, not this dispatch's scope).

**Mobile:** the top-level tab switcher and the Admin sub-tab switcher didn't actually have
`flexWrap:'wrap'` set (despite this panel's own header comment implying they already wrapped at
narrow widths) -- added it to both, matching the existing role-filter pill bar's pattern in
`AdminUsersTab`. New grid-tables (Sync Exceptions, Blackout Dates) got `overflowX:'auto'` +
a `minWidth` on their row grids so they scroll horizontally rather than squashing illegibly under
the panel-contract's mobile rule. Verified live at 390px width (iPhone-ish) with no horizontal
page scroll and no broken layout.

---

## Team Calendar tab + shared person drill-down (v5.930, 2026-12-06)

Owner ask (via the task board, translated into this app's real architecture rather than the
mockup's separate multi-page shape): "add a Team Calendar... click on dates to open requests...
click on names to open individuals."

**Verified first, not assumed: the "add topbar links/alerts/profile" half of the ask was already
satisfied -- no change made there.** Read `src/app/App.js`'s render tree directly: `AppTopbar`
(nav sidebar, `NotificationBell`, `ProfileMenu`) renders unconditionally as a sibling of the
routed content area (~line 5219), and `routePanel==='time-off'` renders `TimeOffPanel` inside
`RoutePanelShell` (~line 5510), which is an inline div (`src/components/ModalShell.js`), not a
full-screen overlay -- so the global chrome was never hidden or unreachable while Time Off is
open. Confirmed live too, not just by reading code: a real screenshot of `?panel=time-off` with
the dev server running shows the full sidebar (Home/District View/Daily/.../Admin) and topbar
(Search/SAGE/Log something/Pre-Brief/location pills/date range/bell/settings/profile) all
rendered and visually reachable. Duplicating that chrome inside the panel would have been the
actual bug here, not a gap to close -- same "measure before fixing" standing rule CLAUDE.md's Dev
Rules section states.

**What was built, the real gaps from reading `src/views/time-off.js` directly:**

1. **Team Calendar tab** -- new, unconditional entry in `TimeOffPanel`'s `TABS` (everyone sees
   it, same as the mockup's own nav). `teamCalendarMonth({year, month, requests, blackouts})`
   (`src/engine/time-off.js`, pure, no Supabase) derives one cell per day of the viewed month
   (`people`: requests with status `approved`/`pending` covering that date; `blackouts`:
   blackout rows covering it) over the SAME `requests`/`blackouts` state every other tab already
   loads -- **no new query, no new table.** `requests` is already RLS-scoped per viewer
   (`schema-time-off.sql`'s "self or overseer read" policy, whose own header comment already
   says a raw select "returns full rows, names included, to anyone RLS treats as an overseer for
   that loc... that path is correct as-is"), so this reshapes data the viewer could already see,
   it doesn't widen it.
   - Grid rendering reuses the SAME convention `src/features/calendar.js`'s own month grid
     already established (`repeat(7,1fr)` CSS grid, `firstDOW` leading blank cells, `DOW_LETTERS`
     header row) rather than inventing a new one -- found by grepping for an existing
     calendar-grid component first, per CLAUDE.md's Dev Rules.
   - Color-coded by bucket via `BUCKET_DOT_COLOR` -- theme tokens only (`var(--accent,#f5bc00)`/
     `var(--good)`/`var(--text3)`), never the mockup's own literal hex palette.
   - A `Banner({tone:'crit'})` surfaces any blackout window active TODAY (not just ones the
     viewer happens to click into), same `Banner` helper the rest of the file already uses.
   - Reuses `Avatar`/`StatusPill`/`DateChip`/`IconButton`/`Eyebrow`/`PageTitle`/`ModalShell` --
     zero new avatar/pill/chip markup invented.
2. **Click a date -> see the requests covering it.** Each day cell is a real `<button>`; clicking
   opens a `ModalShell` (per `memory/panel-contract.md`'s rule: *modal* → `ModalShell`, *route* →
   `RoutePanelShell` -- a day drill-down overlays the calendar, so `ModalShell` is correct) listing
   every request covering that date (person, bucket, dates, status) plus any blackout banner for
   that day. A pending request NOT the viewer's own gets inline Approve/Deny `IconButton`s that
   call the SAME `decideTimeOffRequest()` the Approvals tab calls (via a callback threaded down
   from `TimeOffPanel`) -- no second decision implementation.
3. **Click a name -> open an individual.** One new shared component, `PersonDrilldownModal`,
   opened via one new piece of state at the `TimeOffPanel` shell level (`personModal` +
   `openPerson()`, which normalizes either a full `eligibleRoster` row or a bare `personId` into
   the same shape) -- not three ad-hoc popups. Wired into every existing "name as plain text"
   call site: `AdminUsersTab`'s roster rows, `AdminSyncTab`'s exception rows, `ApprovalsTab`'s
   request rows, and the new Team Calendar's day-drilldown rows.
   - Shows balance (vacation/PTO `availableDays()`) and full request history, read straight off
     THIS VIEWER'S OWN already-loaded `balances`/`requests` arrays -- both are already RLS-scoped
     (`time_off_balances`'/`time_off_requests`'s "self or overseer read" policies, same shape).
     **No new query added, no RBAC check loosened**: if this viewer's RLS never returned a given
     person's balance/request row, it simply is not in those arrays and nothing renders for it
     here either -- the modal only reformats state the panel already held.
   - Account status / LifeLenz sync history is gated **explicitly behind `isAdmin`** inside the
     modal itself, on top of that -- `statusChanges` is already `null` for a non-admin (per
     `TimeOffPanel.loadAll`'s existing `amIAdmin ? await loadLifelenzRosterStatusChanges() :
     null`), but the modal never surfaces that section to a non-admin regardless, matching the
     task's explicit "for an admin viewer only" instruction and CLAUDE.md's "Employee NAME
     visibility..." rule (names follow existing gates; sensitive status/sync history does not get
     a looser gate just because it's now reachable from more places).
   - A roster-only person with no Time Off account yet (`personId` null) gets an honest "No Time
     Off account yet" message, never fabricated balance numbers or an empty history list framed
     as real.
4. **Tidy-up, same pass:** hoisted `STATUS_TONE` (the pending/approved/denied/cancelled pill-color
   map) from a local `const` inside `RequestTab` to module scope -- it was about to be copy-pasted
   a third/fourth time for the new Team Calendar and drill-down modal, which is exactly the "two
   files that can disagree" shape CLAUDE.md's Dev Rules warn about. Fixed a missing-React-key
   pattern in the two new list renders (`card()`'s `(children, style)` helper does not actually
   forward a `key` prop the way the existing `ApprovalsTab`/`pending.map` code appears to assume --
   that pre-existing usage was left alone as out of this dispatch's blast radius, but the NEW code
   written here wraps each `card()` call in a properly-keyed outer `div` instead of reproducing the
   same pattern).

**Deliberately left out of scope, explained:**
- `AdminRoutingTab`'s approval-chain avatars (in `renderChain`) were NOT made clickable -- those
  are approver-configuration chips in an admin editing context, not a personal record being
  looked up, and the task's own examples (roster/approvals/calendar) didn't name this surface.
  A reasonable follow-on, not a gap in what was asked.
- No new Supabase query, table, or column was added anywhere in this pass -- everything is a
  derivation over state the panel already loaded, confirmed against the hard requirement to
  never fabricate a data source.

**Verification:** 12 new unit/render tests
(`src/__tests__/dispatch-time-off-team-calendar-2026-12-06.test.js`) -- `teamCalendarMonth`'s pure
day-bucketing (including denied/cancelled exclusion, multi-day coverage, Feb 28/29), the Team
Calendar's blackout banner + day-click-opens-modal flow, `PersonDrilldownModal`'s balance/history
rendering, the "no account yet" branch, the admin-gated account/sync section (both shown-to-admin
and hidden-from-non-admin cases, including a non-admin viewer whose underlying arrays are
NON-empty, to prove the gate is real and not just "the data happens to be absent"), and
`ApprovalsTab`'s click-to-open wiring. Plus 2 new Playwright E2E specs added to the existing
`e2e/time-off.spec.js` (desktop click-through a day with no console errors; phone-width with an
explicit no-horizontal-overflow assertion). Full suite (999 files / 9164+ tests) and
`npm run build` both clean; this panel is lazy-loaded (`lazyPanel`) so the change is invisible to
the eager-payload budget (749.09 KB gzipped, unchanged before/after this dispatch) -- only the
lazy `time-off` chunk itself grew, from 13.35 KB to 15.92 KB gzipped.

**What could not be exercised live:** this sandbox's Supabase credentials return zero rows for
every tenant table and `AuthGate.js` bypasses login on `localhost` (no profile at all), so the
live dev-server screenshots show an empty calendar and no reachable Admin/Approvals tabs --
exactly the same environment limitation `e2e/time-off.spec.js`'s own header already documents.
The render-level behavior with real people/requests/blackouts in them is covered by the 12 new
unit/render tests instead, using synthetic data, same pattern as this file's own earlier
`ApprovalsTab`/`blackoutOverrideInfo` test coverage.

---

## Mockup-parity pass: flat admin tabs, Users & Balances toolbar, Reports tab (v5.931, 2026-12-06)

Owner tested the live app side-by-side with the mockup the same night and gave three pieces of
direct feedback: (1) Users & Balances needs an "All Stores" location dropdown, an "Invite from
LifeLenz Roster" button, and a "+ Add User Manually" form; (2) the top-level tabs should be the
mockup's flat, peer-level underline tabs, not a nested "Admin" wrapper with its own sub-tab row;
(3) a real Reports tab, which did not exist before this pass.

### A. Flat tab restructure

`TimeOffPanel`'s single `tab` state now drives EVERY screen directly -- `adminTab` (the old nested
sub-tab state) is gone entirely. `visibleTimeOffTabs({isAdmin, iOversee})` (exported, pure, in
`src/views/time-off.js`) is the one rule: My Time Off + Team Calendar always; Approvals shown to
an admin (always, even with nothing pending) OR a non-admin overseer (only when they actually have
something to decide -- unchanged from before this pass); Users & Balances / Sync Exceptions /
Routing / Reports / Policies shown to an admin only, all as FLAT peers, not nested.

**Judgment call, as the task asked for one:** the mockup's own real admin nav (read directly from
`AdminReports.dc.html`/`AdminUsers.dc.html`) only names four flat tabs -- Approvals / Users &
Balances / Reports / Policies. This app's admin surface is bigger (Sync Exceptions, Approval
Routing both pre-date this dispatch and have no mockup page of their own). They're kept as
additional flat peer tabs, ordered after the mockup's own four, rather than removed or folded back
under a wrapper -- hiding working functionality was never asked for, only the visual/structural
flatness was.

New shared component, `UnderlineTabs` (`src/components/PersonBadge.js`): bold text + an accent
bottom border on the active tab, muted/borderless on the rest. This is NOT a new visual invention
-- the identical shape was already hand-rolled inline in ~15 files across this codebase
(`record-day.js`'s `S.tab`, `admin.js`, `store-dash.js`, `labor-tools.js`, `fob-eom.js`,
`performance-reviews.js`, `task-queue.js`, `yearly-projections.js`, `store-analytics.js`,
`analytics.js`, among others) -- grepped for before writing it, per CLAUDE.md's "check whether a
helper exists" rule; none of those had been promoted to a shared component, so this is the first
extraction, not a 16th hand-copy.

### B. Users & Balances toolbar

- **"All Stores" location filter** -- the SAME shared `LocationSelector` (`components/
  PanelControls.js`, `mode:'full', variant:'dropdown'`) every other admin panel in this app already
  uses for location scoping (composite-indices.js, above-store-onepager.js), not a second
  hand-rolled dropdown. A district/patch-tier roster row (`loc===null`) is excluded once a
  specific State/Patch/Store scope is picked (same documented tradeoff the Reports tab makes below)
  -- visible again under "All Stores".
- **"Invite from LifeLenz Roster"** -- opens `RosterInviteModal` (exported), listing
  `eligibleRoster` rows with `!row.personId`. **Found and fixed a real pre-existing gap while
  building this**: `AdminSyncTab`'s own "Invite" button (shipped earlier, 2026-12-06) only ever
  called `dismissTimeOffException({reason:'invited'})` -- it labeled a candidate "invited" without
  actually sending anything. The new modal's `invite()` does BOTH: a REAL magic-link sign-in
  (`supabase.auth.signInWithOtp`, byte-identical to `admin.js`'s own `UsersTab.sendInvite()` --
  same `emailRedirectTo` computation, same call shape, just additionally passing
  `options.data:{name}` so `handle_new_user()`'s trigger-created profile gets a real name instead
  of the email-local-part fallback) AND the existing dismiss-as-invited call, so the sync exception
  also clears. A candidate with no email on file gets an honest "cannot send a sign-in link"
  message instead of silently failing or guessing an address.
- **"+ Add User Manually"** -- opens `AddUserManuallyModal` (exported): Full name / Email / Role
  (`DEFAULT_ROLES` minus `admin`/`owner` -- a manual-add form is not the place to mint a new
  top-tier account by accident, a judgment call made here, not asked for explicitly) / Store scope
  (same `LocationSelector`) / an App-access `SegmentedPills` toggle. Sends the same real
  `signInWithOtp` invite, then makes a **best-effort** attempt to apply the chosen role + store
  immediately via the same `profiles.update({role})`/`({accessible_locs})` calls `admin.js`'s own
  `UsersTab` makes (looked up by email after a short delay, mirroring observed OTP-creates-the-row
  timing). **This can genuinely fail** -- `schema.sql`'s `"profiles: admin all"` RLS policy only
  grants a `profiles` UPDATE to `get_my_role() = 'admin'` LITERALLY, not even `'owner'`, and
  definitely not a `time_off_admins` grant (that's its own authority tier, scoped to the
  `time_off_*` tables only). A Time Off Admin who isn't role `admin` will see the invite send
  successfully and the role/store apply fail with a real RLS error message, surfaced honestly --
  never silently swallowed or reported as success. This is a pre-existing `profiles` RLS gap, not
  something this dispatch introduced or is in scope to fix.
  - **The App-access toggle is real and interactive, but its "Time Off only" position restricts
    NOTHING yet, by explicit task instruction.** A separate, parallel dispatch is wiring the real
    `panel_access_overrides` table + `loadPanelAccessOverrides`/`savePanelAccessOverride`/
    `deletePanelAccessOverride` functions this would need, and may not be merged yet -- this
    dispatch does not depend on code that might not exist. Every invite from this form ships with
    normal role-based access (what "Full Meridian access" means) regardless of which position is
    selected, with an honest inline note next to the toggle when "Time Off only" is picked:
    *"Scoped access takes effect once the access-control rollout lands -- this invite ships with
    normal role-based access for now."* **Do not silently make this real without also wiring it
    through the actual override table** -- the note exists specifically so nobody mistakes this
    for a shipped restriction.

### C. Reports tab (new)

`AdminReportsTab` (exported) + `timeOffUtilizationReport()`/`timeOffReportCsvRows()`
(`src/engine/time-off.js`, pure, no Supabase) -- built entirely from `balances`/`policies` this
panel already loads for other tabs, no new Supabase read.

- **Scope selector**: Organization / Operator / Patch / Location, via the SAME shared
  `LocationSelector` ("Operator" = the State tier -- OK/FL ARE the two real operators, MCDOK/
  Emerald Arches, per CLAUDE.md's Organization Context) -- plus an **Individual** leaf that
  selector doesn't have, added as a second `<select>` that appears once a single Location is
  picked, per the task's own "adapt if it needs a leaf this app's existing selector doesn't have"
  instruction. Not a second parallel location picker.
- **KPI row**: Days granted / Days used / Utilization % / At risk of forfeiture -- all direct sums
  over `time_off_balances` rows (`grantedDays+carriedInDays+adjustedDays` vs `usedDays`), excluding
  the `unpaid` bucket (schema's own documented design: never balance-backed, so it has no
  utilization to report).
- **At-risk-of-forfeiture is driven by the REAL, already-editable carryover policy**
  (`time_off_policies.carryoverRule`/`carryoverCapDays`, the same fields `AdminPoliciesTab` edits),
  not a guessed threshold: `use_it_or_lose_it` flags every unused day; `capped_carryover` flags only
  the amount OVER the cap; `unlimited_carryover` never flags anyone.
- **Utilization by store**: grouped by `loc`, with a district/patch person (`loc===null`) bucketed
  under its own "District/patch" row rather than silently dropped -- documented in the engine
  function's own header as the same loc-scoping tradeoff the Users & Balances filter makes.
- **Export CSV** reuses the shared `exportReportCSV` contract (`src/utils/report-export.js`)
  instead of a 21st hand-rolled CSV-via-Blob.

### Verification

25 new unit/render tests
(`src/__tests__/dispatch-time-off-admin-ia-reports-2026-12-06.test.js`): the flat-tab rule and its
Approvals judgment call, `UnderlineTabs` rendering, `timeOffUtilizationReport`'s bucket
aggregation/scope filtering/all three carryover formulas/district-patch handling, the CSV shape,
the Reports tab's KPIs and at-risk banner, the Users & Balances location filter actually narrowing
the roster list, and both invite modals' real `signInWithOtp` calls (including the honest no-email
and deferred-toggle messages). Full suite (1000 files / 9189 tests) and `npm run build` both clean;
this panel is lazy-loaded (`lazyPanel`) so the eager payload is unchanged (749.11 KB gzipped, same
before/after) -- the lazy `time-off` chunk grew from 15.92 KB to 19.67 KB gzipped.

**Screenshots taken**, not assumed: since this sandbox's Supabase session has no real admin login
(same documented limitation as the Team Calendar pass above), the Admin screens were screenshotted
via a throwaway, never-committed Vite-served HTML harness that mounts the REAL exported
`AdminUsersTab`/`AdminReportsTab`/`UnderlineTabs`/`visibleTimeOffTabs` with synthetic roster/
balance data -- not a mockup redraw. Verified live, at both 1280px and 390px width, with
`page.on('console'/'pageerror')` wired: the flat tab row, the location filter actually narrowing
the roster, the Add User Manually form, the Invite from LifeLenz Roster picker, and the Reports
tab's KPI row + at-risk banner + utilization bars all render correctly with zero console errors
(only the expected harmless `favicon.ico` 404 every page load produces) and no horizontal overflow
at phone width.

**Deliberately left out of scope, explained:**
- The "Time Off only" App-access restriction itself (see section B above) -- depends on the
  parallel `panel_access_overrides` dispatch.
- The pre-existing `profiles` RLS gap (`"profiles: admin all"` only matching role `admin`, not
  `owner` or a Time Off Admin grant) -- flagged, not fixed; out of this dispatch's blast radius.
- A project-wide promotion of `UnderlineTabs` to the ~15 other files that already hand-roll the
  identical pattern -- flagged as a real, measured opportunity, not this dispatch's scope.

---

## Follow-on dispatch (2026-12-06, same night): App-access wiring, CapsuleToggle, Reports tier
## selector, Employee/Admin preview, admin landing, Home/Team-Calendar mockup rebuild, Profile
## screen, forced-light palette, manager-only roster invites

Scope grew live, in several coordinator messages, all addressed in one PR. Summary below; see
`memory/plan-panel-access-overrides-2026-12-05.md` §7 for the App-access mechanism's own writeup
(the single most important piece to get right, per the task's own instruction).

**1. App-access toggle really wired.** See the plan file's §7. Short version: "Time Off only" now
forces the Role field to `manager` and writes one real `savePanelAccessOverride` ALLOW row for the
`time-off` panel once the invited profile resolves. Honest limitation stated in the UI, in code
comments, and in that memory file: this is NOT a hard per-panel lockdown -- the mechanism is
per-panel allow/deny, not a single "only this panel" switch, and a DENY row for every other panel
(~94 of them) would be impractical and would miss panels added later. A true lockdown of a specific
panel for a specific person still goes through Admin > Users' own 🧩 Panel Access editor.

**2. `CapsuleToggle`, `src/components/PersonBadge.js`.** The mockup's exact Desktop/Mobile and
Employee/Admin top-nav toggle shape, read directly off the Design artifact's own markup (not
guessed from a screenshot): a flat `var(--surf2)` capsule, `border-radius:11`, `padding:4`, holding
borderless buttons; the active one is a solid `var(--text)` pill with `var(--surf)` text. Checked
against all 8 `meridian.css` theme/mode blocks for legible inversion in dark mode (this app's
*other* panels, not Time Off itself -- see point 7). Genuinely a different visual idiom from
`SegmentedPills` (bordered pills, amber-accent active) and `PanelControls.js`'s `_pillStyle`
(bordered, amber-tint active), so it's a new component, not a third variant bolted onto either.

**3. Reports tab -- capsule tier selector.** `AdminReportsTab`'s Organization/Operator/Patch/
Location/Individual scope control is now one `CapsuleToggle` row instead of a `LocationSelector`
dropdown + a second, bolted-on Individual `<select>` -- both removed entirely, per the task's own
"replace, don't layer" instruction. Interaction model (owner-specified): clicking a tier defaults
straight to the VIEWER'S OWN scope at that tier -- `viewerOwnLocationScope(me, tree)` (pure, derives
state/patch/store from `me.accessible_locs`, the same field RLS itself scopes by; a multi-loc
profile resolves patch by best-overlap against the tree, a null/org-wide profile resolves nothing)
and `reportsTierScope(tier, {me, tree, roster})` (pure, falls back to the tier's own first entry
when the viewer has no match, same as anyone else -- never a guess). A small "change →" link next
to the "Viewing: …" line reveals a plain `<select>` for a different instance, only when needed (a
plain select chosen over `LocationSelector`'s `progressive` mode -- less code for what is, per
tier, a single flat list). The report-filtering logic (`timeOffUtilizationReport`) is completely
unchanged -- this was a UI-layer swap only.

**4. Employee/Admin preview toggle, `TimeOffPanel`.** Admin-only `CapsuleToggle` (`viewingAsEmployee`
state) that composes `effectiveAdmin = isAdmin && !viewingAsEmployee`, which every tab-visibility
and admin-content check in the shell now reads instead of the raw `isAdmin`. A `useEffect` redirects
back to "My Time Off" if flipping to Employee leaves the current tab pointing at something that view
no longer shows; flipping back to Admin needs no such correction (every employee-visible tab is
still a valid admin tab) -- confirmed instant and lossless (no re-fetch) since it's a pure render
filter over state that was already loaded. Purely client-side: never touches RLS, roles, or
`panel_access_overrides`.

**5. Admin landing section, `ApprovalsTab`.** New `adminLandingSignals()` (pure, `views/time-off.js`)
aggregates: the 3 oldest pending requests (highlighting the single oldest), the open LifeLenz
sync-exception count (`detectSyncExceptions`, unchanged), requests starting in the next 14 days
(excluding the viewer's own), and the Reports engine's real at-risk-of-forfeiture count
(`timeOffUtilizationReport`, org-wide scope). Gated on a new `isAdmin` prop (passed as
`effectiveAdmin`, so it auto-hides under the Employee preview). **Deliberately NOT built:** a
per-step escalation-breach countdown -- nothing in this panel's loaded state includes
`current_step`/`escalated_at` (see this file's own "Known interaction" note on the Approvals queue
not yet routing by `current_step`), and faking a countdown with no real clock behind it would be
exactly the kind of invented signal the task explicitly said not to ship.

**6. Home ("My Time Off") rebuilt to the mockup's layout.** Greeting header + "+ Request Time Off"
button (opens the SAME request-submission logic as before -- draft resume, overlap count, blackout
conflicts, approval-chain preview, submit -- now inside a `ModalShell` instead of always on screen);
one balance card PER REAL BUCKET the person holds (`myBalances`, sorted vacation/PTO first then
alphabetically -- never a hardcoded two-card pair) with a progress bar (days-left ÷ granted) and a
footer line (real pending days for that bucket, else the real carryover-policy outcome -- same three
formulas the Reports tab's at-risk banner already derives); "Your requests" (own history) and "Off
this week" (real approved teammates at the viewer's own store, this calendar week, click-through to
`PersonDrilldownModal`) cards side by side.

**7. Team Calendar rebuilt to match a mockup screenshot exactly** (owner: "make the calendar look
like this one. wire however it works best"). Large bold month/year title + a muted store/scope
subtitle; a legend row built from the REAL bucket ids present in `requests` (falls back to
vacation+PTO only when there's no real request anywhere yet to read a type from) plus a diagonal-
hatch "Blackout" swatch; full 6-row (42-cell) grid with grayed, non-interactive prior/next-month
overflow day numbers (computed in the component with plain `Date` math -- `teamCalendarMonth()`'s
own contract is unchanged, still returns only the viewed month's real cells); each day with someone
off shows a colored pill per person ("You" for the viewer's own time off, else first-name + last-
initial -- `calendarPillName()`), stacked vertically; a hatched background for any blackout day,
with a "STORE CLOSED" label specifically when that blackout row's own `reason` text matches
`/closed|holiday/i` (`STORE_CLOSED_RE`) -- **this is a text heuristic on real admin-entered data,
not a second parallel holiday calendar this app doesn't otherwise have; flagged as such, not
disguised as a confirmed signal.** A bottom banner appears whenever the visible month overlaps a
real blackout window (`monthBlackouts`, not just "active today"), naming the window's real date
range + reason, with a "How conflicts get resolved →" link opening a small explainer modal that
states the REAL resolution rule this app already implements (`blackoutOverrideInfo`'s own
role-level-vs-`requiresLevel` comparison) -- not a dead link, not an invented destination.

**8. `TimeOffBrandMark` + `TimeOffProfileScreen`, both exported.** The brand mark (rounded-square
tile + calendar glyph + all-caps "TIME OFF", owner-confirmed exactly) sits in `TimeOffPanel`'s own
header, next to the Employee/Admin toggle. `TimeOffProfileScreen` is a NEW, SELF-CONTAINED screen
(mirrors `Profile.dc.html` exactly) meant to be reached from the GLOBAL top-nav avatar menu -- a
separate dispatch (`App.js`/`shell.js`) -- so it does not depend on `TimeOffPanel`'s own loaded
state tree; it loads just the routing/roster slice its own "Who approves your requests" card needs,
the same way `TimeOffPanel.loadAll` does, and degrades to an honest message if that read fails.
Contract: `h(TimeOffProfileScreen, { me, onBack })`, `me` needing at least the same shape
`TimeOffPanel`'s own `me` state already has. **Two honest, stated limitations, not silently
shipped as complete:** the three notification toggles are LOCAL-ONLY (`localStorage`, no real
delivery system exists in this app yet to back them); "Change sign-in email →" is a stub (no real
change-email flow exists today) that shows an honest message rather than pretending to start one.
Sign Out is real -- the same `supabase.auth.signOut()` `AuthGate.js`'s own button already calls.

**9. Forced-light standalone palette, `[data-timeoff-root]` in `meridian.css`.** Owner decision,
mid-dispatch, simplified twice: first "always light regardless of theme," then explicitly "don't
route it through the 4 theme families -- give the panel its OWN fixed palette, we may default to
this look everywhere later." So this is a NEW, self-contained token set (not merged into the
existing golden/command/dualbrand/refined blocks), applied via a `[data-timeoff-root]` attribute on
`TimeOffPanel`'s own root (and `TimeOffProfileScreen`'s) -- every semantic token name this file's
own `var(--x)` call sites already use is redefined there, so CSS inheritance does the rest; nothing
in `time-off.js` or the shared components it reuses needed a single hardcoded color. Verified live:
toggling `html[data-mode]` to `dark` leaves every Time Off surface still rendering white/light
(screenshotted, not assumed).

**10. "Invite from LifeLenz Roster" -- manager-level and above only.** Owner ask, with an explicit
"measure the real data shape" instruction. New `engine/time-off.js` exports:
`MANAGER_JOB_CODES` (`'00641'` GM, `'00647'` Cert. Swing Mgr., `'00739'` Shift Manager Trainee,
`'10001'` Dept Mgr I -- the 4 confirmed-management codes out of `lifelenz-shift-jobs.js`'s own
`JOB_TITLE_CODE_NAMES`, the SAME confirmed map `NON_MANAGER_JOB_CODES` already draws its 3
crew/non-manager codes from) and `isManagerCandidate(row)`: qualifies if the row carries
org-assignment provenance (`staff_assignment`/`both` -- a `staff_assignments` target is itself a
management/supervisory position by construction, regardless of any LifeLenz job code on file) OR a
CONFIRMED management job code. A LifeLenz-only row with no code, or an unconfirmed/unmapped one
(two real, live codes -- `'00671'`/`'10002'` -- are confirmed to exist but have no confirmed title,
per `lifelenz-shift-jobs.js`'s own comment), is EXCLUDED, not guessed in -- deliberately the
opposite lean from `NON_MANAGER_JOB_CODES`'s lenient "unknown stays listed" Sync-Exceptions design,
since this is a positive allow-list gating an actual invite-send action, not a discovery list.
Scoped to which candidates show up in `RosterInviteModal` only -- never touches an already-invited
person's real role, store scope, or panel access.

**Verification:** 26 new unit/render tests
(`src/__tests__/dispatch-timeoff-capsule-reports-employee-admin-2026-12-06.test.js`) plus updates to
the two pre-existing Time Off test files whose fixtures/assertions the rebuild changed (the request
form moving behind a modal; the Team Calendar's new header/banner copy; the roster-invite fixture
needing real job codes). Full suite and `npm run build` both clean; eager payload 750.30 KB gzipped
(was 749.11 KB -- the +1.19 KB is `CapsuleToggle` landing in the shared, eagerly-loaded
`PersonBadge.js`), budget 850 KB, 99.70 KB of headroom left. The lazy `time-off` chunk grew from
19.67 KB to 23.81 KB gzipped (still lazy -- invisible to the eager budget).

Screenshots were taken via a throwaway, never-committed Vite-served harness (same technique the
2026-12-06 mockup-parity pass used, for the same reason: this sandbox's Supabase session has no
real admin login) mounting the real exported components with synthetic data -- not a mockup
redraw. Verified live, desktop (1280px) and phone (390px) widths, `console`/`pageerror` listeners
attached: the capsule toggle on Reports (clicking each tier jumps to the viewer's own scope; the
"change →" link reveals a real picker), the Employee/Admin toggle (tabs visibly collapse to My Time
Off + Team Calendar, then restore losslessly on flipping back), the Team Calendar (legend, hatched
blackout/closed cells, overflow days, the resolution-explainer link), and the Profile screen, all
with zero console/page errors (only the expected harmless `favicon.ico` 404). A forced-dark-mode
screenshot (`html[data-mode]` set to `dark` at runtime) confirms the Time Off subtree stays
white/light throughout, proving point 9's token override actually holds under the app's own dark
mode, not just in isolation.

## 2026-12-19 — Oklahoma-only default, Sync Exceptions clean-up (v6.272)

- **Florida is off by default.** `time_off_policies.enabled_states` (text[], default `{OK}`) drives `timeOffLocs()`
  in `src/views/time-off.js`; Settings > Grant & Carryover has the "Florida stores in Time Off" switch. Office and
  no-store people still count as Oklahoma (`rowInLocationScope` with the OK list), so the Time Off super admin keeps
  showing under OK. Florida staged invites were deleted (owner decision); a JSON backup lives only in that day's
  session scratchpad, never in the repo.
- **Sync Exceptions sort (44 → 5).** Every open entry was checked against `pending_invites` (by email, then name)
  and `profiles`. Dismissed with plain reasons: already staged in Users, already has a login, Florida (not in Time
  Off yet), left off on purpose (working notice), LifeLenz placeholder account. The 5 left are Oklahoma people
  with no invite and no login — they need an owner decision, not a dismissal.
- **"Recently actioned" can be cleared without undoing.** New column
  `time_off_exception_dismissals.hidden_from_recent_at` (`schema-timeoff-dismissal-hide-recent-2026-12-19.sql`).
  Clear list sets it; Show cleared brings rows back with their Undo button. The audit trigger logs this as
  `exception.recent_hide` / `exception.recent_unhide`, not as a new dismissal. That day's 39 dismissals were hidden.
- **Measuring the list outside the app:** import the engine + loaders from a CURRENT checkout. An old checkout
  (v6.255) lacked the no-store dismissal key fix and showed two district-level people as still open.
- **Queued follow-up (owner ask):** each Sync Exceptions entry should show a suggested match and why (same email,
  same name at the same store, matching LifeLenz id), or say "No likely match".

## Team view for crew (2026-12-23, owner: "Hide coworker details")
Below GM a coworker is a name plus approved days off, nothing else. GM and above, Time Off admins, and named approvers (for the
people they approve) keep full details; everyone keeps all of their own.
- Rule: `usesTeamView()` in `src/engine/time-off.js`, and `time_off_is_leader()` in the database. Both use the same role ranks; change them together.
- Database: `supabase/schema-timeoff-team-view-2026-12-23.sql`. Crew get teammates only from `time_off_team_days()` and `time_off_team_names()`.
  `time_off_team_names()` also returns role and org key for GM-and-above people: the request form needs them to resolve approvers.
- Any new screen that shows a coworker to crew must read those two functions, not the tables. `TeammateCard` is the crew version of the person card.
- Tests: `src/__tests__/timeoff-team-view-2026-12-23.test.js` (renders the whole panel).

## Invite email message, preview and Copy emails (v6.318, 2026-12-24)

Owner ask: see what invites look like, add a custom message "in the settings or when a batch is setup", and copy batched
addresses for emails sent outside Time Off.

- The sign-in/invite email's subject and HTML live in `supabase/functions/_shared/invite-email.js`. `auth-send-email` sends it and
  the app previews it (`InviteEmailPreview`), so there is one copy of the wording. **Changing the wording needs an
  `auth-send-email` redeploy** (`--no-verify-jwt`).
- Message, plain text, 1,500 characters, escaped: `time_off_comm_settings.invite_message` is the standing one
  (Communications > Settings); `pending_invites.invite_message` is per invite, written by `saveInviteMessage` just before a batch
  goes out. null = use the standing one, '' = none. If the save fails, nothing is sent.
- Only `invite` and `invite_reminder` emails carry it (`inviteMessageFor`), never a routine sign-in link. The function reads it
  separately with a 1s limit, so a failed read sends the email without the message instead of failing the sign-in.
- `src/views/time-off-invite-tools.js` holds the message box, preview and Copy emails modal, used by Users, Bulk Import and
  Settings. Grouping is `src/engine/time-off-email-list.js`; addresses an invite would refuse are left out and named.
- SQL: `supabase/schema-timeoff-invite-message-2026-12-24.sql` (two nullable columns, rollback in its header). It must be in place
  before the app version ships: sending a batch and saving Settings both write the new columns.

## Sender name on invites and sign-in emails (v6.319, 2026-12-26)

Owner: "change the sender name to Time Off". `emailSenderName(timeOffOnly)` in `_shared/invite-email.js` picks the display
name in `auth-send-email`: "Time Off" for Time Off only people, "Meridian" for everyone else (their email is about signing in
to Meridian). The address is unchanged. Other Time Off emails already used "Time Off" (`emailFromName`, `fromName`).
The daily summary email was switched off the same day at the owner's request (`time_off_comm_settings.summary_enabled`);
turn it back on in Communications, Settings when invites start.

## Phone polish (2026-12-28, v6.320)

Owner's iPhone Safari test as a requester. Three findings, all fixed:
- **Zoomed in after sign-in:** iOS zooms into any box under 16px and stays zoomed. `AuthGate.js`'s `TextInput` is 16px; a `pointer:coarse` rule under `[data-timeoff-root]` does the same for Time Off. Pinch zoom stays on.
- **Popup trapped under the tabs, title cut off:** iPhone Safari clips `position:fixed` to a scrolling ancestor. Popups now go through `src/components/TimeOffOverlay.js` (a portal to `<body>` that repeats `[data-timeoff-root]`). **Any new Time Off popup must use `ToModal` or `TimeOffOverlay`.** Vitest draws it in place (`src/test-setup/timeoff-overlay-inline.js`); the real placement is tested in `timeoff-phone-polish-2026-12-28.test.js`. This was not reproducible in Chromium, so a real iPhone is the only proof. The full app's own `ModalShell` popups were not moved.
- **Alert wording:** `noticeHeading()` in `engine/app-notifications.js`: notices about the reader have no store prefix and read "Your time off was approved!"; anything carrying `payload.requestId` (approver) keeps the store. Email and push use the same titles, no `send-push` redeploy needed.

## Save as an app (2026-12-28, v6.321)
Owner asked for baked-in iPhone and Android steps in the invite. `SAVE_AS_APP` in `supabase/functions/_shared/invite-email.js` goes on invites and invite reminders only (`saveSteps`), not on later sign-in emails. iPhone steps follow Apple's iOS 26 and 27 guides (Share may sit behind the menu button by the address); Android follows Chrome's docs ("Add to Home screen", then "Install").
`nameHomeScreenAppTimeOff()` (`src/lib/home-screen-name.js`) renames the saved app to "Time Off" with its own icon (`public/time-off.webmanifest`, `public/icons/time-off-*.png`). It runs in App's Time Off only startup, so people must sign in **before** saving; the email says so. A saved iPhone app keeps its own storage, so the first open asks for email and password. Changing the email text needs an `auth-send-email` deploy as well as a merge.

## Heads-up email and invite contact (2026-12-28, v6.322)
Owner sends a heads-up from their own address first, so the invite itself carries no custom message. The wording is `defaultHeadsUp()` (`src/engine/time-off-heads-up.js`), shown with Copy buttons in Copy emails and Communications > Settings; the app never sends it. The contact name, address and any edited wording are the `org_config` row `timeoff_invite_contact` (admin and owner accounts write; never put the values in this repo). `auth-send-email` reads the same row for the "Questions getting started?" line and falls back to the general wording.
"The address on file in LifeLenz" was measured true for 241 of 258 staged people; the rest are mostly office, maintenance and leadership, who are not in LifeLenz.

## Email limits (2026-12-28)
Resend: free = 100 emails a day (UTC day), over that is refused with 429 and **not queued**; paid = monthly limit only; every recipient counts; 10 requests a second. `Resend Usage Check` workflow (`scripts/resend-usage.mjs`) reports plan and counts (only a send returns the plan, so it sends one email to Resend's test inbox). Measured 2026-12-28: FREE plan, 357 in 30 days, 9 to 21 a day in the last two weeks, about two thirds of it data pull warnings. Supabase sign-in emails have their own cap, `rate_limit_email_sent` = 100 an hour, so more than 100 invites in an hour fail whatever the Resend plan.

## Team Calendar is for approvers (2026-12-28, v6.323)
Owner: "remove team calendar from view of anyone who can only request time off." The tab now shows for Time Off admins, anyone who has the Approvals tab (GM and above, named approvers), and people with My Team, My People or scoped Reports (`visibleTimeOffTabs`). "Off this week" on My Time Off is unchanged. The `tab=calendar` email link follows the same rule.

## Sign-in screens say Time Off (2026-12-28, v6.324)
Owner, from the first real invite: "Need to change Meridian to Time Off", and the "if you need access" note made no sense once in. `src/lib/sign-in-app.js`: before sign-in the screens say Time Off unless this device was last used by someone with the full app (a saved home-screen app starts with empty storage, so nothing remembered means Time Off). The access note is on signed-out screens only. Pilot invite went to an owner-held dummy account marked `is_test`: delivered in seconds, account, balances and Time Off only restriction all correct.

## Changing your sign-in email (2026-12-28, v6.325)
Owner: "what happens if user changes their email here", "let's wire to where we know where original invite was sent in app", "Should also show updated email as well in app".
- Supabase's Secure Email Change is on: ONE hook call carries two links and `auth-send-email` must send both. Field names are crossed (`token_hash_new` = current address, `token_hash` = new address); `emailChangeSends` in `_shared/invite-email.js` is the only place that knows it.
- The sign-in account is the live email. `scripts/lib/timeoff-account-email-sync.mjs` copies it to `profiles.email` hourly (start of `time-off-escalate.mjs`) and writes an `account.email_changed` audit row. My profile reads the sign-in email directly.
- The invite row is never moved by a change, so it keeps the address the invite went to. `loadPendingInvites()` adds `profileId` from `email_log` (kind `invite`), which is what ties an invite to an account after a change. `originalInviteFor` / Invite Status `invitedTo` read it. (An admin's "Fix email", before first sign-in, does move the row: that is a new invite.)
- Someone with an account is shown and reached at their account email (`accountEmail`), ahead of LifeLenz's.
- Time Off job logs carry counts and roles only, never names or addresses.

## Approve and Deny buttons in the approver's email (2026-12-29, v6.326)
Owner: approvers should be able to approve or deny (with a reason) from the email.
- `buildEmailContent` (`send-push/push-targets.js`, also used by the escalation job) adds the buttons only when `payload.requestId` is set, which only approver notices do. Link: `?panel=time-off&req=<id>&act=approve|deny`.
- The link opens a confirm popup (`EmailDecisionModal`, or `DenyReasonModal` for a deny). It never decides on open: mail scanners follow links. The person signs in as usual and the normal decision path and database rules apply; there is no token in the link.
- `send-push` must be redeployed when `push-targets.js` changes. An app without the new link handling just opens the request.

## Sign-in fixes: link bounce, second tab, repeated password (2026-12-29, v6.326)
Owner rule: a password that is set stays set unless the person changes it or an admin forces it.
- supabase-js reports an emailed-link landing as both `INITIAL_SESSION` and `SIGNED_IN`, in either order. `src/lib/fresh-login.js` notes the link's token before `createClient()`, so AuthGate treats either event as a fresh sign-in.
- The fresh sign-in proof is per tab, the session is per browser. A new tab asks open tabs (BroadcastChannel) before asking for a sign-in; once the browser is closed a Time Off-only person still signs in again (owner decision, 2026-12-08).
- That re-ask ends only this browser's session (`scope: 'local'`). An admin-forced sign-in still ends all.
- Every open tab gets the sign-in events, so a second tab used to keep its own set-password screen. It now clears when the password is set elsewhere, the server is asked before the screen is shown, and the current password is accepted.
- 2026-12-29: Help topics open with a **For approvers** section (plus the full guide) for anyone who has the Approvals tab, and non-admin approvers get an **Approver guide** button in the header (admins keep Admin guide). Other users never see either, which keeps the 2026-12-20 rule.
- 2026-12-29 (v6.327): **Change password** is on the Time Off profile (Account card) next to Change email, using the shared `ChangePasswordBtn`. It asks for the current password (`checkCurrentPassword()` in `src/lib/supabase.js`, a throwaway client that stores nothing) whenever the account has `password_set`.
- 2026-12-29 (v6.328): **Guides with pictures.** New `timeoff_employee_guide` (opens from Help for everyone) and pictures + troubleshooting in `timeoff_approving_guide`. A picture is its own line, `![Caption](/guide/name.jpg)`, limited to `public/guide/` by `parseGuidePicture` (`src/utils/kb-article-export.js`), and drawn by the card, Print and the PDF. `GuideDownloads` (`src/views/time-off-invite-tools.js`) sits in the heads-up email box. Pictures use invented people (Jordan Sample, Pat Sample): retake them the same way if a screen changes, never from a real account. While `vacationSelfServiceLocked` is on, the request form takes PTO and holidays only; if that setting changes, update the guide and the Help topic.

## Owners on Time Off only, and balances for admins only (2026-12-29, v6.329)
Owner: the business owners get "Only Time Off", "should be able to do most functions, such as reports and what-not, just not change anything at this time", and "no balance changes except admin right now".
- The app never restricts role `owner`/`admin`, so an owner who should see only Time Off is set up as role **`vp`** + access Time Off only + Position Tag **Owner** or **Operator**. The tag keeps the allotment exemption and keeps them off the weekly coverage email (`isExemptOwner`, `src/engine/time-off-grants.js`). `accessible_locs` must be filled in: only admin/owner read an empty list as all stores.
- `staged-invite-send.js` refuses to send a Time Off only invite whose role is owner or admin.
- `isViewOnlyOwner`: Approvals, Team Calendar, Reports (the sections in `VIEW_ONLY_REPORT_SECTION_IDS`) and view-only Settings. No Users, Record Time Off, Announcements, Communications, My Team or My People. They approve like any other approver. Adding them as a Time Off admin lifts it.
- `schema-timeoff-balances-admin-only-2026-12-28.sql` (applied): only Time Off admins insert or update `time_off_balances` and `time_off_balance_change_requests`. Approving still books the days through the definer trigger. Manager proposals are off in the app too (`BALANCE_PROPOSALS_ENABLED`); turning them back on takes the flag and the policies.
- Checked live through real sign-ins with throwaway accounts (owner, GM approver, employee, Time Off admin): 43 of 43.
- `schema-timeoff-balances-approver-read-2026-12-29.sql` (applied): an approver reads the balance of everyone whose time off they approve, including above-store people based at the Office (99999), which is not in anyone's store list. Read only. Checked through real sign-ins: 18 of 18.
- The invite path was checked end to end for an owner: `invite-ensure-user` writes the Time Off only lock before any email goes out, and the role, tag, stores and pre-set approval steps carry over.

- **Owner / Operator filter (2026-12-29, v6.331):** the role pills on Users and in the announcement Group picker count anyone who
  is an owner by role or by Position Tag (`isExemptOwner`) under Owner / Operator, not VP, because Time Off only owners hold the VP role.
