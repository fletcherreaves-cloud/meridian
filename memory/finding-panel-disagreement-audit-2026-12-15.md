# Panel-disagreement audit — 2026-12-15

Dispatched after an automated screen-by-screen review of the live app found the same measure
showing different numbers in 8+ places. Per the standing "diff the two computations before
debugging either" rule (`#348` precedent), each item below was traced to its actual source code
on both sides before anything was changed. **No live Supabase credential was available in this
session's container**, so exact store-level numbers (Pauls Valley's two labor%/cash-O/S%
readings, Lindsay's two OEPE readings) could not be independently re-measured against production
— every finding below is a verified CODE-level root cause (the two formulas, their real inputs,
and which one is wrong/inconsistent), not a live-data reproduction. Anyone picking this up with a
real credential should re-measure the exact store numbers before treating this file as the final
word, per "measure it, don't reason about it."

Cite this file by symbol name, not by the line numbers below (which were current as of this
session only).

## Fixed directly (mechanical bugs, not judgment calls)

### 1. District Pulse's hardcoded targets (items 6, 7, part of 1 and 10)

`at-a-glance.js`'s District Pulse radar tile (`secs.find(s=>s.id==='radar'...)`, `METRICS` array)
scored and labeled its four operational wedges against **flat literals hand-typed into the JSX**:
`≤150s OEPE`, `≤22% labor`, `≤0.30% T-Red`, `≤4.0% FOB`. None of these came from
`DEFAULT_TARGETS`, `settings.targets`, or any Monthly-Targets override — they were just numbers
written into the component.

Three inches away on the **same screen**, the Intelligence Summary tile (`intelSec` useMemo,
same file) already computes real district-wide average targets correctly:

- `oepeTgt = getTgt('tOepe', 140)` → **141.25s** (plain average of all 28 `DEFAULT_TARGETS`
  entries' `tOepe`, including store `18213` and its relocation successor `44689` — see item 3
  below for why that denominator itself is a separate, flagged question)
- `laborTgt` → resolves through `resolveLaborTarget`/`tCrewLabor` (`labor-basis.js`'s documented
  **authoritative** labor-% field, per issue `#153` — `tLabor` is explicitly marked `legacy`
  there) → **22.17%** average

That's the exact "141s" and "22.17%" the review saw on Intelligence Summary, against District
Pulse's hardcoded "150s" and "22%" for the identical underlying metrics, on the identical page.
Two more hardcodes (`0.003` T-Red, `0.04` FOB) had no equivalent real-target computation anywhere
on the page to borrow from.

**Fix:** extended `intelSec`'s own `getTgt` pattern with two more district averages —
`tRedTgt = getTgt('tRedAPct', 0.003)` and `fobBaseTgt = getTgt('tFOBBase', 0.04)` — and wired all
four of District Pulse's wedges (`oepeTgt`/`laborTgt`/`tRedTgt`/`fobBaseTgt`) to read `intelSec`'s
values instead of literals, for both the score math and the hint text. Verified against
`DEFAULT_TARGETS` directly (28 entries, Node one-liner against `constants.js`):

| Metric | Old hardcode | Real district avg | Field |
|---|---|---|---|
| OEPE | 150s | **141.25s** | `tOepe`, plain avg |
| Labor | 22.00% | **22.17%** | `tCrewLabor` via `resolveLaborTarget`, plain avg |
| T-Red After | 0.30% | **0.77%** | `tRedAPct`, plain avg — the old hardcode was materially too strict |
| FOB (base) | 4.00% | **4.13%** | `tFOBBase`, plain avg — close, smallest real-world swing |

**Important field-matching note, so this isn't re-broken later:** `fobSec.fobPct` (District
Pulse's FOB wedge) is the **FOB base%** concept (~4%, variance against product sales) — it must
NOT be compared against `intelSec.fobTgt` (`tFOBTotal`, ~28%, total food cost), which is a
different metric at a different scale that `intelSec` already computes for a different purpose
(the Intelligence Summary's own "Total Food Cost %" row, which reads `fobSec.pLFoodPct` — a
different field again). This is why a new `fobBaseTgt` was added rather than reusing `fobTgt`.

This also means District Pulse's OEPE/Labor wedges now pick up a live Monthly Targets override
the same way Intelligence Summary already does, which a hardcoded literal structurally never
could — a second, smaller correctness gain beyond matching the other tile.

**Residual, not fixed — flagged as item 1's judgment call below:** fixing the targets narrows but
does not fully close the District-Health-Score (68) vs District-Score (61) gap, because the two
tiles still use two **structurally different composite formulas** (5 equally-weighted metrics
with ad-hoc clamp curves, vs. `opsScore*0.6+ctrlScore*0.4` averaged per store) — see item 1.

### 2. OEPE / "OEPE W/O Parked" mislabeling (item 10)

`serviceSec.oepe` (`at-a-glance.js`) — read by the Service tile, District Pulse, and Intelligence
Summary alike — resolves to the **"OEPE W/O Parked"** column everywhere in the app
(`parsers/index.js`'s `fc(h,'OEPE W/O Parked', ...)` across every DAR/ops parser variant;
confirmed via `forecast.js`'s own KB article title, `'OEPE (w/o Parked) — Order End to Present
End'`). There is no "OEPE including parked" field anywhere in the data model — the app's one
`oepe` concept has always been the w/o-parked figure.

The Service tile already labels it correctly: **"OEPE W/O Parked"**. District Pulse labeled the
identical number bare **"OEPE"**; Intelligence Summary labeled it **"OEPE / Drive-Thru Speed"**.
Both read as the fuller measure (parked cars included), which runs meaningfully higher — the
review's independent Dec 9-13 measurement of true OEPE (174.2s) against this app's own ~162s for
the same days is consistent with that gap being real, not noise.

**Fix:** relabeled both to **"OEPE (w/o Parked)"**. Label-only change — no score/engine/data
change, since the underlying number was never wrong, only what it was called.

**Not fixed, flagged as a separate, larger finding:** the review also reported "Intelligence
Summary shows DT Parked 0.00% when the real district figure is about 13-14%," and that DT
Parked%/R2P/KVS show a dash on some panels despite real data existing in
`qsr_mcp_service_time_stats`. `serviceSec.park` (the field behind that 0.00%) is sourced from the
legacy DAR pipeline only — it was not re-traced end-to-end against `withDarAutoFallback`/the new
MCP stream in this session (see "Not independently verified" below). This has the same shape as
the already-documented `qsr_daily_activity`/`qsr_cash_sheet` wiring-gap pattern (CLAUDE.md's
2026-12-14 standing note) and deserves the same treatment — grep the loader before concluding
anything, rather than assuming — but doing that credibly needs a live session to confirm which
days are actually zero vs. genuinely missing, so it is left as an open item rather than guessed
at here.

### 3. Pauls Valley / per-store Labor % computed two different ways (item 4)

`at-a-glance.js`'s `laborSec` useMemo computes the **district-level** `laborPct` correctly via
`metricAvg(ds, allLocs, effectiveDateRange, 'laborPct')` — metric-source.js's auto-first resolver
(glimpseRows → lifelenzDarDailyRows → ctrlRows → laborRows). Two lines later, in the same
function, the **per-store** `ranked` array (feeding `laborSec.ranked`, which Intelligence
Summary's `storeAlerts` reads per store, among other per-store consumers) instead computed:

```js
laborPct: avgOf(cr, 'laborPct') || avgOf(lr, 'laborPct')
```

— a raw average straight off `cRows`/`lRows` filtered to one loc, bypassing metric-source.js
entirely. This is exactly the standing-rule violation CLAUDE.md's Dev Rules section calls out
("Source data through the shared helpers — never filter raw rows for a metric... reintroduces the
manual-only bug"): it skips `lifelenzDarDailyRows` as a source, and OR-falls-back from Controls to
Sales-sheet rows rather than resolving per-day auto-first.

Store Dashboard's own per-store Labor % (`pipeline.js`'s `buildStore` → `compute6wk` →
`M('laborPct')` → `metricAvg`) has always used the correct resolver. So for any one store — Pauls
Valley (`31357`) included — `laborSec.ranked`'s number could legitimately disagree with Store
Dashboard's, because one path considers a source (LifeLenz DAR daily) the other didn't, and
resolves "which source wins on this specific day" differently.

**Fix:** `ranked` now calls `metricAvg`/`metricRate` per store, matching the district-level
computation three lines above it and Store Dashboard's own path.

**What this does NOT fix, by design:** Home's `laborSec` (and its `ranked` array) is scoped to
`effectiveDateRange` — the toolbar's selected period. Store Dashboard's per-store figure
(`compute6wk`) uses a **fixed trailing 6-week window** ending on the last closed business day,
regardless of the toolbar. Even with identical resolver logic, these two will still show
different numbers for the same store whenever the toolbar isn't set to a matching window — that
is an intentional, pre-existing design difference (one tile is "what you're looking at right
now," the other is "this store's standing 6-week grade"), not a bug, and it was left alone.

**Not independently verified against production:** without a live credential, the exact two
numbers the review saw for Pauls Valley (20.99% vs 21.40%) could not be reproduced to confirm
which panel showed which value, or that this fix changes them to agree (they may still legitimately
differ if the toolbar's window ≠ the 6-week window). Re-measure both panels for Pauls Valley once
this PR is live.

## Confirmed as downstream of other work, not independently fixed

### 4. Pauls Valley Cash O/S % (item 5)

`metricSource.js`'s `cashOSPct` chain is `glimpseRows → cashRows → ctrlRows`, `mode:'any'` (a real
0% is valid data, not "missing" — correct design). `cashRows` loads from **`cash_sheet_daily`**
(`lib/supabase.js`'s `_pagedParallel({table:'cash_sheet_daily', ...})`) — the exact table the
parallel Briggs dispatch is fixing for a parser bug that pins `cash_os_pct` near 0 on every row.

Because the chain's `mode:'any'` correctly treats 0 as real data (by design, since a genuine 0%
cash variance is a real result), it has no way to distinguish the parser bug's artificial 0 from
a real 0 — so any window that includes bug-affected `cash_sheet_daily` days will average toward 0,
which is consistent with a small, likely-wrong reading like **-0.038%** next to a much larger,
likely-real one like **-0.698%** from a source the bug doesn't touch (`ctrlRows`, or
`cash_sheet_daily` data from before the bug/after Briggs's fix).

**No code change made here.** The resolver itself is correctly designed; the bug is entirely
upstream in the parser, which is explicitly Briggs's scope. Once that lands, re-measure Pauls
Valley's Cash O/S% on both panels — they should converge on their own with no further change to
`metric-source.js`. Flagging this as confirmed-linked rather than independently fixing avoids two
dispatches racing the same file.

## Judgment calls for the owner (not decided here)

### Item 1 — District Score: 68 (Home) vs. 61 (District View)

Two **structurally different composite formulas**, both real, both already computing correctly
(modulo the target-hardcode bug fixed above, which does narrow the gap somewhat but doesn't
collapse it):

- **Home's "Overall District Health"** (District Pulse radar, `at-a-glance.js`): 5 equally-weighted
  metrics (Sales vs LY — currently suppressed by flag `#340`, Service/OEPE, Labor, T-Reds, FOB),
  each scored 0–1 by an ad-hoc `clamp(target/actual, 0, 1)`-style curve, averaged and ×100. A
  narrow, purpose-built composite for one visualization widget.
- **District View's "District Score"** (`store-dash.js`'s `DistrictGrid`,
  `distScore = avg(opsScore*0.6 + ctrlScore*0.4)` across stores): built from `pipeline.js`'s
  `computeOpsScore`/`computeCtrlScore` — the SAME per-store score vocabulary used everywhere else
  in the app (Store Dashboard scorecards, District Priority Brief's tiering, every sort order in
  Labor Tools). This is the long-standing, widely-reused "the score" in the rest of the codebase.

**The decision for the owner:** is "District Score" meant to be one canonical number (in which
case District View's `opsScore`/`ctrlScore`-based figure is the more consistent choice, since it's
already the vocabulary every other panel uses), or are these two intentionally different lenses
(a 5-lever operational snapshot vs. a comprehensive ops/controls grade) that should keep different
names so they stop reading as "the same number, computed wrong"? Renaming Home's tile (e.g. "5-Lever
Pulse" or similar) rather than merging the math is the lower-risk option if the two are meant to
stay distinct.

### Item 2 — Critical Findings: 5 vs. 21

Two genuinely different definitions under overlapping names:

- **District View's "Critical Findings" (5):** sum of individual crit-severity items in
  `pipeline.js`'s per-store `findings` arrays — a narrow, high-bar rule set (Cash O/S >0.5%,
  T-Red After >1.5× target, OT >5 hrs/day, OEPE >18s over target, Labor% >2pts over target),
  counted as **findings**, summed across all stores.
- **Needs Attention's "Critical" chip (21):** count of **distinct stores** with at least one
  crit-severity item from `attention-feed.js`'s `buildAttentionFeed` — a much broader cross-domain
  detector set (cash/labor/OEPE/sales-decline/FOB outliers/behind-LY/slow DT/visit-readiness/
  signal decay/sync staleness/integrity flags, ~10+ detector types), counted as **stores**.

Different unit (findings vs. stores) AND different detector breadth — not a computation bug, a
naming collision. CLAUDE.md already documents this exact tension (buildBrief's narrow issues vs.
buildAttentionFeed's broad cross-domain detectors) as a known, intentional design choice from the
Needs Attention merge (`#115`). **The decision for the owner:** whether District View's tile
should be relabeled to something narrower ("Ops/Controls Flags" or similar) so it stops implying
it's the same "critical findings" concept Needs Attention already owns under that name, or whether
the two detector sets themselves should eventually be reconciled.

### Item 3 — Store count: 28 / 27 / 26 / "10 of 25" (and how it ties to the already-flagged 18213/44689 gap)

- **28** = `Object.keys(STORE_NAMES).length`, used verbatim as a denominator/label in many panels
  (DistrictLensPanel headers, labor-tools stats, the top-bar "X Locations" label). `STORE_NAMES` is
  a static constant that carries BOTH ends of the Lindsay relocation simultaneously, by design
  (historical continuity) — store `18213` (closed 2026-11-10) AND its successor `44689` (opened
  November). Nothing reading this raw count ever filters by `storeLifecycle`.
- **`activeStoreIds()`/`isStoreClosedOn()`** (`constants.js`) — the real closed-store filter — is
  **only ever called from inside `supervisorGroups()`/`doGroups()`/`omGroups()`/`operatorGroups()`**
  (confirmed by grep: its only caller outside its own definition is the internal
  `_filterGroupsByLifecycle`-style helper those four functions share). It is **never** applied to
  the main per-store list used by District View/Home/analytics panels.
- **The real per-store list** (`App.js`'s `rawStores`, built from `dsDeferred.storeIds.filter(...).
  map(loc=>buildStore(...))`) is driven by **`ds.storeIds`**, which — per `pipeline.js`'s
  `dsAutoStoreIds`/`annotateAutoFirstFlags` (wired through `App.js`'s wrapped `setDs`, every call
  site) — is the **union of distinct locs across `laborRows` AND every `STREAMS`-tracked
  auto/emailed source** (DAR, FOB, LifeLenz, Glimpse, Sales Ledger, etc). This was *already fixed*
  (per that function's own code comment) from an older, purely-manual-labor-derived version that
  would explain a much thinner, stale count like "10 of 25" — so that specific tile's number is
  more likely a **timing/race snapshot taken before all lazy-loaded streams have populated** (this
  app has several documented instances of exactly that pattern elsewhere, e.g. the Curated Home
  race fix) than a structurally broken derivation. **This could not be confirmed either way without
  a live session** — flagging rather than asserting.
- **27 vs 26**, most plausibly: 27 is what you get when `ds.storeIds`'s auto-first union correctly
  carries real data for one end of the relocation (whichever of `18213`/`44689` currently has
  live rows) and not the other; 26 is one plausible shape if a panel also independently excludes
  whichever of the two isn't yet "fully onboarded" (e.g. `44689` missing from `tenant_stores`, the
  item already flagged to the owner separately). **Confirms the task's own hypothesis**: the
  `tenant_stores`/`44689` sync gap is very likely *part of* why these counts disagree, but the
  bigger structural fact is that **no single list of "this district's real, open stores" is used
  consistently** — `STORE_NAMES` (static, double-counts the relocation), `ds.storeIds` (live but
  data-presence-derived, not roster-derived), and `activeStoreIds()` (roster-aware but wired to
  exactly 4 org-group helpers, never to a store-count display) are three different mechanisms, and
  different panels pick different ones.
- **"10 of 25"** — most likely the "Stores Loaded" tile on District View
  (`store-dash.js`'s `DistrictGrid`: `v:(ds&&ds.storeIds?ds.storeIds.length:0)+'/'+
  Object.keys(STORE_NAMES).length`), caught mid-load in whatever session produced that screenshot
  — **not independently confirmed**, since a healthy, fully-loaded session's `ds.storeIds` should
  now read close to 27/28 per the auto-first fix above, not 10/25 (and the denominator there is
  always 28, never 25). Worth a fresh screenshot from a session that has finished loading before
  treating this one as still-broken.

**Not fixed here** — this is a structural, multi-file decision (which of the three store-list
mechanisms should be "the" canonical list every count/denominator reads from), squarely a judgment
call plus real follow-through work, not a one-line mechanical fix, and risks a much wider blast
radius than this dispatch's scope. Recommend: once `44689` is confirmed in `tenant_stores` (the
already-flagged item), decide whether `activeStoreIds()` gets wired into the handful of
"Object.keys(STORE_NAMES).length" display sites, or whether `ds.storeIds` itself should be the one
list everything counts against.

### Item 8 — Forecast error: 4.75% vs. 5.04%

Not pinned to a specific pair of panels with confidence — several MAPE averages exist in the app
with real, different sampling rules:

- `at-a-glance.js`'s `projSec.avgMape`: averages `settings.dialedIn[loc].mape6w ?? mape4w ?? mape`
  per store, filtered to stores with a value, across `allLocs`.
- `analytics.js`'s Model Assignment/Dialed-In panel (~`avgMape` near its `calibCount`): averages
  `Object.values(results).map(r=>r.mape||0)` over the **current in-session calibration run**
  (`results`, not `settings.dialedIn`), dividing by the full `results` count even when a store's
  `r.mape` is missing and silently defaults to **0** rather than being excluded — a real, separate
  latent defect (a missing MAPE reads as a perfect 0% and still counts toward the denominator,
  understating the average) in the same shape as other "defaulted a missing term to 0 and scored
  it as perfect" bugs this codebase has hit before. **Not fixed here** — found while looking for
  item 8's root cause, but the task didn't name which two panels the reviewer actually compared,
  and this analytics.js line needs its own verification (does `calibrateStore` ever actually
  return a result with no `.mape`?) before touching it. Worth a follow-up ticket regardless of
  how item 8 itself is resolved.

**For the owner:** which MAPE is "the" forecast error depends on scope (persisted/applied
calibration vs. this session's in-progress run) and on whether a 0-defaulted missing value should
count. Recommend confirming which two screens showed 4.75/5.04 before deciding.

### Item 9 — Lindsay OEPE: 226s vs. 238s

Lindsay is the relocation pair (`18213` closed 2026-11-10 → `44689`, opened November). Given how
thin `44689`'s own history necessarily is, any two panels using even slightly different lookback
windows or resolver paths for OEPE would diverge far more sharply for this one store than for a
stable store with years of history smoothing the average — the same general "OEPE computed two
ways" mechanism as item 10, amplified by the relocation's short real history. **Not independently
confirmed** — this needed a live session to check which loc code and which window each of the two
panels actually used for "Lindsay," and none was available. Flagging the relocation itself as the
most likely amplifying factor, not asserting a specific fixed root cause.

## What was NOT touched

- `metric-source.js`'s `cashOSPct` chain — correctly designed, bug is upstream (Briggs's scope).
- Any store-roster/`tenant_stores` change — explicitly the owner's call per the task brief.
- `signals.js` and `one-pager-data.js` both read `tgt.tLabor`/`tgt('tLabor')` directly (the
  legacy field `labor-basis.js` explicitly deprecated under issue `#153`) rather than going
  through `resolveLaborTarget`. Found while tracing item 7, not fixed — out of this dispatch's
  scope, but a real, confirmed instance of the same pattern and worth its own small follow-up.
- `serviceSec.park` (DT Parked %)/R2P/KVS dashes vs. `qsr_mcp_service_time_stats` — flagged above,
  not traced end-to-end.
