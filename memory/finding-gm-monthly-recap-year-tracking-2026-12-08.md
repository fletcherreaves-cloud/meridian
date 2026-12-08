# GM Monthly Recap — Year Tracking rollups (2026-12-08, same-day follow-up)

## Why

Follow-up owner ask right after the base GM Monthly Recap build (PR #2265) shipped: *"lets create
store tracking for the year, broken into quarterly, half year, and end of year. need to have
patch, om and dm roll up as well. might as well do operator too."*

So: the same per-store-month recap now needed to roll up into longer windows (Q1-Q4, H1, H2,
Full Year) and across store-grouping dimensions (Patch, OM, DM/District, Operator), not just the
single store/month the base build shipped with.

## What shipped

- `src/engine/gm-monthly-recap.js` — new exports:
  - `RECAP_PERIODS` — Q1-Q4/H1/H2/Year, built from `review-engine.js`'s already-existing
    `QUARTER_MONTHS`/`H1_MONTHS`/`H2_MONTHS` constants (the same period shape dispatch #157's
    Performance Review period selector already uses) — reused, not redefined.
  - `rollupStorePeriod(monthRecapsByMonth, months, {year, asOfYear, asOfMonth})` — one store's
    rollup over a period's months.
  - `rollupGroupPeriod(storeRollups)` — a group (patch/OM/DM/operator) of stores' rollup for the
    same period.
- `src/views/gm-monthly-recap.js` — `GmMonthlyRecapPanel` now has two internal tabs: "Monthly
  Entry" (the original, unchanged single-store/month form) and a new "Year Tracking" tab with:
  - Year input + period pills (Q1/Q2/Q3/Q4/H1/H2/Full Year) + scope pills (Store/Patch/OM/DM
    (District)/Operator).
  - Store scope: a per-month breakdown table for the period plus a period-total row.
  - Patch/OM/DM/Operator scope: one row per group (score %, rate %, stores included/total),
    click to expand and see each member store's own rollup for the same period.
- 23 new engine tests (`src/__tests__/dispatch-gm-monthly-recap-2026-12-08.test.js`) + 7 new UI
  tests through the real panel (`src/__tests__/dispatch-gm-monthly-recap-year-tracking-2026-12-08.test.js`).

## Design decisions

- **Grouping dimensions reuse the app's existing live org-chart maps — nothing new invented.**
  `src/constants.js` already had `supervisorGroups()` ("Patch"/area_supervisor),
  `omGroups()`, `doGroups()` ("DM" in the owner's own words — District Ops per CLAUDE.md's RBAC
  table), and `operatorGroups()`, all live-settable flat `{name: [locs]}` maps already used
  elsewhere in the app (Time Off's own Reports scope-tier picker, the Enterprise Overview
  grouping sections). Confirmed non-empty seed data for all four before building against them
  (`DEF_SETTINGS.supervisorGroups`/`omGroups`/`doGroups`/`operators` in `constants.js` — `omGroups`
  was seeded with real data the same day, 2026-12-08, per its own comment there).
- **Correct-math rollup (CLAUDE.md's standing "never average averages, dollar-weight aggregates"
  rule).** A period's score for one store is `(sum of each included month's earned points) /
  (100 * months included)` — never the average of each month's own percentage. A group's score is
  the same sum-then-divide over its member stores' own earned/possible totals — never an average
  of each store's percentage. This matters concretely: a store with 2 low-data months and a store
  with 1 high-scoring month must NOT get equal "votes" in a group average; summing points first
  weights by how much was actually measured. Covered directly by a test using unequal month/store
  counts specifically chosen to distinguish sum-then-divide from average-of-percentages (the two
  methods agree on equal-weight cases, so an equal-weight-only test wouldn't catch a regression
  back to averaging).
- **A future month is excluded from the denominator, not scored as a 0.** `rollupStorePeriod`'s
  optional `asOfYear`/`asOfMonth` params drop months that haven't happened yet before computing
  the ratio — counting an unstarted month as an earned-0 month would unfairly drag a Q4 rollup
  requested in, say, August toward zero. The view always passes today's real year/month.
- **A store/group with zero data stays visibly distinguishable from a 0% score.** Both rollup
  functions return `scorePct: null` (not `0`) when nothing was included, and the UI renders `—`
  for that case — distinguishing "no data yet" from "scored and failed."

## Deferred, not yet requested

- No persistence of a computed rollup snapshot — Year Tracking always recomputes live from the
  same Supabase `gm_monthly_recaps` manual-input rows (`loadGmMonthlyRecapsForLocs`, already built
  in the base PR) and `ds`. Acceptable at today's ~27-store scale; would need a cached/stored
  rollup table if either the store count or the per-store metric-source cost grows significantly.
- No export/print view for a period rollup — only screen rendering.
- No role/permission gating specific to which patch/OM/DM/operator a given viewer may see; it
  inherits whatever gate the Performance Reviews panel itself already uses, same as the Monthly
  Entry tab.

## Related, separately raised by the owner this same conversation (not part of this build)

Confirmed directly from the code, not guessed: `daysRequested()` in
`src/engine/time-off.js:825-830` (`Math.round((e-s)/86400000)+1`) computes whole calendar days
only — there is no half-day/partial-day field anywhere in the Time Off request flow, engine, or
schema. Partial-day PTO is a real, confirmed gap in the already-shipped Time Off system, raised by
the owner but explicitly NOT acted on here — it's a separate feature decision (would touch the
request form, the balance-deduction math, and the DB schema) from this Year Tracking build.
