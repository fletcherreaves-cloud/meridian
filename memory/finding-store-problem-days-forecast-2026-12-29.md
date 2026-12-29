# Store problem days are not used as last year (v6.333, 2026-12-29)

**Owner request:** a store lost its city water for about a week over Christmas 2026; do not let that
drag down next year's projections. Approved for every store, effect shown before release.

**Rule.** `STORE_PROBLEM_EVENT_TYPES` (`constants.js`) = `utilities, power, outage, own_closure, winter_storm`.
`_pickLY` (`engine/forecast.js`) is the one last-year picker behind `fetchLY`, `fetchLYDates`,
`fetchLYDate` and `fetchGC`. When the 52-week day is a problem day it averages the same weekday one
week either side. It also reaches the `ae` model's own last-year lookup and 90-day level,
`getDOWTrend`/`getDOWSpecificTrend`, `lyGC`, and the calibration backtests.

**Two narrow exceptions to earlier owner rules, not repeals:**
1. "A tag never drops a day, only a true sales anomaly does" (v4.924). Still true for every other tag.
   If all candidates are problem days they all stay in, which is what prevents a repeat of the
   2026-08-08 failure where tags alone emptied a store's history.
2. "Never blend dates; last year must be a real day the user can look up." Blending happens only here,
   and the Projection screen prints both dates.

**Why the average (measured, 22,500 store-days, service-role read of labor_rows + ops_sales_daily +
qsr_daily_activity_rollup):** average miss 7.40% vs 8.88% (week after) and 8.90% (week before).
Dec 26-30: 6.21% vs 11.21% and 8.05%, because the week after is always early January.

**Simulated outage a year earlier, graded on real 2026 sales (4 weeks, all stores, 515 store-days,
each store's assigned model):**

| Outage size | Miss before | Miss after | Miss with no outage |
|---|---|---|---|
| 15% | 7.31% | 4.87% | 4.53% |
| 30% | 11.06% | 4.88% | 4.53% |

**Winter storms, added the same day (owner: "Add storms, go live").** The January 24-28, 2026 ice
storm ran 77% / 73% / 27% / 13% / 7% below the weeks either side across the 20 tagged stores, and
no store was near normal on the first two days. Effect on the next 60 days (317 of 1,708
store-day forecasts change, all through that storm; before it was added, 0 changed):

| Days | Changed store-days | Before | After |
|---|---|---|---|
| Jan 18, 2027 (fell back onto a storm day) | 4 | $23,097 | $27,622 |
| Jan 23-24 | 32 | $247,738 | $371,763 |
| Jan 25-27 | 45 | $468,139 | $494,833 |
| Jan 28-31 | 44 | $600,343 | $590,856 |
| Feb 1-27 | 192 | $2,540,218 | $2,509,509 |

The small later drop is the storm no longer reading as growth over last year.

**A good 52-week day is never disturbed.** The outlier test keeps its usual peers unless the 52-week
day itself is being replaced; dropping a storm day from the peers narrowed the spread and rejected a
good day at one store in the first version.

**Known limit:** for days after Christmas the average still sits under a normal holiday week (about
3% on average). The app loads about 400 days of sales, so the same week two years back is not
available without loading more history.

**Not included:** every other weather type (hurricane, ice, snow, tornado). Those are still judged by
their actual sales. A real ice storm has to be tagged Winter Storm to be skipped.
