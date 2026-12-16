# Performance Trends Email Summary vs the Operations Report / QSRSoft (2026-12-16, v6.171)

Owner: "on performance trends, i need to know what i am missing on the numbers not matching ... Make it match please. You actually have
the data to do so." His target table (what QSRSoft / the Operations Report show), Sales % vs LY | GC % vs LY | Labor % | FOB %:

| | Sep | Oct | Nov | Dec (MTD 14) |
|---|---|---|---|---|
| Combined | 1.39 / -2.51 / 21.78 / 4.44 | 1.28 / -4.36 / 20.82 / 4.26 | 2.42 / -1.30 / 21.46 / 3.99 | 6.36 / 2.02 / 21.03 / 3.66 |
| Oklahoma | -1.05 / -4.48 / 21.37 / 4.51 | 0.00 / -5.05 / 20.49 / 4.40 | 1.10 / -2.87 / 21.05 / 4.08 | 6.02 / 1.40 / 20.61 / 3.78 |
| Florida | 9.83 / 4.94 / 23.02 / 4.23 | 5.62 / -1.76 / 21.86 / 3.84 | 7.09 / 4.68 / 22.82 / 3.66 | 7.52 / 4.30 / 22.45 / 3.24 |

Store set (owner): Nov = 28 combined / 21 OK (closed 18213 IN); Dec drops 18213; Sep and Oct explicitly without 44689.

## Result
All 24 Sales / GC cells now equal the table to 2 decimals. Of the 24 Labor / FOB cells, 11 are exact (FOB Sep + Oct = 6, FOB Nov FL = 1, Labor Sep = 3,
Labor Oct OK = 1); the other 13 are within 0.08 pt (listed below, observed values for all 48 cells in the PR notes). Test: `src/__tests__/dispatch-trends-ops-report-match-2026-12-16.test.js` (fixture
`fixtures/trends-ops-settled-2026-12-16.json`, live rows measured this day, competing DAR rows that DISAGREE with the reports).

## Root cause (measured; service-role reads, date-filtered, ~70 GETs)
1. **Basis, not data, was the biggest gap.** The owner's table is the all-stores comp (Nov Combined 2.42 / -1.30 equals the all-stores figure measured from
   `ops_sales_daily`). v6.155 had headlined the COMPARABLE-store comp (Nov +0.19/-3.28 from the same rows) with all-stores as a second line. Reversed: headline
   is all stores, comparable is the labeled second line. Including / excluding 18213 does not move the comparable comp at 2 decimals (Nov +0.1931 vs
   +0.1928 sales), but it moves the all-stores headline from 2.42 to 3.80, so "18213 in November" is now enforced and tested, not assumed. It IS in today's
   table when `closedLocs` carries it (rollup holds its Nov 1-10 rows, `locsForWindow` widens November, lifecycle closes it 2026-11-10).
2. **Dec: the old second `locsForWindow` widening kept 18213's LAST-YEAR December dollars in the denominator** after it stopped trading (all-stores +4.20 vs
   the owner's 6.36). Removed; owner rule "December, drop 18213".
3. **LY alignment differs per export.** Matching the stored `ops_sales_daily` LY columns against the 2025 rollup: November rows = same calendar date (678 of
   1,130 store-days exact, rest within $25 or cents), December rows = 364 days back (288 of 350 exact on date-364, none on the calendar date), store 18213's
   November column = 364-day. Using the December column as-is gives 6.50 (not 6.36). The fix re-keys each ops / mix LY value to the 2025 date it describes
   (vote per store per month, >= 3 agreeing days, strict majority) and uses it as THAT date's actual. This is what also removes the 2025 DAR glitch days
   (37566 on 2025-12-05: stream $13,926 / 1,190, report $12,973 / 1,111; that single day is the whole Dec FL 7.41 -> 7.52 gap).
4. **TY: the DAR stream is not the report.** Nov 1-17 rollup vs ops: exact except four store-days (5985 Nov 11/12/13 and new Lindsay Nov 16, -$3,738 / -397 GC).
   Tail Nov 18 - Dec 14 is dar_rows / LifeLenz: LifeLenz is a COMPLETE store-day on only 7 of 27 days (Nov 21, Dec 1, Dec 11-14; sales within $86 of the report,
   GC +1.6 to +2.4% over STW GC); on the other 20 days it is a partial day (e.g. Dec 7 LifeLenz GC -54% of the report). Sep/Oct rollup vs the report's
   product sales differ on 79 of 1,647 store-days and one store-day is a hole (11657 Oct 20: 387 GC / $3,015 vs 1,158 / $10,555).
5. **Sep / Oct have no `ops_sales_daily` rows but the report's numbers ARE in the database: `qsr_sales_mix`** (QSRSoft API pull, paused after 2026-11-16):
   `product_sales_amt`, `gross_sales_qty` (= STW GC: equals `sales_ledger_daily.gc` on 1,647 of 1,647 store-days), `ly_product_sales_amt`,
   `ly_gross_sales_qty`. Computed straight from it, Sep and Oct Combined / OK / FL reproduce all 12 cells exactly (OK Oct sales -0.001 prints "0.00%").
   `fmtCompPct` now never prints a signed zero.

## What the code does now
- `loadSettledSalesRows` (src/lib/supabase.js): two narrow best-effort reads, `ops_sales_daily` and `qsr_sales_mix` (JSON-path aliases, 4 numbers per row; verified live
  with one GET: HTTP 200, loc comes back zero-padded, every alias is a string; unit test `dispatch-settled-sales-loader-2026-12-16.test.js`), loc
  unpadded via `_unpadLocStr`, paged through `_bestEffortPages` (now takes an optional upper bound; Supabase 1000-row cap handled). Missing table -> [].
- `applySettledRows` (src/engine/trend-report.js): per (store, date, field) the first of ops, mix with a value > 0 replaces the DAR stream; TY first, then re-keyed LY
  (`lyAlignments`). Anything neither report holds stays DAR. Same array back when there is nothing to overlay.
- `computeScopeSummary`: headline = all-stores comp; `salesComparablePct` / `salesCompLine` = same-store line; `storeCount`; a store whose first real sales day is after
  a period's end is not in that period: explicit open date (`FALLBACK_STORE_OPEN_DATES` in constants.js, '44689': '2026-11-16' = first real sales day in
  ops_sales_daily; `settings.storeOpenDates` overrides), tested with stray 44689 rows injected into Sep / Oct. Labor / FOB get the overlaid rows as their sales leg (`rateDs`).
- Overlay failure is visible: `loadSettledSalesRows` returns `failed: [...]` for any table whose read errored; the panel shows a muted line "Operations Report numbers not
  loaded; showing the daily feed." when the loader rejects, names a failed table, or returns nothing.
- View: "Sales vs LY" / "GC vs LY", comparable line beneath, store count on the month label's title, CSV gains "same-store" columns and Stores.

## Per-metric exception (CLAUDE.md candidate; I did not edit CLAUDE.md)
Sales and guest-count vs-LY in Performance Trends' Email Summary is SETTLED-REPORT-FIRST, not DAR-first: Operations Report Sales sheet (`ops_sales_daily`) -> QSRSoft
sales mix (`qsr_sales_mix`) -> DAR chain, for this year AND last year (the reports' own LY columns re-keyed to the date they describe). Evidence: 24 of 24 cells equal the
owner's table; the DAR-only stream read Nov -7.47% / Dec -10.72% before the overlay. Owner go-ahead: the ask above, 2026-12-16 ("Make it match please. You actually
have the data to do so."). Per-metric, same shape as cash over/short (2026-12-15); not a repeal of auto-first. `ops_sales_daily` is a manual-classified stream
(`MANUAL_FED_SOURCES`) and email-fed since the handler landed; this exception is for this one table of comps only (the metric chains are unchanged).

## Owner rule 2026-12-16 (CLAUDE.md candidate; coordinator adds it)
For 7, 14, 21 and 28-day and end-of-month reporting, always compare the SAME CALENDAR DATES last year. Any other mix of dates gets trading-day comps (364 days back, same
weekdays). Helper: `lyBasisForRange` / `lyDateFor` / `lyRangeFor` in `src/engine/trading-days.js` (month / MTD / ends-on-last-day = calendar too); the Email Summary uses it
(`row.lyBasis`), tests per window type in the new test file. NOT the older `comparableRange()` in the same file, which shifts a whole-week window 364 days and labels it
"calendar-ok" (no production caller today).

## Panels that read vs-LY the other way (reported, NOT changed here)
`matchedVsLY` (src/engine/vs-ly.js) pairs each day with QSRSoft's matched-weekday LY (`ly_*` shadow = 364-day) or a 364-day shadow row, whatever the window. Callers with
7/14/21/28-day or month windows: at-a-glance.js (tiles, `effectiveDateRange`), attention-now.js (`dateRange`, `rollingRange`), above-store-onepager.js, one-pager-data.js,
store-dash.js, store-analytics.js, labor-tools.js, daily-review.js, fob-reference.js (`compSalesPct`), owner-sales-forecast.js. Whether each violates the rule depends on the
window the user picked; a "custom" window is legitimately trading-day. Coordinator decision.

## What I could not reproduce (Labor / FOB cells), with the reason
Through the real engine on live rows (`crew_labor_dollars`, glimpse + ctrl labor %, `qsr_fob`, `fob_rows`):
| cell | engine | owner | why |
|---|---|---|---|
| Labor Oct Comb / OK / FL | 20.81 / 20.49 / 21.85 | 20.82 / 20.49 / 21.86 | 0.01 pt; crew $ / report sales reproduces Sep exactly, Oct within rounding of store-day coverage |
| Labor Nov | 21.43 / 21.04 / 22.75 | 21.46 / 21.05 / 22.82 | `qsr_labor_summary` stops 2026-11-17; Nov 18-30 uses ctrl_rows labor % x report sales |
| Labor Dec | 21.00 / 20.57 / 22.44 | 21.03 / 20.61 / 22.45 | no labor $ after Nov 17; ctrl_rows labor % only |
| FOB Nov | 3.93 / 4.02 / 3.66 | 3.99 / 4.08 / 3.66 | store 18213's final-month count is in no table we hold (its last `qsr_fob` row is the Nov 16 snapshot); FL exact |
| FOB Dec | 3.62 / 3.75 / 3.17 | 3.66 / 3.78 / 3.24 | the Dec 14 Contributors snapshot is ~$4.3k short of the report (earlier finding); FL has 7 stores so moves most |
Before the overlay the same engine read FOB Nov 4.23 / Dec 4.31 (the DAR stream was the snapshot-base check's denominator and failed it), so the overlay is a large net
improvement even where it is not exact. The pre-existing finding (`finding-trends-vs-ops-report-wiring-2026-12-15.md`) on ctrlRows-first Labor and snapshot FOB stands.

## Round 2 (reviewer follow-up): can the Operations Report tables close the Labor / FOB gaps? Measured: no.
Candidates measured against the owner's 12 Labor cells, weighted by report product sales (service-role reads, date-filtered):
- `labor_analysis_daily` (email-fed through today; sales, punch/crew/total labor %): punch x product sales = Comb 21.55 / 20.82 / 21.43 / 20.99, OK 21.22 / 20.53 / 21.01 / 20.57,
  FL 22.57 / 21.75 / 22.82 / 22.43 (max error 0.45 pt, Sep worst). `punch_labor_pct` equals crew $ / product sales on only 1,190 of 1,642 store-days (the emailed report is an
  intraday snapshot on the rest, ratios 0.19 to 1.24); `total_labor_pct` includes salaried manager $ (3.5 pt high); act_hrs x avg_rate is 0.3 to 1.1 pt high.
- `ctrl_rows` (Operations Report Controls sheet, through today): Nov 21.42 / 20.99 / 22.82, Dec 21.00 / 20.57 / 22.44. `labor_rows` has no labor % beyond Nov 30 for most stores and carries Sales / OT only.
- Same-window check, Nov 1-16 (both legs exist): crew $ / product sales = 21.376 (Comb) / 20.852 (OK) / 23.082 (FL); ctrl x sales = 21.407 / 20.854 / 23.206; glimpse = 21.407 / 20.904 / 23.045.
  The three labor sources disagree with each other by up to 0.12 pt on the same store-days, and the owner's Sep / Oct match is crew $ (`qsr_labor_summary`), which stops 2026-11-17.
  `qsr_punch_times` is stale (last write 2026-08-25). So Labor Nov 18 - Dec 14 has no final-dollar source in this database; the engine's ctrl-% x report-sales is the best held proxy (0.03 to 0.07 pt under).
- FOB Nov: the 0.06 pt gap is store 18213 (OK 4.02 vs 4.08, FL exact 3.66): `qsr_fob` holds its Nov 1-17 snapshot only (prod base $61,854.55, a -$4,380 unexplained that the owner's final count
  reversed); `fob_rows` skips the closed store. FOB Dec: all 27 Dec 14 rows are Contributors snapshots with no prod base; resolved against report sales it reads 3.62 / 3.75 / 3.17 vs
  3.66 / 3.78 / 3.24 -- the Contributors totals are an earlier snapshot than the owner's. Neither is in a table we hold.

## Eager-size correction
Measured with the repo's own budget script (`npm run build`, empty VITE_* vars): base (origin PM branch) eager total 704.79 KB gzip (entry + 22 modulepreload chunks); this branch 704.86 KB (+0.07 KB).
The first PR note's 703.88 was a pre-merge build (21 chunks), not a comparable before/after.

Not verified: the live in-browser table (no authenticated session here; verified through the panel render in the test with the live-row fixture); `qsr_sales_mix` LY
alignment for any month other than Sep / Oct (Nov 1-16 mix rows are shadowed by ops anyway).
