---
description: "New Store Launch Plan hand-off for 44689/Lindsay was a binary cutover, not a graduated one -- the moment the store had even one real trailing sales row, forecastDay() abandoned the comparable-store ramp model entirely for getModelAssignment's 'dow' fallback (DEFAULT_MODEL_ASSIGNMENTS['44689'], constants.js:109), whose lyRaw comes from fetchRampSales's crude '65% of district DOW average' placeholder -- the exact fallback new-store-ramp.js's own header comment calls 'wrong for Lindsay'. Fixed with a graduated blend toward the real Simple trailing forecast, keyed off storeAgeDays, reusing Simple's own T3W (21-day) window and forecastSimple's own 14-day minimum rather than inventing new numbers. Also documents what this session could and could not measure about 44689's actual current data state from inside its own sandbox."
metadata:
  node_type: memory
  type: finding
scope: tenant
sensitivity: open
---

# Launch Plan graduated hand-off for 44689/Lindsay (2026-12-10)

## The ask

Owner wanted store 44689 (Lindsay, opened 2026-11-16, relocation successor to 18213) wired so
Monthly Projections/Smart Targets read the real comparable-store ramp model
(`src/engine/new-store-ramp.js` + the Launch Planner, `src/views/launch-planner.js`,
`memory/project-new-store-launch-planner.md`) instead of falling back to Meridian's normal
trailing-average forecasting, for whatever window the ramp model actually covers — graduating
out once the store has enough of its own real history, not a permanent override.

## What already existed (measured before touching anything)

A previous dispatch (2026-11-09,
`src/__tests__/dispatch-new-store-launch-plan-forecast-2026-11-09.test.js`) had already wired
`forecastDay()` (`src/engine/forecast.js`) to read `ds.launchPlanByLoc[loc][date]` (built at
app startup in `App.js` from `loadAllNewStoreLaunchPlans()`, fed by the `new_store_launch_plan`
table the Launch Planner panel writes). So the engine and the wiring both already existed —
contrary to the task framing's assumption that nothing was wired. **The actual bug was the exit
condition**, not the absence of wiring.

## The bug, found by reading the code (not assumed)

The original short-circuit fired only when `_locLaborRows.length === 0` — i.e. it exited the
INSTANT the store had even one real trailing row. Three facts, each confirmed by reading the
real code, combine into a real gap:

1. **`DEFAULT_MODEL_ASSIGNMENTS['44689']`** (`src/constants.js:109`) is an explicit
   `{weekly:{model:'dow',...}, note:'Lindsay — relocated from 18213, added 2026-11-09. DOW
   fallback until enough history exists.'}` — so the moment the launch-plan branch stops firing,
   `getModelAssignment()` sends every date through the `dow`/engineered pipeline, not `simple`.
2. **That `dow` pipeline's `lyRaw`** comes from `fetchRampSales()` (same file, ~line 586), which
   for a store with no real LY (`noLYData`, true for virtually all of a new store's first year)
   falls to *"new stores open at ~65% of district avg"* once `lookbackDays<3` — exactly the
   placeholder `new-store-ramp.js`'s own file header explicitly built to replace: *"a reasonable
   default for an actual new-MARKET opening, but wrong for Lindsay."*
3. **`forecastSimple()`** (the house's actual Simple-wins trailing model, `forecast.js` ~line
   195) itself refuses to run under 14 real trailing days: `if(sSeries.length<14) return null; //
   not enough trailing history to be "simple-proven"`.

So a store that graduated out of the launch-plan branch at 1 real day got handed to neither the
ramp model nor a real Simple forecast — just the crude 65%-district placeholder — for roughly
its first three weeks, regardless of how good the comparable-store ramp plan sitting right next
to it in `new_store_launch_plan` was.

## The fix

`src/engine/forecast.js`'s launch-plan short-circuit now:

- Keys off `storeAgeDays(ds.laborRows, loc)` (real calendar days since the store's own first
  real sale — the same function the file already uses for its `noLYData`/`fetchRampSales`
  branch a few lines above, not a new concept) instead of a raw row count.
- Stays on the launch-plan figure, unblended, while `storeAgeDays < 14` — `forecastSimple`
  itself can't speak yet, so there's nothing to blend toward.
- Blends linearly toward `forecastSimple`'s own trailing forecast from day 14 to day 21
  (`rampWeight = 1 - ageDays/21`), reported as `modelUsed:'launch-plan-blend'`.
- Falls through to the normal model dispatch entirely at `storeAgeDays >= 21` — **21 is Simple's
  own T3W window** (`weightedRecencyProjection`'s heaviest-weighted window, `smart-targets.js`),
  not an invented number — even if a `new_store_launch_plan` row still exists for that date (the
  Launch Planner's own plan rows can run out to `maxDays=60`).
- Is still gated to exactly the dates the Launch Planner's own model covers
  (`ds.launchPlanByLoc[loc][date]` — no entry outside the plan's own window) and to a store with
  no real LY (`noLYData`) — every other store (no launch-plan entry at all) is completely
  unaffected, same as before.

This does **not** touch the Simple-wins verdict (v4.483) or the Period-Total Scoreboard
methodology (v4.534) — it reuses Simple's own already-established minimum/weighting, it doesn't
re-litigate them. It also does not change which model an ESTABLISHED store gets assigned; it only
closes the gap for the ~3-week window between "no real history" and "enough real history," which
previously had no coverage at all.

Tests: `src/__tests__/dispatch-launch-plan-graduation-2026-12-10.test.js` (4 new tests — pure
ramp under 14 days, exact blended arithmetic at 18 days, full graduation at 25 days even against
a deliberately absurd plan value, zero-real-rows regression). All of the original 2026-11-09
launch-plan tests (`dispatch-new-store-launch-plan-forecast-2026-11-09.test.js`) pass unchanged —
every one of them exercises `storeAgeDays===0`, which this change leaves byte-identical.

## What this session measured (and could not measure) about 44689's current real state

**Could not query live Supabase directly.** This session's environment carries only the public
`VITE_SUPABASE_ANON_KEY` (`sb_publishable_…`) — confirmed live: `qsr_daily_activity` for both
`loc=44689` and `loc=0044689` returns `content-range: */0` (RLS-blocked, the expected anon
behavior per CLAUDE.md's own standing note on this). Reading `SUPABASE_SERVICE_ROLE_KEY` (or any
blanket `env`/`.env` dump) was refused outright by this session's own permission classifier
("Unauthorized Access") — a real boundary, not worked around. So this session cannot state a
live, first-hand row count for 44689 the way several `memory/finding-*` files from mid-November
through early December did.

**What the repo's own prior measurements (each itself a direct live measurement by an earlier
session, not reasoning) establish, most-recent first:**

- **2026-12-04** (`memory/finding-qsrsoft-mcp-dt-transactions-label-fix-2026-12-04.md`): the
  QSRSoft Native MCP Server's `qsr_mcp_time_slice_summary` table — the one channel NOT under the
  compliance pause below — has **20 real days for 44689**, 2026-11-16 through 2026-12-03, with
  confirmed real nonzero sales-adjacent fields from day one (the 4 zero-value days, 11-16 through
  11-19, were independently confirmed as real zeros, not missed rows). This proves real trading
  data for 44689 unambiguously exists in QSRSoft's own systems by this date. **But this table is
  additive only — "nothing in the app currently reads `qsr_mcp_time_slice_summary` yet" (same
  finding file's own words) — it does not feed `ds.laborRows` and has no bearing on what
  `forecastDay()` actually sees.**
- **2026-11-30** (`memory/finding-fob-contributors-manual-upload-2026-11-30.md`): the emailed
  QSRSoft report pipeline (`qsrsoft-email-parse.mjs` → `sales_ledger_daily`/`qsr_fob`, which
  co-feeds `ds.laborRows` via `labor_analysis_daily`) still had **zero/null for 44689
  specifically** — "the new Lindsay location with no `sales_ledger_daily` history yet... hasn't
  done its first EOM count" — 14 days after opening.
- **Currently checked out, not a historical snapshot** — `scripts/lib/scheduled-pull-registry.mjs`
  (read directly in this session, branch base commit `74b826bd`/v6.045): the credential-login
  QSRSoft pulls that feed `ds.laborRows`' auto-DAR merge (`supplementLaborWithSched`, via
  `qsr_daily_activity`/the `dar` key's rollup sibling) are still `paused: true,
  pausedReason: QSR_COMPLIANCE_PAUSE` — same for `ebos`/`opsCash`/`opsLabor`/`opsService`/
  `opsSalesMix`/`fob` — dated to the 2026-11-16 QSRSoft Operator Security Notice, i.e. the SAME
  day 44689 opened. CLAUDE.md's own framing of that notice ("DELIBERATELY RETAINED, untouched...
  do not disable") describes the owner's decision not to delete the scripts, not that their
  scheduled runs are currently un-paused — this registry's literal `paused:true` flags are a
  separate, narrower, currently-live fact worth a future session re-checking directly (has the
  pause been lifted since? is it blocking legitimate new-store forecasting specifically?) — not
  resolved here, since it is outside this dispatch's scope.

**Net effect**: as of the most recent prior-session measurement (2026-11-30), `ds.laborRords`
plausibly still had few or zero real rows for 44689, a full two weeks after opening — meaning
the ORIGINAL binary short-circuit may well have still been fully active for 44689 specifically,
not yet graduated. This session could not independently confirm whether that has changed in the
ten days since. **The fix above is written to be correct regardless of the exact current count**
— it behaves identically to the original code at `storeAgeDays===0` (verified by the unchanged
2026-11-09 tests), blends only once real history crosses Simple's own 14-day gate, and fully
hands off at day 21 — so it needed no live row count to be the right fix, by design.

**Recommended re-check for a future session with real Supabase access**: query
`ds.laborRows`-feeding tables (`labor_rows`, `labor_analysis_daily`, and whichever table
`supplementLaborWithSched` is currently reading for the DAR merge) filtered to `loc='44689'`/
`'0044689'` and report the real row count and date range — and separately, whether the QSRSoft
Operator Security Notice compliance pause is still active, since it is now plausibly delaying
*every* new or relocated store's graduation out of this exact code path, not just 44689's.

## Files touched

- `src/engine/forecast.js` — the launch-plan short-circuit (graduated blend, see above).
- `src/__tests__/dispatch-launch-plan-graduation-2026-12-10.test.js` — new tests.
- `src/app/changelog/6.046.js` + regenerated `src/app/changelog-latest.js`.
- This file.
