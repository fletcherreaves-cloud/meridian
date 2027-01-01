# EOM Supervisor Summary accuracy (2027-01-01, v6.358)

Owner asked for an accuracy review, then said "Fix labor and notes".

## What was wrong
1. **Labor was an average of daily percents.** `computeStoreEOM` fell through to `metricAvg`. December read 21.32%. The Operations
   Report's own dollars over sales is 21.20% (`ctrl_rows` crew dollars $2,062,936.09 over $9,729,127.01). Now the report's own
   dollars (`src/engine/eom-report-month.js`), with `metricRate` as the fallback.
2. **Food and sales ignored the newest count.** The screen read `ds.qsrFobRows` raw. Those rows carry no product sales since
   2026-11-29, so the percent and the month's sales came from whatever partial source was next. The sibling month-end screens already
   call `currentFobRows` (`src/engine/fob-current.js`). This one now does too.
3. **Nothing said how current the numbers were.** `dataThroughLine` puts one line in the header and the printout and names stores that stop early.

## Measured (service role, live rows, real panel rendered before and after)
| | December before | December after | November before | November after | Operations Report |
|---|---|---|---|---|---|
| Sales | $9,729,127 | same | $755,121 | $9,134,316 | $9,134,326 (Nov) |
| Overtime hours | 2,423.56 | same | 1,217.51 | 1,411.04 | 1,411.04 (Nov) |
| Stores | 27 | same | 27 | 28 | 28 traded in Nov |
| Labor | 21.32% | 21.20% | 23.19% | 21.44% | 21.20% (Dec), 21.45% (Nov) |
| Food over base | 4.07% | same | 3.32% | 3.93% | 4.07% (Dec), 3.98% (Nov, 27 stores) |

December: no cell other than labor moved at any of the 27 stores.

## Independent check
The emailed month-long Labor Analysis (`labor_analysis_monthly_2026-12-01_-_2026-12-31.csv`, received 2027-01-01) has crew labor at 21.20% for all
stores. Per store the fixed screen matches it exactly at 23 of 27 and within 0.03 pt at the other four (punches corrected after the daily
report loaded). Its **Total Labor %** is 22.02%: the same dollars plus salaried managers, which only the seven Florida stores carry. So a
reader comparing against Total or Actual Labor % will see 2 to 6 points more in Florida. The monthly target is crew labor.

## Second review, same day (eight points, all checked against code and data)
- **Typed numbers never saved.** `supabase.from().upsert()` has `.then` but no `.catch`, so the save threw before the request went out, and
  there were zero `eom_manual_*` records. Now `src/lib/eom-typed-cells.js`: reads the month's record, adds the one cell, writes it back,
  reports a failure on screen. Leaving a cell untouched used to store the report number as a typed one; it no longer saves. Older numbers
  still on a device show with a solid outline and can be cleared. `(250)` stays negative.
- **Overtime:** the retired pull's 2026-11-17 is a stub (0.75 hours against the report's 201.70). Report first on this screen.
- **Store list:** `locsForMonth` adds a store that closed during the month (18213 in November only) and leaves out one not open yet.
- **Dec 24 sales at 43701:** already filled on this screen, because the `sales` chain ends in `opsSalesRows` and the month total comes from
  the food sheet. `reconcileActDaysWithLedger` still never adds a missing store-day for screens that read its rows directly. Separate change.
- **Cash:** days with a zero deposit are named, not removed. The total has to match the Operations Report, and a missing deposit is
  something to chase, not hide. Dec 30 at four stores is -$15,884.01 of December's -$18,982.52. 33222 on Nov 29 is still blank (-$1,558.32).
  Partly entered deposits are not flagged (43701 Dec 30, $195).
- **Names and labels:** one entry per supervisor, targets label follows the month on screen, unknown totals are dashes.

## Left alone
- November's 3.93 vs 3.98 food: the closed store's last count shows -$4,379.80 unexplained. It is in our 28-store total and not in the
  27-store sheet, which is about the whole difference.
- Deposits missing for one day at five stores make December cash read about $17,000 low. That is the source, not the screen.
