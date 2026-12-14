---
title: "6-Week District Sales Trend's Nov 11 week showed a false -6.40% dip -- Nov 17's rollup row was a severe partial-day undercount, corrected live"
date: 2026-12-14
status: resolved -- live data corrected, owner-approved
---

## What triggered this

Owner flagged the At-A-Glance "6-Week District Sales Trend" tile (Projections & Forecasting
section): every week in the sparkline was positive except the Nov 11 (week of Nov 11-17) bar,
shown red at **-6.40%**, sandwiched between +2.84% and +4.47% neighbors. Asked whether this was
real or "a byproduct of the phased auto pulls that needs mending together."

## Root cause

`qsrsoft-dar-pull.yml` (feeding `qsr_daily_activity_rollup`) stopped partway through **2026-11-17**
-- the exact day the QSRSoft Operator Security Notice compliance pause took effect. The Nov 17 row
in `qsr_daily_activity_rollup` reflects only whatever the pull captured before it stopped, NOT a
real short/closed day: district-wide, Nov 17's rollup total was **$65,907** vs. a normal
**$270-340K/day** pattern on the surrounding days -- about 24% of a real day.

`computeWeeklyTrend()` (src/views/at-a-glance.js, the engine behind this chart, exported for
testing under dispatch #300) already has a completeness guard, but it only checks whether a
(loc, day) cell has ANY row at all -- not whether that row represents a complete day's hours. A
severely partial day still counts as "present" and gets summed into the week at face value,
pulling the whole week's total (and comp) down.

**Confirmed against real ground truth**: the owner's actual QSRSoft daily Ops Report for this
exact week (a genuine daily-grain export, not the weekly-summary ones used elsewhere this
session) shows Nov 17's TRUE per-store sales were completely normal -- e.g. store 3708:
$10,788.82, right in line with the rest of the week ($10,123-$12,929 range). The automated pull's
row for that same store/day showed only $3,153.95.

## Measurement

| | District sum (27 stores) |
|---|---|
| Current week (Nov 11-17, 2026) -- BEFORE | $1,857K (rollup-only; app's blended figure with partial lifelenz fallback was $2,147K) |
| Current week (Nov 11-17, 2026) -- AFTER correction | $2,063K |
| LY window (Nov 12-18, 2025, app's 364-day-back convention) | $2,020K (unaffected, pre-dates the pause) |
| Comp -- BEFORE | **-6.40%** (app-displayed) / -8.04% (pure rollup, no lifelenz blend) |
| Comp -- AFTER | **+2.15%** |

The corrected comp is close to (not identical to) the owner's own weekly Ops Report comp for this
week (+4.52%, computed from that report's own "Product Sales"/"Product Sales LY" columns) --
expected, since the app's 364-day weekday-preserving LY window (Nov 12-18, 2025) and whatever LY
convention QSRSoft's own Ops Report export uses are not necessarily the identical date range.
Both are solidly positive and consistent with the surrounding weeks' trend; the sign flip from
false-negative to real-positive is the material fix.

## What was done (owner-approved via AskUserQuestion, 2026-12-14)

Corrected `qsr_daily_activity_rollup`'s `product_sales`/`transactions` fields for all 27 real
stores' 2026-11-17 rows, using the true per-store values from the owner's real daily Ops Report.
Scoped narrowly to just these two fields -- left every other column on that row untouched
(dt_untilserve, fc stats, actual/needed hours, etc.), since those weren't measured against a
ground truth here and are out of scope for this specific chart's fix. Verified post-write by
re-summing the district total and recomputing the comp (see table above).

Store `0018213` (the relocated/superseded Lindsay store, replaced by `44689`) was left alone --
its row already reads `product_sales:0, transactions:0`, a known placeholder, not something this
fix had ground truth to correct.

## What was NOT done (deliberately, scope boundary)

- Did **not** add a general completeness guard to `computeWeeklyTrend()` (or similar chart code)
  to auto-detect a future partial day. The owner chose the direct-data-correction path over the
  code-guard path for this specific, one-time, already-dated pause-transition event (Nov 17 is a
  single known day, not an ongoing pattern this chart needs to defend against indefinitely).
  If another transitional/partial-pull day surfaces a similar false reading later, treat it as its
  own measurement and decide fresh -- don't assume this fix's narrow scope covers it.
- Did **not** touch any other row/date in `qsr_daily_activity_rollup`, or any other consumer of
  this table beyond re-verifying the one chart in question. The earlier `refresh-projections-
  workbook.py` Ops-Report-override fix (same session, see `memory/finding-lifelenz-dar-sales-
  basis-mismatch-2026-12-14.md`) is a separate, already-shipped fix for a different symptom
  (LifeLenz's basis mismatch during the FULLY-post-pause weeks) -- this fix is specifically about
  the ONE transitional day where the real QSRSoft rollup pull itself was merely cut short, not
  substituted by a different vendor's data at all.
