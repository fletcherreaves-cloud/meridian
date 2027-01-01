# EOM Supervisor Summary accuracy (2027-01-01, v6.358)

Owner asked for an accuracy review, then said "Fix labor and notes".

## What was wrong
1. **Labor was an average of daily percents.** `computeStoreEOM` fell through to `metricAvg`. December read 21.32%. The Operations
   Report's own dollars over sales is 21.20% (`ctrl_rows` crew dollars $2,062,936.09 over $9,729,127.01). Now `metricRate`.
2. **Food and sales ignored the newest count.** The screen read `ds.qsrFobRows` raw. Those rows carry no product sales since
   2026-11-29, so the percent and the month's sales came from whatever partial source was next. The sibling month-end screens already
   call `currentFobRows` (`src/engine/fob-current.js`). This one now does too.
3. **Nothing said how current the numbers were.** `dataThroughLine` puts one line in the header and the printout and names stores that stop early.

## Measured (service role, live rows, real panel rendered before and after)
| | December before | December after | November before | November after | Operations Report |
|---|---|---|---|---|---|
| Sales | $9,729,127 | same | $816,975 | $9,134,316 | $9,134,326 (Nov) |
| Labor | 21.32% | 21.20% | 23.36% | 21.43% | 21.20% (Dec), 21.45% (Nov) |
| Food over base | 4.07% | same | 2.87% | 3.93% | 4.07% (Dec), 3.98% (Nov, 27 stores) |

December: no cell other than labor moved at any of the 27 stores.

## Independent check
The emailed month-long Labor Analysis (`labor_analysis_monthly_2026-12-01_-_2026-12-31.csv`, received 2027-01-01) has crew labor at 21.20% for all
stores. Per store the fixed screen matches it exactly at 23 of 27 and within 0.03 pt at the other four (punches corrected after the daily
report loaded). Its **Total Labor %** is 22.02%: the same dollars plus salaried managers, which only the seven Florida stores carry. So a
reader comparing against Total or Actual Labor % will see 2 to 6 points more in Florida. The monthly target is crew labor.

## Left alone
- November's 3.93 vs 3.98 food: the count file and the food sheet were run at different times. Not chased.
- Deposits missing for one day at five stores make December cash read about $17,000 low. That is the source, not the screen.
