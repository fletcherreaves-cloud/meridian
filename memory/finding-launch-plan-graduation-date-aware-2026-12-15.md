# Finding: January 2027 forecast collapse for 44689/Lindsay — launch-plan graduation was keyed to "today," not the target date

**Date:** 2026-12-15 · **Reporter:** owner (Fletcher), live in Monthly Projections · **Fixed by:** Calloway

## The complaint

Looking at January 2027 numbers, store 44689 (Lindsay, opened 2026-11-16, replacing 18213) was
forecasting **$16,584 for the entire month** (~$535/day) — implausibly low against the owner's own
measured early-ramp reality of $8-9k/day.

## Root cause (measured, not reasoned)

`forecastDay`'s New Store Launch Plan short-circuit (dispatch #214, "graduated hand-off,"
2026-12-10, `src/engine/forecast.js` — search `LAUNCH_GRADUATION_DAYS`) decides whether to use the
Launch Planner's comparable-store ramp curve (`new_store_launch_plan`, real rows) or fall through
to the live model dispatch, based on:

```js
const _rampAgeDays = _launchPlanDay ? storeAgeDays(ds.laborRows || [], loc) : 0;
if (_launchPlanDay && noLYData && _rampAgeDays < LAUNCH_GRADUATION_DAYS) { /* use launch plan */ }
```

`storeAgeDays` uses `Date.now()` — the store's **real age as of right now** — and that one number
was applied uniformly to *every* `date` being forecast, no matter how far in the future. On
2026-12-15, Lindsay's real age is ~29-30 days, already past the 21-day graduation window. So the
short-circuit was bypassed for **every** date being forecast that day, including all of January
2027, even though `new_store_launch_plan` has a real, specific row for every single day of
January (in fact the table runs a full year past open, through 2027-11-13 — not just ~60 days as
first suspected; `maxDays` defaults to 60 in `projectLaunchPlan`, but this store's plan was run
with a larger window).

Once bypassed, 44689 falls to `getModelAssignment`'s static assignment (`constants.js`:
`'44689':{weekly:{model:'dow'},monthly:{model:'dow'},...,note:'DOW fallback until enough history
exists.'}`) — a model picked back on 2026-11-09 specifically *because* there wasn't enough real
history to backtest anything better yet. For a far-future target date, that path's `lyRaw` comes
from `fetchRampSales`'s "same-weekday actuals" fallback, built from only ~2-4 real same-weekday
samples (15 real trading days total as of today). That's thin, but in isolated testing with real
data it still produced sane dollar figures ($4.7k–$7.9k/day, ~$194k-208k/month) — **not** the
$16,584 the owner saw. I could not reproduce the exact $16,584/$3,205/$981 figures in isolation
(see "What I could not fully explain" below); what I *could* prove, directly against the live
Supabase data, is the structural bug above, and that fixing it moves the number into the right
order of magnitude and matches the Launch Plan's own curve almost exactly.

**Live data, measured 2026-12-15 (Supabase, `oiajpwdcihgvhofntjcn`):**
- `labor_rows` for 44689: 15 real rows, 2026-11-16 → 2026-11-30, $3,984–$8,627/day (real, matches
  the owner's "$8-9k/day early weeks" description for the strong days).
- `new_store_launch_plan` for 44689, January 2027 (`source:'ramp'`, no override): 31 real rows,
  $5,792–$9,841/day, summing to **$233,422** for the month.
- `org_config.locked_projections` (the Monthly Targets override UI's own stored state): the owner's
  "Lock Month" run for January 2027 (2026-12-15T13:57:25Z) wrote only **8 of 31 days** for 44689 —
  the 4 Mondays and 4 Tuesdays — at $3,205 / $981 / $3,045 (MLK Day, 1/18, adjusted slightly). The
  write path (`showMonthLockFor`'s `onConfirm` in `src/features/projections.js`) skips a day
  entirely (`if(!amt) return`) when the live computed forecast is falsy, which is exactly what
  explains the **8-of-31-days** pattern and the $16,584 total ($3,205×3 + $3,045 + $981×4 =
  $16,584, an exact match) — but it does *not*, by itself, explain why those two weekdays
  specifically landed on $3,205/$981 rather than some other number while the other 23 days came
  back fully zero/falsy. I was not able to reproduce that specific split in an isolated harness
  fed the same real `labor_rows`/`ops_rows`/`DEF_SETTINGS` — every reconstruction I tried (direct
  `fetchRampSales` call, full `forecastDay` with real `ops_rows` OEPE/KVS figures, real
  `DEF_SETTINGS.opsMults` with its 0.85 floor) produced reasonable, non-repeating dollar figures
  for every day of the week, not a two-weekday-only crash to ~$1-3k. See "What I could not fully
  explain" below — this may be a second, narrower, session-local bug (e.g. a live-browser race or
  something that only reproduces with React state this harness cannot recreate), but it is now
  moot for any date beyond the near-term window, because of the fix below.

## The fix

`_rampAgeDays` is now date-aware: a target date more than `LAUNCH_GRADUATION_DAYS` (21) days from
**today** stays on the launch plan's own curve (pure ramp, no blend) regardless of the store's real
calendar age, since real trailing data as of today can't speak reliably to a forecast that far out
anyway. A date within 21 days of today keeps the exact prior behavior (blend-to-Simple as real
history accumulates) — this is what the existing
`dispatch-launch-plan-graduation-2026-12-10.test.js` suite already covers, and it still passes
unchanged (all 4 cases use a 2-day-ahead target, which was never the broken case).

```js
const _daysFromToday = Math.round((sodOf(date) - sodOf(new Date())) / 864e5);
const _rampAgeDays = _launchPlanDay
  ? (_daysFromToday > LAUNCH_GRADUATION_DAYS ? 0 : storeAgeDays(ds.laborRows || [], loc))
  : 0;
```

**Measured result (same test harness, real `labor_rows` + real `new_store_launch_plan` rows for
January, before vs. after):**

| | Jan 1-5 (within 21-day window of 12/15) | Jan 6-31 (beyond) | Month total |
|---|---|---|---|
| Before fix | `dow` dispatch | `dow` dispatch | reasonable in isolation (~$194-208k); live app showed $16,584 |
| After fix | `dow` dispatch (unchanged — near-term, correctly still graduated) | `launch-plan` (pure ramp) | **$233,400** |

$233,400 matches the Launch Plan's own January curve (`$233,422`, off by $22 from rounding) almost
exactly, and lands squarely in the "hundreds of thousands" range the owner expected from the
store's real early-ramp run rate.

This also fixes the same class of bug for *any* future relocation/new-store opening that uses the
Launch Planner and is later re-forecast for a date far past its own 21-day graduation window —
not a 44689-specific patch.

## What I could not fully explain

The exact $3,205/$981 figures written for 44689's Monday/Tuesday in the *original* (pre-fix)
January lock remain unexplained. Ruled out, with real data and/or direct code reading:
- `fetchRampSales` itself (tested directly against the real 15-row `labor_rows` history for every
  January weekday — all 7 produced reasonable, non-$3,205-like figures).
- `calcOpsF`'s ops-performance penalty (floored at `opsMults.opsFactorFloor` = 0.85 — mathematically
  cannot explain a >50% cut, and real `ops_rows` OEPE/KVS figures for 44689 only pushed the factor
  to ~0.93 in testing).
- A model-assignment override, DI calibration, a tagged event, a recurring rule, or a plus-up
  adjustment for 44689 (checked `user_settings.model_assignments`/`dialed_in`, `org_events`,
  `org_config.app_settings.plusUpByStore` — all empty/null for this store).
- `new_store_launch_plan` cross-contamination from predecessor 18213 (no code path aliases the two
  locs' trailing data; 18213's real Jan-2026 sales don't match 3,205/981 either).

If this residual pattern reappears for 44689's near-term days (within the 21-day window, which
still uses the live model dispatch after this fix) or for another store, it's worth a fresh,
from-the-browser investigation rather than re-deriving from a headless harness — my best guess is
a client-side state/caching quirk this test harness can't reproduce, not the `forecastDay` math
itself.

## Item 2: Pauls Valley (31357) / Atoka (10422) — not a bug, and not touched by this fix at all

The owner expected these two stores' January numbers to have moved more than "a few thousand
dollars." Measured:

- `new_store_launch_plan` has rows for **44689 only** — the graduation short-circuit (old or new
  code) is structurally unreachable for 31357/10422; this fix cannot move their numbers by
  construction.
- Both are on real calibrated models (`ae`/`dow`/`di` per horizon, `constants.js`
  `DEFAULT_MODEL_ASSIGNMENTS`), with real LY history and current auto-fed `ops_rows`/`ctrl_rows`
  data (through 2026-12-13 for both — not stale).
- Their January 2027 `locked_projections` entries (same 2026-12-15T13:57:25Z batch as 44689's) are
  **full 31-day writes**, non-repeating, sane day-to-day ($6,735–$13,904 for 10422,
  $6,735–$13,304 for 31357) — nothing like 44689's partial/repeating pattern.
- Month totals: 10422 **$336,677** (vs. December's already-locked $386,437 — a real **-12.9%**
  swing); 31357 **$333,819** (vs. December's $393,267 — a real **-15.1%** swing). That is not "a
  few thousand dollars" — it's $50-60k, and it is a *real, seasonal* pattern: real actual sales for
  both stores show an almost identical December→January drop last year (10422: $404,647 →
  $326,529, -19.3%; 31357: $352,706 → $283,685, -19.6%). The forecast's dip is slightly smaller
  than last year's actual dip, which makes sense with a modest growth trend layered on.

**Conclusion:** 31357/10422's January numbers are real, defensible, and already reflect a
substantial swing — the forecast engine is working correctly for both. Whatever the owner was
comparing against to perceive "barely moved," it isn't last month's locked total or last year's
actual (both show the opposite — a large, real swing in the same direction the new forecast takes).
No code change was made for these two stores; nothing was broken, so nothing was touched.

## Files

- `src/engine/forecast.js` — the `_rampAgeDays`/graduation fix (search `LAUNCH_GRADUATION_DAYS`).
- `src/__tests__/dispatch-launch-plan-graduation-2026-12-10.test.js` — existing suite, still green,
  confirms the near-term behavior this fix deliberately preserves.
