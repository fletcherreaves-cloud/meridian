---
name: finding-forecast-exceptions-2026-12-05
description: Forecasting Command Center Phase 2 ("the exception rail") -- what "exception" means in the shipped implementation, what it reuses from Phase 1, and why. A new panel (Forecast Exceptions) and a thin engine union layer (src/engine/forecast-exceptions.js) over the already-shipped owner-sales-forecast.js/owner-labor-tpph-forecast.js, with NO new forecasting math.
metadata:
  node_type: memory
  type: finding
scope: tenant
sensitivity: open
---

# Forecasting Command Center Phase 2 — the exception rail (2026-12-05)

## What was asked

`memory/plan-forecasting-command-center-2026-11-04.md` §6 named Phase 2 as "the exception rail,
as its own small panel, reading Phase 1's flags — ships value before the full landing page
exists." Phase 1 (both halves — the sales comp model and the Labor%/TPPH blend) was confirmed
already shipped (v5.614/v5.621) before any new code was written here, per this repo's own
"check whether a helper exists before writing one" standing rule.

## What "exception" means here (no new definition invented)

The plan doc's §4.1 is explicit: "Every store whose current-period swing crosses the owner's
own review threshold (lifted directly from his workbook's dial, not invented) — comp%, labor%,
and TPPH trend breaks in one unified list." This implementation is exactly that, nothing more:

1. **Sales comp%** — a store is an exception when `owner-sales-forecast.js`'s own `reviewFlag`
   is true (`|raw 2wk-vs-prior-4wk momentum| > 0.05`, his own fitted dial from the workbook's
   `Assumptions` tab, computed fresh for the current calendar month/asOf). This is the model's
   own REVIEW column, not a new threshold.
2. **Labor %** and **3. TPPH** — his workbook's Labor/TPPH blend has no separate REVIEW flag of
   its own (confirmed directly in `memory/finding-owner-sales-forecast-model-2026-11-04.md` §2:
   "a separate trend-arrow threshold... purely a display aid"). So for these two metrics, the
   exception signal IS that trend-arrow threshold — `trend === 'up' || trend === 'down'`
   (i.e., not `'flat'`) from `owner-labor-tpph-forecast.js`'s own `slopeOf`/`trendOf`, which
   already gates on his own dials (`LABOR_TREND_THRESHOLD = 0.001`, `TPPH_TREND_THRESHOLD =
   0.05`). This is the one place this dispatch had to make a judgment call, flagged here
   explicitly: his workbook doesn't produce a binary review flag for Labor/TPPH the way it does
   for sales, so "the trend arrow fired" is the closest existing signal, and the plan doc itself
   anticipates exactly this ("labor%, and TPPH trend breaks in one unified list").

No new thresholds, dials, or forecasting computations were added anywhere in this implementation.

## What it reuses (the actual code)

- `src/engine/owner-sales-forecast.js` — `computeOwnerSalesForecast` (unchanged, called as-is).
- `src/engine/owner-labor-tpph-forecast.js` — `computeLaborTpphForecast` (unchanged, called
  as-is).
- **New**: `src/engine/forecast-exceptions.js` — `computeForecastExceptions(ds, locs, asOf)`.
  Pure union/selection/sort layer only: calls both engines above for the given store set, filters
  down to the rows that are already flagged, and returns one unified, sorted list. Severity is
  `|swing| / that metric's own threshold` — a "how many multiples past its own dial" ratio, which
  is the only honest way to rank sales (comp-points), labor% (points), and TPPH (raw units) in
  one shared order without inventing a cross-metric conversion.
- **New**: `src/views/forecast-exceptions.js` — `ForecastExceptionsPanel`. Renders the unified
  list: metric icon, store, current model value, swing + direction, and a plain-language reason
  line (CLAUDE.md's "say the number AND the decision" UI rule) per row. `LocationSelector`
  (`variant:'dropdown'`) scopes which stores are scanned. A header button deep-links into the
  Planning hub's Monthly tab (`onOpenMonthly`, same shape as `ProjectionWorkflow`'s existing
  `onOpenYearly`) — this panel never writes a target itself; the actual override UI is the
  Monthly Targets editor's existing task #80 suggestion badge + click-to-edit cell. "One-click
  path to override" (plan doc §4.1) is satisfied by that deep link, not by duplicating the editor.

## Panel registration

`forecast-exceptions` — `panel-registry.js`: `kind:'test-kitchen'` (new/unproven, per the
standing promotion rule), `section:'forecasting'` set from day one (its real eventual home,
alongside `model-assign`/`fcst-accuracy`/`proj`/etc. — this panel IS the plan doc's eventual
"exception rail" zone of the future unified landing page), `route:true` from day one (a
standalone, linkable list — same shape as `composite-indices`/`visit-readiness`, not an
overlay), `perm:'analytics.forecasting'` (matching its section siblings). `RoutePanelShell`
internally, `LocationSelector` for scope — panel-contract compliant from day one.

## What this is NOT

Not the full Phase 3 landing page (§4's three zones) — that's still a separate, larger build.
Not a new forecasting model, threshold, or data source — every number this panel shows already
existed inside Phase 1's engines; this dispatch only decides which of those numbers are worth a
human's attention and presents them as one list. Not a replacement for the Monthly Targets
editor's own suggestion badges (task #80) — this panel is a triage view that points at them.
