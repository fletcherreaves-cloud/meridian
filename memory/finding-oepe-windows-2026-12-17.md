---
name: finding-oepe-windows-2026-12-17
description: Card req-1797474900009 (v6.194). Every OEPE figure is graded against its own window's 2027 target; which screens moved, which did not, and why.
metadata:
  type: finding
---

# OEPE targets match what they measure (2026-12-17)

Owner rule D7: every target is valid and has its own purpose; none replaces another. Each target is graded only against its
own matching actual.

## Windows and targets (2027 yearly sheet columns)

| window key | label | yearly field | resolver call |
|---|---|---|---|
| `pk1` | 7-9am | `tOepePk1` | `resolveTarget(.., 'oepe.pk1', 'peak')` |
| `pk2` | 11am-2pm | `tOepePk2` | `'oepe.pk2', 'peak'` |
| `pk3` | 5-7pm | `tOepePk3` | `'oepe.pk3', 'peak'` |
| `peaks3` | 3 peaks | `tOepe` ("OEPE w/o Parked (3 peaks)") | `'oepe', 'peak'` |
| `day` | total day | `tOepeDay` | `'oepe', 'day'` |
| `bonus` | Open-to-11pm | `tBonusOepe` | `'oepe', 'bonus'` |

`src/engine/oepe-windows.js` (`oepeTarget`, `gradeOepe`, `gradeOepeResult`, `oepeWindowForSlice`) is the one place a screen asks
"what is this window's target". It calls `resolveTarget`; it adds no merge math.

## The mismatch that existed

- The flat merged `tOepe` is read by about two dozen screens and graded against a **total-day** actual (`p.oepe`). In the 2027
  yearly sheet `tOepe` is the **3-peak** target, so from 2027 those screens would have graded total-day against the 3-peak value.
- Store Analytics graded each single peak (breakfast/lunch/dinner cards, staffing-vs-slow-peak) against that same flat value.
- Speed of Service graded Front Counter until-serve against `tR2p` (receipt to print is a different measure) and colored every
  hour row against a station-wide band.

## What changed

1. `mergeTargetsForDate` (`targets-by-date.js`): for dates on or after `OEPE_WINDOW_TARGETS_FROM` (2027-01-01) when the yearly
   row carries `tOepeDay`, flat `tOepe` = total-day target; the 3-peak value is kept as `tOepe3Peaks`. A blank total-day cell
   gives `null` (no grade, never a default). Earlier dates: byte-identical. This one change moves every total-day screen
   (At A Glance, Store Dashboard, Store Analytics day-of-week table, patch heatmap, pipeline findings, one-pager, reviews...).
   It follows the as-of business day the app already uses for `mergedTargets`; it does not make those screens date-viewed
   (that is the resolver's phase 2).
2. Store Analytics, Shift Analysis (`store-analytics.js`): peak cards use `oepeTarget` for their own window and show it
   ("OEPE 7-9am (target 120s)"); before 2027 a peak shows "(not graded)". `sliceGaps` uses the peak's own target; with none it
   keeps its old "own average as baseline" behavior. Day-of-week table header reads "OEPE day".
3. Speed of Service (`dt-speedofservice.js`): Front Counter has no target field (`UNGRADED_STATIONS`), shown neutral with
   "not graded"; hour rows never colored (no hourly target exists); daypart bars neutral (a daypart is not total day);
   drive-thru graded against the total-day target for the range END date from 2027, `DEFAULT_TARGETS` before.
4. Labels: At A Glance service tile and Store Dashboard OEPE rows say total day.

## Left alone, on purpose

- Targets vs Actual Daily tab (v6.193 already total-day from 2027). Bonus Scoreboard owns Open-to-11pm.
- Screens that show OEPE with no target or color.
- 2026 dates: no per-peak fields exist, so a single peak is ungraded; total day and 3 peaks keep the legacy flat value.
- Beverage keeps its flat default band on Speed of Service (not part of the card).
- `at-a-glance.js` service table carries a hard-coded OEPE `tgt:160`; not a window mismatch the card names, flagged for a later pass.
- The monthly sheet's OEPE value is not read for 2027 total-day grading (yearly total-day wins, as on the Daily tab).

## Guards

`src/__tests__/oepe-windows-2026-12-17.test.js`: each window returns its own target; a result graded in one window never
passes/fails on another window's target; 2026 peaks ungraded; blank stays blank; Store Analytics peak cards and Speed of
Service wiring are source-checked so reverting a call site fails the test.
