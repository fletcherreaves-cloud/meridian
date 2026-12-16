# Labor % and FOB % for the Email Summary: which table holds the owner's numbers (2026-12-16, v6.173)

Owner (verbatim): "We DO have the data. Just not from that stream. We REALLY need to line past this recurring issue!" The previous finding said no source existed for
Labor after Nov 17 and for closed store 18213's final FOB. Wrong: it only looked at the streams the chains already read. This is the inventory the repo's own rule asks for
("a missing-data gap is never a finding, it is a work item"). All reads are service-role GETs, date-filtered, ~75 requests.

## Calibration (the method)
Owner Sep/Oct Labor = crew labor dollars (qsr_labor_summary `crew_labor_dollars`) / report product sales: Sep 21.78 / 21.37 / 23.02 exact. So "which other source equals
crew $ on the same store-days" is the test for every candidate below.

## Inventory (every table with labor / FOB / food / crew / punch / payroll / wage columns, from the PostgREST schema, 214 tables)
| table | coverage | equals crew $ (calibration) | verdict |
|---|---|---|---|
| `qsr_labor_summary` (API pull, `metrics` JSON: crew_labor_dollars, gross, OT, salaried mgr) | Sep 1 .. **Nov 17** (paused 2026-11-16/17) | is the calibration | exact for Sep/Oct, a point-in-time snapshot after |
| **`ctrl_rows`** (Operations Report Controls sheet: labor_pct = Punched Labor %, crew_hrs, avg_rate, act_hrs, ot) | Nov 1 .. Dec 14; **every row re-written 2026-12-16 14:xx UTC** by the owner's upload | pct x product sales = crew $ within 0.2% on 393 of 416 store-days (Nov 1-16); crew_hrs x avg_rate = crew $ (median ratio 1.0000, 367 of 416 within $1) | **the settled source after Nov 17**; wired |
| `labor_analysis_daily` (emailed Labor Analysis: punch / crew / total labor %, act_hrs, avg_rate) | Sep 1 .. Dec 14 | punch % x sales = crew $ on 1,597 of 2,069 (77%); the rest are intraday snapshots (implied base 0.19 to 1.24 x sales); total % includes salaried mgr (3.5 pt high); act_hrs x avg_rate 0.3-1.1 pt high | not exact; not used |
| `daily_glimpse_daily` (labor_pct) | Jul 1 .. Dec 14 | 89.8% within 0.001 (earlier measurement) | stays the third fallback |
| `labor_rows` (manual Labor sheet: sales, labor_pct, ot) | Sep-Oct 2025 + Nov 2026 stubs | no 2026 Sep/Oct rows | not used |
| `lifelenz_dar` (hourly, labour_percentage_of_sales, punch hours) | partial stream (complete day on 7 of 27 tail days) | LifeLenz is a stand-in vendor stream | not used |
| `lifelenz_job_hours`, `lifelenz_labor_week`, `lifelenz_schedule`, `lifelenz_payroll_readiness` | SCHEDULED hours / weekly (job_hours is week_start 2026-12-23, i.e. future schedule) | not actuals by day | not usable |
| `qsr_employee_pay_period_history` (per-employee pay periods, `is_final`) | last period_end 2026-11-03 (written 11-16) | payroll, not daily | not usable |
| `qsr_punch_times` | last write 2026-08-25 | stale | not usable |
| `shift_manager_monthly/range` | Nov (written 11-16) | manager-only | not usable |
| `qsr_daily_activity` (`actual_punched_dollars`, hourly DAR) | paused 2026-11-17; huge table, not read | n/a | blocked by the same pause |
| `ops_rows` | columns loc, date, oepe, park, kvst, kvsu, r2p only (Service sheet) | no labor / FOB columns | n/a |
| `ops_sales_daily` (dozens of columns) | Nov 1 .. Dec 14 | sales / GC / channels only, no labor or FOB column | n/a |
| `cash_sheet_daily`, `sales_ledger_daily`, `qsr_ebos_daily` | cash / sales / purchases | no labor $ | n/a |
| **`fob_rows`** (Operations Report FOB sheet: sales, fob_pct, legs, fob_dollar) | rows dated Nov 1, Nov 30 (re-written 12-13 / 12-15), Dec 4, **Dec 16 (27 stores, $4,904,337, 3.659%)** | Dec 16 row = the owner's Dec FOB in all three scopes | **the settled FOB source**; wired (see grace rule) |
| `qsr_fob` (API / Contributors) | API rows to Nov 17; Contributors-only rows (no prod base) to Dec 14 | Nov 17 18213 snapshot -7.0% (-$4,380 unexplained) | fallback only |
| `eom_count_status`, `eom_snapshots`, `eom_count_status_history` (EOM Dashboard) | per store per month; 18213 Nov: **pct_counted 0**, last snapshot 2026-12-02 | holds the same Nov 17 snapshot (-2.69%) | shows why 18213 has no final count (below) |
| `monthly_targets`, `yearly_targets`, `qsr_variance_stat`, `qsr_inventory_summary`, `qsr_menu_item_*` | targets / items | not actuals | n/a |

## What changed in the Email Summary
1. **Labor: Controls-first dollars** (`ctrlFirstLabor`, src/engine/trend-report.js). A store-day with a real Controls Punched Labor % uses pct x report sales; qsr_labor_summary dollars only
   fill days Controls lacks. Per-metric exception, owner go-ahead = the 2026-12-16 ask above; same family as the cash over/short and Email Summary settled-first rulings. Evidence: on 23 of 416
   store-days Nov 1-16 the API dollars are below Controls (35242 Nov 10 / 11 / 12 by $276 / $276 / $224, 10034 Nov 10 / 11 by $148 / $148 ...) = late punch corrections the pull never re-fetched
   (the pull's own comment documents the 14-day payroll re-pull window; the schedule stopped before it could re-fetch Nov). Caveat: a stale manual Controls upload would win over a better API day; the
   rows are all dated 2026-12-16 today, so that is not the case now.
2. **FOB: snapshot grace** (`FOB_SNAPSHOT_GRACE_DAYS`, `_fobSnapshotInRange`). A snapshot dated up to 2 days after the as-of day, inside the range's own month, is valid. The 12-16 upload (MTD through
   Dec 15) was being discarded because it is dated after as-of Dec 14. The 10% base check still applies.
3. **FOB: a store that closed inside the period contributes only a snapshot dated on/after the period end.** 18213 has none (see below), so it is left out of FOB numerator and base.
4. **Parser** (`opsLocCell`, src/parsers/index.js): the Controls parser dropped, and the FOB parser turned into store "1821318213", the closed store's decorated cell "18213 (Closed) (18213)".

## Observed, all 48 cells (Sales / GC / Labor / FOB; owner in brackets when different)
| | Sep | Oct | Nov | Dec 1-14 |
|---|---|---|---|---|
| Combined | 1.39 / -2.51 / 21.78 / 4.44 | 1.28 / -4.36 / 20.81 [20.82] / 4.26 | 2.42 / -1.30 / 21.45 [21.46] / 3.98 [3.99] | 6.36 / 2.02 / 21.03 / 3.66 |
| Oklahoma | -1.05 / -4.48 / 21.37 / 4.51 | 0.00 / -5.05 / 20.49 / 4.40 | 1.10 / -2.87 / 21.04 [21.05] / 4.08 | 6.02 / 1.40 / 20.61 / 3.78 |
| Florida | 9.83 / 4.94 / 23.02 / 4.23 | 5.62 / -1.76 / 21.85 [21.86] / 3.84 | 7.09 / 4.68 / 22.82 / 3.66 | 7.52 / 4.30 / 22.46 [22.45] / 3.24 |
Sales/GC 24/24, FOB 11/12 exact (was 7), Labor 7/12 exact (was 4): **42 of 48 exact, the other six within 0.01** (rounding-level). Source per month: Sep/Oct Sales/GC = `qsr_sales_mix`, Nov/Dec = `ops_sales_daily`;
Labor Sep/Oct = `qsr_labor_summary` crew $, Nov/Dec = `ctrl_rows` (crew $ fills Nov days Controls lacks); FOB Sep/Oct = `qsr_fob` snapshots against report sales, Nov = `fob_rows` Nov 30, Dec = `fob_rows` Dec 16.

## Cells that still do not match, with the missing source named
- **FOB Nov Combined 3.98 vs 3.99** (OK 4.08 and FL 3.66 match). Needs store 18213's FINAL November FOB count (about +5%; the owner's 28-store sheet reads 3.988). Not held anywhere: `eom_count_status`
  shows November `pct_counted` **0** for 18213 (no end-of-month count was ever keyed for the closed store; last snapshot 2026-12-02 repeats the Nov 17 -2.69%), the stored Dec 1 workbook carries the
  pre-final -2.69%, the later Dec 13 export lists only 27 stores, `qsr_fob` ends Nov 17. Missing source: the QSRSoft FOB / Operations Report FOB row for "18213 (Closed)" after the closeout
  count is keyed, i.e. an export or FOB-report pull taken once QSRSoft has that count. Two ways to load it: (a) the owner exports November again WHILE QSRSoft still lists the closed store and uploads it
  (the parser now keeps the row); (b) the paused **QSRSoft FOB daily sync** (`.github/workflows/qsrsoft-pull.yml` -> `scripts/qsrsoft-pull.mjs` -> `qsr_fob`): workflow_dispatch with `days_recent=35`
  (re-pulls Nov 10 - Dec 15, all 28 stores incl. 18213, upsert on loc,date). NOT run or dispatched here (owner decision pending on the compliance pause).
  Caution for (a): do not upload the stale Dec 1 workbook for FOB -- it would put -2.69% on 18213 dated Nov 30 and Nov Combined reads 3.94.
- **Labor Oct Combined 20.81 [20.82], FL 21.85 [21.86]; Nov Combined 21.45 [21.46], OK 21.04 [21.05]; Dec FL 22.46 [22.45]**: each 0.01. Oct has no Controls rows (the owner's Oct Controls were never in ctrl_rows;
  re-uploading October's Operations Report would add them). With Oct crew $ only on store-days where the API has a row, Oct reads 20.8151 / 20.4923 / 21.8555, i.e. the Oct gap is the glimpse-% fill the engine uses
  for store-days the API pull has no row for. Nov: the last QSRSoft labor-summary re-fetch with final dollars, below.
- **Backfill that would close the dollar-level Labor gap (NOT run; owner decision pending):** workflow "QSRSoft Operations Report Pull" (`.github/workflows/qsrsoft-ops-pull.yml`, script
  `scripts/qsrsoft-ops-pull.mjs`), workflow_dispatch with `start_date=2026-10-01`, `end_date=2026-12-15`. It has no per-endpoint selector, so it re-pulls ALL its endpoints for those dates: cash
  (`cash-sheet-extract` -> qsr_cash_sheet), labor (`labor-summary` -> qsr_labor_summary crew / gross / OT dollars, `compType=calendar`), laborDetail (`labor-detail` -> needed hours), service
  (`service/statistics` -> qsr_service_stats), salesMix (`cash-sheet` -> qsr_sales_mix), and the rest of ENDPOINTS, for 28 stores x 76 days, upsert on (loc, dt). It would refill Nov 17 - Dec 15 labor dollars
  and re-fetch Oct 1 - Nov 16 with the final punch corrections. It is the same credential-login pull the Security Notice paused; running it is the owner's call.

## Why the previous report said "no data"
It searched the streams the metric chains already read. The owner's own Operations Report tables (`ctrl_rows`, `fob_rows`, `labor_analysis_daily`) were there and had been re-written that day; one
(`fob_rows` Dec 16) was being filtered out by an as-of cut, and the Controls row for the closed store was being dropped by the parser. Standing rule: when a number "has no source", enumerate the schema
(`/rest/v1/` OpenAPI lists every table and column) before writing it up.

## Verification
Full suite 1238 files / 12,303 tests pass. Eager gzip by the repo's budget script (`npm run build`, empty VITE_* vars): base (origin PM branch at this merge) 705.00 KB, this branch 705.05 KB (+0.05), budget 850.
Tests: `dispatch-trends-ops-report-match-2026-12-16.test.js` (Labor 7/12 and FOB 11/12 asserted exact, the rest within 0.011; Controls-first, FOB grace, closed-store rules as unit cases through the real engine),
`dispatch-ops-closed-store-rows-2026-12-16.test.js` (parsers), fixture `trends-ops-settled-2026-12-16.json` refreshed with the 12-16 ctrl_rows and fob_rows (`note` field names every table and read).
