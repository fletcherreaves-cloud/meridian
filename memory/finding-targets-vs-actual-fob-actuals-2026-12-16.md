# Targets vs Actual -- wrong FOB / POS Over actuals (2026-12-16, v6.175)

Owner: Comp/Raw Waste "No data", "the numbers for actuals are not correct, mostly", Daily "missing some data". Reference: his own Operations Report exports
`Operations_Report_2026-12-01_to_2026-12-14` and `..._2026-01-01_to_2026-12-14` (FOB + Controls sheets).

## Measured causes (service-role reads of fob_rows / qsr_fob / ctrl_rows / ops_sales_daily; the engine run against live rows)
1. **Parser.** The FOB sheet is a two-row header; `parseFOBData` read only the group row, so `Comp Waste %` / `Raw Waste %` resolved to -1 and every `fob_rows.comp_waste` / `raw_waste` is 0.
   (Durant 5985 in the owner's file: 0.19% / 0.12%.) `fob-reference.js`'s "district-wide zero gap" guard was a symptom patch for this. Fixed with the shared `mergeSubHeaderRow`.
   **Stored rows are still 0 until their workbook is read again** -- the stored `qsr-reports` Operations Report workbooks can be re-run through `scripts/qsrsoft-email-parse.mjs`.
2. **Missing sales base.** `qsr_fob` rows dated Nov 29, Nov 30 and Dec 14 are FOB Contributors uploads: six $ legs, `prod_sales_amt` NULL on all 27 stores. The delta engine got sales 0 (and a NEGATIVE
   delta for the next same-month row), so every window containing one had no denominator and Targets vs Actual dropped to `_fobManualWindowAvg`, which AVERAGES cumulative snapshots from different periods
   (Durant stat loss 3.09% = mean of the Nov 30 1.70% and Dec 4 4.48% rows). Fix: a row with no product sales takes month-to-date sales through its date from the `metricSeries` `sales` chain. Verified a
   contributor row dated D carries the same base as the Operations Report row of that date (Nov 30, store 5985: condiment/emp/stat/unexplained $ over $658,372.23 = 1.96% / 0.25% / 1.70% / -0.37%, equal to fob_rows).
3. **POS Over %.** `posOverPct` = `posOverAmt` / `netSalesAmt`; `netSalesAmt` is opsCashRows-only (paused since 2026-11-17). Numerator exists (ctrl_rows through Dec 15, cash_sheet_daily through Dec 14). Now
   divides by `cashSalesBase` (same as `cashOSPct`), which gained `opsSalesRows.allNetSales` as its last, fill-only leg.

## Result against the owner's reports (engine on live data, all 27 stores)
- Jan 1-Dec 14: comp/raw waste, condiment, emp meal, unexplained, disc coupon median diff 0.002-0.003 pt (max 0.009); stat loss max 0.035 pt; base food median 0.035 (max 0.45).
- Dec 1-14: median diff <= 0.06 pt on every leg except base food (median 0.75 pt). Remaining gap is data, not math: the Dec 14 contributor snapshot is a day older than the owner's report (its sales
  are through the 15th). A settled-report-first rule for FOB legs (the Trends `fobSnapshotPeriod` pattern) would close it; not done here.

## What the owner can do on his end
- The comp/raw waste $ and the contributor snapshots come from the QSRSoft **FOB Contributors** report; the percentages come from the Operations Report **FOB** sheet. Re-exporting the Operations Report FOB sheet
  after this ships (or letting the stored ones be re-read) fills the stored waste columns.

## Not verified
- The Daily tab's other rows (OEPE, KVS, Parked, Avg Check, T-Reds, Drawer Opens, Promo) were not compared: the owner's workbook is a period total, the tab shows one day.
- Yearly Targets tab was not run end to end; its FOB legs go through the same engine, which now agrees with the owner's YTD report.
