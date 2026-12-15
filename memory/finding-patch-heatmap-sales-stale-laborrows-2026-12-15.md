# Patch Heatmap "27 critical" audit — 2026-12-15

## The ask
Owner screenshot (2026-12-15) of the Patch Heatmap showed **27 critical / 1 watch / 0 clean**,
with "! Sales" flagged as the worst dimension on nearly every store/patch tile. #219's own
calibration comment (`src/views/patch-heatmap.js`, search `#219 — badAt calibration`) documents
that the ORIGINAL pre-fix bands produced 26/27 critical and were recalibrated 2026-08-11 to an
expected ~6 critical/14 watch/7 clean on real data — today's reading looked like almost the exact
inverse of that already-fixed baseline. Three hypotheses to check, per the dispatch: (a) a real
district-wide sales collapse, (b) #219's calibration regressed, (c) the Sales DATA feeding the
heatmap is broken/stale independent of calibration.

## What was measured (not assumed)

**(b) ruled out.** `git log -p --follow -- src/views/patch-heatmap.js` shows the `bandFromGap`
`badAt` constants (Sales 27, FOB 1.9, Labor 8.8, Speed 73) unchanged since the 2026-08-11
recalibration commit. No later commit touched them.

**(a) ruled out.** See below — once Sales is sourced correctly, the real matched-day spread
across all real stores is a normal -12%/+17%, not a uniform decline.

**(c) CONFIRMED as a real, separate, pre-existing defect** — but NOT, by itself, large enough to
explain a uniform 27-critical reading. Two things were true at once, and distinguishing them
required actually tracing the code and re-running the real computation against real data, not
guessing from the symptom:

1. **The defect is real.** `pipeline.js`'s `buildStore()` computed `pSales`/`pLY` — the ONLY
   input to the Patch Heatmap's "Sales" dimension (`storeDimensions()`/`patchDimensions()` in
   `src/views/patch-heatmap.js`, via `store.pSales > 0 && store.pLY > 0`) — by calling
   `locRows(ds.laborByLoc, ds.laborRows, loc)` directly: the manual-upload-only `labor_rows`
   table, with no call into `engine/metric-source.js`'s auto-first `sales` chain or
   `engine/vs-ly.js`'s shared `matchedVsLY`/`autoFirstDaily` helpers — a direct violation of
   CLAUDE.md's standing "Source data through the shared helpers — never filter raw rows for a
   metric or a vs-LY in a panel" rule.
   - Tellingly, `buildBrief`'s own **SALES DECLINE** finding (a few lines above `pSales`/`pLY`'s
     computation inside the same function) already worked around this: its own comment literally
     says `pSales/pLY above` is "a display-only total the caller computes separately," and it
     builds its own correctly-sourced `sl` via `matchedVsLY(ds, loc, slRange, 'sales')` instead
     of trusting the two params passed into it. The workaround existed; the source was never
     fixed until this dispatch.
2. **The defect's measured magnitude does not reach "critical."** Direct service-role SQL
   against production `labor_rows` (the exact table/field `ds.laborRows` maps to 1:1 via
   `loadLaborRows()` in `src/lib/supabase.js`):
   - `max(report_date)` for the whole table = **2026-11-30** — no organic upload since.
   - Inside the heatmap's actual rolling 28-day window at measurement time (2026-11-17 to
     2026-12-14): only **66 rows across 27 locs** (~2.4/store). Every date in that window had
     exactly **1 loc** of coverage, EXCEPT 2026-11-19 and 2026-11-21, which each had all 27.
   - `uploaded_at` on those two full-coverage days: **2026-12-06 and 2026-12-10** — i.e. a bulk
     backfill inserted weeks after the fact, not a daily manual upload. (`44689`/`43701` had
     their own sparser every-few-days pattern instead, also clearly historical, not live.)
   - Recomputing the OLD algorithm exactly (matched-day join, `l.report_date = c.report_date -
     364`) for all 24 real stores with any matched day in that window gave Sales pct from
     **-11.6% (Cottondale) to +16.6% (Pauls Valley)** — `bandFromGap(-pct, 27)` on that range
     yields bands of **57-100**, i.e. **clean/watch, never critical** (critical needs pct <
     -13.5%). 4 stores (`44689`, `43701`, `18213`, and implicitly any store with no LY-side
     `labor_rows` row) had **zero** matched days — Sales dimension simply EXCLUDED for them, not
     scored bad.
   - **Conclusion: this exact defect cannot by itself produce "27 critical."** It's real, it's a
     standing-rule violation, and it silently limited Sales to ~2 stale weeks-old days instead of
     a real trailing 28 — worth fixing regardless — but it is not a sufficient explanation for
     the screenshot's magnitude on its own.

**Verification method:** rather than trust the manual SQL replication alone, ran the REAL
`buildStore`/`storeDimensions` functions (not a reimplementation) via a throwaway vitest file
(`@vitest-environment happy-dom`) against production data fetched live. That run also surfaced a
methodology trap worth recording: `@supabase/supabase-js` refuses a `sb_secret_...` (service-role)
key outright once `window` exists (`"Forbidden use of secret API key in browser"`) — a deliberate
SDK guard, not a production bug. The real browser app never uses the service-role key (it uses
`VITE_SUPABASE_ANON_KEY` + a signed-in user JWT, scoped by RLS), so this guard is specific to a
service-role-key-in-a-DOM-environment test harness, not evidence of anything broken in production.
The throwaway test file was deleted; the direct Supabase SQL measurements above are the load-
bearing ones, cross-checked by also running the real `buildStore` with real data fed in manually.

## The fix

`src/engine/pipeline.js`'s `buildStore()`: replaced the hand-rolled `ds.laborRows`-only
matched-day loop with a single call to `matchedVsLY(ds, loc, {s:cut4, e:now4}, 'sales')` — the
exact same shared helper, same window variables (`cut4`/`now4`), `buildBrief`'s own sibling
SALES DECLINE finding already calls a few lines above. `matchedVsLY`'s own auto-first chain
(`qsrActSummaryRows` → `laborRows` → `salesLedgerRows`) means:
- `qsrActSummaryRows` already carries the `dar_rows` live manual-DAR fallback (wired in via the
  2026-12-14 `withDarAutoFallback` fix in `loadQsrActSummary`, `src/lib/supabase.js`) — `dar_rows`
  has real daily coverage through TODAY (confirmed live: `max(dt)` = today, every day since the
  QSRSoft pause), so the Sales dimension now gets real, fresh, near-complete 28-day coverage
  instead of 2 stale backfilled days.
- `laborRows` is still one of the three legs (unchanged semantics for any ds that only has manual
  data — behavior-preserving for that case).
- Matched-day-only semantics are UNCHANGED: `matchedVsLY` implements the identical "count a day
  on both sides only when both have real data" rule the removed code hand-rolled.

`locRows` import removed from `pipeline.js` (no longer used anywhere in that file after this
change).

**Not changed:** `bandFromGap`, `storeDimensions`, `patchDimensions`, any `badAt` constant — this
is a data-SOURCE fix only, not a calibration or comparison-logic change.

## What this does NOT explain — flagged, not fixed, here

The SAME DAY, after a merge (v6.140) landed, a separate report came in: **every Patch Heatmap
patch tile reads "No data available"** — a different symptom from "27 critical." Checked whether
this fix's root cause also explains that: it does not. "No data available" (`statusFromDims`'s
`'unknown'` branch) requires literally every dimension to resolve to nothing for every patch —
`pSales`/`pLY` landing at 0 for every member AND Labor/Speed/FOB/Controls all missing too. The
measured real `labor_rows` data (even before this fix) already gave **24 of 28 real stores** a
nonzero matched-day Sales figure, so "every patch, no data" cannot be this same defect's doing,
pre- or post-fix. Combined with the other symptoms reported the same day (Digital Sales 0% despite
real `cash_sheet_daily` rows existing; Service/Controls tiles showing a stale Nov date-window
instead of the current one; numbers changing between page loads — Digital Mix 29.83%→0%, Controls
Dec→Nov, District Health 67→76) — this pattern (present-then-absent, wrong windows, value changes
on reload with no user action) reads as a loading-timing/race-condition class of defect, not a
data-sourcing one. Recommended routing to whichever station already owns that bug class, rather
than guess-fixing it here without reproducing it directly.

## Verification
- 4 new tests: `src/__tests__/dispatch-patch-heatmap-sales-autofirst-2026-12-15.test.js`.
  Explicitly revert-checked (CLAUDE.md's "would this verification still pass if the change were
  reverted?"): 2 of the 4 fail against the pre-fix code (the ones that actually exercise the
  bug), the other 2 (matched-day-only semantics, the seeded-demo fallback) pass either way —
  confirming the test suite distinguishes "fixed" from "fixed but not actually wired," not just
  exercising the engine in isolation.
- Existing suites unaffected (confirmed, don't just assume): `patch-heatmap-bands.test.js`,
  `patch-heatmap-rollup.test.js`, `patch-heatmap-daterange.test.js` all build synthetic `store`
  objects directly and never call `buildStore`, so they're untouched by this change.
  `pipeline-sales-decline.test.js` calls `buildBrief` directly with hardcoded `pSales`/`pLY`
  params, also untouched. `pipeline-targets-precedence.test.js`,
  `dispatch-store-header-city-state-2026-12-15.test.js`, `dispatch-115-basefd-mismatch.test.js`,
  `dispatch-94-phase3-findings.test.js` (the other direct `buildStore` callers) don't reference
  `pSales`/`pLY`/`laborRows` at all.
- `npm run build`: clean, eager payload 815.05 KB gzip (budget 850 KB, 34.95 KB headroom).
- Full suite: see PR for the run this shipped against.
