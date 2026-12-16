# Momentum Watch showed a month-old window (Nov 10-17) on 2026-12-16

Owner: "the momentum watch is not current. list Nov 10-17" (banner: Pauls Valley, sales up +22.1% vs LY, 2 weeks running).

## Root cause (code-traced; reproduced with the legacy entry point in dispatch-momentum-watch-current-data-2026-12-16.test.js)
- App.js fed `buildSwingFeed(ds.qsrActSummaryRows)`. `weeklyBuckets` sums each row's OWN `lySales`/`lyGc`.
- `loadQsrActSummary`'s compliance-pause tail (withDarAutoFallback `qsrBasis` tier: dar_rows / LifeLenz) emits rows with real `sales`/`gc` and NO LY (`lySales`=0). Since 2026-12-15 the tail exists, so the array runs to yesterday.
- `pctSeries` drops every week with `base <= 0`, so the newest surviving week is the last one the paused rollup stamped with LY: the week ending 2026-11-17. `detectSwing` judges "the end of the series" -> a Nov 10-17 window.
- #224/#229 guards stayed silent by construction: `swingFeedFreshness` measures the newest row DATE (now yesterday -> severity ok). The rows are fresh; the comparable window is not.
- Not a DAR-pause outage: the data to answer it exists (tail rows for current, `ds.qsrActLyRows` 364-day shadow / Sales Ledger LY for last year). A WIRING gap, per CLAUDE.md's standing fact.

## Fix
- `buildSwingFeedFromDs(ds, ...)` in `src/engine/swing-feed.js`: per store, `autoFirstDaily` (vs-ly.js) for sales and gc; calendar weeks anchored on `businessDate()`-1 (last closed day, 4am cutover); a week needs 7/7 matched days (cur AND LY); sums matched days only; guests matched separately. `detectSwing`/`SWING_DEFAULTS` untouched.
- Staleness gate: a window ending > `SWING_MAX_WINDOW_AGE_DAYS` (7) before the last closed day is suppressed (`suppressedStale`), not shown. With nothing evaluable the banner hides and the quiet DAR-paused pill remains.
- Freshness now computed over `currentRows` (newest current-value day per store through the auto-first legs).
- SwingAlarm defense in depth: an item whose window is older than 7 days renders "window ended N days ago, not current" and "(old window)" muted.
- App.js memo deps include qsrActLyRows (lazy fill via autoFirstDaily's ensureLazyFill), salesLedgerRows, lifelenzDarDailyRows, laborRows, darManualDailyRows.

## Noticed, not changed
- `weeklyBuckets` (legacy, still exported/tested) counts 7 ROWS as a week, not 7 calendar days; any gap bridges silently. Nothing in app calls it any more except through `buildSwingFeed`, which is now unused by App.
- The 2026-11-17 own-LY on the rollup is a partial-day artifact ($61K vs ~$256K district-wide, per vs-ly.js); the old feed used it raw. autoFirstDaily's PARTIAL_LY_FRACTION guard now handles it.
- Other `ds.qsrActSummaryRows` readers that read `lySales`/`lyGc` directly (not through vs-ly.js) have the same blind spot for post-pause days: not audited here.
- `swingWindowAgeDays` in SwingAlarm uses wall-clock now (like the rest of the component).

## Review follow-ups (same PR)
- Hole in the series: `buildSwingFeedFromDs` now treats a week failing the 7/7 matched-day test as a BREAK once a newer evaluable week exists, so streaks and from-to labels only span adjacent weeks (previously weeks ending Dec 8 and Nov 24 read "2 weeks running").
- Silent hide: the feed returns `evaluable`/`scoped`/`noCurrentWindow`; App passes `noCurrentWindow` to SwingAlarm, which renders a small muted line (no banner) when nothing can be judged. Empty feed with no data loaded, or an empty scope, does not claim "cannot compare".
- Guest legs count only on days the sales legs counted; a week missing a guest day carries no guest figure (never a partial-day ratio).
