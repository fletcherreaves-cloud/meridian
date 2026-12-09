# Startup-slowness root cause — empty delta misread as "rollup table unavailable" (2026-12-09)

## The report

Owner: "Noticed this last night in Mac and phone. 'Very slow load' in bottom left." Later sent a
full browser console paste from a real session, captured with `?trace=1` (`load-trace.js`).

## What the trace showed

`mfTrace` settled at **wall 33572ms** on the first quiet period (a second, later print —
including periodic background polls — read 61705ms; the real "did startup finish" number is the
first one). Both are well past the site-health dot's 15s "bad" threshold, confirming the red
"Very slow load" reading is a real measurement, not a glitch.

The console also carried this warning, verbatim: `[Meridian] rollup table unavailable — falling
back to hourly pagination (~40 requests). Run supabase/schema-qsr-daily-rollup-table.sql.` That
file does not exist anywhere in the repo, which read at first like a genuinely missing table —
but `qsr_daily_activity_rollup` is extensively used and measured as live/populated throughout the
codebase (dozens of changelog entries confirm it holds real data back to 2024-01-01). The
waterfall itself proved the table is fine: row 31, a single `qsr_daily_activity_rollup` probe,
returned `200` with `1` row. Immediately after, the waterfall shows dozens of `qsr_daily_activity`
(no `_rollup` suffix — the ~675-row/day HOURLY table) requests firing back to back for several
seconds — exactly the "~40 requests" the warning describes.

## Root cause (src/lib/supabase.js, `loadQsrActSummary`)

The function probes the rollup table with a plain `.gte('dt', cutoffStr).limit(1)` (ignores
`since`) to confirm it's reachable, then paginates the REAL query, which additionally applies
`.gt('refreshed_at', since)` when `since` is passed (a watermark delta sync). If that delta page
came back with zero rows, the old code could not distinguish two very different situations:

1. The table is genuinely empty/unreachable for the window (worth falling back) — vs.
2. The table is fine and has plenty of data, just nothing newer than `since` (a completely normal
   "nothing changed" result on a delta sync).

Both produced `rows.length === 0` after the page loop, and the old code treated both as case 1,
firing the warning and the full ~40-request hourly fallback.

App.js's `_stQsrsoftActSummary` persists the watermark in `localStorage` after the very first
load (`QSR_ACT_SUMMARY_WATERMARK_KEY`) and passes it as `since` on every subsequent call — so
case 2 (empty delta) is the **common, everyday** result, not an edge case, and the caller already
handles it correctly (`if (qsrActSince && !qsrActDeltaRows.length) return;`). The bug was purely
inside `loadQsrActSummary` punishing that normal result with an expensive fallback before the
caller ever saw it.

## Fix

When the page query came back empty AND `since` was set, return `_finalizeQsrAct([])` directly —
no warning, no fallback. A genuinely empty NON-delta window (no `since`) is unchanged: it still
falls through to the hourly-pagination path, since that case really can mean the table has
nothing for the requested range.

Regression tests: `src/__tests__/dispatch-qsr-act-summary-delta-empty-2026-12-09.test.js` — empty
delta returns `[]` without the warning/fallback, a genuinely empty non-delta window still warns
and falls back (unchanged), and a non-empty delta still returns real rows via the rollup path.

## Still open — NOT fixed in this pass, flagged for the owner

- **`mf_events` localStorage quota**: the same trace showed `QuotaExceededError: Setting the
  value of 'mf_events' exceeded the quota` (App.js's various `localStorage.setItem('mf_events', ...)`
  call sites, all already wrapped in try/catch — fails silently, doesn't block load). A prior
  comment (App.js:854) measured this as "150 KB used of a ~5 MB quota," but the same trace shows
  `orgEvents hydration: 21565 entries` / `Hydrated 1112 cloud events (17693 new, 1458 refreshed)` —
  the dataset has clearly grown well past that old measurement. App.js:466's own comment already
  frames `org_events` (Supabase) as the intended cloud-first replacement for this `mf_events`
  local cache — worth asking the owner whether this local write can simply be retired now rather
  than patched, since it may already be fully redundant.
- **The long serial pagination tail** (`audit_rows`/`qsr_onhand`/`qsr_dar_manual`/`qsr_fob`,
  roughly rows 110–452 of the waterfall, ~3.6s to ~30s) still runs almost entirely serially,
  1000/400 rows at a time, well after the app is already usable (T1 ready at 11.5s). This is a
  separate, larger optimization (parallelizing or deferring these loaders) not attempted here —
  the fix above targets the single clearest, highest-confidence, already-isolated bug the owner's
  own warning text pointed at.
