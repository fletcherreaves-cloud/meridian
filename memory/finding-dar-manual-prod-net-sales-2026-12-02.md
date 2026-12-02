# parseDARData read "All Net Sales" instead of "Prod Net Sales" (2026-12-02)

## What happened

Owner uploaded two real "Daily Activity Report" exports (the "all stores in one table" shape —
one sheet per Service/Sales/Labor breakdown, every store's hours stacked in a single table) and
asked whether `parseDARData` (the `dar-manual` HANDLER feeding `qsr_dar_manual`) could extract
them correctly.

Structurally yes — sheet names and column headers (`Loc`, `End Time`, `OEPE`, `OEPE W/O
Parked`, `R2P`, `Avg CTP`, `STW GC`) matched the parser's expectations exactly, and the
all-stores-in-one-table shape needed no special handling (the parser already loops every row,
never scoped to one store).

But checking the Sales sheet's exact columns surfaced a real bug: `parseDARData` read `sales`
from **"All Net Sales"** and `check` from **"All Net Avg Check"** — even though the real file
carries genuine `"Prod Net Sales"`/`"Prod Avg Check"` columns right next to them. This is the
same All-Net-vs-Product-Net mix-up already measured ~1.4% wrong in the FOB Contributors handler
the night before (`memory` entries around v5.876) — "sales" in this app's own established
convention means Product Net Sales, not All Net Sales (which includes non-product charges).

## Measured impact

Summed both columns across one full day's real file (2026-12-01, all 28 stores):

- Total "All Net Sales": $736,311.34
- Total "Prod Net Sales": $711,367.82
- Difference: $24,943.52 — **3.5% overstatement district-wide**, larger than the single-store
  1.4% measured the night before.
- 463 of the file's rows had a genuine difference between the two columns (not uniform — some
  hours/stores had All Net == Prod Net, others diverged meaningfully).

## Fix

`parseDARData` (`src/parsers/index.js`) now does `fc(h1,'Prod Net Sales','All Net Sales')` for
`sales` and `fc(h1,'Prod Avg Check','All Net Avg Check')` for `check` — prefers the Prod-Net
columns, falls back to the All-Net ones only if a narrower/older DAR export shape lacks the
Prod-prefixed columns entirely (never silently zeros out `sales` on an export this parser used
to handle fine). `gc` (STW GC) is untouched — guest count has no All-Net/Prod-Net distinction.

This feeds `qsr_dar_manual.sales`/`check_avg`, which per that table's own schema.sql comment is
registered as a last-resort fallback source in `metric-source.js`'s `oepe`/`r2p`/`sales`/`gc`/
`avgCheck` derive chains — never overriding the real auto-pulled `qsr_daily_activity`, only
filling a day/hour that table has nothing for. Any gap this manual upload fills would otherwise
have silently carried the wrong sales basis.

## Testing

Added a test to `src/__tests__/dispatch-dar-pmix-manual-upload-2026-12-01.test.js` with both
column families present in one fixture, asserting the Prod-Net figures win. The pre-existing
test (All-Net-only fixture, exercising the fallback path) still passes unchanged. Verified
directly against both real uploaded files (2026-12-01, 2026-12-02) — the fix extracts the real
Prod Net Sales value at every spot-checked (loc, hour).

## Not the Live Ops anomaly

The owner separately flagged something looking wrong on the Signals "Live Ops" tab (store
Lindsay, future-looking hourly data). That panel's banner says it's sourced from **LifeLenz
DAR** (`src/engine/lifelenz-dar-daily.js`), a completely different pipeline from this manual
Excel-upload path (`qsr_dar_manual`) — unrelated to this fix, still open, not investigated this
pass.
