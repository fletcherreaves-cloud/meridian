# FOB & Food Cost tile — false 580%+ figures from a null `prod_sales_amt` (2026-12-10)

## What the owner saw

Live screenshot: At-A-Glance's "FOB & Food Cost" tile showed FOB % MTD 580.85%, Base Food %
MTD 3353.83%, and every FOB component inflated ~80-150x versus its own target (e.g. Condiment
270.28% vs. a 2.10% target). The tile's own freshness tag read "11/17–11/30 ⚠", which turned out
to be the real clue, not noise.

## Root cause — measured live against production `qsr_fob`, not guessed

Pulled the real table via the service-role REST API (three-way calibration: a real column name
returned rows, `dt` — a deliberately wrong column — returned `42703`, confirming a real schema
read, not a silently-empty query):

- All 27 real stores' `qsr_fob` row for `date = 2026-11-30` (and `2026-11-29`) has
  `prod_sales_amt: null`. The dollar-cost fields on those same rows (`comp_waste_amt`,
  `condiments_amt`, `stat_variance_amt`, etc.) are real and growing normally month-over-month —
  only the sales field broke.
- `src/views/at-a-glance.js`'s `fobByMonth` picks "the latest-dated row per (loc, month)" with no
  regard for whether that row has a usable sales figure. Every store's November "latest" row was
  therefore the null-sales 11/30 snapshot.
- `fobAgg()` then sums raw $ costs across ALL stores' latest rows (`S('rawWasteAmt')` etc, via
  `r[f]||0`) and separately sums `prod_sales_amt` the same way. With prod_sales_amt null for 27
  of 28 rows, the sales denominator collapsed to just the one store whose feed hadn't broken,
  while the cost numerator kept summing all 28 stores' real cumulative dollars — a
  numerator/denominator mismatch, not a genuine >100% food cost.
- Reproduced exactly against the live data (Node repro against the real pulled rows): the buggy
  code computes `fobPct: 5.808...` (→ rendered "580.85%"), matching the screenshot digit-for-digit.

## Fix shipped

`fobByMonth` now skips any row with `prodSalesAmt == null` when selecting a store's "latest" row
for the month, falling back to that store's own most recent snapshot that DOES carry a real sales
figure (verified: falls back to 2026-11-17 for the affected stores). This keeps each store's cost
dollars and sales dollars from the same consistent date — a lower, more conservative but always
internally-consistent MTD figure, never a nonsense ratio.

Re-run against the real live Oct/Nov qsr_fob dataset after the fix: FOB % 3.82% MTD vs 4.26% Oct
(prior month), Base Food % 22.63% vs 22.73% Oct, P&L Food Cost % 27.09% vs 27.50% Oct — all
consistent with the historical range this exact code's own comment cites ("store 5985: base food
22.7%, P&L food 27.3%").

## What was checked and is NOT affected

- `src/engine/eom-inventory.js`'s `fobSnapshotByStore` (feeds EOM Dashboard / per-store FOB) and
  `src/views/analytics.js`'s `computeFOBMetrics` (feeds Food Cost → FOB Analysis) both compute
  each store's ratio from that SAME row's own sales field, then null out together when sales is
  missing — no cross-store contamination possible by construction. Confirmed by reading both
  before ruling them out, not assumed safe because "it's probably fine."
- `src/engine/signal-registry.js`'s `extractMetricValues('monthly', ...)` path has the same
  "latest row per month" convention but operates per-store for Signals/Scanner correlation, not a
  district sum — a null-sales month reads as a missing data point for that one store/metric, not
  an inflated district figure. Lower-risk; not touched in this fix.

## What is NOT fixed here — a real, separate, open issue

Why `prod_sales_amt` itself went null for 27 of 28 stores starting ~2026-11-29 is a data-pipeline
question, not an app-math question. Worth a follow-up investigation into the qsr_fob pull script
to see whether QSRSoft's FOB report format changed, or whether this is downstream of the QSRSoft
Operator Security Notice compliance pause CLAUDE.md documents (the `fob` credential-login pull is
one of the ones `scripts/lib/scheduled-pull-registry.mjs` shows `paused:true` for) — not
established either way here. Until the upstream sales field is populated again, this tile's FOB
figures will keep lagging the true calendar month (frozen at whatever date sales last came
through), which is the correct, honest behavior given the fix, not a new bug.

## Verification

- `npx vitest run` on the 6 touched/related FOB test files: 31/31 passing, including a new
  `src/__tests__/at-a-glance-fob-null-sales-2026-12-10.test.js` that renders the real
  `AtAGlance` component against a fixture reproducing the exact live scenario (most stores'
  newest snapshot null, one store's real) and asserts no FOB-tile percentage can render above
  100%, plus an exact hand-computed expected value for the per-store-fallback figure.
- `npm run build`: clean, eager payload 790.64 KB / 850 KB (unchanged — no new imports).
