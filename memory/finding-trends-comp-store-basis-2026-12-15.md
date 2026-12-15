# Performance Trends: comparable-store comp headline (2026-12-15)

Owner approved (Pass decision `dec-trends-comp-store-basis-2026-12-15`, "Yes, agreed"): the Email Summary's
Sales and GC comps headline COMPARABLE stores only; the all-stores comp is kept as a labeled second line so
it still ties to the Operations Report. Shipped as v6.155. Labor % and FOB % deliberately unchanged.

## Why the old number was off
`periodRealComp` (src/engine/trend-report.js) is a genuine calendar YoY: this period's total vs the same
date range a year earlier, summed independently. That counts store-days with NO last-year base: new Lindsay
44689 (open 2026-11-16), Ponce de Leon 43701 (open 2026-03-13), plus old Lindsay 18213 (closed 2026-11-10),
whose last-year dollars have no current twin.

## Definition chosen
A store-day counts toward the comp only when BOTH the current day AND the same calendar date one year earlier
carry real data (> 0) for that field, in the one row stream passed in. Both legs are summed over exactly those
store-days. Sales and GC are evaluated on their own field. Implemented as `periodComparableComp`.

- Same RULE as `matchedVsLY` (src/engine/vs-ly.js): "a day counts on both sides only when real data this year
  AND a comparable last-year value". Not a call to `matchedVsLY` itself: that pairs each day with the 364-day
  matched-weekday value from `ds`'s ly_* shadow fields (the exact bug the 2026-09-14 owner-caught fix removed
  from this table) and reads `ds`'s ~60-day window, not the full-year row stream the Email Summary fetches.
  If one shared definition is wanted, a follow-up could extract a pairing-neutral "both sides > 0" helper
  into vs-ly.js (not touched here by instruction).
- Rejected: "store open >= 13 months". `settings.storeOpenDates` is `{}` by default in constants.js, so it
  would silently do nothing until filled in, and it cannot see a closed store.
- Closed stores: their in-window days still count (the engine never consults storeLifecycle or an active-roster
  filter; only the caller's `locs` list decides scope). After closure the current day is 0, so those days drop
  out of the comp instead of dragging it with LY dollars that have no twin.

## What the view shows
Headline `+0.20%` (signed), second line `All stores (incl. N without last-year[, M with no sales this year]): +x.xx%`.
N = stores with current sales but zero comparable days; M = stores with last-year sales but none this year
(closed). Column headers read "Sales comp" / "GC comp" with a plain-words note. CSV gains all-stores columns;
print shows the second line.

## Measured (fixture = owner's Operations Report workbooks, Sales tab)
| Window | Sales comparable | Sales all-stores | GC comparable | GC all-stores |
|---|---|---|---|---|
| Nov 2026 | +0.20% | +2.42% | -3.26% | -1.30% |
| Dec 1-14 | +1.41% | +4.22% | -2.86% | -0.23% |

The engine reproduces these exactly on the fixture. Caveat: the workbooks carry QSRSoft's own LY column, so the
fixture places each LY value on the same calendar date one year back; live 2025 rows may land slightly off.
December: ~$216K of current sales has no LY base. No live DB reads were made.

Tests: `src/__tests__/dispatch-trends-comp-store-basis-2026-12-15.test.js`, fixture
`src/__tests__/fixtures/trends-comp-opsreport-nov-dec-2026.json`.
