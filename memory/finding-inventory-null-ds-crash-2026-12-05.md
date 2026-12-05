---
name: finding-inventory-null-ds-crash-2026-12-05
description: Fixed a real crash-then-recover on a cold ?panel=inventory deep link, found by Sable's visual-regression harness -- InventoryIntelligence read ds.qsrActSummaryRows/ds.inventoryRows directly with no null guard, matching a race already guarded against elsewhere in the codebase.
metadata:
  type: finding
---

# Inventory panel null-`ds` crash (2026-12-05)

## What Sable found

Sable's visual-regression harness avoided `?panel=inventory` for its data-heavy-table screenshot
slot (using Above-Store One-Pager instead) because a direct cold deep link to it threw once on
mount: `TypeError: Cannot read properties of null (reading 'qsrActSummaryRows')`. React's error
boundary caught it and the panel recovered a moment later once `ds` hydrated, so nobody was stuck
-- but it was a real crash on first load, not cosmetic.

## Root cause

`InventoryIntelligence` (`src/views/inventory.js`) had three direct `ds.` reads with no guard for
the window, early in App.js's lifecycle, where `ds` is still `null`:

- `avgDailyTxnsByLocMonth(ds.qsrActSummaryRows)` (and its `useMemo` dep array)
- `(ds.inventoryRows||[])` inside the `effRows` `useMemo`
- the same `ds.inventoryRows` again in that `useMemo`'s dep array

`avgDailyTxnsByLocMonth` itself already tolerates `rows` being undefined/null
(`for(const r of (rows||[]))`) -- the crash was purely the `ds.` property access on a null `ds`,
before the function body even ran.

## The fix

Guarded all three reads with optional chaining (`ds?.qsrActSummaryRows`, `ds?.inventoryRows`),
matching the existing convention `store-cockpit.js`, `signals.js`, and `store-analytics.js`
already use for the identical race (`if (!ds) return ...` / `ds?.field` inline). No other
behavior change -- with `ds` null, `cloudRows` stays `null` too (its own `useState(null)`), so the
panel now renders the existing "Loading…" empty state instead of throwing, which was already the
intended behavior for the `cloudRows===null` branch (`!locs.length` early return).

## Verification

New test `src/__tests__/dispatch-inventory-null-ds-crash-2026-12-05.test.js` mounts the real
exported `InventoryIntelligence` with `ds:null`, per the standing "would this verification still
pass if the change were reverted?" rule. Confirmed directly, not assumed: stashed the fix and
re-ran the test -- it failed against the pre-fix code (the exact crash reproduced) and passed once
the fix was restored. Targeted + broader inventory test files and `npm run build` all clean.

## Not fixed in this pass

Sable's other finding from the same harness -- a genuine partial-data-load race in Curated Home's
default district-altitude render, where repeated fresh loads of the identical URL show different
flag/row counts -- is a separate, larger investigation (which loader is racing, and whether the
fix is a load-order change or a "wait until settled" gate) and was not touched here. See
`memory/finding-visual-regression-2026-12-05.md` for that finding.
