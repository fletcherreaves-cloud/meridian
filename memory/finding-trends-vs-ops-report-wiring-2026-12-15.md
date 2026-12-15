# Performance Trends vs the Operations Reports, Nov + Dec 1-14 2026 — real cause of each gap (2026-12-15, v6.158)

Ground truth: owner's Operations Report exports (Nov 1-30, Dec 1-14; Sales / Service / Controls / FOB sheets; 28 stores
incl. closed 18213). Live reads: service-role REST, narrow, date-bounded, 22 requests total; every claim below names
the table and the observation. Screenshot (v6.148): Nov Sales +2.30 / GC -1.34 / Labor 21.49 / FOB 3.87;
Dec Sales +4.21 / GC +0.43 / Labor 21.50 / FOB blank.

| | Nov: Ops Report -> app before -> after fix | Dec 1-14: Ops Report -> app before -> after fix |
|---|---|---|
| Sales (all stores) | +2.42% -> +2.30% -> +2.375% | +4.22% -> +4.21% -> +4.20% |
| Guest Count | -1.30% -> -1.34% -> -1.339% | -0.23% -> +0.43% -> -0.25% |
| Labor % | 21.483% -> 21.49% (lucky, see below) -> 21.435% (ctrlRows-first) | 20.997% -> 21.50% -> 20.997% (ctrlRows-first) |
| FOB % | 3.988% (28 stores; 3.980% on the 27 in fob_rows) -> 3.87% -> 3.93% | 3.713% -> blank -> 3.62% |

("after" = real engine/loader code replayed on the measured rows; GC/Sales "after" assume the tail is replaced by the exact
dar_rows values the tests assert.)

## Sales / Guest Count
Head (qsr_daily_activity_rollup, Nov 1-17, 471 rows, service role): ties to the Ops Report to the dollar on all but
22 store-days under $25; the exceptions that matter are DATA, not wiring — store 5985 Nov 11/12/13 (rollup $20,040 /
$21,691 / $22,647, 1,786/1,945/1,929 GC vs Ops $22,780 / $18,848 / $25,512, 2,066/1,655/2,202; net -$2,762, -263 GC) and
new Lindsay 44689 Nov 16 (rollup $3,476/308 vs Ops $4,582/442; its Nov 17 was later corrected to the Ops value, so ~$1.1k is
dropped between the two). Combined: -$3,738 sales, -397 GC = -0.04 pt Nov Sales, the whole remaining Nov GC residual.
dar_rows holds nothing for 5985 Nov 10-14 (zero rows) so there is no stream to fall back to; fix is a re-pull / manual
upload of those store-days, not code.
LY leg: rollup 2025 rows tie to the Ops Report's LY column (Nov $8,918,764 / 845,019 vs 8,918,531 / 845,046; Dec $4,460,680
/ 406,475 vs 4,459,585 / 406,406) — the LY basis is NOT a cause.
Tail (Nov 18-Dec 14, the part the rollup lacks), three measured defects:
1. **LifeLenz "complete" by row count** (withDarAutoFallback, `llComplete`): 2026-11-21 had all 672 store-hour rows, but store
   37566 had 13 of 24 hours zero-filled (`missing_actuals`): LL $5,453 vs Ops $12,386; 44689 -$389; district LL $328,358 vs
   Ops $335,623 = **-$7,265** = the Nov Sales residual (6.148's replay: Nov $9,123,810 vs $9,134,326).
2. **LifeLenz `transactions` is not STW GC.** Dec 11-14 each district-complete (672 rows): LL sales within $35-86 of the Ops
   Report, LL GC +608 / +556 / +552 / +550 (+1.86%, +1.94%, +2.37%, +2.03%) over STW GC; store 5985 +1.5-2.3% every complete day. The
   Dec 1 and Dec 11-14 LL-complete dates alone are ~+2.77k GC = the whole 0.66 pt Dec GC gap. rollup `transactions` (2026) and
   dar_rows `gc` equal STW GC exactly (471/471 and 351/351 store-days checked within the mismatches above).
3. **dar_rows hourly+15-min overlay** (latent — masked while LL is complete): PK (loc,date,hour), so each hour-end key
   ("08:00") holds the HOURLY total beside its three quarter rows. 5985 Dec 12 $41,789 / 3,138 GC vs Ops $23,868 / 1,792 (1.75x),
   Dec 13 1.76x, Dec 14 1.36x; Dec 1-11 and Nov 18-30 equal the Ops Report. `repairDarHourlyOverlay` keeps only the :00 row of a
   store-day where every non-empty hour has :00 >= its other three quarters (share 1.00 on Dec 12-14, 0.00-0.05 on genuine
   15-minute days) -> exact Ops values (23,868/1,792; 20,431/1,471; 20,004/1,710).
Fix (src/lib/supabase.js): `withDarAutoFallback(..., { qsrBasis: true })`, passed ONLY by loadQsrActSummary's two tail/fallback
call sites. Per store-day: repaired dar_rows wins when it has >= 20 hourly slots and its sales are >= 98% of LifeLenz's; else
LifeLenz; each fills the other's gaps. Every other withDarAutoFallback caller is unchanged (per-date completeness, v6.148).
Costs: the manual read no longer skips LL-complete dates (~+13k dar_rows rows on the non-delta tail path, which already reads
~32k); an LL store-day replaced by manual loses LL's actual_punched_hours (already true of most days; ctrlRows covers hours).
`loadDailySales`'s tail (Smart Targets / Yearly Projections) has the same LL exposure and was NOT switched — separate decision.

## Labor %
Chain: Trends uses `metricRate` -> `metricSumRatio` (Σ laborDollar / Σ sales) and only falls to `metricAvg` (flat mean of
store-day %) when NO day has both legs. laborDollar = qsr_labor_summary crew $; that table is frozen at 2026-11-17 (471 rows,
service role) and its Nov 17 rows are partial-day stubs ($216 total vs Ops $61,847; vetoed by the staleness guard when
actHrs resolves). Measured: of 459 store-days, crew $ equals the Ops Report's Punched Labor $ within $1 on 399; 27 of the 60 off are the Nov 17
stubs, the other 33 are Nov 4-16 differences up to $1,484 (aggregate Nov 1-16: 21.459% vs Ops 21.507%); Σ over Nov 1-16 only = 21.46% (the screenshot's 21.49% was 16 of 30 days, right by coincidence). Dec 1-14: no $
numerator at all -> flat mean of Glimpse daily % = 21.498% vs sales-weighted 20.969% vs Ops 20.997% (daily_glimpse_daily 1,188 rows
service role; ctrl_rows 1,183). Fix: `laborPct.derive.numFromRate` — a day with a sales denominator and no $ numerator contributes
(resolved daily laborPct) x sales (chain order unchanged: Glimpse first). Dec 20.969%; Nov 21.42% (Glimpse runs ~0.15 pt under the Ops
Report's own Punched Labor % in Nov: 62 of 810 store-days >0.5 pt off; Dec 22/378).
**Owner-approved 2026-12-15 (follow-up in the same PR): ctrlRows-first.** The laborPct chain is now ctrlRows -> glimpseRows -> lifelenzDarDailyRows -> laborRows
(a per-metric settled-first exception, same ruling as cash over/short, "do not generalize"; allowlisted in metric-source-order.test.js). Evidence: ctrl_rows
(the `ops_report` handler's feed of the Controls sheet) matches the Ops Report's Punched Labor % at 0.002 pt mean abs diff over 1,171 store-days
(793 Nov + 378 Dec), none >0.5 pt off, vs Glimpse 0.08 pt in Dec (22/378 >0.5 pt; Nov 62/810). numFromRate keeps the per-day dollar legs, so the period is still
Σ$/Σsales. Replayed with the real engine on the measured rows: Nov 21.435% (report 21.483%; the 0.05 pt left is qsr_labor_summary crew $ on Nov 1-16, which runs ~0.05 pt under
the report's Punched Labor $ on 33 store-days), Dec 1-14 20.997% (report 20.997%). Without any ctrl leg: Nov 21.316% / Dec 20.969%.
Caveat as for cash: the code cannot tell an auto-fed ctrlRows row from a stale manual upload; if the handler stops, days silently fall to Glimpse. A pre-2026-08-03
manual Controls upload could hold a non-punched value (parser bug since fixed) -- Nov/Dec rows measured clean.

## FOB %
Chain: fobPct = Σ(6 FOB $ legs) / Σ prodSalesAmt over the days in range, from qsr_fob only. qsr_fob rows are CUMULATIVE MTD snapshots
copied into every day until refreshed. Measured (db_fob.json, service role): Nov 1-16 all one snapshot (Σ prod $4,507,850); Nov 17
$4,780,081; Nov 29 / Nov 30 / Dec 14 rows are the Contributors report (6 legs present, `prod_sales_amt` null by design — the 2026-12-01
decision not to proxy it with All Net Sales). So Nov = the ~Nov-16 snapshot (3.87%) and Dec = no denominator = blank.
fob_rows (service role, 81 rows) = the Operations Report FOB sheet: Nov 30 row 27 stores $9,072,461 / 3.980% (exact tie), Dec 4 row $1.05M
(MTD upload, stale), and a mis-dated 11-01 row of $5.08M (a mid-month upload). The FOB sheet's "Prod Net Sales" equals Σ Product Sales
(Nov $9,134,326 both). Contributors Nov 30 / Σ Nov product sales = 3.978% (vs 3.980%); Dec 14 snapshot $168,233 / $4,647,983 =
3.619% vs the Ops sheet's 3.713% (the Contributors snapshot is ~$4.3k short of the sheet's $172.6k — report timing).
Fix (`fobSnapshotPeriod`, src/engine/trend-report.js, used by Trends' `periodValue` for fobPct only): per store the freshest snapshot dated
in [1st, end]; ties prefer a snapshot with its own base (qsr_fob > fob_rows > Contributors with base = Σ resolved product sales from
the 1st); rejected if its base is not within 10% of resolved sales over the same days; stores with none fall back to the old chain legs;
Σ$/Σbase across stores. Nov 3.935%: the 0.05 pt left vs the sheet's 3.988% is store 18213 (closed 11-10) — its only snapshot is the
11-16 qsr_fob row with unexplained -$4,380 where the sheet's final count is +5.25%; no table we hold has its final number.

## Blast radius (read before merging)
- (a) `repairDarHourlyOverlay` lives in the shared dar_rows manual tier: every `withDarAutoFallback` caller gets repaired rows, not only `qsrBasis`. Panels reading `ds.darRows` (dar_rows) directly are NOT repaired.
- (b) `numFromRate` + ctrlRows-first change every `metricRate`/`metricSumRatio`/`metricDaily` caller of `laborPct` (store-cockpit, store-analytics, labor-tools, At A Glance, Morning Brief...). Golden snapshot 0.2207 -> 0.2206; three Glimpse-first assertions updated.
- (c) `qsrBasis`: ~13k extra dar_rows rows on the non-delta tail read; store-days won by dar_rows lose LifeLenz `actual_punched_hours`.
- (d) `loadDailySales` tail (Smart Targets, Yearly Projections) intentionally not switched.
- FOB: the freshest snapshot failing the 10% base check now falls through to the next-freshest valid one.

## Not fixed / open
- Rollup rows 5985 Nov 11-13, 44689 Nov 16 (data). The owner reports uploading the DAR for those store-days into dar_rows afterwards; NOT re-measured by me (no live read in the follow-up). The rollup rows themselves are still what tier 1 serves for those days.
- `loadDailySales` tail on the new basis — follow-up.
- 18213 final-month FOB; Contributors-vs-sheet timing on Dec 14.
- A LifeLenz store-day carried only because dar_rows lacks it still has the +1.9% GC basis (flagged by `_src:'lifelenz'`).
Tests: src/__tests__/dispatch-trends-vs-ops-report-wiring-2026-12-15.test.js (+ fixtures/trends-vs-ops-report-wiring-2026-12-15.json, live rows).
