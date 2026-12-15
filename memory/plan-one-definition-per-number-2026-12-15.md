---
name: plan-one-definition-per-number-2026-12-15
description: PLAN ONLY (nothing built) for "one definition per number" — one shared definition per measure (math, window, target), one store roster, one targets resolver, a real loading state, a freshness tag on every tile, then a GM-phone-first Home. Includes the number-to-producers disagreement table, what already exists, slice order with done-when and through-the-consumer tests, honest effort ranges, risks, a don't-do list, a slice-1 recommendation, and the decisions Fletcher must make.
metadata:
  type: plan
---

# One definition per number — plan and estimate (2026-12-15)

**Status: plan only. Nothing here is built. Do not start any slice until Fletcher approves the plan and
answers the decisions at the bottom.** Authorization: Pass decision `dec-consolidation-plan-2026-12-15`
(YES, 2026-12-15 19:26Z) — "write the plan and estimate; BUILD NOTHING before he approves."

## 0. The blunt version

1. The disagreements are not 13 bugs. They are five structural facts, repeated: (a) two or three
   formulas share one label, (b) the same metric is resolved by two or three different source chains
   with opposite precedence, (c) the same metric is graded against two or three different targets,
   (d) "how many stores" has three answers, (e) nothing distinguishes "still loading" from "empty,"
   so a neutral placeholder (0.5 / 50 / $0) prints as if it were a result.
2. **The shared layer mostly already exists. It is under-adopted, and in two places it is internally
   inconsistent.** `metric-source.js` is the right home for "math". The ratchet `ratchet-raw-metric-rows`
   still has `CEILING = 139` raw-row reads in `src/views/`. `vs-ly.js` — the thing the data-sourcing
   standard calls the other half of THE definition — **disagrees with `metric-source.js` on source
   precedence** (section 3). Fixing that is real work, and it changes displayed numbers.
3. The plan is therefore: reconcile what exists, add three thin things on top (a status-carrying
   `measure()` accessor, a `resolveTargets()`, a `storeRoster()`), then migrate consumers one family at a
   time behind ratchets. **Not** a new framework, **not** new Supabase tables.
4. Honest size: about **8 slices, roughly 17–24 builder sessions plus a review session each**. The
   first two slices are small-to-medium and fix the numbers Fletcher has seen most. The service-time
   slice and the loading-state slice are the two large ones, and the service-time slice has a hidden
   coupling into the forecast models that must be handled deliberately (section 7).
5. Several numbers cannot be pinned to an exact pair of panels from the symptom list alone. Where I
   could not, the table says "hypothesis," not "cause."

## 1. Evidence base and its limits

Read in full: the two 2026-12-15 findings you named (patch-heatmap stale `laborRows`; At-A-Glance
loading race), `finding-panel-disagreement-audit-2026-12-15.md` (the earlier trace of items 1-10),
`finding-cash-sheet-os-pct-never-derived-2026-12-15.md`,
`finding-targets-vs-actual-aag-sales-null-vs-zero-2026-12-15.md`, `data-sourcing-standard.md`,
`panel-contract.md`, and the code of `metric-source.js`, `vs-ly.js`, `pipeline.js`, `finding-rules.js`,
`stream-freshness.js`, plus every producer named below (found by grep, cited by symbol).

Limits, stated plainly:

- **No live data was read.** Every row in section 2 is a code-level trace (the formula, its inputs, which
  file produces it). Per the "measure it, don't reason about it" rule, each "why they differ" below is
  either marked VERIFIED IN CODE (the two computations demonstrably differ) or HYPOTHESIS (consistent
  with the symptom, not reproduced). Slice 0 of each migration re-measures against production with a
  named credential before anything changes.
- **`memory/finding-dar-fallback-per-date-completeness-2026-12-15.md` does not exist** on
  `claude/meridian-pm-onboarding-l5heel` (checked the branch and every remote branch). I did not read it. The
  plan does not depend on it, but slices 4 and 5 (sales, service time) handle partial-day windows and must
  be reconciled with it once it lands.
- **The 13 "third check" cards are not in the repo.** I worked from the symptom list in the request,
  which names six measures.

## 2. Number to producers to why they differ

| Number as seen | Producers (file / symbol) | Why they differ | Confidence |
|---|---|---|---|
| **District score 51 vs 68 vs 76 vs 61** | (1) Home "Overall District Health": `at-a-glance.js`, radar `METRICS` + `overallScore` — mean of 5 wedges, each `clamp(target/actual,0,1)`, window = toolbar `effectiveDateRange`, targets = `intelSec` district averages. (2) District View "District Score": `store-dash.js` `DistrictGrid.distScore` — mean over `stores` of `opsScore*0.6+ctrlScore*0.4`, window = fixed trailing 6 weeks (`compute6wk`), targets = App.js `mergedTargets`. (3) Same score again after `normalizeScores(rawStores, settings.scoringMode)` in App.js: modes `relative` and `optimistic` **rescale every store's scores**. | Different formula, different window, different target source, different store set (see store count row). **Both fail the same way on missing data:** a missing radar wedge scores a neutral `0.5`, and `computeOpsScore`/`computeCtrlScore` return `50` for a store with no data. The Sales wedge is hard-pinned to 0.5 while `SHOW_VSLY_COMP_340=false`, so the radar can never exceed 90. A radar with almost nothing loaded prints ~50-51. | Formula/window/target differences VERIFIED IN CODE. "51 = almost nothing loaded" and "68-to-76 = pre/post load" are HYPOTHESES consistent with the code and with the v6.143 watermark race fix; not reproduced. |
| **Critical 38 / watch 61 vs 13 / 15** | (1) District View summary bar: `store-dash.js` `critCount` and "Watch Flags" = count of **findings** (`s.findings` with `t==='crit'` / `'warn'\|\|'watch'`) summed over stores (App.js has an identical `critCount`). (2) Needs Attention / District Priority Brief: `analytics.js` `critStores`/`warnStores` from `groupAttentionByStore` = count of **stores** with at least one crit/warn item, from `buildAttentionFeed` (broader detector set; `briefFindings` merged in). (3) Patch Heatmap: stores by band (`statusFromDims`). | Different **unit** (findings vs stores) and different detector breadth. A store count cannot exceed the roster, so 38 and 61 (sum 99) must be a finding-level or store-by-metric count, and 13/15 (sum 28) store-level. 28 equals `Object.keys(STORE_NAMES).length`, which suggests that panel's denominator still includes closed store 18213. | Unit mismatch VERIFIED (arithmetic + code). Which panel showed which pair: HYPOTHESIS. The "28 includes the closed store" part: HYPOTHESIS. |
| **Pauls Valley (31357) Cash O/S -0.040% vs -0.744%, "with two targets"** | Value chain `cashOSPct` in `METRIC_SOURCES`: `glimpseRows -> cashRows -> ctrlRows`. A second, separate chain in `tolerance-status.js` (`cashOS` spec: `ctrlRows -> glimpseRows -> opsCashRows`, opposite precedence, own `tol:.01`). **Targets, at least four meanings of "the target":** (1) per-store `DEFAULT_TARGETS[loc].tCashOSPct` (31357: -0.0002, i.e. -0.02%; shown as the "Target" column in `store-dash.js` with a `-.001` fallback literal, and used for the gap in `store-analytics.js`, `store-cockpit.js`, `targets-vs-actual.js`); (2) a **different** pass/fail test in that same `store-dash.js` row, hard-coded `Math.abs(v)<=.005`, so the column labeled Target is not what is graded; (3) `DEF_SETTINGS.scoring` `cashT1..cashT4` (.03%-.5%) in `computeCtrlScore`; (4) `buildBrief`'s hard 0.5% critical line, and the tolerance panel's own `tol:.01` (1%). | (a) Data: `cash_sheet_daily.cash_os_pct` was a literal 0 on all 4,563 rows (parser, fixed v6.145 with backfill); `mode:'any'` correctly treats 0 as real, so any window mixing masked zeros with real values averages toward 0. -0.040% is the signature of that dilution. (b) Two source chains with opposite precedence. (c) Five thresholds, one of which (the store's own -0.02% target) is on a different scale from the rest: a -0.04% reading looks "near target" against it while -0.744% is critical against the 0.5% line. | (a) VERIFIED by the cash-sheet finding. (b) and (c) VERIFIED IN CODE. That -0.040 vs -0.744 is exactly (a) and that "two targets" means (1) vs (2)/(4): HYPOTHESIS. |
| **OEPE 170 vs 177 vs 211 vs 245** | (1) `compute6wk` (`forecast.js`) `M('oepe')` = `metricAvg` over `METRIC_SOURCES.oepe`, trailing 6 weeks, feeds `buildStore`, Store Dashboard, District View, Patch Heatmap Speed. (2) Home Service tile / District Pulse / Intelligence Summary / Leaderboard: `at-a-glance.js` `svcEffective` — a **separate hand-written layering** (DAR, then opsService, then Glimpse, then manual `opsRows`; later layer overwrites earlier, so manual wins), then `avgOf(rows,'oepe')` flat mean of store-days, toolbar window, trimmed by `_recentWeek`. (3) `metricRate` (Sum/Sum) in One-Pager, performance calculator, above-store drilldown. (4) `METRIC_SOURCES.oepe` itself lists seven legs with **different definitions**: Glimpse/DAR/MCP `oepeNoPark` are "w/o Parked"; `lifelenzDarDailyRows.avgDtServiceTime` is the file's own words "NOT confirmed to exclude parked"; MCP's plain `oepe` field is WITH-park. | Four independent differences stacked: **definition** (w/o parked vs with parked vs LifeLenz DT time), **aggregator** (mean-of-daily vs Sum/Sum vs mean-of-store-days), **window** (toolbar vs fixed 6 weeks vs `_recentWeek`), **precedence** (chain order vs `svcEffective` order, which are not the same order and `svcEffective` is manual-last-wins, violating auto-first). Targets also differ: Service tile hardcodes `tgt:160`, Intelligence/Pulse use the district average of `tOepe` (~141), store pages use each store's own `tOepe`. | All four differences VERIFIED IN CODE. Mapping 170/177 to aggregator-or-window and 211/245 to definition: HYPOTHESIS; needs a live per-source dump for one store-week. |
| **Net Sales $1,966,602 vs $1,957,434** (0.47% apart) | (1) `metricSumCoverage(ds,locs,range,'sales')` (At-A-Glance `salesSec` since v6.144) over `METRIC_SOURCES.sales`: `qsrActSummaryRows (sales, then allNetSales) -> lifelenzDarDailyRows -> laborRows -> darManualDailyRows`, **no sales-ledger leg**. (2) `autoFirstTotal`/`matchedVsLY` in `vs-ly.js`: `laborRows` (manual) FIRST for current, then DAR, then `salesLedgerRows`, **no LifeLenz or manual-DAR leg**. (3) Whatever `buildStore.pSales` shows (now `matchedVsLY`, matched days only). | Two different chains for one measure, with opposite precedence and different leg sets, so a given store-day can resolve from different sources. Worse, inside `autoFirstDaily` itself: **current** is manual-first (`curByDate[k]==null` guard on DAR) but **last-year** is DAR-wins (`lyByDate[k]=ly` unguarded) — one matched pair built from two source policies. Also `sales` (product) vs `allNetSales` (all net) fall back to each other inside one leg. | Chain and precedence difference VERIFIED IN CODE (read `autoFirstDaily` and the `sales` entry). That this produces a $9,168 gap in that window: HYPOTHESIS (plausible magnitude: a few store-days from a different source). |
| **Store count 28 vs 27** | (1) `Object.keys(STORE_NAMES).length`, 28, shown or used as denominator at 24 sites in `views/`/`features/`/`app/`/`engine/` (e.g. `store-dash.js` "Stores Loaded", `user-settings.js` "N of 28", `sage.js`, `above-store-onepager.js`). STORE_NAMES and `DEFAULT_TARGETS` both carry 18213 (closed 2026-11-10) **and** 44689 (its successor, targets are a placeholder copy of 18213's). (2) `ds.storeIds` = `dsAutoStoreIds`: every loc with a row in `laborRows` or any `STREAMS` source, so a closed store with history stays in forever. `rawStores` in App.js is built from it. (3) `activeStoreIds()`/`isStoreClosedOn()` with `settings.storeLifecycle` (live-synced, owner-editable in Settings, Store Status) — the correct open/closed answer — but its only consumers are `supervisorGroups`/`doGroups`/`omGroups`/`operatorGroups` and `smart-targets.js`. `storeOpenDates` exists too. (4) `tenant_stores` via `loadTenantStores()` — loader exists, **referenced by no panel**. | Four answers to "what is a store": static constant, data-presence, lifecycle-aware roster used in four places, and an unwired DB table. 28 is the constant; 27 is the real open count; "26" and "10 of 25" are most likely mid-load or scoped snapshots. | The four mechanisms and their reach: VERIFIED IN CODE (grep). Which screens showed 26 and "10 of 25": HYPOTHESIS (already flagged in the 2026-12-15 audit, still unreproduced). |
| **Labor % legacy target (found while tracing, not in your list)** | `tolerance-status.js` `labor` spec uses `offKey:'tLabor'`; `signals.js` and `one-pager-data.js` read `tLabor`; `labor-basis.js` `resolveLaborTarget` (the documented authority since #153/#164) resolves `tCrewLabor`. Store 3708: `tLabor` .22 vs `tCrewLabor` .21. | Same measure graded against two fields. | VERIFIED IN CODE. |
| **Targets layering itself (found while tracing)** | App.js `mergedTargets` memo = DEFAULT < `ds.targets` < `ds.monthlyTargets` < `userTargets` (localStorage `mf_targets`) < v2 monthly. `review-engine.js` `mergedTargetsForLoc` = DEFAULT < `ds.targets` < `ds.monthlyTargets` < `ds.targetOverrides` (company/state/patch/store cascade, `target-overrides.js`). | Two merge functions with **different top tiers**. The Targets-editor cascade never reaches `buildStore`, so the Targets editor can change Targets-vs-Actual but not store scores; `userTargets`/v2 can change scores but not review autofill. | VERIFIED IN CODE (read both; `targetOverrides` appears in App.js only as the `setDs` that stores it, never in the `mergedTargets` memo). |

Scale of the underlying duplication, measured by grep and by the repo's own ratchets:

- `opsScore*0.6+ctrlScore*0.4` is hand-copied 7 times in `store-dash.js` alone plus once in `analytics.js`.
- `ratchet-raw-metric-rows.test.js`: `CEILING = 139` raw manual-row reads still in `src/views/`.
- Service tile hardcodes five targets (`tgt:160` OEPE, `.10` park, `55` KVS, `.90`, `90` R2P) after the 2026-12-15 fix repaired only District Pulse.
- No per-stream "loaded" marker exists: restore does `qsrActSummaryRows: qsrAct||[]`, so "not loaded yet" and "loaded, empty" are the same value everywhere downstream.

## 3. What already exists, and whether it should BE the definition

| Candidate | Verdict | Gap that must close first |
|---|---|---|
| `metric-source.js` `METRIC_SOURCES` (chain, `mode`, `direction`, `derive`/`kind:'ratio'`) + `metricDaily/Series/Avg/Rate/SumCoverage/SumRatio` | **YES — this is THE "math + source" definition.** It already holds direction (one place, #77), ratio kind, ordered chains. | Add (a) `label` and exact definition text (OEPE "w/o Parked"), (b) `targetKey`, (c) the status return in section 4. `metricRate` is already the right aggregator for ratio metrics; `compute6wk` still uses `metricAvg`. |
| `vs-ly.js` `matchedVsLY`/`autoFirstDaily`/`autoFirstTotal` | **YES for matched-day logic, NO for source precedence as written.** Header comment says auto-first; code is manual-first for current and DAR-wins for LY. `data-sourcing-standard.md` itself says both ("Auto-first current from manual, else DAR"). | Rebuild `autoFirstDaily` on top of the `sales`/`gc` chains in `METRIC_SOURCES` so there is exactly one chain per measure. Decide whether `salesLedgerRows` joins the `sales` chain (it carries a real `allNetSalesLY`). This changes numbers. |
| `DEFAULT_TARGETS` + yearly/monthly tables + `target-overrides.js` cascade + `resolveLaborTarget` | **PARTLY.** The data tiers exist. The resolver does not: two merge functions, plus hard-coded constants in at least four panels. | One `resolveTargets()` (section 4). A DB table is NOT needed. |
| `opsScore`/`ctrlScore` (`computeOpsScore`, `computeCtrlScore`) | **YES as the per-store score vocabulary** (used by Store Dashboard, Priority Brief, Labor Tools sorts). | Compute the 0.6/0.4 composite once in `buildStore` as `store.score`. Stop returning neutral 50 for "no data." |
| `STORE_NAMES`, `storeLifecycle`, `storeOpenDates`, `activeStoreIds` | **YES — the roster truth already exists** (`settings.storeLifecycle`, owner-editable, live-synced). It is applied to 5 call sites out of dozens. | One `storeRoster()` that applies it, intersected with the caller's `accessible_locs`. |
| `tenant_stores` + `loadTenantStores()` | **NOT YET.** Scaffold for P4 multi-tenant; wired nowhere; 44689 reportedly absent. | Put `storeRoster()` behind a single function so P4 swaps one implementation. Do not wire it now. |
| `stream-freshness.js` `STREAMS`, `streamFreshness`, `staleAgeText`, `severity:'paused'` | **YES — THE freshness source.** 32 streams (`STREAMS.length`, measured by importing the module), per-stream, paused-aware. | `measure()` maps a metric to the streams its chain used, so a tile can ask "how fresh is what produced this number?" |
| `utils/date.js` `spanTagInfo` + At-A-Glance `_spanTag` | **YES as the tag's visual/semantic starting point** (already on 8 tiles, already warns on silent fallback window). | Lift out of `at-a-glance.js` into a shared component so DV and store pages can use it. |
| Settle flags in App.js (`cloudStreamsReady`, `laborMergeSettled`, `t3Settled`, `peaksSvcSettled`, `curatedHomeReady`) | **Consumer-side only, one panel (Curated Home), coarse (whole app, not per stream).** Right idea, wrong grain for "tile X is loading." | A per-stream settled registry (section 4, item 4). |
| `finding-rules.js` `FINDING_RULES`, `T_TO_SEVERITY`, `attachFindingMeta` | **YES for severity vocabulary** (`crit`/`watch`<->`warn`) and dollars-at-stake. | Add one shared tally function that states its unit. Thresholds live in `buildBrief`, not here; leave them. |
| `panel-contract.md` | Contract for shell/date/location/empty-state **reason**. Item 5 ("empty-state reason") is the right hook for the loading/empty/failed distinction. | Add one line to the contract once slice 6 lands. |

## 4. Proposed shape of the shared layer

Three small modules and one registry, all in `src/engine/`, none of them a rewrite:

1. **`measure(ds, { locs, window, key })` — extends `metric-source.js`, does not replace it.**
   Returns `{ value, n, coverage, status, asOf, sources, target, variance, definition }`.
   - `value`: `metricRate` for `kind:'ratio'`, `metricSumCoverage` for sums, `metricAvg` otherwise.
   - `status`: `'loading' | 'ok' | 'partial' | 'empty' | 'paused'`. This is where the loading state
     (step 3) and the freshness tag (step 4) come from, instead of being separate projects.
   - `asOf` / `sources`: newest date and which legs actually resolved (the data
     `metricSeriesWithSource` already produces for Visit Readiness).
   - `target` / `variance`: from `resolveTargets()`.
   - `definition`: one string ("OEPE w/o Parked, seconds, lower is better, Sum/Sum"), shown in tooltips and in the
     SAGE KB so the label stops drifting.
   The window stays a **caller argument** but must be one of a short named set
   (`{kind:'toolbar'|'trailing6w'|'mtd'|'lastClosedDay'}`) and the tile must label it. See Decision D6.
   Existing exports are untouched, so forecast code (`forecastDay`, `compute6wk` consumers) keeps working
   byte-for-byte until a slice deliberately migrates it.
2. **`resolveTargets(ds, settings, loc, asOf)`** — one function replacing App.js's `mergedTargets` memo
   and `review-engine.js`'s `mergedTargetsForLoc`/`mergedTargetsForLocMonth` (they become thin
   wrappers). It names the tier order once, resolves labor through `resolveLaborTarget`, and defines
   what happens for a metric with no target (explicit `null`, never a hardcoded fallback in a panel).
   The numbers still live in `DEFAULT_TARGETS`, `yearly_targets`, `monthly_targets`, `target_overrides`.
   **That IS "one targets table" at the point of use. A new table adds a migration, a backfill and an
   RLS surface, and fixes nothing the resolver does not.**
3. **`storeRoster(settings, ds, { asOf, accessibleLocs })`** — returns
   `{ open, closed, notYetOpen, withHistory, expected }`. `open` = `STORE_NAMES` ids minus
   `storeLifecycle` closures minus `storeOpenDates` not-yet-open, intersected with `accessible_locs`.
   Rollups, counts and denominators use `open`; drill-downs keep `withHistory` so a closed store's data
   stays reachable (the existing contract in `constants.js`: "a closed store's full history stays
   visible everywhere else"). One implementation point for P4 `tenant_stores`.
4. **Per-stream settled registry** (for the loading state). A small `ds`-adjacent map
   `{ [dsField]: 'pending' | 'loaded' | 'empty' | 'error' }` written by the loaders, read by `measure()`.
   Reuses the existing lazy-fill state machine in `metric-source.js` (`isLazyFillPending`/`isLazyFillError`)
   for lazy streams and extends the same idea to the ~32 `setDs` sites in App.js. This is the single largest
   cost in the whole plan. See slice 6.
5. **One district rollup**: `districtRollup(stores, roster)` -> `{ score, graded, expected, excluded:[{loc,reason}] }`
   plus `severityTally(stores, unit)` stating its unit. No per-panel re-derivation.

Guard rails, so this does not rot like the previous consolidations (lesson in `data-sourcing-standard.md`:
"parallel but correct is an assumption, not a finding"): every slice ends by **lowering a ratchet** (raw-row
reads, the `0.6+0.4` literal, `Object.keys(STORE_NAMES).length` display sites, hardcoded `tgt:` literals), each
bidirectional like the existing ones, so the old path cannot quietly grow back.

## 5. Migration order — slice by slice

Owner sequence preserved: (1) definitions, (2) roster + targets, (3) loading state, (4) freshness tag, (5) GM Home.
Step (1) is split into measure families and ordered by blast radius. Every slice starts with a **Slice-0
measurement** (read-only, service-role, credential named in the writeup, per the dispatch #89 rule): dump
each affected number from each producer for the same store-week and attach the table to the PR. No slice is
"done" on a green build.

Every slice's test renders the **real consumers** — `AtAGlance`, `DistrictGrid`, the store page, the leaderboard
— against one shared fixture `ds`, never only the engine. Each test is revert-checked: reverting any one
consumer to its old formula must turn it red (the "would this pass if reverted?" rule). Pattern: the existing
`dispatch-at-a-glance-sales-auto-first-2026-12-15.test.js`.

### Slice 1 — District score + store count (the owner's proposed first slice)

- **Build:** `storeRoster()`; `store.score` computed once in `buildStore`; `districtRollup()`; replace the 7+1
  hand-copied `0.6/0.4` sites; District View, store-compare "District Avg" and Home read the rollup. Home's 5-lever
  radar is **renamed** (e.g. "5-Lever Pulse") and does not use the words "District Health"/"District Score" unless
  Fletcher picks option B/C in D1. No-data stores are excluded and counted ("24 of 27 stores graded"), not scored 50.
  Display-site denominators (the ~6 that print "N of 28": `store-dash` Stores Loaded, `user-settings`, `sage`,
  `above-store-onepager`, the `analytics.js` headers) read `roster.expected`. The other ~18 internal
  `Object.keys(STORE_NAMES)` uses are **left alone**.
- **Done when:** Home, District View and the store page print the **same district score** and the **same
  "N of M stores"** for the same `ds`, including: a fixture where 18213 is closed, 44689 is open, one store has no data,
  and the roster is `accessible_locs`-scoped to 3 stores (denominator is 3, not 27).
- **Proof through consumers:** one test mounts `AtAGlance` (Pulse tile), `DistrictGrid` summary bar, and the store
  page's compare strip against that fixture and asserts the three rendered strings are equal; a second test flips
  `scoringMode` between `absolute`/`relative`/`optimistic` and asserts the district score either is documented to
  move (D2) or does not. Ratchets: `0.6`/`0.4` literal copies -> 0; STORE_NAMES-count display sites ceiling lowered.
- **Effort:** 1 builder station + 1 independent literal-fidelity reviewer, **2–3 sessions**; cost **medium**.
- **Behavior change:** yes. Home and District View scores will move; Home's wedge scores no longer silently read 0.5.

### Slice 2 — Critical/watch tally (unit made explicit)

- **Build:** one `severityTally(stores, unit)`; District View chips and Needs Attention chips both state their unit,
  with "stores with a critical" as the headline everywhere and "findings" as the drill-down count. Pure labeling
  plus one shared function; no detector or threshold changes.
- **Done when:** District View, Needs Attention and Patch Heatmap show the same "N stores critical / M watch" for one
  fixture, and "findings" appears only as an explicit secondary count.
- **Effort:** 1 station (+ light review), **1 session**; **small**.
- **Depends on:** slice 1 roster (so the denominator is right). Detector breadth (`buildBrief` vs `buildAttentionFeed`)
  is NOT reconciled here; that is D4's second half and a separate decision.

### Slice 3 — Targets resolver (and the Cash O/S target)

- **Build:** `resolveTargets()`; both old merge functions become wrappers; `tolerance-status.js`, `signals.js`,
  `one-pager-data.js` move off `tLabor` to the resolver; the Service tile's five `tgt:` literals read the resolved
  district target; **cash O/S gets one named target and one named critical line** (D5), used by the store-dash grading, scoring, the
  critical finding and the tolerance band, instead of five unrelated thresholds.
- **Done when:** for one store, Home's Service tile, District Pulse, the store page and Targets-vs-Actual cite the
  identical OEPE/Labor/Cash O/S target; and a Targets-editor override changes the store's score (or, per D5, is
  documented as not doing so).
- **Proof:** `renderToStaticMarkup` of the four consumers with a store-level override applied; revert-check each.
- **Effort:** 2 stations, **2–3 sessions**; **medium**. Needs D5 answered first.
- **Behavior change: the largest in the plan so far.** If Targets-editor overrides start reaching `buildStore`,
  store scores and findings move for every store with an override. That is correct and should be a flagged Tier-B PR.

### Slice 4 — Sales: one chain for Net Sales, vs-LY and Guest Count

- **Build:** rebuild `autoFirstDaily` on `METRIC_SOURCES.sales`/`gc` (decide `salesLedgerRows` membership); make current
  and LY use the **same** precedence; keep matched-day and `lyQuality` exactly; migrate the remaining `autoFirstTotal`
  vs `metricSumCoverage` callers; re-state `SHOW_VSLY_COMP_340` as a measurement, not a flag, once the chain is single.
- **Done when:** Home Sales tile, District View, Leaderboard, store page and Patch Heatmap give the same Net Sales
  for the same store-window to the dollar, and the same vs-LY %.
- **Proof:** fixture with a day present in `laborRows` and DAR with **different** values, plus a LifeLenz-only day and a
  sales-ledger-only day; assert every consumer resolves the same day to the same source. Revert-check against the pre-fix
  manual-first order.
- **Effort:** 2 stations, **2–3 sessions** (the live Slice-0 measurement is half of it); **medium**.
- **Risk:** vs-LY numbers will move wherever manual `labor_rows` disagreed with DAR. Expect Fletcher to ask "why did
  my number change"; the PR must carry the before/after table.

### Slice 5 — Service time family (OEPE, R2P, KVS, park)

- **Build:** retire `svcEffective`'s hand layering in favor of `measure()`; one definition ("OEPE w/o Parked" is THE
  OEPE, with-park shown only where labeled); one aggregator (`metricRate`); name the window on each tile; reconcile
  `lifelenzDarDailyRows.avgDtServiceTime` (the one leg documented as not matching the definition) as an
  explicit lower-confidence tier with its own tag, or drop it from the chain (D8).
- **Done when:** Home Service tile, District Pulse, Intelligence Summary, Leaderboard, Store Dashboard and One-Pager print
  the same OEPE for the same store-window, or print a different one with a **different label and different window
  text** that explains why.
- **Effort:** 2–3 stations, **3–4 sessions**; **large**.
- **HIDDEN COUPLING — read this before approving:** `compute6wk`'s `M('oepe')` (`metricAvg`, defaulting missing to `0`
  via `?? 0`) produces the `p` object that feeds **both** `computeOpsScore` and `forecast.js`/`backtest.js`'s `calcOpsF`
  `baseOpsF` (the engineered forecast models). Changing its aggregator to Sum/Sum or its missing-value default shifts
  forecast baselines. The plan: **do not touch `p`.** Add `measure()`-based display values alongside, and migrate
  `computeOpsScore`'s input only after a before/after run of the Model Assignment backtest shows no regression
  (standing protection for the engineered models). That decision may leave `p.oepe` on `metricAvg` permanently, with the
  display on Sum/Sum — which is a disagreement of its own that must then be labeled, not hidden.

### Slice 6 — Loading state instead of $0 / "No data"

- **Build:** the per-stream settled registry; `measure().status`; one shared `<MeasureValue>`/skeleton primitive;
  tiles render skeleton while `loading`, "Couldn't load X" on `error`, "No data for this window" only on real `empty`,
  and a number plus an age tag on `partial`/paused. Replace the neutral placeholders (radar `0.5`, `computeOpsScore` `50`,
  `?? 0`) at the display layer.
- **Done when:** with every loader artificially held pending, no tile on Home, District View or the store page prints
  `$0`, `0%`, `—`-as-if-empty, `50`, or "No data"; after settle, each prints its real value; with one loader forced to
  error, only the tiles depending on that stream say so.
- **Proof:** a harness that renders the real panels with a controllable loader (the existing restore-vs-fetch race test
  in `dispatch-ataglance-loading-race-watermark-commit-2026-12-15.test.js` is the pattern).
- **Effort:** 2 stations, **3–4 sessions**; **large**. The cost is the ~32 `setDs` sites and tile-by-tile
  adoption, not the primitive. Can be adopted tile by tile; ship the primitive plus Home, then DV, then store page.
- **Note:** the watermark race itself is already fixed (v6.143). This slice is about the UI never presenting "not
  loaded" as a result, a separate defect class.

### Slice 7 — Freshness tag on every tile

- **Build:** one `<FreshnessTag measure={...}>` lifted from At-A-Glance's `_spanTag`/`spanTagInfo`, reading
  `measure().asOf` and `STREAMS` severity (paused is its own state, never "stale"). Density rule: always show the
  as-of date, escalate color only when stale or fallback-window (the "number plus its window and basis stay visible" rule).
- **Done when:** every tile on Home, District View and the store page shows an as-of date derived from the same call that
  produced its number; the tag for a paused stream reads "paused" and for a fallback window says so.
- **Effort:** 1–2 stations, **2 sessions**; **medium** (the mechanism exists; the cost is adoption and tests).
- **Why after slice 6:** the tag is a field on `measure()`, so it is cheap once that return shape exists.

### Slice 8 — GM-phone-first Home

- **Reality check first:** `CuratedHomePanel` already exists with role-cascaded voice (`altitudeForRole`: gm and
  `sm_am_dm` and `manager` map to store altitude) and an altitude-aware default landing, and it is already gated on
  `curatedHomeReady`. So this is **not** a greenfield build; it is an audit of what is wrong with store altitude on a
  phone, then a redesign.
- **Done when (proposal, needs D11):** a GM on a phone, logged in, sees on the first screen: their store's score, the
  one thing to do now in restaurant words, three numbers each with window and as-of, and nothing from other stores.
  Verified at phone width with a real `accessible_locs`-scoped account (the RLS mechanism is proven API-direct only;
  the UI path is not).
- **Effort:** 2 stations, **2–4 sessions plus an owner design review**; **medium to large**, widest uncertainty.
  E2E coverage today is two smoke tests with auth bypassed on localhost, so phone/RBAC verification would need new
  test infrastructure first.
- **Do not start before slices 1-4 land.** A phone-first screen built on today's definitions would encode today's
  disagreements on the smallest screen.

### Totals

| Slice | Stations | Sessions | Cost class |
|---|---|---|---|
| 1 District score + store count | 1 build + 1 review | 2–3 | medium |
| 2 Critical/watch tally | 1 (+ light review) | 1 | small |
| 3 Targets resolver | 2 | 2–3 | medium |
| 4 Sales / vs-LY chain | 2 | 2–3 | medium |
| 5 Service-time family | 2–3 | 3–4 | large |
| 6 Loading state | 2 | 3–4 | large |
| 7 Freshness tag | 1–2 | 2 | medium |
| 8 GM phone-first Home | 2 | 2–4 + design review | medium-large |
| **Total** | **13–16 station-runs plus reviews** | **~17–24 build sessions + ~8 review sessions** | **small x1, medium x4, large x2, medium-large x1** |

Cost classes are relative, not token counts: "small" is about one ordinary dispatch (the Patch Heatmap fix, #2437, is the
yardstick), "medium" about 2-3 of those, "large" about 4-6. I have no basis for converting that to dollars or tokens and
am not going to invent one. The error bars are wider on slices 5, 6 and 8; slices 1, 2 and 7 are the firmest.

## 6. Test strategy (applies to every slice)

- Through the **real consumer**, never the engine alone (the #366 lesson: an engine-only test passes with the wiring deleted).
- Revert-check every new test against the pre-change code and say so in the PR.
- Bidirectional ratchets lowered per slice, seeded by **measuring at build time** (never copy a number from this plan into a
  `CEILING`; the plan's 139 / 7+1 / 24 / 5 figures are as of today and will drift).
- Full suite and build on Node 20 semantics: anything touching `Intl`/date formatting pins `hourCycle:'h23'`; check `ci.yml`'s node
  against the sandbox before trusting a local pass.
- Each behavior-changing slice (1, 3, 4, 5) ships as a flagged Tier-B PR with a before/after table of the affected numbers for
  at least three stores, produced from a named-credential read.
- Literal-fidelity review (standing rule, 2026-12-14): reviewer gets the owner's original ask plus the diff only, and rotates.

## 7. Risks and things that must NOT change

- **Blast radius.** Slices 1, 3, 4, 5 each change numbers the owner is used to. Mitigation: flagged PRs, before/after tables, one
  measure family at a time, ratchets instead of big-bang edits.
- **Payload budget.** Eager gzip is 815.00 KB against the 850 KB cap (35 KB headroom, from the v6.143 build). The three
  modules are engine code the pipeline already imports; estimated well under 10 KB raw. Every slice reports before and after
  numbers in the commit body, per the standing speed rule. The tile skeleton and `FreshnessTag` must be tiny and shared, not
  per-panel. Anything panel-sized stays behind `lazyPanel()`.
- **RBAC / `accessible_locs`.** RLS already returns only a user's stores, so `storeRoster().expected` must be
  `open ∩ accessible_locs`, or a one-store GM sees "1 of 27 stores graded" and a district score of a district they cannot see.
  `user-settings.js` already prints "N of 28" for scoped users; that is the model. No new table, no policy change, so no RLS exposure.
- **Forecast models and Smart Targets.** The engineered forecast models, the Model Assignment backtest, `forecastDay`, and the Smart
  Targets simple-trailing family are standing-protected. Slice 5's coupling through `compute6wk` is the one real risk; the rule is "do
  not change `p`; add alongside; backtest before any migration of its inputs."
- **Per-role voice rules (CLAUDE.md, owner-stated 2026-08-17).** A single definition must not flatten the panels into analyst numbers.
  Each tile keeps "the number AND the decision, in one line, in restaurant words" with the metric, window and comparison basis visible.
  Renaming "District Health" to "5-Lever Pulse" must carry its plain-language line. The definition string in `measure()` feeds
  drill-downs and tooltips; it never replaces the default-surface sentence.
- **The 4am business day.** Every window helper in the registry anchors on `lastClosedBusinessDay()`; no inline midnight cuts. A ratio
  measure's two legs must share a boundary (the existing `laborPct` rule).
- **QSRSoft compliance pause.** Nothing here re-enables, schedules or adds a QSRSoft pull. A paused stream is a status, not a failure.
- **No DDL, no schema, no credential or PII surface.** If Fletcher chooses to wire `tenant_stores` or add a targets table, that is a
  separate Tier-C decision.
- **Not a "mean of means" fix-up.** Reconciling by averaging two disagreeing numbers is exactly the failure the weighted-rollup standing
  rule bans. Where two numbers cannot be reconciled, the answer is two labels, not one blend.

## 8. Don't-do list

1. **Don't build a new Supabase table** for measures, targets or stores. The data tiers and the lifecycle settings exist; the missing
   piece is a resolver. A table is a migration, a backfill, an RLS review and a second place for the truth to drift.
2. **Don't force one date window on every screen.** Home-for-the-period-I-picked and a store's standing 6-week grade are legitimately
   different questions. Name and label the windows; unify the definition, not the lookback.
3. **Don't run a big-bang sweep.** The repo already learned (589 line-number cites, 139 raw-row reads) that sweeps rot. Migrate a family
   per slice, lower a ratchet per slice.
4. **Don't touch the engineered forecast models, the backtest, or `compute6wk`'s `p` as a drive-by.** See slice 5.
5. **Don't merge the Home radar and District View score by picking the "bigger" formula silently.** That is D1, the owner's call.
6. **Don't wire `tenant_stores` yet.** Wrap the roster behind one function and wait for P4.
7. **Don't start the GM Home (slice 8) first because it is the most visible.** It would be built on the disagreements.
8. **Don't start the loading-state slice as "replace every `||[]`."** That is the trap of the ~32 `setDs` sites; do it stream-registry first,
   tile by tile.
9. **Don't re-diagnose the already-fixed items** (watermark race v6.143, cash_os_pct parser v6.145, Patch Heatmap `pSales` source v6.142,
   At-A-Glance sales bypass v6.144). They are inputs here, not open work; a re-measure at each slice start is enough.

## 9. Recommendation on slice 1

**Do slice 1, but not exactly as proposed, and not before D1 and D3 are answered.**

- Keep the owner's choice of score + store count. They are the two numbers where the disagreement is most visible and the mechanical
  fix (one roster, one composite computed once) is the cleanest.
- Change the "done when": the owner's version ("Home, District View and one store page show the same figure") has an undefined third
  leg, because a store page does not print a district score or a store count today. It prints its own Ops/Controls scores and a
  "District Avg" comparison strip. Define the third leg as that strip, or add a one-line "District: 74, 24 of 27 stores graded" context
  line to the store page. I recommend the context line.
- Add the **no-data rule** to slice 1: a store with no data is excluded and counted, never scored 50. Otherwise the rollup still
  drifts toward 50 on a half-loaded session, which is one plausible reading of "51."
- Fold slice 2 (critical/watch tally) in only if D4 is answered at the same time; it is small and shares the roster.
- Slice-0 first, with one read-only production query set, to turn the section 2 HYPOTHESES into measurements before any code moves.

## 10. Decisions Fletcher must make (before slice 1 unless noted)

| # | Decision | My recommendation |
|---|---|---|
| **D1** | Which "district score"? (A) store `opsScore*0.6+ctrlScore*0.4` rollup — the app's existing vocabulary. (B) the Home 5-lever radar. (C) both, as differently named things. | **C in effect: A is "the District Score" everywhere; the radar is renamed "5-Lever Pulse."** Cheapest, keeps both, ends the "same number computed wrong" reading. |
| **D2** | District score aggregation: plain average of store scores or volume-weighted? Should `scoringMode` `relative`/`optimistic` affect the district number, or is district always `absolute`? | Plain average of **graded** stores, always from the `absolute` score, shown with "N of M graded." `relative`/`optimistic` rescale each store and make the district number meaningless; keep them as a per-store view option only. |
| **D3** | What is a "store" for counts and denominators? Confirm: open as of today per `settings.storeLifecycle`/`storeOpenDates` = 27 (18213 closed, 44689 counted). Closed stores stay reachable in drill-downs. | Yes to all of that. Also confirm 44689's real `storeOpenDates` entry exists; I could not verify live. `tenant_stores` waits for P4. |
| **D4** | Critical/watch: headline unit stores or findings; and should `buildBrief` and `buildAttentionFeed` detector sets eventually be reconciled? | Headline "stores with a critical"; "findings" is the drill-down. Defer detector reconciliation; it is a product-judgment call and bigger than this plan. |
| **D5** | Targets: tier order (is a Targets-editor override above or below localStorage `mf_targets` and v2 monthly?); should overrides affect store scores; and what Cash O/S's single target and single critical line are (today five: per-store `tCashOSPct` ~-0.02%, the hard-coded ±0.5% pass test beside it, 0.03-0.5% scoring bands, the 0.5% critical finding, the 1% tolerance band). Retire `tLabor` readers? | Order: store override > patch > state > company > v2 monthly > monthly > yearly > default (matches `target-overrides.js`), `mf_targets` folded in as the lowest user tier and migrated; overrides DO affect scores (flagged PR). Cash O/S: keep per-store `tCashOSPct` as the target, one explicit "critical at" line, scoring bands and the tolerance panel read the same two numbers. Retire `tLabor`. |
| **D6** | Windows: keep both "toolbar period" (Home) and "trailing 6 weeks" (store grade) and label them, or make one drive the other? | Keep both, label both, never print them under the same label. |
| **D7** | vs-LY / Net Sales source precedence: auto-first everywhere (DAR before manual `labor_rows`), and does `salesLedgerRows` join the `sales` chain? | Auto-first; yes to the sales-ledger leg (it carries a real same-date LY). Accept that some vs-LY numbers move; PR carries before/after. |
| **D8** | OEPE: confirm "OEPE w/o Parked" is THE OEPE; with-park shown only where labeled. What to do with `lifelenzDarDailyRows.avgDtServiceTime` (documented as not matching the definition)? | Confirm. Keep it as a last-resort leg with a visible "approximate" tag, or drop it; not a silent tier-3 source. |
| **D9** | Loading policy: skeleton until the tile's streams settle; after a timeout show "Couldn't load X" (not 0); may a tile show a stale number with an age tag while the fresh one loads? | Skeleton, then error state after timeout; stale-with-tag allowed only for cached last-known values, always age-tagged. |
| **D10** | Freshness tag density: every tile always shows as-of, or only when older than a threshold? | Always show the as-of date (small, muted); color only when stale or on a fallback window. |
| **D11** | GM Home (before slice 8): what are the GM's top three questions at open, and is the existing Curated Home store altitude the starting point or do you want it discarded? | Start from Curated Home; get the three questions from you before any design. |
| **D12** | Authorize the read-only production measurement at each slice start (service-role, named credential, no writes)? | Yes; the standing rule already allows measurement, and every HYPOTHESIS in section 2 needs it. |

## 11. What happens next

Nothing, until Fletcher answers at least D1, D2, D3 and approves slice 1 in its modified form (section 9).
On approval: slice 1 gets its own dispatch with its own worktree (standing isolation rule), a Slice-0 measurement
table in the PR, a rotating reviewer, and the release-bar checklist (`memory/release-bar.md`). Each later slice is dispatched
only after the previous one has merged and its ratchet is lowered, so the plan can be stopped, reordered, or cut off after any
slice with the app strictly better than before.
