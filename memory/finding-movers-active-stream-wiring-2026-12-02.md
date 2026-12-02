# Movers strip wired to active streams + 3 bugs found along the way (2026-12-02)

## The ask

Owner, mid-session: *"Ned to wire active data stream to movers"* — the At-A-Glance "Today's
Movers" strip (`memory/finding-movers-strip-dar-paused-2026-11-30.md`'s subject) was
permanently frozen at 2026-11-17 because it read `ds.qsrActSummaryRows` (QSRSoft DAR) directly,
and that stream has been paused for compliance since 2026-11-16. The strip flagged itself as
"⏸ Movers (frozen)" instead of rewiring — that fix is what this file documents.

## Why the old "can't rewire" premise was wrong

The original fix's own comment reasoned *"none of the live auto/emailed streams carry this
per-store YoY+DT shape"* and settled for a pause flag instead. Re-measured this session and
that was false on both legs:

- **Sales vs LY**: `sales_ledger_daily` (fed by `scripts/qsrsoft-email-parse.mjs` — an EMAILED
  report, not the credential-login browser scraping the 2026-11-16 QSRSoft Operator Security
  Notice targets) carries a real same-date LY column (`all_net_sales_ly` / `sales_vs_ly_pct`),
  confirmed by reading `parseSalesLedger`/`loadSalesLedger`. It was never paused.
- **DT speed**: `lifelenz_dar` (hourly pull, also unaffected by the pause) carries
  `avg_dt_service_time`, already rolled up daily by `aggregateLifelenzDarDaily`
  (`src/engine/lifelenz-dar-daily.js`) and already wired into `metric-source.js`'s `oepe` chain
  since 2026-11-18.

## What shipped

**`src/engine/vs-ly.js`** — `autoFirstDaily` gained a third auto-first leg: `salesLedgerRows`,
after `laborRows` (manual) and `qsrActSummaryRows` (DAR), filling current-day/LY-day gaps
neither of those two cover. DAR still wins both legs on any day it has data (gap-fill only, per
the existing `curByDate[k]==null`/`lyByDate[k]==null` guard pattern). No `lyGc` equivalent exists
on Sales Ledger, so the `'gc'` kind only gains a current-value leg, never an LY leg, from this
source. This fixes the YoY blind spot for every one of this file's existing 4 documented
consumers (At-A-Glance tile, buildStore pipeline, Org Summary, Rankings) — not just Movers —
since they all already call `matchedVsLY`/`autoFirstDaily` instead of rolling their own.

**`src/views/at-a-glance.js`**'s `moversStrip` — rewritten to source through the app's own
shared helpers instead of reading `qsrActSummaryRows` directly:
- Sales vs LY ranking: `matchedVsLY(ds, loc, {s:day,e:day}, 'sales')` per store.
- Slowest DT ranking: `metricDaily(ds, loc, day, 'oepe')` per store (auto-first through
  `metric-source.js`'s existing chain: glimpse → DAR → MCP → opsService → LifeLenz-daily →
  opsRows → darManual-daily).
- "Today" for the strip = `max(qsrActSummaryRows date, salesLedgerRows date)` across in-scope
  stores — whichever is fresher drives it.
- The permanent "⏸ Movers (frozen)" presentation is gone. The caption now says which source
  actually answered ("via Sales Ledger + LifeLenz DAR" when DAR didn't cover that day, nothing
  extra when it did) and the real pull/send time (`refreshedAt` from DAR's rollup write time, or
  Sales Ledger's `updatedAt`).

Same comp guard as before (LY sales ≥$1k, |swing| ≤200%) — unchanged math, just a different
source feeding it.

## Bug #1 found along the way — `salesRecon`'s phantom `prodSales` field

While verifying `ds.salesLedgerRows`'s real field names, found `at-a-glance.js`'s `salesRecon`
(the "✓ Sales reconciled" / "⚠ Sales sources differ" indicator, live UI AND the printed report's
"Sales Reconciliation" hero card) reading `sumOf(ds.salesLedgerRows, 'prodSales')` —
**`prodSales` has never existed on that array.** `loadSalesLedger` (`src/lib/supabase.js`) and
`parseSalesLedger` (`src/parsers/index.js`) both only ever set `sales`/`allNetSales` — this
report has no separate Product Net Sales column at all, unlike DAR/FOB Contributors (both fixed
earlier this same session for the opposite direction of this same All-Net-vs-Product-Net bug
class). `sumOf`'s `r[field]||0` silently turned every Ledger row into 0, so `ledTot` was
**always** 0, `if(ledTot>0) src.Ledger=...` never fired, and since that also kept `count` from
ever reaching 2 — **the reconciliation indicator has never once rendered since it shipped.**
Fixed by reading `allNetSales` instead, with the tooltip label corrected from "Sales Ledger
(product)" to "Sales Ledger (all net sales — no product-sales column on this report)" so the
basis mismatch against DAR's product-sales total is stated honestly, not implied to match.

## Bug #2 found along the way — Smart Targets' same phantom field

`src/views/smart-targets.js`'s `METRICS` `'sales'` entry's `mem()` had the identical bug:
`sales: r.prodSales` → always `undefined` → the fast in-memory path's own gate
(`mem.length && memLocs.size>=8 && memDays.size>=20`) never passed → this metric **silently
never took the "instant" path**, always falling through to the heavy DAR-aggregate fetch. A
real but silent performance regression, not a wrong-number one (the fallback path computed
correct numbers) — fixed the same way, reading `allNetSales`.

## Bug #3 found along the way — `darManualRows`' first-row-wins

Confirming `metric-source.js`'s `oepe` chain would correctly pick up the owner's newly-uploaded
manual DAR backfill (QSRSoft DAR for 11/16–12/02, added to the monitored folder the same
session) surfaced a third, independent bug: `darManualRows` (`loadDarManual`'s raw rows, one row
per `(loc, date, HOUR)`) was wired into the `sales`/`gc`/`oepe`/`r2p`/`avgCheck` chains with **no
`aggMode`** on any of those `srcs` tuples. `_resolveLeg`'s default `'first'` mode — "first row
that has a real value wins" — is correct for a source that's already one row per `(loc,date)`,
but wrong here: whenever this source answered for a day, it silently returned just **one hour's**
`sales`/`oepe`/etc., mislabeled as the day's total/average.

Fixed with the same pattern already proven for LifeLenz: **`src/engine/dar-manual-daily.js`**'s
new `aggregateDarManualDaily(hourlyRows)` rolls the hourly rows up to one row per `(loc,date)` —
`sales`/`gc` summed (exact), `check` recomputed as `sumSales/sumGc` (exact, not a weighted
average of the hourly field), `oepe`/`oepePk`/`r2p`/`ctp` gc-weighted (best available proxy —
`parseDARData`'s manual-upload shape carries no per-station transaction count to weight by
exactly, same tradeoff `aggregateLifelenzDarDaily`'s own header comment already documents).
`App.js`'s lazy-fill loader for this source now runs `loadDarManual().then(aggregateDarManualDaily)`,
and the source itself was **renamed `darManualRows` → `darManualDailyRows`** everywhere it's
referenced (`metric-source.js`'s `MANUAL_FED_SOURCES`/`LAZY_FILL_SOURCES`/5 `srcs` tuples,
`App.js`'s loader map) — deliberate, not cosmetic, so nothing re-adds a raw-hourly entry to one
of these chains without the daily rollup in front of it again. Nothing outside metric-source.js
read `ds.darManualRows` directly, so the rename was a safe, single-pass change.

## Testing

- `src/__tests__/vs-ly.test.js` — 3 new tests for the `salesLedgerRows` leg (fills gaps, DAR
  still wins when both have data, no `gc` LY leg from this source).
- `src/__tests__/finding-movers-strip-dar-paused-2026-11-30.test.js` — fully rewritten (the
  "frozen" behavior it tested no longer exists); now proves no permanent freeze and that a
  fresher Sales Ledger day is picked up.
- `src/__tests__/dispatch-movers-strip-refreshed-at-2026-11-01.test.js` — updated fixtures for
  the new sourcing; added a Sales-Ledger-sourced `updatedAt` case.
- `src/__tests__/finding-sales-ledger-prodsales-phantom-field-2026-12-02.md` test — 3 tests for
  the `salesRecon` fix (reconciled, differs, insufficient-sources-shows-nothing).
- `src/__tests__/finding-smart-targets-sales-mem-prodsales-2026-12-02.test.js` — 2 tests proving
  `METRICS.sales.mem()` now resolves real numbers.
- `src/__tests__/finding-dar-manual-daily-aggregation-2026-12-02.test.js` — 7 tests for
  `aggregateDarManualDaily` (sums, weighted averages, exact avg-check recompute, multi-store/
  multi-day separation, zero-gc guard, degrade-safely).
- `src/__tests__/metric-source-lazy-fill.test.js` / `dispatch-182-avgcheck-derive-priority.test.js`
  — updated for the `darManualRows` → `darManualDailyRows` rename.
- Full suite + build verified green before shipping (see commit body for exact counts).

## Also shipped the same pass (separate, smaller ask)

Owner also asked to add the Product Net Sales daily total to Signals → Live Ops' collapsed
per-store row (screenshot showed Sales Pace/OEPE/R2P/KVS/etc. but no raw dollar total).
`aggregateByStore` (`src/views/signals.js`) already computed this sum internally for `salesPct`
— exposed as `salesTotal` on the returned store object, rendered as the first `MetricCell` in
`StoreRow`'s strip, and added to the panel's CSV/print export columns. See
`src/__tests__/dispatch-liveops-product-sales-total-2026-12-02.test.js`.
