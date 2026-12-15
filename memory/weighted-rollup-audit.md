---
name: weighted-rollup-audit
description: Full sweep for average-of-averages violations across Meridian (2026-08-06) — what was fixed, what was already correct, and what was deliberately left alone because no weighting basis exists in the source. Read before "fixing" any remaining plain mean listed here.
metadata:
  type: project
---

# Average-of-averages audit (2026-08-06)

Triggered by v4.842, which found six of these in `views/scheduling.js` while auditing a
different thing. This is the follow-up sweep across the rest of the app.

Standing rule (CLAUDE.md): *correct math, never average averages, dollar-weight
aggregates.*

The shape of the bug: a ratio metric (labor %, TPPH, average check, OEPE) is computed
per day or per store, then rolled up as a plain mean of those ratios.

```
a $2,000 day at 30% labor + a $20,000 day at 19% labor
  mean of percentages ......... 24.5%
  Σ(labor$) / Σ(sales) ........ 20.0%
```

## Shared primitives — `src/engine/weighted.js`

Added so this stops being re-implemented per panel. All fall back to the plain mean when
the weighting basis is absent, so a forward-looking window shows its own figure rather
than 0.

| Function | Use for |
|---|---|
| `weightedMean(rows, valueFn, weightFn)` | ratio + its denominator on the row — labor % weighted by sales |
| `ratioOfSums(rows, numFn, denFn, fallbackFn)` | both components present — avg check = Σsales/Σguests |
| `ratioOfSumsDerived(rows, numFn, ratioFn)` | denominator not stored; recover it as `num/ratio` |
| `plainMean(rows, fn)` | when a plain mean is genuinely correct |

**Why `ratioOfSumsDerived` exists:** LifeLenz's TPMH and TPPH divide by a specific hours
basis that we don't own. Recovering hours from each row's own ratio reproduces exactly
that basis, so a rollup stays consistent with the per-row values displayed beside it.
Summing whichever hours column looks right can make a total silently disagree with its
own table.

---

## ✅ Fixed

| Where | Metric | Now |
|---|---|---|
| `views/scheduling.js` ×6 (v4.842, PR #84) | Avg Labor %, Avg TPMH | sales-weighted / Σtcs÷Σhours |
| `views/analytics.js` store rankings | Avg Labor % | `weightedMean(rows, laborPct, sales)` |
| `views/analytics.js` store rankings | Avg Check | `ratioOfSums(rows, sales, gc)` |
| `views/analytics.js` store rankings | Avg TPPH | `ratioOfSumsDerived(rows, gc, tpph)` |
| `features/projections.js` ops snapshot | Avg TPPH | `weightedMean(recentCtrl, tpph, actHrs)` — ⚠️ **superseded, see "[sweep:data-sourcing] 2026-12-15" below: `recentCtrl` was `ds.ctrlRows` (manual-only, empty since the pause), so this correctly-weighted formula was being fed nothing. Now `metricRate(ds, locs, opsRange, 'tpph')` — auto-first AND Σ/Σ in one call.** |

Store rankings matter disproportionately — the owner flagged that table in Notes 54
("Rankings > Need to rework and make more impactful > Also fix any broken data links").

---

## ✅ Already correct — do not "fix"

- **`engine/schedule-summary.js`** — sales-weights labor % (`laborPctW/laborSalesW`) and
  computes TPMH as ΣGC/Σhours. This is what `views/scheduling.js` was disagreeing with;
  the engine was right and the view was wrong.
- **`views/analytics.js` district channel mix (~line 9381)** — uses `s/tot` (sales-weighted)
  as the primary path and only falls back to a per-store mean when sales are unavailable.
  Same pattern the new helpers use.
- **`engine/why.js:247,255`** — MAPE *is* defined as the mean of absolute percentage
  errors. Averaging it is the metric, not a bug. Weighting it would produce something
  else entirely.

---

## ⚠️ Left as plain means — no weighting basis exists in the source

Not oversights. Fixing these requires new data, not new math.

**OEPE's `opsRows`-only framing below is STALE for any call site that has since been migrated
through `metric-source.js`'s `metricRate`** — see "[sweep:data-sourcing] 2026-12-15" below.
`metric-source.js`'s `oepe` entry now has a real `derive: {inputs:['oepeNumSec','dtTransCnt'],
kind:'ratio'}` leg sourced from the DAR's raw DT components, exactly the fix this section's own
"How to close it" note proposed — `metricRate('oepe')` uses it when it resolves, falling back to
`metricAvg` only when it can't. This section's original framing (no denominator anywhere) is
only still true for a site that reads `ds.opsRows` directly rather than going through
`metric-source.js` at all:
- `views/analytics.js` store rankings `avgOepe` — not re-checked by this sweep; re-verify before
  trusting either way.
- `features/projections.js` `avgOEPE` — ✅ **fixed 2026-12-15, now `metricRate`.**
- `views/store-analytics.js:435` — not re-checked by this sweep.
- `views/labor-tools.js:129` — not re-checked by this sweep.

**`features/projections.js` `avgLaborPct`** — ✅ **fixed 2026-12-15**, but NOT by adding a
sales-weighting basis — `laborPct` is deliberately not `kind:'ratio'` in `METRIC_SOURCES` (no
declared `laborDollar`/`sales` pair resolves cleanly enough district-wide to be trusted as a
Σ/Σ leg yet), so it is still a flat mean-of-daily `metricAvg` — correctly, per rule 3 above. What
changed is the SOURCE: it read `ds.ctrlRows` directly (manual-only, empty since the pause); now
`metricAvg(ds, locs, opsRange, 'laborPct')` goes through the auto-first chain
(glimpseRows → lifelenzDarDailyRows → ctrlRows → laborRows), so it resolves real data again. The
sales-weighting gap described in this bullet originally is still open if someone wants to close
it — that would mean adding a real ratio leg to `METRIC_SOURCES`'s `laborPct` entry, not just
fixing which table it reads.

---

## ✅ Resolved by owner (2026-08-06)

Raised as judgment calls; the owner ruled on all four.

**MAPE across stores** (`views/store-analytics.js:2000`) — *"leave, you are right on this
one."* Averaging MAPE across stores is a legitimate "average store's accuracy" statistic.
Unchanged.

**EOM completion percentages** — owner: *"# of items counted divided by total number of
items by class … total items counted across all classes being averaged divided by total
items in those classes."* Both sites are now item-weighted (v4.844):
- `engine/eom-district-summary.js` `avgCountPct`
- `views/eom-dashboard.js` `summary.avg`

> **Basis note.** Each store contributes on the SAME basis its own displayed percentage
> uses — early classes (Food + Condiment + Paper, today's target) when it has any, else
> all classes — because `countPct` is `earlyPctCounted ?? pctCounted`. Widening the
> district figure to all four classes while the per-store column stays on the early basis
> would make the two incomparable. Non-Product isn't due until the following day, so
> folding it in would also drag completion down for a reason that isn't a real shortfall.
> If the owner wants an all-class district number, it should be a *separate* figure, not a
> redefinition of this one.

**`varPct`** (`views/analytics.js:4592,4600`) — ⚠️ **this audit originally mislabeled it as
inventory variance.** It is not. Both sites average sales-vs-forecast variance % purely to
pick a calendar cell's **background and text colour**. It is display-only heat-map shading,
never a reported figure, so the owner's item-count logic doesn't apply. A separate sweep
confirmed there is **no** inventory-variance average-of-averages anywhere in the codebase —
so the metric the owner had in mind has no offending site. Left unchanged; sales-weighting
the shading is possible but would only shift colour thresholds.

---

## [sweep:data-sourcing] 2026-12-15 — 4 sites, read through to the real source, not just re-weighted

This sweep's bug shape is a layer below the one this whole file otherwise documents: these 4
call sites already had (or were given) the *right formula* (Σ/Σ via `metricRate`, or a correctly
sales-weighted `metricAvg`) but were pointed at the *wrong table* — a manual-upload table that's
been empty district-wide since the DAR/cash-sheet compliance pause, so the correct math was
being fed nothing. Full detail + test coverage: `memory/data-sourcing-standard.md`'s own
"[sweep:data-sourcing] 2026-12-15" section. Summary: `features/projections.js`'s
`PreForecastBrief` (sales trend + OEPE/TPPH/Labor%), Above-Store One-Pager's drilldown rows
(TPPH/OEPE/R2P, plus Controls/Voice reading the narrower `ds` instead of the widened
`effectiveDs`), `engine/fob-reference.js`'s `'tpphTarget'`, and
`views/performance-calculator.js`'s OEPE/TPPH/Avg Check baseline seeds.

## Follow-up

- ✅ #84 and #85 both merged 2026-08-06. `views/scheduling.js` still carries local
  `wAvgLaborPct` / `wAvgTPMH` that duplicate `engine/weighted.js`; collapse them into the
  shared primitives (behaviourally identical — they were written first, on a separate
  branch).
- OEPE-from-DAR (the "How to close it" note above) is now built and live in
  `metric-source.js`'s `oepe` derive — `views/analytics.js` store rankings, `store-analytics.js`,
  and `labor-tools.js`'s own OEPE call sites were NOT re-checked by the 2026-12-15 sweep (it only
  touched `features/projections.js`'s `avgOEPE`); re-verify each against the live code before
  assuming they're still plain means.
