# Performance Trends Email Summary: the "As of" picker (2026-12-16, v6.167)

Owner: "lost date selector here. this is the panel i need to get data for my email" (monthly PRELIMINARY email for
next month's forecasts). Screenshot: Email Summary mode, Combined/Oklahoma/Florida, "Dec (MTD - 14 Days)".

## What the old control was (owner: "it absolutely had one... 14/28/60/90 days plus custom")
Checked with full history (`git fetch --unshallow`; the sandbox clone was shallow to 2026-11-16 at first, which is why a first
pass could not see the panel's September birth).
- `src/views/trend-report.js` in all 13 commits that touched it (4897d4a1 2026-09-14 ... c9fdd998 2026-12-15): never rendered
  `DateRangeControl`, a `type:'date'` input or any period prop. `TrendReportPanel`'s props were `{ds, onClose}`, later
  `{ds, stores, onClose}`, now `{ds, stores, closedLocs, onClose}`. App.js's render site never passed a range either.
  `git log -S"TrendReportPanel"` across ALL files: only App.js/registry/tests, no hub or shell wrapper rendering a control for it.
- What WAS on screen: the shared top-bar `DatePicker` (shell.js), rendered unconditionally on every screen until commit
  73ddd3ac (v6.118, 2026-12-14, owner: "no confusion of someone selecting a day or day range from that selector [that]
  really should actually be selecting one from a date selector in panel") gated it to At A Glance, Store Dashboard and
  Needs Attention. Performance Trends never read its `dateRange`, so it was a dead control for this panel, and v6.118 removed
  it from the screen two days before the owner's screenshot. Its presets are Yesterday/This Week/Last Week/Next Wk/MTD/
  Last 2 Wks/Last 4 Wks/This Month/Last Month/YTD..., not 14/28/60/90.
- The 7/14/28/30/60/90/180 + custom control is `DateRangeControl` + `DATE_RANGE_PRESETS` (PanelControls.js), used by ~20 panels
  including the sibling **Trend Explorer** (`trends.js`, same Analytics section, similar name). That is the most likely thing the
  owner remembers; it was never on Performance Trends. Not removed by #2467, #2200, v6.114, v6.147 or the top-bar redesigns for
  this panel (none touched a date control on it). Honest limit: I cannot see the owner's screen history, only the code.

## Other measured facts
- `scopeSummaryFetchDaysBack(asOf)` measured the span from `asOf`, but `loadQsrActSummary(daysBack)` counts back from NOW.
  Harmless while asOf was always the last closed day (+7 buffer), wrong for any older asOf (would have under-fetched the
  LY legs by the gap and understated every YoY comp, silently). `scopeSummaryFetchDaysBack(asOf, ref = asOf)` keeps its
  one-argument contract; the panel passes `ref` = last closed day.

## What shipped (revised after review, same PR)
- Email Summary only: shared `DateRangeControl` quick picks `[MTD_PRESET, MONTH_END_PRESET]` (`allowCustom:false`, resolved through
  `resolveDatePreset`) + ONE single-date `<input type="date" id="trend-asof-date">` labelled "As of". Only an END date exists.
  - MTD -> as-of = last closed business day (default; today's output exactly)
  - Last month-end -> as-of = last day of the most recent completed month (`MONTH_END_PRESET`, new additive export in PanelControls.js)
  - date field -> as-of = that day
  - Why not the shared Custom range: Email Summary uses only an end date, and the shared Apply is disabled while start > end, so
    editing only the end date left Apply dead with no message (reviewer measured `apply.disabled === true`; my first tests always set the
    start first and hid it). Why no 14D/28D/60D/90D presets: they are trailing windows that all end on the same closed day, so each would
    give the identical table, a control that looks live and is not (the v6.118 confusion). Say yes and they are trivial to add.
- Validation re-reads `lastClosedBusinessDay()` at pick time (a panel left open across 4am still accepts the quick pick that resolves
  to the newer day); the mount-time value only anchors the default and the fetch span. Rejected -> ignored + visible note.
- asOf flows to: periods + MTD label, fetch window (refetch only when deeper than held), subtitle, tables, CSV (second line
  "As of <date>", file `...-as-of-<date>.csv`), Print (line under title).
- **Labor/FOB basis fix (review finding, correctness).** `computeScopeSummary(ds, ...)` read Labor/FOB from the global `ds` (~60 days).
  `laborPct` is a true sum/sum only when ds holds BOTH the labor $ (or settled pct) and the sales rows for every day; otherwise
  `metricRate` falls back to `metricAvg`, a flat mean of store-day pcts (metric-source's own note: 21.50% vs 21.00%; reproduced
  20.098% vs 20.025% on the same Nov). It hit the DEFAULT view (Sep/Oct rows) and got worse for an older as-of. Now the Email Summary
  builds `summaryDs = {...ds, qsrActSummaryRows, opsLaborRows, qsrFobRows}` from fetches at `needDays` (same lazy/once/refetch-only-
  when-deeper rule as Sales/GC); a stream is overlaid only when the fetch returned rows, else `ds` stands. `opsCashRows` is NOT
  fetched: no Email Summary column reads it (labor/fob/sales chains do not use it).
- Engine helpers (`src/engine/trend-report.js`): `summaryAsOfBounds`, `validSummaryAsOf`; period functions accept a YYYY-MM-DD string
  (LOCAL midnight; a bare `new Date('2026-12-14')` is UTC and lands on Dec 13 in US zones).

## Unverified / for the owner
- The 12-month-back minimum needs LY legs from about Sep 2024. Whether `qsr_daily_activity_rollup` reaches 2024 is UNVERIFIED (no live
  access here; CLAUDE.md says its start is a backfill artifact, 2025-01-01 as last measured). A gap shows an honest "—" in the comps,
  not a wrong number. Owner to verify live.
- FOB "—" for Sep/Oct/Dec-MTD in the screenshot: part of that was the ~60-day `ds` window (now fixed by the fetch above). Whatever
  still shows "—" after this is a source gap (no snapshot in qsr_fob / fob_rows / Contributors for that month), not a render bug.

## The min bound (why 12 months)
Deepest allowed asOf = first of the month 12 months back: 3 trailing months + 1 year LY = ~840 days from today, ~27 stores
x 840 = ~22.7k rollup rows. `loadQsrActSummary` paginates at most 30 x 1000 = 30k rows and, past that, silently drops the
OLDEST rows (the LY legs). A deeper min would need that loop raised first.

## Month-end decision
asOf = last day of month M: M is complete. Last row = full month M, labeled "M (Full Month - N Days)" (key stays 'mtd',
`complete:true`), trailing months = the 3 before M. No next-month MTD (it would have 0 days; asOf can't see past itself).
The arithmetic was already this; only the label changed. Test: the Nov "Full Month" row shows exactly the Operations-Report
ground truth Nov already showed as a trailing row (+0.20% sales / -3.26% GC). Side effect: on a day whose last closed
business day is itself a month-end (e.g. 2027-01-01 at 10am), the default label reads "Dec (Full Month - 31 Days)" instead
of "Dec (MTD - 31 Days)".

## Not changed
Comp math (`periodComparableComp`), Store Detail, location pickers.

Tests: `src/__tests__/dispatch-trends-email-summary-asof-2026-12-16.test.js` (22; render the real panel; 12 fail if the view is reverted to base, 5 fail if only the Labor/FOB overlay is removed).
