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

## What shipped
- Email Summary only: the SHARED `DateRangeControl` (pills) with presets `[MTD_PRESET, MONTH_END_PRESET]` + Custom.
  `MONTH_END_PRESET` is a new additive export in PanelControls.js (`resolveDatePreset` returns the whole most-recent
  completed month). Semantics: ONLY the range END is the as-of date.
  - MTD -> as-of = last closed business day (default; today's output exactly)
  - Last month-end -> as-of = last day of the most recent completed month
  - Custom -> as-of = END entered; the START is required by the shared control but unused
  - NO 14D/28D/60D/90D on purpose: trailing windows all end on the last closed day, so every one would give the identical
    table, a control that looks live and is not (the v6.118 confusion). Trivial to add if the owner wants them anyway.
- Invalid/in-progress/future/too-old end -> ignored (`validSummaryAsOf`), a visible note says why.
- asOf flows to: periods + MTD label, fetch window (refetches only when the new asOf needs a deeper window than held),
  subtitle, on-screen tables, CSV (second line "As of <date>", file name `...-as-of-<date>.csv`), Print (line under title).
- Engine helpers (`src/engine/trend-report.js`): `summaryAsOfBounds`, `validSummaryAsOf`; the period functions now accept a
  YYYY-MM-DD string (read as LOCAL midnight; a bare `new Date('2026-12-14')` is UTC and lands on Dec 13 in US zones).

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

## Known, deliberately NOT changed
- Labor and FOB columns come from the global `ds`, not from the Email Summary's own fetch (only Sales/GC comps are fetched
  deep). `ds.opsLaborRows` is loaded 60 days back in App.js, so months older than that resolve Labor only through the other
  tiers, and a very old asOf can show "—" in Labor/FOB. The owner's FOB "—" for Sep/Oct/Dec-MTD: from code, FOB resolves via
  `fobSnapshotPeriod` (qsr_fob legs + prod sales, fob_rows, Contributors) and is null only when none of those has a valid
  snapshot in range, so it reads as a source gap (e.g. no FOB sheet uploaded for those months), not a render bug. Not verified
  against live rows (no DB access in this task); verify before acting.
- Comp math (`periodComparableComp`), Store Detail, location pickers: untouched.

Tests: `src/__tests__/dispatch-trends-email-summary-asof-2026-12-16.test.js` (16; render the real panel; 9 of them fail if the
view is reverted to base).
