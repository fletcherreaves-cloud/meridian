# DAR-pause ripple audit (2026-12-12)

## Mandate

Audit every AAG tile and every other consumer of the DAR-first `METRIC_SOURCES`
chains (`sales`/`gc`/`oepe`/`r2p`/`kvst`/`avgCheck`/`actHrs`/`projGC`/`projSales`/
etc.) for what they are **actually resolving to, measured, today** — not assumed —
given `qsr_daily_activity_rollup` (`ds.qsrActSummaryRows`, the "DAR") has been
`paused:true` (QSRSoft Operator Security Notice compliance) since 2026-11-17.
This is a punch list for the owner / a follow-up dispatch. **No sourcing decisions
were changed.** Per the Data Accuracy Auditor mandate
(`memory/plan-data-accuracy-auditor-2026-12-12.md`), which source is authoritative
for a given report is Tier C, owner-only.

## Credential and method

All live-data claims below used **`SUPABASE_SERVICE_ROLE_KEY`** against
**`VITE_SUPABASE_URL`**, via direct `curl`/REST (not the app). Calibrated the same
way CLAUDE.md's "measure it" rule requires: a deliberately wrong column name
returned a real `42703` error (not silence/`*/0`), confirming these are live
queries against real tables, not a broken probe reading absence as success. Loc
format was checked per table before any filter (`select=loc&limit=3`) rather than
assumed — QSRSoft-API-fed tables are zero-padded 7-char (`"0003708"`); emailed and
manual tables are bare numeric (`"3708"`).

---

## Ranked findings

### 1. CRITICAL — Swing Alarm has been frozen on the same week for 26 days, with no staleness indicator

**What it is:** `App.js`'s `swingItems` memo → `src/engine/swing-feed.js`'s
`buildSwingFeed()` → `detectSwing()`. The owner's own words on this feature
(CLAUDE.md, Notes 58 #4): *"an absolute must... there must be no way for it to go
unnoticed."*

**Confirmed by reading the code**, not metric-source.js at all:
```js
// App.js, swingItems memo
const rows = ds?.qsrActSummaryRows || [];
...
return buildSwingFeed(scoped, { storeName: sName });
```
`weeklyBuckets()` (swing-feed.js) walks backward through whatever rows are in
that array in 7-row chunks to find "the most recent complete week" — **with no
check against today's actual date**, only a filter dropping the still-open
business day. There is no fallback to `lifelenzDarDailyRows`, Glimpse, or
anything else — this is a straight `ds.qsrActSummaryRows` read, same pattern as
`tracking-to-plan.js`'s `intradayPace`.

**Measured:** `qsr_daily_activity_rollup` max(`dt`) = **2026-11-17** (service-role
REST, `qsr_daily_activity_rollup?select=dt&order=dt.desc&limit=1` →
`content-range: 0-0/66835`, row `{"dt":"2026-11-17"}`). No rows exist for any
date after that.

**Impact:** Since the array has not grown since Nov 17, `weeklyBuckets()` has
returned the **exact same "most recent complete week"** (whatever 7-day block
ends around Nov 16) on every render for 26 days running. Any real swing that
started or worsened in the last 26 days — the owner's stated worst-case scenario
(a store losing a quarter of its business undetected, the exact incident that
justified building this feature) — **cannot be detected by this alarm at all**
right now, and nothing in the UI distinguishes "checked today, found nothing" from
"frozen 26 days ago." This is the same silent-staleness failure class the "Today's
Movers" fix (`memory/finding-movers-strip-dar-paused-2026-11-30.md`) already
closed for a different widget — but that fix did not touch this one.

**Recommended next step:** Flag to the owner immediately, highest priority in
this list given the feature's own stated purpose. A fix (not applied here — Tier
B, changes visible behavior) would mirror the Movers-strip pattern: check
`streamByKey(ds,'dar',...).severity==='paused'` and surface a visible "frozen
since Nov 17 — DAR paused" state instead of (or alongside) the swing panel, and/or
give it a LifeLenz/Sales-Ledger-based path so it can keep detecting new swings
during the pause. Both are product decisions, not mechanical fixes.

---

### 2. HIGH — Guest-count vs-LY comparisons have no last-year leg since Nov 16 (structural, not a wiring miss)

**What it is:** `src/engine/vs-ly.js`'s `autoFirstDaily`/`matchedVsLY` — the single
shared current-vs-last-year helper used by: `attention-now.js` (Needs Attention's
GC-vs-LY window), `attention-feed.js`'s **Traffic Divergence $ detector**
(`trafficDivergenceDollars`, the "sales holding, guests falling" McValue-era
catch), `store-dash.js`, `above-store-onepager.js`, `one-pager-data.js`'s `gcv`,
and `morning-brief.js`'s GC-vs-LY.

**Confirmed by reading the code:** `vs-ly.js`'s own 2026-12-02 comment already
states QSRSoft's DAR pause killed the sales-vs-LY leg for every consumer and adds
`salesLedgerRows` as a third leg — **for `kind:'sales'` only**. For `kind:'gc'`,
the function's own comment says plainly: *"No `lyGc` equivalent exists on this
report, so the 'gc' kind only gains a current-value leg here, never an LY leg."*
I checked whether any other live stream could stand in: `daily_glimpse_daily`,
`qsr_mcp_time_slice_summary`, and `lifelenz_dar` were all read column-by-column
(service-role REST, `select=*&limit=1`) — **none carries a same-date last-year
guest-count column.** Only the paused `qsr_daily_activity_rollup` ever did
(`ly_*` columns). This is a structural gap in the data model during the pause,
not an oversight.

**Impact:** Every one of the consumers above has had a working *current*-side
guest count (via the Dec-2 fix or LifeLenz) but **no LY side to compare it
against** since Nov 16 — now nearly a month. Needs Attention's Traffic Divergence
detector specifically cannot fire for any store in this window, by construction
(its own formula needs `lyGc − curGc`).

**Recommended next step:** Flag to the owner — this is a sourcing-authority
question with no obvious mechanical fix (no fallback field exists to wire in).
Options worth putting in front of him: accept the gap and give the ~5 consumers a
visible "GC vs LY unavailable — DAR paused" state, or evaluate whether
`lifelenz_dar`'s own prior-year rows (it has been running for a while) could serve
as an approximate current-vs-prior-year-same-source comparison instead of a true
QSRSoft same-date LY figure. Not decided or touched here.

---

### 3. HIGH — Signals LiveOps "Pace vs Plan" card has silently vanished since Nov 17

**What it is:** `src/engine/tracking-to-plan.js`'s `intradayPace()`, rendered by
`src/views/signals.js`'s LiveOps tab — the CLAUDE.md-flagged "Tracking-to-Plan $
AND guest-count" feature.

**Confirmed by reading the code:** `App.js`'s `refreshDar` already uses
`withDarAutoFallback` (`src/lib/supabase.js`, shipped **2026-12-10**, two days
before this audit — `claude/dar-3tier-fallback-...` branch) which gives `darRows`
a real 3-tier fallback: `qsr_daily_activity` → `lifelenz_dar` → `dar_rows`
(manual). That part works: `darRows` is non-empty via the LifeLenz tier.

But `intradayPace()` reads `r.proj_sales_dollars`/`r.proj_total_transactions` —
QSRSoft's own hour-by-hour **plan/projection** figures — and **neither fallback
shape sets them**. I read both converter functions directly:
`lifelenzDarToDailyActivityShape` sets only `product_sales`/`trans_scrubbed`/
punched hours+$/three `_ll*Sec` service times; `darRowsToDailyActivityShape` sets
only `product_sales`/`trans_scrubbed`/three `_md*Sec` times. Neither carries a
plan/projection field (both functions' own comments say so explicitly — "does NOT
fabricate" fields the fallback report never had). So for every row since Nov 17,
`r.proj_sales_dollars||0` and `r.proj_total_transactions||0` are always `0`,
`intradayPace()`'s own guard (`if (fullProj<=0 && fullProjGC<=0) return null`)
fires, and `signals.js`'s render gate (`planPace &&`) means the whole "Pace vs
Plan / Projected EOD / Full-Day Plan" card block simply isn't there — no error,
no placeholder, nothing.

**Impact:** This is accurately, deliberately documented in code as a known
limitation (no fabricated plan number) — but there is zero UI chrome telling a
user why the card disappeared, and it has been gone for every business day since
Nov 17.

**Recommended next step:** Flag to the owner, same class of decision as #2 — no
live stream currently carries QSRSoft's own plan/forecast baseline. Options:
accept the gap with a visible "plan unavailable — DAR paused" note on the card's
former location, or substitute Meridian's own forecast (`forecastDay`/Simple
model, already used elsewhere for monthly projections) as a stand-in plan line
during the pause. Not decided here.

---

### 4. HIGH — One-Pager's GC/Sales-to-Plan Opportunity $ has been null since Nov 17

**What it is:** `engine/metric-source.js`'s `projGC`/`projSales` chains, consumed
by `engine/one-pager-data.js` (`sumSeries(...,'projGC'/'projSales')`) for the
Leadership One-Pager's plan-vs-actual shortfall $ line, and by several other
consumers found in Part 2 (`shift-scoreboard-view.js`, `above-store-onepager.js`,
`eom-supervisor.js`, `game-plan.js`, `pipeline.js`, `signal-registry.js`).

**Confirmed by reading `metric-source.js`:** these are the **only two chains in
the entire file with a single `srcs` entry and zero fallback**:
```js
projGC:    { mode: 'pos', srcs: [['qsrActSummaryRows', 'projGC']] },
projSales: { mode: 'pos', srcs: [['qsrActSummaryRows', 'projSales']] },
```
**Measured:** since `qsr_daily_activity_rollup` has zero rows past 2026-11-17
(same measurement as Finding 1), `sumSeries(ds, loc, range, 'projSales')` resolves
`{sum:0, days:0}` for any range inside the pause window → `one-pager-data.js`'s
`projSalesPerDay`/`projSales` both resolve to `null` (its own `hasProj` guard).

**Impact:** Same root cause as #3 — this is the exact same "no stream but the
paused one carries QSRSoft's own plan figure" gap, hitting a second, separate
feature (One-Pager's opportunity-$ line) through a completely different code
path (`metric-source.js` rather than a raw `ds` read). Worth the owner knowing
it's not an isolated glitch — it's the same structural absence showing up twice.

**Recommended next step:** Same options as #3, same owner decision. Not fixed
here.

---

### 5. MEDIUM-HIGH — At-A-Glance's "Current Week Actual / vs LY / Acc%" cloud-actuals supplement is silently inert

**What it is:** `src/views/at-a-glance.js`'s `weekProjections` memo
(~`compute:weekProjections:cloudActualsIndex`), which was built specifically to
fix "the current partial week... showed blank Actual/vs LY/Acc% all week" by
indexing `ds.qsrActSummaryRows` as a supplement to the primary `laborRows`
(manual) actuals.

**Confirmed by reading the code:** this supplement reads `ds.qsrActSummaryRows`
directly, with **no `lifelenzDarDailyRows`/`salesLedgerRows` leg** — only
`laborRows` (primary) + `qsrActSummaryRows` (supplement).

**Measured:** `labor_rows` (manual upload) coverage Nov 17–Dec 10: mostly **1
store/day**, with full 27/27 coverage on only 2 of ~24 days checked (Nov 19, Nov
21). So for most stores on most days since Nov 17, **neither** leg this feature
reads has data.

**Recommended next step:** Flag for a follow-up dispatch — this needs the same
`salesLedgerRows`/`lifelenzDarDailyRows` leg `vs-ly.js`'s 2026-12-02 fix already
proved out elsewhere. Once the owner confirms that's the right substitute here
too, wiring it in is close to mechanical — but it touches at-a-glance.js's render
logic and changes what a currently-blank cell shows, so it's flagged rather than
changed in this audit.

---

### 6. MEDIUM — Period-total Σ/Σ rollups for oepe/r2p/kvst have silently degraded to mean-of-daily since Nov 17

**What it is:** `metric-source.js`'s raw numerator/denominator legs
(`dtUntilServeUs`/`dtTransCnt`/`fcUntilServeUs`/`fcUntilClosedDrawerUs`/
`fcTransCnt`/`kvstMfyTimeUs`/`kvstTransCnt`) that `metricSumRatio()` sums for a
true Σnum/Σden period rollup (dispatch #77's whole point — see the ROLLUP CAVEAT
comment in that file). **Every one of these 7 legs is single-sourced to
`qsrActSummaryRows` only.**

**Measured:** same DAR emptiness as Finding 1 → all 7 legs resolve null for any
date since Nov 17 → `metricSumRatio('oepe'|'r2p'|'kvst')` returns `null` for any
range inside the pause → `metricRate()`'s documented fallback
("tries metricSumRatio first, falls back to metricAvg only when metricSumRatio
has nothing") silently drops to mean-of-daily.

**Impact:** No crash, no blank cell — this is graceful by the function's own
contract — but it is a quiet precision change from "weighted by real
transaction/hour volume" to "flat average of days" for exactly the metric class
(`engine/forecast.js`'s Rollup-view doc comment names OEPE specifically: *"a true
Σnumerator/Σdenominator rollup... weighted by each store's own real... drive-thru
transaction count — NOT a simple average"*) that dispatch #77 was built to fix.
LifeLenz's fallback tier can't reconstruct this either — it only carries
pre-averaged per-hour times, not the raw seconds×count legs — so there is no
mechanical fix available during the pause.

**Recommended next step:** No action needed — the fallback is working as
designed and is strictly better than returning nothing. Noted for awareness only,
so nobody mistakes an OEPE/R2P district rollup's exact number for the Σ/Σ-weighted
figure it normally is during this window.

---

### 7. LOW-MODERATE — Core AAG tiles (sales/gc/oepe/r2p/kvst/laborPct/actVsNeed/tpph) are resolving correctly and with real coverage — confirmed, not assumed — but with no visible indication of which source answered

**Measured (service-role REST, all stores, Nov 17 – Dec 10/12):**

| Stream | Table | Coverage since Nov 17 |
|---|---|---|
| `glimpseRows` | `daily_glimpse_daily` | 27/27 every day through Dec 10 |
| `lifelenzDarDailyRows` | `lifelenz_dar` (aggregated) | 28/28 every day through Dec 12 (today, in progress) |
| `ctrlRows` | `ctrl_rows` (manual) | 27/27 nearly every day through Dec 9 |
| `opsRows` | `ops_rows` (manual) | 27/27 nearly every day through Dec 9 |
| `qsrMcpServiceTimeStatsRows` | `qsr_mcp_service_time_stats` | 25–27/27 every day through Dec 10 |
| `cash_sheet_daily` / `sales_ledger_daily` | emailed | 27/27 (28/27 — see curiosity below) every day |
| `qsr_daily_activity_rollup` | DAR (paused) | 0 since Nov 17 |
| `qsr_cash_sheet`/`qsr_labor_summary`/`qsr_service_stats`/`qsr_sales_mix`/`qsr_fob`/`qsr_ebos_daily` | ops-pull (paused) | max `dt`/`date` Nov 16–17 (FOB is the one exception, see curiosity #10) |

Spot-checked a `lifelenz_dar` row's actual field values (store `0003708`,
2026-12-10): 18 hourly rows, `net_sales`/`transactions` all non-null, summing to a
real $8,441.09 / 715 transactions for the day — not just "rows exist," the
content resolves.

**Conclusion:** `sales`/`gc` quietly moved from QSRSoft DAR to LifeLenz DAR /
Daily Glimpse on Nov 17 — exactly the already-documented, intentional 2026-11-18
fallback (reconciled to -0.04% for sales; "practicality" disclaimer for the
rest). `oepe`/`kvst` were already defaulting to Glimpse first in priority
(pre-dates the pause) — unaffected in practice. `r2p` moved to the new QSRSoft
MCP source — also a documented, intentional fallback. `laborPct`/`tpph`
unaffected (Glimpse-first / derived from already-resolved `gc`+`actHrs`).
**This is the system working as designed**, not a new break — but it is also
exactly the kind of silent resolution-order change the owner flagged as
unacceptable to leave unverified (`memory/plan-data-accuracy-auditor-2026-12-12.md`
rule #1). It had not been re-measured against this specific pause until now.

**Recommended next step:** No sourcing change needed — confirmed healthy. Worth
considering a small transparency enhancement: `metric-provenance.js` already
documents the static priority order per metric but has no live "this value came
from X on this date" indicator, so a user has no way to notice a resolution-order
change like this one without an audit like this. Flagged as a possible follow-on,
not built here.

---

### 8. LOW — `qsr_dar_manual` (`darManualDailyRows`) confirmed Dec 3–12 gap (context only, already known to the owner)

Re-confirmed independently, service-role REST, per-date `count=exact`: Nov 17–Dec
2 = `content-range: 0-647/648` every day (27 stores × 24 hour-slots); **Dec 3
onward = `content-range: */0` every single day through Dec 12.** Matches the
task's own stated background exactly. No action — owner is re-uploading
separately.

---

### 9. LOW — Pre-existing (not pause-caused) merge-order issue in at-a-glance.js's `svcEffective`, spotted in passing

`at-a-glance.js`'s `svcEffective` memo (OEPE/R2P/KVS/Park/KVS-Healthy for the
"Controls & Integrity" section) layers `qsrActSummaryRows` → `opsServiceRows` →
`glimpseRows` → `opsRows` via a helper that **unconditionally overwrites** with
the last layer's non-null/non-zero value, rather than keeping the first (freshest)
one that already answered. Net effect: manual `opsRows`, processed last, silently
overrides DAR/Glimpse for any day both have data — backwards from the comment's
own stated intent ("freshest-per-day"). This would exist with or without the DAR
pause (it's about processing order, not data availability), so it's **not part of
the pause ripple itself** — flagged because it surfaced during this audit, not
investigated further or fixed (Tier B — changes visible math). Worth a dedicated
look separately.

---

### 10. CURIOSITY — `qsr_fob` has two anomalous rows after its stated pause (Nov 29, Nov 30)

`qsr_fob` is flagged `paused:true` in `stream-freshness.js` (QSRSoft Operator
Security Notice, credential-login). Confirmed it was genuinely daily (27/day)
Oct 10 – Nov 16, then **nothing** Nov 17–28, then **27 rows on both Nov 29 and
Nov 30**, then nothing again through Dec 12. This doesn't match "paused since Nov
16/17" cleanly — looks like a one-off manual run (plausibly tied to an EOM
physical-count cycle), not a resumption. Not chased further; flagged for the
owner's awareness only.

### 11. CURIOSITY — a 28th phantom loc shows up in several auto tables

`sales_ledger_daily`, `lifelenz_dar`, and `qsr_fob`'s Nov 17 row all show **28**
distinct locs where the real store count is 27. Not investigated (out of this
audit's scope) — flagged as a minor data-hygiene item for whoever next touches
loc-counting logic.

---

## What I did NOT do

No sourcing was changed. No fallback was added, reordered, or removed. Nothing in
`METRIC_SOURCES`, `vs-ly.js`, `tracking-to-plan.js`, or `swing-feed.js` was
edited. Every recommendation above is either "flag for owner decision" (a Tier C
sourcing-authority call) or "needs a follow-up dispatch" (a Tier B change to
visible behavior) — nothing here met this audit's bar for an unambiguous,
regardless-of-source-decision Tier A fix.
