---
name: finding-cash-sheet-os-pct-never-derived-2026-12-15
description: cash_sheet_daily's cash_os_pct sat at a literal 0 on every row ever written because the real Cash Sheet Extract report has no percentage column for Cash Over/Short at all — parsePct(undefined) silently returned 0 instead of null. Fixed by deriving the % from the dollar figure; buildBrief's CRITICAL cash-integrity flag now also requires 5+ real covered days before it can fire. The T-Red half of the original dispatch claim was re-measured and found false.
metadata:
  type: finding
---

# Cash O/S % never derived in cash_sheet_daily (2026-12-15)

## What was found, and re-measured

An automated production check flagged `cash_sheet_daily.cash_os_pct = 0` on literally every row
while `cash_os` (the dollar figure) was non-zero on most rows. Re-measured independently before
fixing (CLAUDE.md's "measure it, don't reason about it" rule):

```sql
select min(date), max(date), count(*) n,
       count(*) filter (where cash_os_pct = 0) pct_zero,
       count(*) filter (where cash_os <> 0) os_nonzero
from cash_sheet_daily;
```

→ `2026-06-28`–`2026-12-13`, `n=4563`, `pct_zero=4563` (literally all of them), `os_nonzero=4487`.

Store 5985, 2026-12-13 specifically: `cash_os = -4030.37`, `cash_os_pct = 0`, `all_net_sales =
21085.35`. A genuine ~19% cash short reporting as 0%.

## Root cause

Downloaded the real source CSV directly from Storage
(`qsr-reports/2026-12-14/cash_sheet_extract_daily_2026-12-13.csv`, via the service-role key) to
see the actual header QSRSoft sends, rather than trust the parser's own candidate list:

```
...,"Delivery Total Qty","Foreign Deposits","Foreign Currency A","Cash Over/Short",
"Prior Day Cash In Deposit",...
```

**There is no `%`-suffixed column anywhere in this report's real 134-column header for Cash
Over/Short — only the dollar one.** `parseCashSheet`'s `cashOSPct` candidate list
(`'Cash Over Short %'`/`'Cash Over/Short %'`/`'Cash O/S %'`) has therefore never once matched —
confirmed: `fc()` returns `-1`, and `parsePct(r[-1])` === `parsePct(undefined)`, which returns a
literal `0`, not `null` (see `parsePct`'s own definition, `src/parsers/index.js`). So every row
ever parsed got a confidently-wrong `0%` instead of an honest "no column" null, and — because it
was never a null — nothing downstream ever fell back to a derived figure either.

`store 5985 / 2026-12-13` ground truth confirmed: Net Sales `$21,085.35`, Cash Over/Short
`-$4,030.37` → real % ≈ `-19.11%`.

## Fix

`src/parsers/index.js`'s `parseCashSheet`: `cashOSPct` is now derived as `cashOS / allNetSales`
whenever no real `%`-column is found (`C.cashOSPct === -1`), instead of defaulting through
`parsePct(undefined)`. A real `%`-column, if QSRSoft ever adds one, is still preferred over the
derived figure. Division-by-zero (no/zero net sales) returns `null`, not a fabricated 0.

New tests: `src/__tests__/cash-handling-header-match.test.js`'s
"cashOSPct derived from cashOS/allNetSales when no real %-column exists" block (4 tests) — the
real store-5985 shape, a genuine 0 (balanced cash, not a masked miss), the zero-net-sales null
guard, and a real %-column still winning over the derived value when present.

## The alert-side guard

`src/engine/pipeline.js`'s `buildBrief` "CRITICAL — CASH INTEGRITY" flag
(`Math.abs(p.cashOSPct||0)>.005`) reads the SAME metric-source chain this table feeds. Gated it on
`p._cov.cashOSPct >= 5` — the exact "how many real days actually resolved" coverage map
`computeCtrlScore` (same file, just above) already reads — so the flag can't fire off a single
leftover stale-zero historical row (there are 4,563 of them sitting in the table right now,
un-migrated — see below) or off an average still diluted by a pile of them. It only fires once at
least 5 real, corrected-pipeline store-days actually back the average.

New tests: `src/__tests__/dispatch-cash-os-pct-coverage-guard-2026-12-15.test.js` (6 tests) —
does not fire at 0/1/4 covered days even with a real-looking large %, fires at exactly 5 covered
days with a genuinely over-threshold average, does not fire at 5+ coverage when under threshold.

## What is NOT done here

- **The 4,563 existing historical rows are untouched.** Recomputing them in bulk would be a
  data-correcting UPDATE, not a delete, but it was judged out of scope for this pass — the
  coverage guard above is the safety valve that makes the alert trustworthy without needing to
  touch history first. A future pass could backfill `cash_os_pct = cash_os / all_net_sales` across
  the existing rows if the owner wants the historical Cash O/S % column itself to read correctly
  (today it's still a confident 0 on every pre-fix row read directly).
- No change to `daily_glimpse_daily`'s `cash_os_pct` — independently re-measured and confirmed
  already correct (3,903/4,563 rows non-zero, matching real `cash_os` values), since that
  report's own "Over/Short %" column genuinely exists and already matches (dispatch #172,
  2026-08-27).

## The T-Red claim — re-measured and found FALSE

The original dispatch also asked to check "why T-Red tiles report 'no T-Red data' while
`t_red_void_cnt` is populated and Home still shows T-Red alert cards — likely the same ingestion
path." Measured directly before assuming the premise:

```sql
select count(*) n, count(*) filter (where t_red_void_cnt>0) vpos, count(*) filter (where t_red_deleted_cnt>0) dpos
from cash_sheet_daily;   -- n=4563, vpos=0, dpos=0
-- identical result for daily_glimpse_daily
```

`t_red_void_cnt`/`t_red_deleted_cnt` are **0 on literally every row in both emailed tables** —
not "populated," genuinely absent. Confirmed from the real source CSVs: neither
`cash_sheet_extract_daily` nor `daily_glimpse_daily` carries a Void-Count/Deleted-Count column for
T-Red at all (grepped the real header rows directly; no "red", "void", or "delet" token appears
in `daily_glimpse_daily_2026-12-13.csv`'s header). So this is the same absence-class issue as the
cash_os_pct bug above, but — unlike cash_os_pct — there is no raw dollar/count pair in either
report to derive `tRedVoidCnt`/`tRedDeletedCnt` from; the metric genuinely isn't reported here.

`v6.123` (shipped the day before this check, 2026-12-14) already root-caused and fixed the
"Home confidently shows T-Red as 0" symptom — for `qsr_cash_sheet` (the API-pulled table, paused
since the Security Notice compliance work), via the `ctrlSec.hasTRed` gate in `at-a-glance.js`.
That fix is unrelated to `cash_sheet_daily`/`daily_glimpse_daily` and did not need touching here.

**Genuinely new, left as a follow-up, not done in this pass:** `cash_sheet_extract_daily` DOES
carry real `"T-Reds Before Qty"`/`"T-Reds Before Amt"`/`"T-Reds After Qty"`/`"T-Reds After Amt"`
columns — a different, real metric (the Before/After % family: `tRedACnt`/`tRedADollar`/
`tRedBCnt`/`tRedBDollar`, not Void/Deleted) that `parseCashSheet` doesn't capture at all today.
Wiring it in would be a genuinely new fallback source for the T-Red Before/After tiles (same
root-cause CLASS as v6.123's fix, but a new capability, not a fix to an existing wrong mapping) —
worth a separate, deliberately scoped pass given the `hasTRed`/whole-row-override traps CLAUDE.md
already warns about in this area.
