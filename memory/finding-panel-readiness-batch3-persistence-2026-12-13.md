---
name: finding-panel-readiness-batch3-persistence-2026-12-13
description: Panel Readiness Triage 2026-12-13, Batch 3 -- the 3 real correctness bugs out of the owner's ~70-panel audit (Price Change Impact + Item Velocity not detecting price changes, Leaderboards' "New store" badge on every location, Data Manager's FOB EOM Troubleshooter not persisting). Root cause for all three, what was fixed, and what was NOT a bug (Monthly Targets' own save/load round trip, already intact).
metadata:
  node_type: memory
  type: finding
---

# Panel Readiness Triage Batch 3 — root causes and fixes (2026-12-13)

Dispatched per `memory/plan-panel-readiness-triage-2026-12-13.md`'s Batch 3. Strict verification
bar per the owner's own framing of this round ("data reliability/trustworthiness is paramount"):
every bug below was reproduced (a test that fails on the pre-fix code) before being called fixed.

---

## 1. Data Manager's "session-only" persistence bug — HIGHEST PRIORITY

**The owner's exact framing:** "Monthly Targets and FOB EOM Troubleshooter files are supposed to
persist to Supabase and currently do not... verify and correct. They should definitely persist."

### What's real: FOB EOM Troubleshooter (genuine bug, fixed)

`src/views/fob-eom.js`'s `FOBEOMPanel` has its own, entirely self-contained `UploadZone` for its
6 per-store QSRSoft inventory file types (Contributors, On Hand Inventory, Inventory Summary &
Usage, Inventory History, Variance Stat, Total P&L Cost). Read directly, pre-fix: its `onLoad`
callback parsed each dropped file and called `setStoreData(...)` — **nothing else**. No import of
`saveOnHandManual`/`saveVarianceManual`, no Supabase call anywhere in the file. A file dropped
here looked like a successful upload ("✓ Loaded") but was pure React state, gone on reload or a
different device/tab.

This is distinct from the GENERAL Data Manager upload path (App.js's `handleFiles` →
`mergeDS`), where On-Hand/Variance manual uploads already got a save-on-upload pass on
2026-12-01 (`saveOnHandManual`/`saveVarianceManual` in `src/lib/supabase.js`, wired at
`App.js:5041-5042`, tested in `dispatch-onhand-variance-save-on-upload-2026-12-01.test.js`). The
FOB EOM Troubleshooter's drop zone is a **second, parallel** upload path with its own local
parsers (`parseOnHand`/`parseVarianceStat` etc. in `fob-eom.js`) that never got the same
treatment.

**Fix:** `fob-eom.js` now exports `manualSaveRowsFor(data, loc, period)` (pure row-mapping) and
`maybeSaveManualFobEomUpload(type, storeNum, data, period, onStatus)` (dispatches the real save
for `onhand`/`variance` only). `onLoad` calls this helper; a `cloudSync` state tracks
saving/saved/error per file type, surfaced as a small badge in the UploadZone grid. Scope is
deliberately 2 of the 6 file types:
- **On Hand Inventory / Variance Stat** — real Supabase tables (`qsr_onhand`/`qsr_variance_stat`)
  + a tested, auto-priority-protected save function already exist. Wiring them in here is the
  exact "mirror the pattern every other upload type already follows" the dispatch asked for.
- **Contributors / Total P&L Cost** — no Supabase table of their own; both are pre-computed
  reports derived from `qsr_fob` (confirmed by `fob-eom.js`'s own Task #136 comment), so there is
  no raw-data table to persist a manual upload of this shape into.
- **Inventory Summary & Usage** — has a real table (`qsr_inventory_summary`) and an auto-pull
  save function (`saveQsrInventorySummary`), but that function has **no `source` column / no
  auto-priority guard** the way on-hand/variance do — wiring it in without that protection risks
  a stale manual upload silently clobbering fresher automated data. Left as a follow-on, not
  rushed under this dispatch's "don't risk data reliability" bar.
- **Inventory History** — no real parser yet (`{raw:true}` placeholder, explicitly "reserved for
  future" in the existing code) — nothing to persist yet.

Also fixed the Data Manager overview table's own self-report (`src/views/analytics.js`), which
labeled the whole group "session only" and literally said "not persisted" for all 6 — now says
"cloud" vs "session" per file type, and the panel's own explanatory text names which 2 persist.

**Verification:** `src/__tests__/dispatch-fob-eom-save-on-upload-2026-12-13.test.js` (10 tests) —
calls the exact functions `onLoad` calls, confirms `saveOnHandManual`/`saveVarianceManual` fire
with correctly-shaped rows, confirms the other 4 types are untouched no-ops, confirms error/reject
paths report status `'error'` rather than swallowing it.

### What's NOT a bug: Monthly Targets' save/load round trip (already intact)

Investigated the "Monthly Targets Excel drop" path (`src/engine/pipeline.js`'s `'projections'`
branch → `parseMonthlyTargets()` → `saveMonthlyTargets()` → cloud-hydrated on next login via
App.js's `_stMonthlyTargets`). This is one of the most heavily-hardened paths in the repo
(dispatch #156/#164/#166, the 2026-10-02 silent-failure incident and its fix, the period-detection
fallback to sheet-title text) — **every existing test for it (27 tests across 4 files) still
passes unchanged**, and reading the code end to end found no live defect in the save/load
mechanics themselves. Do not re-diagnose this as broken from scratch next time; re-measure the
*specific* symptom reported instead.

**What WAS a real, closable gap, found while verifying:** `saveMonthlyTargets()` sends one batch
`upsert()` for every store; PostgREST rejects the WHOLE batch the instant ANY column is missing
from the live table. The 2026-10-02 incident
(`memory/finding-monthly-targets-save-silently-broken-2026-10-02.md`) was exactly this — a
migration shipped in code before the matching `ALTER TABLE` was run — and its fix added a
self-healing retry, but **only for the one column it happened to be chasing that day
(`data_source`)**. A different missing column (including the SAME `labor_pct`/
`fob_bonus_base_pct` that caused the original incident, if it ever recurred, or ANY future column
added the same way) would still silently fail the whole batch, with literally zero user-visible
trace (console.error only — the upload summary's `saveErr` only ever covered the "couldn't detect
the period" case, never a genuine Supabase rejection).

**Fix (`src/lib/supabase.js`):** generalized the retry to parse WHATEVER column name PostgREST
reports (both the native Postgres phrasing and the PostgREST schema-cache phrasing), looped
(bounded, 6 attempts) so more than one simultaneously-missing column — the REAL 2026-10-02 shape,
two columns missing at once — still self-heals, not just a hardcoded single column.

**Fix (`src/engine/pipeline.js` + `src/app/App.js`):** `mergeDS`'s `'projections'` branch now
stashes the real save promise on `ds._monthlyTargetsSavePromise` instead of pure fire-and-forget.
`App.js`'s `handleFiles` awaits it right after `mergeDS` returns and folds a genuine failure into
the exact same visible `saveErr` the Upload Summary already shows for "couldn't detect the
period" — so a future recurrence of the 2026-10-02 incident shape would be visible to the user
on the SAME upload, not discovered days later when the numbers never show up.

**Verification:** `src/__tests__/dispatch-monthly-targets-save-visibility-2026-12-13.test.js` (9
tests) — reproduces the generalized multi-column self-heal (both `labor_pct` and
`fob_bonus_base_pct` missing at once, the real 2026-10-02 shape) and confirms `mergeDS` exposes
`ds._monthlyTargetsSavePromise` resolving to the real outcome, including a genuine failure case.

---

## 2. Price Change Impact + Item Velocity — shared root cause, confirmed

**The owner's exact framing:** "not detecting price changes even at a 180-day lookback window."

Both `src/engine/price-change-impact.js` (via `priceChangeEvents()`/`detectPriceSteps()` in
`price-events.js`) and `src/engine/item-velocity.js` read `ds.pmixRows` **directly as a plain
prop** — confirmed by reading both engines and both view files: neither ever calls
`ensureLazyFill`/`ensureLazyFillWide`.

`pmixRows` is a `LAZY_FILL_SOURCE` (`src/engine/metric-source.js`) that stays **empty** until some
other panel triggers its load — and even then, `loadPmixRows()` (`src/lib/supabase.js`) defaults
to a **bounded 40-day window**; only `ensureLazyFillWide('pmixRows')` asks for the real ~400-day
breadth (`App.js`'s `wideLoaders.pmixRows`). `priceChangeEvents()`'s own detector needs 14+
OBSERVED days flat BEFORE and 14+ flat AFTER a price change to confirm it — structurally
impossible to find if the underlying array is empty, or if the real change happened further back
than whatever narrow window another panel (Signals, Pricing Engine) happened to have already
triggered this session. This explains "even at a 180-day lookback" precisely: the UI's date-range
picker was never the limiter — the underlying data array itself was.

The existing panel tests (`price-change-impact-panel.test.js`, `item-velocity-panel.test.js`)
never caught this because they pass `ds.pmixRows` pre-populated as a prop, bypassing the real
app's lazy-fill path entirely — the exact "engine right, never wired to the real consumer" trap.

**Fix:** both panels (`src/views/price-change-impact.js`, `src/views/item-velocity.js`) now
trigger `ensureLazyFillWide('pmixRows')` on mount and track `wideState`
(`idle`/`pending`/`loaded`/`error`) via the SAME pattern `pricing-engine.js` already established
for this exact problem (not a new mechanism). The report's computed `rows` is a `useMemo` keyed
on `[ds, params, wideState]`, so a Run clicked before the wide fetch resolves self-corrects once it
lands, instead of permanently showing a false "no confirmed price changes" / empty report built
from the narrow/empty array. A distinct "Loading full price/product-mix history…" message
replaces the generic empty-state text while pending.

**Verification:**
`src/__tests__/dispatch-price-change-item-velocity-pmix-breadth-2026-12-13.test.js` (4 tests) —
renders the REAL panels through the REAL `configureLazyFill` wiring (same harness
`dispatch-170-signal-lab-wide-breadth.test.js` already established for this identical
narrow-vs-wide `pmixRows` problem), with a confirmed price-change event whose "before" flat run
only exists in the WIDE data: undetected on the narrow data alone, detected once the wide fetch
resolves.

---

## 3. Leaderboards — "New store" badge on every location

**The owner's exact framing:** the "🔰 New store" label was showing next to every single
location in the GC-vs-LY comparison, not just actually-new stores.

`src/engine/vs-ly.js`'s `lyQuality()`/`firstRealTradingDate()` look for a store's real
grand-opening date in `ds.qsrActSummaryRows` (App.js's `_stQsrsoftActSummary` eager-loads only
**60 days** by default) with `ds.laborRows` as fallback — but `laborRows` is ALSO only
eager-loaded **400 days** by default (confirmed directly from `App.js`'s own comment: "laborRows
is already eagerly loaded at startup (400 days...) for every other consumer"). Reaching real
~2022+ depth requires `ensureLazyFillWide('laborRows')` — the exact tier the Records panel
("Best Day Sales," 2026-09-15) already uses for the identical need. `src/views/store-dash.js`'s
`RankingTab` (the real component behind the Leaderboards panel) never called it.

So for EVERY store, old or new, the earliest day inside that narrow ~400-day window read as "the
grand opening" itself: `monthsOld` computed to roughly the window's own width (~13 months),
always under the 24-month honeymoon threshold `lyQuality()` checks against — flagging literally
everyone. The engine itself (`lyQuality`/`firstRealTradingDate`) has no bug — its own test suite
(`vs-ly.test.js`) already states the intended principle ("an established store simply outside the
loaded ds window must never read as 'flagged'") and passes unchanged; the gap was purely that its
real caller never gave it the depth it needs to tell the difference.

**Fix:** `RankingTab` now calls `ensureLazyFillWide('laborRows')` when the GC metric is selected
(scoped — it's the only mode this comparison runs in). `gcLyQualityMap`'s existing `useMemo`
already depends on `ds.laborRows`, so it recomputes automatically once the wide fetch replaces it.

**Verification:**
`src/__tests__/dispatch-leaderboards-new-store-badge-2026-12-13.test.js` (3 tests) — renders the
REAL `RankingTab` with a real `configureLazyFill` wiring and an old, established store (laborRows
fixture: a solid recent 400-day block, same shape the real eager default produces for every
store, plus — only once the WIDE loader resolves — genuine evidence from ~10 years back):
confirms the badge wrongly shows on the narrow data alone (reproducing the exact reported bug)
and disappears once the wide fetch lands.

---

## Files touched

- `src/views/fob-eom.js` — `manualSaveRowsFor`/`maybeSaveManualFobEomUpload` (new, exported),
  `onLoad` wired to them, `cloudSync` state + UploadZone badge.
- `src/views/analytics.js` — Data Manager's EOM file-type table + explanatory text corrected.
- `src/lib/supabase.js` — `saveMonthlyTargets()`'s self-healing retry generalized.
- `src/engine/pipeline.js` — `ds._monthlyTargetsSavePromise` exposed instead of fire-and-forget.
- `src/app/App.js` — awaits that promise, folds a genuine save failure into the visible `saveErr`.
- `src/views/price-change-impact.js`, `src/views/item-velocity.js` — wide-tier `pmixRows` wait.
- `src/views/store-dash.js` — wide-tier `laborRows` wait for the GC metric.
- Tests: `dispatch-fob-eom-save-on-upload-2026-12-13.test.js`,
  `dispatch-monthly-targets-save-visibility-2026-12-13.test.js`,
  `dispatch-price-change-item-velocity-pmix-breadth-2026-12-13.test.js`,
  `dispatch-leaderboards-new-store-badge-2026-12-13.test.js`.
- `src/app/changelog/6.096.js` + regenerated `src/app/changelog-latest.js`.
