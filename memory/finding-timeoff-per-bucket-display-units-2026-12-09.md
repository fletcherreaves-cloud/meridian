# Time Off: per-bucket display units (2026-12-09)

## The ask (verbatim)
"For Display units in Time Off settings, make it for each time off type (vacation, PTO and
holiday) I will probably change PTO to hourly. But want flexibility to do so on any."

This widens the single flat `time_off_policies.display_unit`/`hours_per_day` pair (shipped
2026-12-07 — see `memory/finding-timeoff-hours-days-setting-2026-12-07.md` if it exists, or
`dispatch-timeoff-display-units-2026-12-07.test.js`'s own header) to an independent per-bucket
choice.

## Bucket list used
`BUCKET_LABEL` in `src/views/time-off.js` actually has **4** keys: `vacation`, `pto`, `unpaid`,
`holiday`. Checked `schema-time-off.sql` and `engine/time-off.js` before assuming the task's
"vacation/pto/holiday" list was complete: `unpaid` is confirmed **never balance-backed** (its own
header comment: "the unpaid bucket is never balance-backed — admin-award-only, no grant/accrual
of its own"), so there is no balance/request-length figure to apply a display unit to for it. The
new per-bucket Settings UI and the `UNIT_BUCKETS` constant cover exactly the 3 real accrual
buckets: `vacation`, `pto`, `holiday`. No 4th bucket (e.g. a separate "vacation in lieu" id) exists
— "vacation in lieu" is PTO-bucket requests covered by the `vacation` bucket's own balance, not a
distinct bucket (see `vacationInLieuInfo()` in `engine/time-off.js`).

## Data shape decision
`time_off_policies` is a **flat-column table**, not a JSONB policy blob — confirmed by reading
`supabase/schema-time-off.sql`'s `create table` before deciding anything. There was no existing
JSON sub-object to extend by just adding keys.

Rather than 6 new flat columns (`vacation_display_unit`/`vacation_hours_per_day`, `pto_*`,
`holiday_*`), added **one** new JSONB column, `units_by_bucket`, holding
`{ [bucket]: { displayUnit: 'days'|'hours', hoursPerDay: number } }` for only the buckets an
admin has actually overridden. This avoids a 6-column migration for a setting that will often
only ever be touched for one bucket (PTO, per the owner's own stated plan), and keeps the
read/write shape symmetric with how `_unitsFor()` needs to look it up (one key, one bucket).

JS-side camelCase: `policies.unitsByBucket`. DB-side snake_case: `time_off_policies.units_by_bucket`
(JSONB). Mapped in `loadTimeOffPolicies`/`saveTimeOffPolicies` (`src/lib/supabase.js`), same
convention as every other field on that row.

## Fallback behavior (backward compatibility)
Every existing `time_off_policies` row already has the old flat `display_unit`/`hours_per_day`
columns set (the 2026-12-07 one-global-setting era). `units_by_bucket` is new and starts
NULL/absent for every existing row — intentionally: a bucket missing from the map is not an
error, it means "inherit the flat setting," so an org that has never visited the new per-bucket
Settings UI sees **exactly** what it saw before. Nothing resets to `'days'` silently.

The single place this fallback is decided is `_unitsFor(policies, bucket)` in
`src/engine/time-off.js`:
1. If `bucket` is given and `policies.unitsByBucket[bucket].displayUnit` is `'hours'` or `'days'`,
   use it (plus that override's own `hoursPerDay`, falling back to the flat `hoursPerDay` if the
   override only set `displayUnit`).
2. Otherwise fall back to `policies.displayUnit`/`policies.hoursPerDay` (the pre-existing flat
   fields), exactly the pre-2026-12-09 behavior.
3. `bucket` itself is optional on all four formatters (`displayUnitLabel`/`toDisplayAmount`/
   `fmtDaysAmount`/`fmtDaysCount`) — omitting it skips straight to step 2, unchanged from the
   function's pre-2026-12-09 signature, so a call site that is never updated to pass a bucket
   keeps its exact old behavior rather than losing bucket awareness silently.

## Formatter signature change
All four formatters gained an **optional third parameter**, `bucket`:
`fmtDaysAmount(days, policies, bucket)`, `fmtDaysCount(days, policies, bucket)`,
`displayUnitLabel(policies, bucket)`, `toDisplayAmount(days, policies, bucket)`.

Updated every real call site in `src/views/time-off.js` (grepped `fmtDaysAmount(`/`fmtDaysCount(`/
`displayUnitLabel(`/`toDisplayAmount(` — 30 call sites total) to pass the bucket already in scope
there: the state variable `bucket` inside `RequestTab`'s form, `b.bucket`/`r.bucket` while
iterating a balance/request row, or a literal `'vacation'`/`'pto'`/`'holiday'` where the figure is
for a specific bucket regardless of what's otherwise in scope (e.g. the vacation-in-lieu banner's
`vil.ptoAvail`/`vil.vacAvail`, which are each a SPECIFIC bucket's number, not `r.bucket`'s —
using `r.bucket` for both would have mislabeled one of them whenever PTO and Vacation have
different display units). No call site was left on the 2-arg form deliberately for "no bucket in
scope" reasons — every one of the ~30 had a real bucket to pass.

## Settings UI
`AdminGrantCarryoverTab`'s single "Display units" `SegmentedPills` + conditional "Hours per day"
input is now three independent blocks (`UNIT_BUCKETS` — Vacation/PTO/Holiday), each reusing the
same `SegmentedPills` component and visual pattern, each writing/reading
`form.unitsByBucket[bucket]` with the flat setting as the inherited starting value. The read-only
summary line (`AdminGrantCarryoverTab`'s `readOnly` branch, for an approver viewing Settings
without edit rights) was updated the same way so it never shows a stale flat-only truth once a
per-bucket override exists.

## Migration — NOT RUN
Per this dispatch's own instructions (unattended background dispatch, no live owner present —
this repo's CLAUDE.md standing schema/DDL authorization is explicitly scoped to a **live session
with the owner watching**, which this is not), the migration SQL was written to
`supabase/schema-time-off-units-by-bucket-2026-12-09.sql` and **was not executed** against the
live database. It is a single `alter table ... add column if not exists units_by_bucket jsonb`
plus a `comment on column` — no backfill needed (NULL is the correct starting state for every
existing row).

**Until that migration runs:** `loadTimeOffPolicies()` reads `data.units_by_bucket` as `undefined`
(PostgREST omits an unknown column from `select('*')` rather than erroring), and `|| {}` already
treats that the same as "no overrides yet" — so the app keeps working today, with every bucket on
the flat fallback, and the new Settings UI's Save will silently fail to persist a per-bucket
choice (the column write will error) until the coordinating session or the owner runs this file.

## Testing
- `src/__tests__/dispatch-timeoff-per-bucket-display-units-2026-12-09.test.js` (new, 13 tests):
  pure formatter behavior with/without an override, fallback-to-flat for a missing/absent
  `unitsByBucket`, the 3-block Settings UI (render + independent save + pre-selecting from a
  round-tripped override), and a spot-check rendering `RequestTab`'s real balance cards/bucket
  picker with PTO overridden to hours and Vacation left on the inherited flat days — per this
  repo's own CLAUDE.md "would this verification still pass if the change were reverted?" rule,
  this renders through the real view-layer call site rather than only exercising the engine
  function in isolation.
- `src/__tests__/dispatch-timeoff-display-units-2026-12-07.test.js` (existing, updated in place):
  its one UI test assumed a single flat control (clicking the first "Hours" pill in the document).
  Updated to scope its lookup to the PTO block specifically and assert the new
  `unitsByBucket: { pto: {...} }` shape, rather than deleting a test that still exercises the same
  screen.

## Files touched
- `src/engine/time-off.js` — `_unitsFor`, widened `displayUnitLabel`/`toDisplayAmount`/
  `fmtDaysAmount`/`fmtDaysCount`.
- `src/lib/supabase.js` — `loadTimeOffPolicies`/`saveTimeOffPolicies` read/write `unitsByBucket`.
- `src/views/time-off.js` — `UNIT_BUCKETS` constant, ~30 call-site updates, `AdminGrantCarryoverTab`
  Settings UI (editable + read-only branches).
- `supabase/schema-time-off-units-by-bucket-2026-12-09.sql` — migration, **not run**.
- `src/app/changelog/6.007.js` + regenerated `src/app/changelog-latest.js`.
- `src/__tests__/dispatch-timeoff-per-bucket-display-units-2026-12-09.test.js` (new),
  `src/__tests__/dispatch-timeoff-display-units-2026-12-07.test.js` (updated).

## Explicitly out of scope (per dispatch constraints)
Grants, carryover, accrual math, and the Reports tab's aggregate utilization figures are
untouched — all stay in days always. This is display-only, same as the 2026-12-07 original.
