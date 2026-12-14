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

## Status: dispatched to Wren (2026-12-14, background)
Identity-bridge build + the hours-calc engine + wiring into the Payroll Entry List, in one dispatch.
Classification half (tier/role → hourly/salaried, override plumbing) has no identity blocker and
can ship as part of the same PR.
