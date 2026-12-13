# Daily Activity Feed (Live Ops) — honest "plan unavailable" state (2026-12-13, Batch 4 / Wren)

## Mandate

Owner's note (Panel Readiness triage, Batch 4): find an alternate way to populate the columns
that went blank when the QSRSoft DAR pull was paused, or hide those specific columns while
paused instead of showing them empty. Directly ties to
`memory/finding-dar-pause-ripple-audit-2026-12-12.md` finding #3, which already root-caused
this and explicitly left the fix undecided (a Tier C sourcing-authority question at the time).

## Re-used context (not re-derived)

Finding #3's root cause, confirmed still accurate: `src/engine/tracking-to-plan.js`'s
`intradayPace()` reads QSRSoft's own `proj_sales_dollars`/`proj_total_transactions`. Since the
2026-11-17 DAR compliance pause, `darRows` is populated through `withDarAutoFallback`'s tier
2/3 (LifeLenz DAR / manual `dar_rows`) — confirmed by reading both converters
(`lifelenzDarToDailyActivityShape`/`darRowsToDailyActivityShape` in `src/lib/supabase.js`):
neither sets a plan/projection field (both say so explicitly in their own comments — "does NOT
fabricate" a field the fallback report never had). `intradayPace()`'s own guard
(`fullProj<=0 && fullProjGC<=0 → return null`) then fires, and the whole "Pace vs Plan /
Projected EOD / Full-Day Plan" card block in `src/views/signals.js`'s `LiveOpsTab`
(`src/views/live-ops.js` wraps it as the "Daily Activity Feed" panel) simply wasn't rendered —
no error, no placeholder, no explanation.

## Decision made here

Per this dispatch's explicit instruction, chose **"hide/explain" over "fabricate a substitute
plan number."** Deriving a stand-in intraday plan baseline (e.g. from Meridian's own forecast
model) is a real methodology call — a different number with a different meaning than QSRSoft's
own plan, risking being mistaken for it — and was flagged, not attempted, consistent with the
original finding's own caution and this batch's other two fixes (Promo ROI, Product Mix) both
choosing an honest explicit state over a guessed number. Actual sales figures are unaffected
(real on both the QSRSoft-DAR and LifeLenz-fallback paths) — only the PLAN comparison is
missing, and that is now stated explicitly rather than silently absent.

## What changed

- `src/views/signals.js`'s `LiveOpsTab`: when `planPace` is null AND every row in the loaded
  set is fallback-sourced (`r._src === 'lifelenz' || r._src === 'manual'` — a tag only the
  fallback converters set; a real QSRSoft row never carries it, so this can't misfire on a
  genuinely different null-cause), render an explicit banner — "Pace vs Plan unavailable —
  QSRSoft's own hourly sales/guest-count PLAN isn't carried by the LifeLenz/manual fallback...
  actual sales above are real, there is just no plan baseline to pace them against right now" —
  in place of the silently-missing card block.
- The per-store aggregation gained `allFallback` (same `_src` check, scoped to that store's own
  slots). The per-store "Sales Pace %" `MetricCell` now shows **"paused"** with an explanatory
  tooltip instead of a bare "—" when that store's hours are all fallback-sourced (no
  `mean_sales` baseline exists on the LifeLenz/manual shapes to pace against) — distinguishing
  "paused, known reason" from an unexplained dash.
- Deliberately self-contained off the rows' own `_src` tag rather than threading a new `ds`/
  `streamByKey('dar')` prop through `live-ops.js` → `App.js` — `LiveOpsTab` never receives `ds`
  today, and the `_src` tag is already the authoritative "did this row come from the real pull
  or a fallback" signal (set only by the two fallback converters).
- Tests: `src/__tests__/dispatch-liveops-plan-unavailable-banner-2026-12-13.test.js` — asserts
  the banner shows (not silence) when all rows are fallback-sourced, asserts the per-store
  "paused" label, and asserts the REAL Pace vs Plan cards still render normally (no banner) when
  real QSRSoft projection fields are present — so a future revert of the `_src` check, or of the
  real-data path, is caught either way.

## What was NOT done / flagged

- No substitute intraday plan number was derived or fabricated.
- The broader DAR-pause ripple audit's other findings (Swing Alarm frozen, GC-vs-LY missing,
  One-Pager opportunity-$ null, At-A-Glance current-week cloud-actuals supplement inert) are
  untouched — out of this dispatch's scope (Batch 4 covers Daily Activity Feed specifically);
  they remain open per that audit's own recommendations.

## Files touched

- `src/views/signals.js`
- `src/__tests__/dispatch-liveops-plan-unavailable-banner-2026-12-13.test.js`
