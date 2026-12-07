# Time Off: Eligibility Worksheet + promotion-date tracking (2026-12-07)

Owner ask, verbatim: "Need to research and wire in also. From roster, start dates. Job title
start dates. Keep track of that in the profiles. Also maintenance job title are eligible for time
off, check policy and see what you find. Build way to add eligible employees by searching and
importing rather than manual entry, or use manual entry and auto match somehow to full roster.
Give me a report to show who, by data we have, is eligible for time off benefits and what they
are by location and patch etc. make it a useable worksheet to manage with overrides... printable
and well formatted with place to manually adjust and be used to bulk update (where did that go by
the way) in app by admin."

## What was already there (measured before building anything)

- The per-title benefit-guide engine (`GRANT_TABLE_BY_JOB_CODE`, `computeAutoGrantEntitlement`,
  `autoGrantForRosterRow` in `src/engine/time-off-grants.js`) was fully live, wired into Users &
  Balances' "Apply Auto Grants" button -- that IS the "bulk update" the owner was asking "where
  did that go" about. It was just scoped to people who already have a login (`row.personId` set),
  and buried in Users & Balances rather than its own report.
- "Invite from Employee Roster" (`RosterInviteModal`) + "Link LifeLenz identity"
  (`LinkIdentityModal`) already substantially covered "search and import rather than manual
  entry" -- for manager-tier candidates, one at a time.
- Hire date (`lifelenz_employee_roster.hire_date`) and job title (`job_title_code`) existed but
  only on a table RLS-gated to Owner/Admin/DO (wage-adjacent) -- a Time Off Admin who wasn't one of
  those three roles got zero rows and the auto-grant engine degraded to "no suggestion."
- No promotion-date signal existed at all, even though the real benefit guide text says
  eligibility is granted "the following year of hire OR PROMOTION date" -- the engine only ever
  anchored on original hire date.

## Maintenance eligibility -- measured, not guessed

Job codes `00670` (Backup Maintenance) and `00671` (Maintenance) are confirmed real, live LifeLenz
codes (`memory/finding-time-off-auto-grants-2026-12-06.md`, `perf-review-data-sourcing.md`) but are
**not in `GRANT_TABLE_BY_JOB_CODE`** -- same bucket as Crew (`00650`) and Crew Trainer (`00648`):
hourly, non-management titles. The source document is literally the "2027 **Manager** Benefit
Guide" -- it may simply not cover hourly titles at all, the same way the manual's own separate
"unspecified-JTC hourly managers -- 2 PTO" catch-all row was already flagged as deferred (not
enough info to know its exact scope). **Not resolved here, deliberately** -- the Eligibility
Worksheet surfaces any unmapped job code with no org-wide fallback as a plain "Not in benefit
guide" status (a banner also names the gap), rather than inventing a vacation/PTO number. If
Maintenance is supposed to be eligible, the owner needs to supply the real schedule (vacation
weeks-by-tenure + PTO days/year) -- same as the three `unconfirmedLive` codes already flagged in
`time-off-grants.js`.

## What was built

1. **`profiles.hire_date` / `profiles.job_title_code` / `profiles.job_title_started_at`**
   (`supabase/schema-profiles-roster-dates-2026-12-07.sql`, run live via Supabase Management API,
   verified against `information_schema.columns`) -- denormalized off the wage-gated roster table
   so eligibility works for any admin. Populated by `scripts/lifelenz-pull.mjs`'s new
   `backfillProfilesFromRoster()`, called once per store batch in `pullEmployeeRoster()`, for any
   roster row that resolves to a real (non-synthetic) person_key with a matching `profiles.person`.

2. **Job-title-change detection** -- `computeJobTitleChanges()` (new, `src/engine/lifelenz-roster-
   status.js`, mirrors `computeRosterStatusChanges`'s prior-row diff pattern exactly, 7 tests).
   Logged into the SAME `lifelenz_roster_status_changes` table (not a new table) via a widened
   `change_type` CHECK + new `prior_job_title` column
   (`supabase/schema-lifelenz-job-title-change-2026-12-07.sql`, also run live and verified).
   `resolveJobTitleStartDates()` (new, in the pull script) reads the most recent such event per
   person, falling back to `hire_date` when none has ever been observed.

   **Honest limitation, stated plainly:** job-title-change tracking starts 2026-12-07. This is
   NOT a backfilled promotion history -- for anyone promoted before this shipped,
   `job_title_started_at` equals `hire_date` until their NEXT real title change is detected going
   forward. Over time this self-corrects as real promotions get recorded.

3. **`eligibilityAnchorDate({hireDate, jobTitleStartedAt})`** (new, `time-off-grants.js`, 3 tests)
   -- prefers the promotion-date signal over hire date when one exists, per the manual's own
   "hire OR promotion date" wording. `autoGrantForRosterRow()` extended (backward compatible, 4
   new tests) with an optional `profileDatesByPersonId` param tried FIRST for hireDate/jobTitleCode
   (ahead of the old wage-gated `hireDateByKey`) and as the ONLY source for the promotion signal.
   Wired into BOTH Users & Balances' existing "Apply Auto Grants" (now gets wider coverage, for
   free, with zero behavior change for anyone it already worked for) and the new worksheet below.

4. **Eligibility Worksheet** (`AdminEligibilityTab`, new Reports sub-tab "Eligibility",
   `src/views/time-off.js`) -- every roster row (login or not), computed entitlement, status
   (Eligible / Not yet eligible / No start date on file / Not in benefit guide / Org-wide default
   / Granted-with-override), grouped by location or flat, scoped via the SAME shared scope card
   (incl. the "Custom" multi-location tier) every other report already uses. Inline "Override"
   writes via the existing `saveTimeOffBalance` (same never-silently-overwritten mechanic). "Apply
   Auto Grants" button is ALSO here now, scoped to whatever's currently filtered -- same
   never-clobber-a-real-balance guard as the Users & Balances original. "🖶 Print" reuses
   `printReportHTML`. 8 rendered tests
   (`src/__tests__/dispatch-timeoff-eligibility-worksheet-2026-12-07.test.js`).

5. **`AddUserManuallyModal` roster-match hint** -- typing a name shows up to 5 possible matches
   among unlinked (`!personId`) roster candidates (substring, case/whitespace-insensitive, 3+
   chars), nudging the admin toward "Invite from Employee Roster" instead of creating a
   disconnected duplicate identity. Someone who already has an account is never flagged (not a
   duplicate risk). 4 new tests in `dispatch-time-off-admin-ia-reports-2026-12-06.test.js`.

## Deliberately NOT built this pass

- A richer "pull EVERY historical job-title change retroactively" backfill -- there is no source
  for that; see the honest-limitation note above.
- Resolving the Maintenance/hourly-title benefit-guide gap -- a real policy question for the
  owner, not an engineering call.
- Widening `profiles`' own SELECT RLS for non-`admin`-role Time Off Admins (measured: it's
  `auth.uid()=id` OR `role='admin'` only, schema.sql's "profiles: admin all" policy literally
  checks `role='admin'`, not `'owner'` either) -- out of scope for this ask, and the existing
  Time Off admin surfaces already work via whatever mechanism they currently do (not re-diagnosed
  here); flagged for whoever next touches profiles-wide read access, not fixed blind.
