# vs-ly.js auto-first flip + live before/after (2026-12-15, v6.152)

Owner decision `dec-vsly-auto-first-2026-12-15` ("need to make it work with our current flow").
Credential for every live read below: `SUPABASE_SERVICE_ROLE_KEY` (service-role, bypasses RLS)
through the app's own loaders (`loadQsrActSummary`, `loadLaborRows`, `loadSalesLedger`,
`loadLifeLenzDar`, `loadDarManual`); each returned real rows (content-range `0-0/66835` on
`qsr_daily_activity_rollup`, `0-0/42229` `labor_rows`, `0-0/5332` `sales_ledger_daily`,
`0-0/46656` `dar_rows`, `0-0/15820` `lifelenz_dar`). Ground truth: the owner's two Operations
Report workbooks (Nov 1-30, Dec 1-14), Sales tab.

## What changed
`autoFirstDaily` (feeds `matchedVsLY`/`autoFirstTotal`, ~25 consumers) used to walk manual
`laborRows` first. Now, per (loc, day): current = first usable of `qsrActSummaryRows` ->
`salesLedgerRows` -> `lifelenzDarDailyRows` -> `laborRows` (manual) -> `darManualDailyRows`
(manual). Last-year = DAR own same-date LY -> ledger LY -> auto DAR history 364d back (new) ->
manual `laborRows` 364d back. Manual only fills a day auto has no value for.
Plus one measured guard: a DAR own-LY under 50% of an independent 364-day shadow is a partial-day
artifact (see below).

## Findings that were NOT in the brief
1. **The owner's quoted vs-LY figures (+2.42%/+4.22% sales, -1.30%/-0.23% GC) are UNMATCHED
   sums** (SUM(current)/SUM(LY) over every row, including store-days with no LY). Same workbooks,
   matched-day (both sides > 0, which is what `matchedVsLY` does): Nov sales **+0.20%**, Dec 1-14
   **+1.41%**; GC Nov -3.26%, Dec -2.86%. The gap is new/young stores and days whose LY is blank
   contributing to the numerator only (Dec: $216K of current sales with no LY = +2.8 pts).
2. **Live current leg is understated post-pause (coordinator's v6.148 area, not touched).** Rows
   after 2026-11-17 in `ds.qsrActSummaryRows` come from the LifeLenz tier and sum to $3.20M for
   Nov 18-30 / $3.90M for Dec 1-14 against $4.08M / $4.65M in the Operations Report (-21%/-16%);
   GC 289K vs 359K. `dar_rows` (manual DAR) overstates (Dec $5.25M, +13%). The emailed Sales
   Ledger matches the report's **All Net Sales and GC exactly** (4,124,377 / 358,919 Nov 18-30).
3. **Ledger as the SALES current leg is basis-mismatched** against product-sales LY: All Net
   Sales runs ~1% (Nov) to ~2.7% (Dec) above Product Sales. With the DAR tail removed so the
   ledger fills (`ledgerFillsTail`), Dec reads +4.30% vs +1.41% truth. Pre-existing (the leg
   shipped 2026-12-02). GC is unaffected (transactions are the same quantity).
4. **`sales_ledger_daily.all_net_sales_ly` is 0 on every row** (0 of 5,332 > 0) and
   `sales_vs_ly_pct` is NOT all-net vs LY (derived LY was >$1 off the report's All Net Sales LY
   on 1,099 of 1,100 store-days) - do not derive LY from it.
5. **DAR own-LY is partial on 2026-11-17** (25/25 stores; $61K vs ~$256K district-wide; `lyGc`
   8,137 vs ~27,160) and on 1 store-day 2026-10-20. Across the other 1,004 comparable store-days
   it equals the `labor_rows` 364-day shadow (median 0.998, p5 0.989, max 1.039). Guard added.
   **Not fixable in vs-ly for GC in the live app** (no GC shadow is loaded in the 60-day DAR
   window): `attention-now.js`'s rolling GC-vs-LY and any live window containing 11-17 can still
   read an absurd value (T28 11-17..12-14 GC: +226% on 25 matched days). Real fix is data: null or
   re-pull `ly_*` for 2026-11-17 (pull is compliance-paused, so that is an owner call).
6. **Report's LY is calendar-date-ish (365d), DAR/`labor_rows` LY is 364d same-weekday** - they
   differ by up to a few % per day by design; matched-day totals still land within ~0.3-0.7 pt.
7. **`ds.lifelenzDarDailyRows` rows carry `dt`, not `date`, so `metric-source.js`'s
   `_srcIdx`/`_srcDates` (`!r.date` -> skip) silently ignore every `lifelenzDarDailyRows` leg**
   (verified: `metricDaily(ds,'13113',2026-12-15,'sales')` -> null on the real row, 3346.65 once
   `date` is added). Affects `sales`, `gc`, `oepe`, `r2p`, `kvst`, `laborPct`, `actHrs`. Partly
   masked because the same LifeLenz data also arrives as the qsrAct tail. vs-ly.js reads `r.date||r.dt`.
   NOT fixed here (outside scope; `metric-source.js`).

## Before/after (live `ds` shape: DAR 60d + labor_rows 400d with `supplementLaborWithSched` + ledger)
Because `supplementLaborWithSched` already overwrites laborRows sales with DAR and copies DAR days
in, flipping the order alone moves nothing in the live shape except through the 11-17 guard.
| window | kind | before | after | why |
|---|---|---|---|---|
| Nov 1-30 | sales | -6.53% | -8.65% | 11-17 partial LY removed (LY +$198K); 25 of 28 stores move, 3 do not |
| Nov 1-17 | sales | +5.44% | +1.14% | same (report matched: -0.34%) |
| Nov 17-Dec 14 (T28) | sales | -15.13% | -17.11% | same |
| Dec 1-14, wk Dec 1-7, wk Dec 8-14, Nov 18-30 | sales | -14.73/-18.49/-10.40/-21.00 | unchanged | no pre-pause day; negative because of finding 2 |
| any window | gc | blank or +226% (T28) | unchanged | no GC shadow in a 60d load (finding 5) |
Sensitivity (NOT live): with post-pause current replaced by the report's own Product Sales/GC
(what a correct v6.148 tail should approach) and 430d DAR history loaded:
| window | kind | after | report matched |
|---|---|---|---|
| Nov 1-30 | sales / gc | +0.93% / -3.06% | +0.20% / -3.26% |
| Dec 1-14 | sales / gc | +1.53% / -2.87% | +1.41% / -2.86% |
| wk Dec 8-14 | sales / gc | +4.27% / -2.36% | +3.90% / -2.59% |
| wk Dec 1-7 | sales / gc | -0.85% / -3.37% | -0.75% / -3.12% |
Before (old code, same inputs): Nov sales +3.26%, T28 GC +226%, Dec/week GC blank.

## SHOW_VSLY_COMP_340 (`at-a-glance.js`)
**Stay off.** Evidence: on the live shape the tile would read Nov -8.65% / Dec -14.73% against
+0.20% / +1.41% truth (finding 2), and GC vs LY is blank (finding 5). Both blockers are upstream
of vs-ly.js: (a) v6.148's tail completeness, (b) a >=364-day DAR window (or a `gc` column on
`labor_rows`) for the GC LY leg, plus the 2026-11-17 `ly_*` data fix. Re-measure with
`memory/finding-vsly-auto-first-2026-12-15.md`'s method once those land; the sensitivity table
shows the engine itself then lands within 0.1-0.7 pt.

## Follow-up (same day, owner: "make the fix and then turn back on" / "take care of the problem")
- **lifelenzDarDailyRows key bug (finding 7) fixed**: `aggregateLifelenzDarDaily` rows now carry `date` and `hours`;
  `metric-source.js`'s `_srcIdx`/`_srcDates` drop a `lifelenzDarDailyRows` row unless `lifelenzDayComplete`
  (`hours >= floor(24*0.98) = 23`, the v6.148 98% rule applied per store-day; a row with no `hours` is trusted so
  hand-built fixtures keep working). vs-ly.js's LifeLenz leg uses the same gate.
  Effect, from the saved dump: ds.qsrActSummaryRows already holds a value for every store-day through yesterday
  (28 locs), so for the `sales`/`gc` chains the revived leg decides ZERO store-days in the live shape (qsrAct is first).
  It can only move chains whose earlier legs are empty for a day (oepe/r2p/kvst/laborPct/actHrs behind glimpse/ops).
  **Per-chain live before/after for those NOT measured: lifelenz_dar / REST was unreachable (DB outage, coordinator
  notice 2026-12-15 ~19:50Z; curl timed out at 20 s, Cloudflare error page), and the coordinator asked for no more
  live reads.** Measure when the DB is back: one narrow read, `lifelenz_dar` `select=loc,dt` for dt >= 2026-11-17.
- **GC LY shadow**: lazy `ds.qsrActLyRows` (`loadQsrActLyShadow`, 4 columns, rollup, [today-424, today-362], ~1,700
  rows, 2 pages, fetched once on first vs-LY use via `ensureLazyFill`). Not in the startup waterfall.
- **SHOW_VSLY_COMP_340 stays OFF.** The required re-measure of the live shape on post-#2449 loaders could not be taken
  (DB down), and a saved-dump simulation of v6.148's tail was NOT faithful (weekly swings of +-14 pts from
  un-collapsed 15-minute dar_rows), so it is not evidence. Sensitivity with the report's own current leg + the shadow
  rows still lands within 1 pt (Nov +0.93/-3.06 vs +0.20/-3.26; Dec 1-14 +1.53/-2.87 vs +1.41/-2.86), so the engine is
  not the blocker; what is unmeasured is the live current leg. Flip it after one narrow post-recovery run.
