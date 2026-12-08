# Time Off: Holiday bucket + retroactive grants + vacation-in-lieu-of-PTO + staged/front-loaded grants (2026-12-08)

Owner's original ask, verbatim: *"retroactive pto grant and partial grants need to be built in as
admin level, be able to use vacation time in lieu of pto when pto balance is zero at admin level >
add holiday days to app so they can be accounted for as well, ability to send reminders to users
tho use them in holiday month. holiday requests should be locked to 1 day at a time and do not
carry over month to month. benefits guide outlines which role level gets which holidays. remember,
they do not have to take the actual holiday off, only an extra day off during the holiday month"*

Mid-build follow-up (quoting back an explanation of the pending_invites/handle_new_user pattern):
*"i know i have went back and forth on this, but why can't we front load grants prior to them
logging in. would solve a lot of potential issues"* -- this expanded scope to also front-load
grant AMOUNTS onto a pending invite, not just role/store.

## What shipped

1. **Partial grants** -- already worked before this dispatch (the Adjust editor already takes an
   arbitrary free-text number). No code change needed; confirmed by reading it first.
2. **Retroactive grants** -- `src/views/time-off.js`'s `AdminUsersTab` Adjust editor now carries
   its own `form.year` (defaulting to the current year), with a small `<select>` (current year
   ±2/±1/+1) shown while editing. Switching the year re-reads THAT year's existing balance
   (`balancesForYear`/`retargetEditYear`) so an admin correcting a prior year sees the real prior
   number, not a blank default. `save()` writes to `form.year`, not a closed-over `year` constant.
3. **Vacation-in-lieu-of-PTO, per-request admin override** -- `decideTimeOffRequest()`
   (`src/lib/supabase.js`) takes an optional `overrideBucket`. When approving (`status:'approved'`)
   and `overrideBucket` differs from the request's current bucket, the SAME `update()` call that
   flips `status` also rewrites `bucket` -- this matters because `enforce_time_off_balance()`'s
   trigger reads `NEW.bucket` when it books the days-used draw-down, so the floor-check and
   draw-down run against the NEW (vacation) balance instead of the old (zero) PTO one, with zero
   SQL changes needed. `ApprovalsTab` computes `vacationInLieuInfo(r)` per pending request (only
   when `r.bucket==='pto'` AND the real PTO balance for that request's year can't cover it) and
   shows a warning banner + an "Approve w/ Vacation in lieu" button, but ONLY when the vacation
   balance genuinely covers it too -- this is explicitly a PER-REQUEST override (the user's own
   answer to "policy toggle vs per-request", not a blanket "always substitute" switch.
4. **Holiday bucket** -- new third `time_off_balances`/`time_off_requests` bucket, built from the
   real 2027 MCDOK Manager Benefit Guide PDF (read in full, not summarized from memory):
   - 3 holidays: Memorial Day (May), Thanksgiving (November), Christmas (December) -- fixed months,
     no moving-holiday date math needed anywhere.
   - "An extra day off within the month of the holiday," not the literal date.
   - Exactly 1 day, never a range.
   - Forfeited if unused that month, no carryover.
   - Cannot be adjacent to a vacation or PTO request.
   - Eligibility: **GM/Area Supervisor (JTC 00045, 00541, 00641) only** -- the ONLY tier the
     document explicitly names for holidays, in its own per-tier bullet list (Certified Shift
     Manager, Hourly Assistant/Dept Manager, Salaried Assistant Manager each have their own
     explicit list and none mention holidays). OM/DO/VP are deliberately NOT given holiday
     eligibility -- the guide's vague "other designated salary employees" phrase never resolves to
     a distinct tier. Also gated behind the same `yearsOfService >= 1` tenure check vacation/PTO
     already use, as an assumption (the document shares the "benefits-eligible" framing across all
     three but doesn't separately restate a tenure rule for holidays) -- flag if that's wrong.
   - `src/engine/time-off-grants.js`: `holidaysPerYear` added to every `GRANT_TABLE_BY_JOB_CODE`
     entry (3 for the GM/AS codes, 0 elsewhere), `computeAutoGrantEntitlement`/
     `autoGrantForRosterRow`/`grantTableSummary`/`jobCodeTableFromTiers` all carry it through. New
     `HOLIDAY_MONTHS`/`HOLIDAY_MONTH_SET`/`holidayLabelForMonth`.
   - `src/engine/time-off.js`: `holidayMonthInfo`/`holidayMonthAlreadyUsed`/
     `holidayAdjacencyConflict` -- pure pre-submit validation helpers, mirrored by real DB
     enforcement (see schema below) so the UI warning and the actual floor are the same rule
     stated twice, not one trusting the other.
   - `src/views/time-off.js`'s `RequestTab`: a Holiday pill (shown only when the viewer actually
     has a holiday balance), End-date auto-locked to Start (1 day only), live warning banners for
     wrong month / already-used-this-month / vacation-PTO-adjacency, submit disabled while any of
     those are true.
   - `applyAutoGrantsTo()` (both Users & Balances and the Eligibility Worksheet's bulk apply) now
     also grants the holiday bucket when `auto.holidaysPerYear > 0`.
   - Grant & Carryover screen: the per-title benefit table (both the read-only approver view and
     the admin-editable one) and the category add/edit form now show/edit Holiday days/year.
     `saveTimeOffBenefitTier`/`loadTimeOffBenefitTiers` (`src/lib/supabase.js`) carry
     `holidayDaysPerYear`/`holiday_days_per_year` through (the load side was silently dropping this
     column even after the migration added it -- fixed in the same pass).
   - **Schema** (`supabase/schema-time-off-holiday-2026-12-08.sql`, RUN LIVE and verified via the
     Management API, not just written): both bucket CHECK constraints widened to admit `'holiday'`;
     `time_off_requests_holiday_one_day_check` (`start_date=end_date and days_requested=1`);
     `time_off_requests_holiday_month_check` (month in 5/11/12); a partial UNIQUE index
     `time_off_requests_holiday_one_per_month_idx` on `(person_id, year, month)` where
     `bucket='holiday' and status in ('pending','approved')` -- this is what makes "forfeited, no
     carryover" structural rather than needing a background job (you simply cannot have two live
     holiday requests in the same month, and a closed month can't be backdated into through normal
     request UX); a `BEFORE INSERT OR UPDATE` trigger `enforce_holiday_adjacency()` that blocks a
     holiday request whose date falls immediately before/after an existing live vacation/PTO
     request for the same person; `time_off_benefit_tiers.holiday_days_per_year`, seeded to 3 for
     the GM/Area Supervisor row.
5. **Front-loaded ("staged") grants, before first login** -- owner's mid-build follow-up.
   `time_off_balances.person_id` is an FK to `profiles.id`, itself an FK to `auth.users.id` -- a
   balance row structurally cannot exist before the recipient's first sign-in creates that
   `auth.users` row (this chain is load-bearing for RLS identity everywhere in the app, not
   changeable). But `pending_invites` + `handle_new_user()` already closed exactly this window for
   role/accessible_locs/position_tag (`schema-pending-invites-2026-12-08.sql`, same day, earlier
   dispatch) -- this extends that proven mechanism to grant AMOUNTS too:
   - `RosterInviteModal` (`src/views/time-off.js`) computes `autoGrantForRosterRow()` the same way
     "Apply Auto Grants" already does, and when `auto.eligible`, builds a `stagedGrant = {loc,
     year, vacationDays, ptoDays, holidayDays}` passed through `sendRosterInvite()` ->
     `stagePendingInvite()`.
   - `pending_invites` gets 5 new nullable columns: `staged_loc`, `staged_grant_year`,
     `staged_vacation_days`, `staged_pto_days`, `staged_holiday_days`
     (`supabase/schema-pending-invites-staged-grants-2026-12-08.sql`, RUN LIVE and verified).
     `staged_loc` matters specially: `time_off_balances.loc` is `not null` ("home store at time of
     grant"), so an empty-string placeholder would silently hide the row from every loc-scoped
     admin's RLS-filtered queries -- caught and fixed before running anything, not after.
   - `handle_new_user()` rewritten to, in the SAME transaction that creates the `profiles` row,
     conditionally insert up to 3 `time_off_balances` rows (vacation/pto/holiday) from the staged
     values, each independently guarded by its own non-null check plus the shared
     `staged_grant_year is not null and staged_loc is not null` precondition. `grant_source:'auto'`
     matches `applyAutoGrant()`'s own convention exactly, so a later manual edit still always wins.
   - Entitlement is computed ONCE, client-side, at staging time (never re-derived as SQL logic in
     the trigger) -- same "don't duplicate entitlement logic in two places" reasoning the sibling
     role/store staging already established.
   - **Deliberately scoped to `RosterInviteModal` only this pass.** `AddUserManuallyModal` and
     `BulkImportTool` don't currently have `hireDateByKey`/`jobCodeTable` wired into their own
     props -- wiring all three properly in one pass risked being rushed. Follow-on, not a silent
     gap: those two still work exactly as before (no staged grant, falls back to Apply Auto Grants
     after login, same as always).
6. **Holiday-month reminders** -- `src/engine/time-off.js`'s `holidayReminderCandidates()` (pure:
   gates on `today`'s month actually being May/Nov/Dec, finds anyone with available holiday days
   and no live request yet this month) + `scripts/time-off-holiday-reminders.mjs` (same
   service-role-client-reads/engine-decides/script-writes shape as the pre-existing
   `time-off-escalate.mjs`) + `.github/workflows/time-off-holiday-reminders.yml` (weekly, Monday
   14:23 UTC -- the engine's own month gate makes it a safe no-op the other 9 months). Added to
   `sync-failure-watch.yml`'s watch list and `src/engine/pull-catalog.js`'s Settings > Data Pulls
   catalog (category `notifications`, `cronTickMinutes:10080`), matching `time-off-escalate.yml`'s
   own precedent exactly.
   - **Known gap, flagged rather than silently worked around:** this inserts the in-app BELL
     notification only. Real push/email delivery needs calling the `send-push` edge function,
     which requires a signed-in user JWT (it verifies a real session) -- `scripts/sage-run.mjs` has
     one via a dedicated `SAGE_RUNNER` service account, but that account/secret is SAGE-specific,
     and no equivalent runner credential exists for this job. Minting one is a credential decision
     for the owner (new Supabase auth user + GitHub secret), not something to invent silently here.
     The bell alone still delivers the real reminder; push/email is a clean follow-on once that
     credential exists.

## Deliberately NOT done this pass (scoped out, not silently missed)

- **Users & Balances table / Eligibility Worksheet dense columns** -- both use a fixed-width CSS
  grid (`COLS` constant) explicitly documented as having caused a real alignment-drift bug before
  it was made fixed-width; adding a 6th/7th column for a benefit only ~2 job titles get risked
  reintroducing that exact bug for low value. Holiday balances ARE visible via My Time Off (fully
  generic bucket rendering) and the Grant & Carryover per-title table.
- **`timeOffUtilizationReport()`'s vacation/PTO-specific breakdown fields**
  (`vacationGranted`/`ptoGranted`/etc., `src/engine/time-off.js`) were NOT extended to a third
  `holidayGranted`/`holidayUsed` pair. That function's own 2026-12-07 comment says it was built
  specifically to "distinguish vacation from pto" -- extending it symmetrically to 3 buckets
  touches the combined `granted`/`used` totals, the at-risk-of-forfeiture calc, and every CSV
  export built on it. `timeOffDetailReport`/`timeOffComprehensiveReport` (the REQUEST-side report,
  not balance-utilization) already handle holiday correctly with zero changes, since they read
  `r.bucket` generically off real request rows.
- A React-render test for the retroactive year-selector UI itself (vs. the pure I/O/engine tests
  that exist) -- the underlying write path (`saveTimeOffBalance`) is already exercised generically
  elsewhere; this is a thin `useState` wire-through, verified by a clean build, not independently
  render-tested.

## Verification

- Both SQL migrations run live via the Supabase Management API and independently re-measured
  (constraint defs, the partial index, the trigger, the 5 new `pending_invites` columns, the new
  `time_off_benefit_tiers` column, the seeded 3 for GM/Area Supervisor) -- not just a clean HTTP
  status, per CLAUDE.md's "measure it, don't reason about it" rule.
- `decideTimeOffRequest`'s `overrideBucket` driven through the real in-memory Time Off backend
  (`src/test-utils/fake-time-off-supabase.js`, which models `enforce_time_off_balance()` line for
  line): a negative-control test proves the SAME request fails with "Insufficient pto balance"
  when approved WITHOUT the override, and succeeds drawing from vacation when approved WITH it --
  not just that a column got written.
- `stagePendingInvite`'s 5 new columns, same harness: loc zero-stripping, a holiday-ineligible
  grant leaving `staged_holiday_days` null (not 0), and no-`stagedGrant`-at-all leaving all 5 null
  (backward compatible with every invite sent before this feature).
- 25 pure-logic tests covering the full benefit table / HOLIDAY_MONTHS / the 3 validation helpers /
  `holidayReminderCandidates`.
- Full suite: 1075 files, 10163 tests, all passing (two pre-existing tests needed updating for
  the new `holidaysPerYear`/new workflow file -- both legitimate, not papered over: a
  `jobCodeTableFromTiers` shape-equality test now expects the new field, and `pull-catalog.js`
  got a cataloged entry for the new scheduled workflow).
- `npm run build`: clean, within the 850 KB eager-payload budget (768.84 KB, 81 KB headroom).
