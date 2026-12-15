# Two owner-reported bugs, same day: FOB manual-upload zero-vs-no-data + At A Glance sales bypass (2026-12-15)

## Bug 1 — Targets vs Actual (Monthly tab) grading a data gap as "✓ On Target"

**Owner report** (screenshot, store Durant-US Hwy 70/22, loc 5985): Comp Waste %/Raw Waste %
rendered Actual "—" while Variance showed a real-looking -0.20%/-0.15% and Status still read
green. Op Supply $ showed Actual "$0" against Target "$5,795" (Variance correctly red), Status
still green.

### What was already right

`targetStatus()` (`src/engine/targets-vs-actual.js`) only grades `'none'` when `actual == null`
— that's correct: a real `$0`/`0%` SHOULD beat a lower-is-better target. The display layer
(`src/views/targets-vs-actual-report.js`'s `StoreWorkbookCard`) was also already correct: it
renders `_fmtVal(m.actual, m.unit)` and `m.actual==null&&m.target!=null` → "No data for this
period" — neither place fabricates or mis-renders a `null`. The dispatch that led to this
finding described the display layer itself as rendering "—" for a stored 0; that was **not**
what the current code does (re-verified by reading `_fmtVal`/`fP`/`f$` directly) — `fP(0,2)`
(`src/utils/fmt.js`) does collapse an exact `0` to `'—'` for a **pct**-unit field, which is where
the "Actual reads '—' while Variance is real" visual came from, but the underlying `m.actual`
value feeding both cells really was a literal `0`, not `null` — so the true bug is one layer
below both of these, in the resolver.

### Measured root cause

`parseFobData` (`src/parsers/index.js`, the FOB Excel manual-upload parser) writes
`parseFloat(cell)||0` for every FOB-leg field — comp_waste, raw_waste, ops_supplies, and 8 more.
A blank Excel cell, or a column the current template simply doesn't have, parses to `NaN`, and
`NaN||0` silently becomes a literal `0` once written to Supabase `fob_rows` — indistinguishable,
from that point on, from a genuinely-achieved zero.

Measured directly against production `fob_rows` (service-role query, this session):

| field | nonzero / 1454 total | shape |
|---|---|---|
| comp_waste | 1372 | real (0.0006–0.0026) through Oct 2026; **0/27 stores** on EACH of the 3 most recent uploads (2026-11-01, 2026-11-30, 2026-12-04) |
| raw_waste | 1373 | same shape as comp_waste |
| ops_supplies | 1 | nonzero exactly once ever (the one store the owner hand-corrected, v6.139) — a chronic template gap, not a recent regression |
| base_food_pct / condiment / disc_coupon / pl_paper_pct / pl_food_pct | 1454 (all) | nonzero on literally every row ever uploaded, **including the 3 "gap" dates** |

The last row rules out a whole-row upload failure (a garbage/empty row would drop every field,
not just three) and confirms this is a column-specific parse gap, concentrated (for comp/raw
waste) in the 3 most recent uploads specifically.

Also measured, a related but distinct gap: `qsr_fob` (the AUTO/API-pulled eBOS source) has had a
**null `prod_sales_amt` on every row since 2026-11-29** — so the auto leg
(`fob-reference.js`'s `_fobWindowRatio`, which requires `salesSum>0`) was already resolving
`null` for every FOB-leg metric on every store since then, and every one of these reports was
already falling through to the manual (`fob_rows`) tier the whole time. **Not fixed here** —
flagged below.

### Fix

`src/engine/fob-reference.js`'s `_fobManualWindowAvg`: a new `_districtWideZeroGap(ds, field,
date)` check, scoped to exactly `compWaste`/`rawWaste`/`opsSupplies` (`_GAP_PRONE_FIELDS`) — never
a blanket "any exact 0 is suspect" rule, which measured false for `empMeal`/`statVar`/
`unexplained` (9/6/105 of 1454 rows are real, legitimate zeros for those three). Per (field,
date), it asks the SAME question the SQL above did, live, from `ds.fobRows` already in memory:
across every store that reported anything on this exact date, is this one field at 0/null for
90%+ of them? If so, a store's own `0` for that field on that date is excluded from the manual
average (never summed, never counted toward `n`) rather than treated as a real data point — so
`_fobManualWindowAvg` returns `null` when every contributing row for the window is gap-affected,
exactly the "zero rows contributed" signal `targetStatus` already treats as `'none'`.

A genuinely nonzero value (e.g. store 3708's real Nov-30 Ops Supply correction) is **never**
excluded by this check, regardless of what the rest of the district looks like that date — the
skip only fires on a row whose own value is already falsy. A thin sample (fewer than 5 same-date
rows) never triggers the check either, so a store with sparse manual history isn't
mis-classified off too small a sample.

Same pattern as the T-Red "paused" fix (task #234, `memory/finding-controls-tred-unavailable-vs-
zero-2026-12-14.md`) — a real, present but misleading number needs a companion presence signal,
not an inference from the raw value alone — applied here to a parser-coerced zero instead of a
structurally-absent field.

### Tests

`src/__tests__/dispatch-fob-manual-zero-vs-nodata-2026-12-15.test.js` (8 tests) — calls
`resolveMetricForRange` and the real `computeTargetsVsActual` (the report's actual entry point,
not the engine in isolation): the district-wide-gap store grades `'none'` for all three fields
(never `'ok'`, the pre-fix regression); a genuinely-reporting store in the SAME district fixture
is graded normally; an unrelated field with a real, legitimate zero (`unexDiffPct`) is left
alone; a thin sample is not flagged; `targetStatus` itself is asserted unchanged.

### Not fixed here

- `parseFobData`'s own `||0` coercion is unchanged — this only prevents the ALREADY-STORED `0`s
  from being misgraded; it does not stop a FUTURE upload from storing another one if the Excel
  template's Comp Waste %/Raw Waste % columns stay dropped. A future session could extend the
  same null-preserving treatment `v6.139` already deferred for `opsSupplies` to these two fields
  at parse time, if the template gap persists.
- `qsr_fob.prod_sales_amt` being null since 2026-11-29 — a real, previously-undocumented data
  gap on the AUTO leg of every FOB-leg metric, separate from the already-documented eBOS/
  DAR/Cash-Sheet pause dates in CLAUDE.md. Worth its own investigation (which pull script writes
  `qsr_fob` now, and why it stopped populating that one column).

---

## Bug 2 — At A Glance's Sales & Guest Counts tile + Store Leaderboard's Sales tab bypass the shared auto-first chain

**Owner report** (screenshot, supervisor-scoped patch view, 12/9-12/14): "Sales & Guest Counts"
tile read "$0 NET SALES / — GUEST COUNT / — AVG CHECK"; "Store Leaderboard" (Sales tab) read "No
data for this period" — while sibling tiles (FOB & Food Cost, Controls & Integrity) for the SAME
window had real numbers.

### Measured root cause

`src/views/at-a-glance.js`'s `salesSec` (totSales/totGC/avgChk) and `lbData`'s `sales.getVal`
both filtered `labInRange` directly — a merge of `ds.laborRows` (manual) and
`ds.qsrActSummaryRows` (auto DAR) **only**. `metric-source.js`'s own declared `METRIC_SOURCES`
chains for these two metrics are wider:

- `sales`: `qsrActSummaryRows` → `lifelenzDarDailyRows` → `laborRows` → `darManualDailyRows`
- `gc`: `qsrActSummaryRows` → `glimpseRows` → `lifelenzDarDailyRows` → `laborRows` →
  `darManualDailyRows`

`labInRange` is missing 2-3 of these tiers entirely. So a window with real data in
`lifelenzDarDailyRows`/`darManualDailyRows`/`glimpseRows` but nothing in
`laborRows`/`qsrActSummaryRows` — exactly the shape of a post-QSRSoft-pause date — read as a bare
"$0 / —" tile, while `svcEffective`/`ctrlEffective`-sourced siblings (OEPE, Labor %, T-Reds,
Controls, FOB) kept working because those were already migrated to the full merged-source
treatment (the leaderboard's own comment literally documents this: "OEPE/Labor/T-Reds read the
AUTO+manual merged effective sources ... Sales" was the one tab left on the old path).

Same bug class as tasks #54/#55 and the Movers strip fix (2026-11-30/12-02, this same file) —
"never filter raw rows for a metric in a panel," CLAUDE.md's standing rule.

### Fix

- `totSales`/`totGC` (and the display-only `okSales`/`flSales`) now use
  `metric-source.js`'s `metricSumCoverage(ds, locs, range, key)` — sums the FULL declared chain
  across every loc in one call, same primitive CLAUDE.md's Nov-17-partial-day finding already
  recommends for a SUM-type period total.
- Every vs-LY leg (`salesVsLY`/`okSalesVsLY`/`flSalesVsLY`/`gcVsLY`/`avgCheckVsLY`) now goes
  through `vs-ly.js`'s shared `matchedVsLY` instead of a hand-rolled `mCurS`/`mLyS`/`mCurG`/
  `mLyG` block that filtered `ds.laborRows` directly. The old ad hoc "LY ≥ 20% of current"
  comp-guard is replaced by `matchedVsLY`'s own documented `flagged` (young-restaurant /
  `lyQuality`) mechanism — re-run once with any flagged loc dropped, per that function's own
  "caller filters locs using flagged" contract.
- `lbData`'s `sales.getVal` is migrated to `metricSumCoverage(ds, loc, effectiveDateRange,
  'sales').sum` — the same treatment `oepe`/`labor`/`tred` (the other three leaderboard tabs)
  already had.
- Channel-mix (`chData`, the Drive-Thru/Breakfast/McDelivery/MOP/Kiosk/Eat-In breakdown) was
  verified already auto-first via `channelRows`' own existing fallback (its comment says so, and
  reading `channelRows`'s construction confirms it) and left untouched, per the dispatch's own
  instruction to preserve it.

**Side effect, not confirmed:** this file's own `SHOW_VSLY_COMP_340` flag (comment: a suspected
false -36%/-34% vs-LY "collapse" alarm, traced to `salesSec`'s own `totSales` summing per store
via `allLocs.includes(loc)` against `ds.laborRows` directly, where a loc present in `laborRows`
but absent from `allLocs` could silently vanish from the comp) is the EXACT class of bug this fix
removes — `matchedVsLY` iterates the passed-in loc list itself, so that specific mismatch can't
recur. **Not re-enabled here** — the flag stays `false` pending its own re-verification against
real DAR data; flipping a deliberately-disabled, owner-visible comparison back on deserves its
own measurement, not an incidental side effect of an unrelated fix.

### Tests

`src/__tests__/dispatch-at-a-glance-sales-auto-first-2026-12-15.test.js` (5 tests) — renders the
REAL `AtAGlance` component (not the engine functions in isolation) with `laborRows`/
`qsrActSummaryRows` empty for the selected window and only `lifelenzDarDailyRows` (then,
separately, `darManualDailyRows`) carrying real sales/gc: the tile shows the real dollar total
instead of "No sales data for this period", and the leaderboard shows the store's real value
instead of "No data for this period". A same-window `laborRows` case is kept passing to guard
the already-working path, and a genuinely-empty-everywhere case still shows the honest "No sales
data" fallback.

### Not fixed here — related findings for follow-up

1. **`at-a-glance.js`'s top-level `noData` gate (~line 3045)** and **`effectiveDateRange`'s own
   "does the selected window have anything" fallback** both check ONLY
   `ds.laborRows`/`ds.qsrActSummaryRows` (plus `glimpseRows` for the latter) — the SAME
   narrow-tier pattern this dispatch fixed inside `salesSec`/the leaderboard, one level up, with
   much higher blast radius: it can hide the ENTIRE dashboard behind "Upload Operations Report
   to see your At a Glance dashboard," or silently reanchor the whole selected date window to a
   stale date, even while `lifelenzDarDailyRows`/`salesLedgerRows`/`darManualDailyRows` have
   real current data. Discovered while building this fix's own test fixtures (a
   `lifelenzDarDailyRows`-only `ds` tripped both gates before the real fix under test could even
   be observed). Worth its own dispatch — wider surface, deserves independent verification
   rather than folding into this one.
2. **`qsr_fob.prod_sales_amt` null since 2026-11-29** — see Bug 1's "Not fixed here" above; this
   affects every FOB-leg metric's AUTO leg district-wide, independent of the manual-upload issue
   this dispatch fixed.
3. **#340's suspected false vs-LY alarm** — plausibly, not confirmedly, fixed as a side effect
   (see above). Re-measure against real DAR data before flipping `SHOW_VSLY_COMP_340` back on.
