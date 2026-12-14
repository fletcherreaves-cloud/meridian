# Plan: 4-pay-period trailing average hours/day for the Payroll Entry List (2026-12-14)

## Owner ask (verbatim)
"for the pay period report that we will use to send time off to our payroll manager. We need to
wire in the ability for all hourly based Employees to do a four pay period look back to determine
their average hours worked per week and calculate that down to average hours per day based off of
the weekly average based off of a five day work week. That will match how they get awarded the
equivalent of days off and pay per policy."

This replaces, for hourly employees only, the Payroll Entry List's flat admin-set `hoursPerDay`
day→hours conversion with a real trailing average computed from QSRSoft's own pay history.

## Decisions already made (owner-confirmed, AskUserQuestion, 2026-12-14 — do not re-ask)
1. **Hourly classification**: use the existing benefit-tier system (`time_off_benefit_tiers` /
   `jobCodeTableFromTiers`/`roleTableFromTiers` in `src/engine/time-off-grants.js`). Tier label
   containing "Salaried", or the "GM / Area Supervisor (Dept 30)" tier, = salaried; everything else
   (including "Certified Shift Manager") defaults to hourly. **The owner will supply an exception
   list for a handful of Assistant GMs who are hourly vs. salaried against the tier default** — the
   mechanism needs a per-person override that wins over the tier default; he hadn't sent the actual
   names as of this writing. Build the override plumbing (e.g. a `payBasisOverrides` map, same
   pattern as `policies.unitsByBucket`) now; the list itself and any small settings UI to edit it can
   follow once he sends it, or he can tell this session the names directly and they get added then.
2. **New-hire fallback**: average whatever closed pay periods exist (1, 2, or 3) rather than waiting
   for a full 4. Never block on a fixed period count.
3. **Scope**: this real, data-driven figure applies **only to the Payroll Entry List** (the report
   sent to the payroll manager). Balances Report / Detail Report keep showing the flat admin-set
   conversion for now. Owner said he's intrigued by widening this and may ask later — don't assume
   it stays narrow forever, but build only the narrow version now.

## The math (not yet implemented — spec only)
- Pull the 4 most recent CLOSED (`is_final !== false`) pay periods for the person from
  `qsr_employee_pay_period_history` (sum BOTH `pay_type` rows — Regular + Overtime — per period;
  "average hours worked" should include OT).
- Sum `total_hours` across those periods; sum each period's real week-span
  (`(period_end - period_start + 1) / 7`, not an assumed-biweekly constant, since `period_end` is
  nullable/open-ended in the schema).
- `avgHoursPerWeek = totalHours / totalWeeks`; `avgHoursPerDay = avgHoursPerWeek / 5` (explicit
  five-day-week policy basis, per the ask).
- Feed `avgHoursPerDay` into the existing `fmtDaysCount`/`toDisplayAmount` formatters
  (`src/engine/time-off.js`) by cloning the relevant bucket's `policies.unitsByBucket[bucket]`
  object with `hoursPerDay` overridden to this computed value, per row — reuses the existing
  formatter untouched rather than forking it.

## The real blocker: identity bridge (2026-12-14, unresolved)
`qsr_employee_pay_period_history` is keyed by QSRSoft's `geid`. Time Off's Supabase `profiles` have
no stored `geid`. Measured directly before writing this:

- `src/lib/supabase.js`'s `loadProfileRosterDates()`/`loadLifelenzHireDates()` already resolve
  `profiles.job_title_code`/`hire_date` from a LifeLenz identifier (`person_key`) via a daily pull
  job (dispatch #148) — this is enough for the HOURLY-CLASSIFICATION half of this feature (job title
  code is all `jobCodeTableFromTiers` needs), with **no geid required**.
- But nothing in this codebase has ever joined a Supabase profile to QSRSoft's `geid` specifically.
  Every existing `geid`-keyed consumer (punch times, pay-period history, employee tenure, shift
  manager monthly) either already has `geid` on the row it reads (data arrives geid-keyed from
  QSRSoft directly) or deliberately avoids resolving geid→name→profile (see
  `loadEmployeeTenure()`'s own comment: `full_employee_name` is intentionally NOT selected — "an
  unfetched column is the safest way to avoid it drifting into a panel later"). There is no
  precedent in this app for a safe, already-trusted geid↔profile bridge to copy.
- Asked the owner directly whether QSRSoft's `geid` equals the LifeLenz identifier his daily pull
  already resolves to a profile. His first answer: "If we need to create a new pool on LifeLenz to
  simplify this, we can do so when I'm back at the Mac." Follow-up (same day, while traveling): "I'm
  not certain if the GID passes between QSR Soft and LifeLenz I would assume it does but... my best
  suggestion should be for you to just try it and see if you can match them."

## ✅ MEASURED 2026-12-14 — they do NOT share an ID space. Confirmed live, not assumed.
Queried both tables directly (service-role REST, same store, `loc=0003708`):
- `qsr_employee_pay_period_history.geid` real values: `19288885`, `12619773`, `12688952`,
  `200147688` — short numeric strings (7-9 digits), QSRSoft's own corporate GEID format.
- `lifelenz_employee_roster.person_key` real values at the SAME store:
  `01a10dcd-36b5-704c-b0cf-865c8a8f98e0`, `01986719-dd15-7920-9d6d-108a0cfbe567`,
  `01a10c75-c60b-7650-a9f6-8efc3334c1bb` — UUIDs. Confirmed by `scripts/lifelenz-pull.mjs`'s own
  schema header (`schema-lifelenz-employee-roster.sql`): `person_key` is LifeLenz's own internal
  `assignedEmploymentId` from `lifelenz_shift_assignments` — a scheduling-system-generated id,
  never sourced from a GEID field at all. Numeric-string vs. UUID: there is no collision possible,
  and no amount of LifeLenz-side "pool" configuration changes that — they are architecturally two
  separate identifier systems, not a shared id that merely needs exposing.

**So: we build the matching connector**, per the owner's own stated fallback. The existing,
already-trusted pattern to copy is `scripts/lifelenz-pull.mjs`'s `resolveRosterPersonKeys()`: match
by (loc, normalized name) first; when that fails, fall back to a unique (loc, job_title_code,
hire_date) match; flag anything not a clean name match (`matched_by` breadcrumb) rather than
treating it as settled. Point the same approach at `qsr_employee_tenure` (which has geid + a
full-employee-name column, server-side only — never select the name into anything client-reads;
see that loader's own comment on why it already withholds it) to resolve `geid` for a Time Off
profile, server-side, in a pull script with service-role access — same posture as dispatch #148's
existing hire-date/job-title backfill job, which solves the identical shape of problem already.
Persist ONLY the resolved mapping (e.g. a `geid` column added to `profiles`, or a small dedicated
link table) — never a raw name — to the client-readable side.

## Status: BUILT (2026-12-14, Wren's dispatch) -- not yet applied live, pending owner review
Everything below shipped in one PR off `claude/meridian-pm-onboarding-l5heel`. The owner still
needs to independently review the diff and run the two new SQL migrations before any of this is
live -- nothing here is applied to production Supabase yet.

**Identity bridge (the real blocker this plan doc was written around):**
- `scripts/lib/geid-match.mjs` -- pure two-pass matcher (exact loc+name, then a job-code+optional-
  hire-date fallback for anyone name matching misses), copying `scripts/lifelenz-pull.mjs`'s own
  `resolveRosterPersonKeys()` pattern for the identical shape of problem. Job codes are compared
  numerically so QSRSoft's numeric `jobTitleCode` (e.g. `647`) matches profiles'/LifeLenz's padded
  text form (`'00647'`).
- `supabase/schema-qsr-geid-link-2026-12-14.sql` (NOT YET RUN) -- new `qsr_geid_link` table,
  `{tenant_id, profile_id, loc, geid, matched_by, updated_at}`, RLS mirrors
  `qsr_employee_pay_period_history`'s own role gate (admin/owner/do) + `accessible_locs`. Written
  only by service-role; no name column exists on this table at all.
- `scripts/qsrsoft-employee-roster-pull.mjs`'s `backfillGeidLinks()` -- runs after `upsertTenure()`
  every pull, reads `qsr_employee_tenure`'s name/job-code/start-date (server-side only, same
  service-role key, never exposed to a client-facing table) against single-store `profiles` rows,
  and upserts the resolved matches. Degrades to a warning (never blocks the tenure write that
  already succeeded) if the migration above hasn't been run yet.

**The hours-calc math** -- `src/engine/payroll-hours.js`'s `trailingAvgHoursForPeriods()` /
`avgHoursPerDayByGeid()`: sums Regular+Overtime per period, takes the 4 most recent CLOSED
(`isFinal !== false`) periods (or fewer, per decision #2 -- a new hire with 1-3 closed periods
averages what exists), real week-span per period (`(end-start+1)/7`, never an assumed-biweekly
constant), `avgHoursPerWeek / 5` for the explicit five-day-week basis. A period missing a real
`periodEnd` (in-progress) is dropped, never guessed at.

**Classification (decision #1)** -- `src/engine/time-off-grants.js`'s `classifyPayBasis()` /
`tierLabelForJobCode()` / `isTierLabelSalaried()`: tier label containing "Salaried", or the exact
"GM / Area Supervisor (Dept 30)" label, = salaried; everything else (including an unmapped job
code, or none at all) = hourly by default. `payBasisOverrides` (per-person map, `{personId:
'hourly'|'salaried'}`) wins unconditionally when present and valid -- the plumbing the owner asked
to have ready ahead of his actual exception list. Persisted as a new
`time_off_policies.pay_basis_overrides` jsonb column
(`supabase/schema-time-off-pay-basis-overrides-2026-12-14.sql`, NOT YET RUN), same shape as the
existing `units_by_bucket` column, read/written by `loadTimeOffPolicies`/`saveTimeOffPolicies`. No
settings UI to edit this map yet -- intentionally deferred until the owner sends the actual list of
names (he can also just tell a future session the names directly).

**Wiring into the Payroll Entry List (decision #3 -- scoped here only)** --
`src/engine/payroll-hours.js`'s `classifyAndAverage()` is the one place both
`AdminPayrollEntryTab`'s on-screen list and its CSV/PDF export (`payrollManualEntryListCsvRows`)
resolve a row's effective display policies, so the two can never disagree. Reuses
`fmtDaysCount`/`toDisplayAmount` completely unchanged (clones `policies.unitsByBucket[bucket]`
with `hoursPerDay` overridden) -- never forked. A substituted real average is visibly flagged
("(avg)" badge on-screen, "(trailing avg)" suffix in the CSV/PDF) whenever it actually changes
what's displayed (i.e. the bucket's effective display unit is hours) -- per this repo's own
standing rule that a newly-automated figure must name its basis, never silently apply it. Every
existing call site that omits the new options behaves byte-identical to before (verified by a test
that re-asserts the pre-dispatch fixture/expectation verbatim).

**Tests:** `src/__tests__/payroll-hours-trailing-average-2026-12-14.test.js` (the math + the
classification, 1-3-period partial history, isFinal edge cases, override plumbing),
`src/__tests__/geid-match-2026-12-14.test.js` (both matching passes, ambiguous/unresolved
discipline, hire-date cross-check semantics), and
`src/__tests__/dispatch-payroll-entry-list-trailing-avg-2026-12-14.test.js` (the actual wiring:
an hourly row gets the real average, a salaried row never does even with one on the map, backward
compatibility for every pre-existing call site). 44+ new tests, all passing; full suite re-run
before the PR, see the PR body for the exact count.

**What's still open, deliberately:**
- Neither new SQL migration has been run against production Supabase yet -- the PR body says
  exactly what to run and how to verify.
- No admin UI for `pay_basis_overrides` yet (plumbing only, per decision #1's own scoping).
- The geid-link backfill only runs on `qsrsoft-employee-roster-pull.mjs`'s regular schedule --
  the first real `qsr_geid_link` rows won't exist until that workflow runs again after the
  migration is live.
