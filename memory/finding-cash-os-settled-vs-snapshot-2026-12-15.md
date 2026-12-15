---
name: finding-cash-os-settled-vs-snapshot-2026-12-15
description: Duet "third check" cards 2, 7 and 9 (v6.150). Card 2 — the critical-cash count did not fall after v6.145 because the emailed Cash Sheet/Daily Glimpse (which led every cash O/S chain once the API pull paused) is an EARLY, pre-deposit snapshot that reads each day's bank deposit as a cash short; five different evaluators also graded it on different windows/denominators/thresholds/sentences. Card 7 — hme_dt_daily has had 24 stores since day one; the three missing stores are not a pull bug. Card 9 — empty-while-loading streams read as "no usable date", and squadle_checklist_records times out on every load (1,000-row pages of ~400 KB rows vs an 8 s statement_timeout).
metadata:
  type: finding
---

# Duet third check — cards 2, 7, 9 (2026-12-15, v6.150)

Every live observation names its credential. **Service role** = `SUPABASE_SERVICE_ROLE_KEY` over
Supabase REST. **Mgmt API** = `SUPABASE_ACCESS_TOKEN` against the project's `/database/query`
(for the role-scoped timing tests: `set local role authenticated` + a JWT claim for an unrestricted
admin profile, `statement_timeout='8s'` as configured on that role). **Ground truth** = the owner's two
uploaded Operations Report exports (Nov 1-30 and Dec 1-14; Controls sheet, one Over/Short $ and %
per store per day) — 1,227 store-days.

## Card 2 — why the count of critical cash cards did not fall

v6.145 fixed `cash_os_pct` (the % column) and added a masked-zero gate. It never asked whether the
**dollar figure** was right, because its cross-check (33222, Glimpse vs Cash Sheet) compared two
emails of the same snapshot against each other and they agreed to the penny.

### The measured cause

Compared per store-day against ground truth (service role reads of `cash_sheet_daily`,
`daily_glimpse_daily`, `ctrl_rows`, `qsr_cash_sheet`):

| source | store-days compared | within 1.5¢ of the Operations Report | >$100 off |
|---|---|---|---|
| `ctrl_rows` | 1,183 | **1,183** | 0 |
| `cash_sheet_daily` (emailed Cash Sheet) | 1,188 | 1,109 | **72** |
| `daily_glimpse_daily` (emailed Glimpse) | 1,188 | 1,091 | **84** |
| `qsr_cash_sheet` (API pull, paused 2026-11-17) | 461 | 433 | 28 (all Nov 16/17 pause-transition partial days) |

Every one of the 72/84 large email misses equals **that store's own bank deposit for the day**
(3708, Nov 4: email -$3,571.88, Operations Report +$1.12, Controls "Deposit Amt" $3,573; 33222
Nov 6: -$2,519.66 vs +$1.34, deposit $2,521; 10422 Nov 5: -$3,423.14 vs +$29.86, deposit $3,453). The
emailed reports are an **early snapshot taken before the deposit is keyed into QSRSoft**, so a full
day's deposit reads as a full day's cash short; an email is forward-only so it is never corrected
afterwards. The Dec 14 pair for Lindsay (44689) shows it live: Glimpse -$1,016.39, Cash Sheet +$2.25.
Elgin (33222) carried -$1,100 to -$2,500 on **29 of 42 days** in both emails and is on target in the
Operations Report.

Once the API pull paused (2026-11-17) those emailed snapshots became the FIRST source in
`cashOSAmt`/`cashOSPct`, so ~8 stores' 30-day figures were inflated by deposit-sized phantom shorts.

### Why five screens disagreed (traced every producer of the text and the two 31357 numbers)

1. `forecast.js` `compute6wk` → `p.cashOSPct` = mean of daily %s over `settings.weeksBack*7` (42) days,
   glimpse→cash→ctrl → `pipeline.js` `buildBrief` (Needs You Today, District View).
2. `metricRate(…,'cashOSPct')` = Σ`cashOSAmt` ÷ Σ`netSalesAmt`, and `netSalesAmt` was
   `qsr_cash_sheet`-only (paused) → the Cash Controls cockpit tab and the Store Analytics tile. **For
   Pauls Valley (31357) that was Nov 3-17 only (15 days), including the Nov 17 partial day: -$1,272.22
   on $3,320.05 of sales = the card's -0.744%**; its own page read -0.040% (42-day mean). Harness read:
   `metricRate` = -0.7440% vs `metricAvg` = -0.0395%, same ds.
3. `at-a-glance.js` `ctrlAuto` → mean of per-store-day %s over the toolbar range, email layers first.
4. Three targets on one store's screens: `t.tCashOSPct` (-0.020% for 31357), a hard-coded green band
   "<0.10%", and the 0.5% CRITICAL line.
5. `store-dash.js` action plan: a second copy of the 0.5%/0.3% lines on `p.cashOSPct`.

### What changed

* `metric-source.js`: `cashOSPct`/`cashOSAmt` chains now lead with `ctrlRows` (the Operations Report
  Controls sheet — fed daily by the `ops_report` email-parse handler, or the same file uploaded), then
  `opsCashRows`, then the two early emails. New `cashSalesBase` key (net sales for the denominator;
  428/432 days identical between `qsr_cash_sheet.net_sales_amt` and `cash_sheet_daily.all_net_sales`);
  `cashOSPct`'s ratio derive now uses it, so `metricRate` is a real Σ/Σ over the whole window.
* **`src/engine/cash-integrity.js`** — the ONE evaluator: 30 closed business days, Σ$ ÷ Σ net sales,
  0.5% line, ≥5 real days, masked-zero check, and each day tagged settled (Operations Report/API) vs
  early-snapshot. CRITICAL needs the confirmed days to breach on their own; a breach that exists only
  with snapshot days counted is `unconfirmed` (a WATCH). `cashIntegrityFinding` builds the text.
* `compute6wk` attaches `p._cashIntegrity`; `buildBrief`, the dollar figure in `finding-rules.js`, the
  store-dash action plan/scorecard note, the Store Analytics tile + KPI cards, the cockpit tab and the
  At-A-Glance Controls & Integrity tile (now labelled with its window, e.g. "Dec 1–14") all read it.
* Each card now carries store, window, figure and limit in its own words
  (`CRITICAL — CASH INTEGRITY -0.60% of sales over 30 days (Nov 15–Dec 14), limit 0.50%: Durant …`).

### Result (service role, live data as of 2026-12-15 ~20:00 UTC; Dec 14 is the last closed day)

* Stores past 0.5% on the 30-day window, three ways:
  * ground truth (Operations Report Σ$ ÷ Σ sales): **2** — 10422 Atoka -0.771%, 5985 Durant -0.589%
  * `cash_sheet_daily` Σ/Σ (what the emailed table says): 8 — 10422, 24471, 33109, 33222, 3708, 37566,
    43701, 5985 (33222 Elgin -13.93%, 3708 Ardmore-Broadway -4.74%, 10422 -5.37% …)
  * the app now: **2** — exactly 10422 and 5985, same set as ground truth.
  The six stores dropped (24471, 33109, 33222, 3708, 37566, 43701) are ones the emailed table inflates
  with deposit-sized shorts; the Operations Report has them on target. **This is a judgement call to
  sanity-check with the owner, not a suppression**: 5985's real Dec 13 -$4,030.37 (-19.11%) is still
  flagged and still CRITICAL.
* 5985 Dec 13: `cash_sheet_daily` -$4,030.37 / -0.19114551; Operations Report -$4,030.37 / -19.11%.
  Exact match (the one big day both sources agree on).

### Owner requirement, same day: protect against "the report sent before end of day"

Owner: the cash short is likely an artifact of the report going out before end of day was completed;
protect for that. Measured: the artifact is real but it is one level down — the emailed report is
generated before the day's DEPOSIT is keyed in, and it sits on CLOSED business days (not the in-progress
day). I could not measure whether those rows' `updated_at` precedes each day's 4am close (DB under strain,
live reads frozen); `updated_at` could only prove capture-before-close anyway, never completeness.

What actually protects in production, in order (review S2 — this is the honest ranking):
1. **Settled-first chain + CRITICAL needs confirmed days.** `cashOSAmt`/`cashOSPct` lead with `ctrlRows`
   (the Operations Report; owner-approved 2026-12-15). `evaluateCashIntegrity` only returns CRITICAL when
   >=5 Operations-Report-confirmed days breach the line on their own; an emailed-only breach is the
   `cashOSUnverified` WATCH ("unconfirmed"). This is what removed the false alarms.
2. **Closed days only.** The window ends on `lastClosedBusinessDay()`; the open day is never in a figure.
   Cards say "Today's cash is still being counted; showing through <day>".
3. **Pre-close capture = preliminary** (`_capturedBeforeClose`, via `businessDate()`): MOSTLY INERT in prod.
   The email-parse job runs 1pm/4pm CT, so closed days are stamped after close; and `ctrlRows`/
   `opsCashRows` are never checked for pre-close capture at all. It only helps if a row is stamped mid-day.

**If ctrl_rows stops being fed** (the `ops_report` email-parse handler, `scripts/qsrsoft-email-parse.mjs`,
or the owner's uploads): days stop being "settled", every CRITICAL cash card downgrades to
"unconfirmed" (a WATCH), `settledThrough` goes stale and the card says "Operations Report last confirmed
through <day>" (or "has confirmed none of these days"); the figure itself falls back to the early
emails, which carry the deposit-sized phantom shorts again. `ctrl_rows` is not a watched stream in
`stream-freshness.js`'s STREAMS (it is also a manual-upload table), so nothing else alarms — worth adding
a handler-specific freshness check as follow-up. Tests: closed-day/preliminary/real-overage cases in
`dispatch-duet-card2-cash-integrity-2026-12-15.test.js`.

**Still independent of the shared evaluator (listed, deliberately left)**: `computeCtrlScore`'s cash
tiers (a 6-week mean of daily %s — a score input), the velocity `_vd` cashOS delta (2wk vs 4wk means — a
trend, not a level), `tolerance-status.js`, and the `metricAvg`-based one-pagers/Dossier readers. The
store-dash scorecard row is now labelled "(daily avg)" and its note quotes the 30-day alert figure beside
it; the ctrlElite/ctrlStrong STRENGTH lines quote the evaluator figure with its window.

### Not reproduced

The owner's browser showed 20 critical cards (Lindsay -8.12%, Atoka -4.80% then -2.41%, Durant -2.45%
then -1.80%). On live data with the pre-fix code I got **12** critical, Lindsay -0.74%, Atoka -7.43%,
Durant -1.45%. The browser holds an OPFS-cached `glimpseRows`/`cashRows` plus watermark delta merges
(`mergeEmailReportDelta`), so its `ds` differs from a fresh read and changes as snapshots refresh — I
could not reproduce that ds. The fixes here do not depend on it: the figure no longer comes from the
snapshot first, and no screen computes its own.

## Card 7 — hme_dt_daily stores

Service role: 24 stores on each of 33 days 2026-11-13 → 2026-12-15; `0035242`, `0037566`, `0044689`
have **never** had a row. The 2026-12-15 08:26 UTC `hme-cloud-pull.yml` log: "24 store row(s) in
dashboard response … 24/24 stores had at least one row upserted" — the script maps whatever
`getDashboardData` returns with no filter or store list of its own, so it is not dropping them.
`finding-hme-squadle-integration-2026-11-06.md` §1: HME's own `group/export` returned 25 stores
(missing only 44689 not-yet-open and 18213 closing) and 35242 has a **null store name** in HME. So
Lindsay (44689) has no HME timer feed yet; Cottondale/Mossy Head are in HME's own records but not in
the dashboard response (candidate cause: `hidePreconfiguredDevices=1` hiding a store whose devices are
preconfigured, or no timer devices).
* `hme-cloud-pull.mjs` now ALSO asks HME's `getAllStores` directory and a
  `hidePreconfiguredDevices=0` dashboard probe on every run and logs, per missing store, whether it is
  in HME's directory (with how many timer devices) or not in HME at all. Read-only; never blocks the pull.
* The Speed of Service HME strip lists each in-scope store with no row by name as **"no timer data"**
  instead of silently leaving it out (closed stores are not listed).

## Card 9 — status messages

* `streamFreshness` treated an EMPTY array ("fetch not landed yet", while App.js is filling ds) like
  "no date ever" (`staleDays=Infinity`, crit). Whichever stream's array was still empty at that render
  got named — LifeLenz on one load, Daily Glimpse the next — and `staleAgeText` dropped `Infinity` into
  "<label> is X old" → "an unknown amount of time (no usable date on record)". Now `ds.streamsLoading`
  (set by App.js, cleared once T3 settles) holds empty arrays back; `staleSentence()` says
  "is 3 days old (last good data Dec 12)" or "has no date received yet".
* **squadle_checklist_records** (Mgmt API, role `authenticated`, unrestricted admin profile,
  `statement_timeout=8s`): 701 rows / 73 MB table; the 30-day window is **639 rows = 54 MB compressed
  jsonb, ~255 MB as JSON text** (`data` ≈ 88 KB compressed, ~400 KB JSON, per row; max 255 KB compressed).
  The loader paged 1,000 at a time → one request for the whole window → **57014 on every attempt**
  (identical retries cannot help); the watermark never advanced, so every load repeated it. Timings, same
  role: 25 rows 0.28 s, 100 rows 0.94 s, 300 rows 2.8 s, 1,000 rows > 8 s.
  **Fix (review B1):** the startup (T2) load no longer selects `data` — a 6-column list
  (`loc,squadle_location_id,dt,shard,created_on,updated_at`, ~200 B/row) is all stream-freshness and the
  OPFS cache need — so the cold startup payload is small. Full bodies (`{withData:true}`, 50-row pages,
  opt-in halving fallback) are fetched ONLY by the lazy Food Safety Checklists panel, for the window it
  shows (7 d ≈ 150 rows ≈ 60 MB compressed, on open). `fetchAll`'s halving is opt-in
  (`opts.splitOnTimeout`, review B2); default behavior is unchanged for every other table. The
  `_retryIncomplete` loop (3 passes) now only re-runs the light stage. **Still open (DDL, not done
  unattended):** a server-side flattened view/RPC (~12 columns per action, `flattenSquadleRecord`) would
  cut the panel's own fetch ~100×.
* The red banner now reads "Some checklist data didn't load, so checklist numbers may be low.
  Retrying automatically." — `src/lib/data-source-names.js`; never a table name (hover text keeps the
  developer detail).

## Verification notes

* Second fresh-load comparison (f) was NOT re-run live: the production DB went into 522s mid-task and the
  coordinator froze live reads. The evaluator is a pure function of ds (test: identical ds → identical
  result), and the load-to-load value changes came from the refreshing snapshot sources, which no longer
  lead any chain. The first live run (pre-protection) is the only live read of the final evaluator.
* `golden-dataset.test.js`'s pinned `metricAvg` `cashOSPct` moved 0 → -0.0002: its fixture carries a
  ctrl row that now leads over a glimpse 0, which is the intended chain order. Snapshot updated, nothing
  else in it moved.
* `dispatch-208-tab-digest.test.js` mocks `metricSeries`, so the evaluator reads net sales through
  `metricSeriesWithSource` (unmocked) rather than `metricSeries`.
