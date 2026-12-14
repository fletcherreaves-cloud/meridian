# Tracking to Plan tile: Hourly/Daily "paused" explanation (2026-12-14)

## What this closes

Owner report (screenshot, 2026-12-14): At-A-Glance's "Tracking to Plan" tile showed Hourly/Daily
as a bare "—" while Weekly/Monthly/YTD had real numbers on the same tile, same moment.

**Not a new bug.** `v6.088` (task #235, 2026-12-13) already root-caused this end-to-end:
`engine/tracking-to-plan.js`'s `intradayPace()` needs QSRSoft's own `proj_sales_dollars`/
`proj_total_transactions`, fields that exist only on tier-1 `qsr_daily_activity` rows. Every row
since the 2026-11-16/17 QSRSoft compliance pause (CLAUDE.md's QSRSoft Operator Security Notice)
is tier-2 LifeLenz DAR or tier-3 manual fallback via `withDarAutoFallback` — neither has ever
carried an hourly $ plan field. So `intradayPace()` legitimately returns `null` for every day
since the pause, and the "—" is a true, correct, already-diagnosed data-availability gap, not a
bug this session can route around. It persists until the owner resumes the QSRSoft DAR pull or a
new hourly $ projection source is built for LifeLenz's data.

**What was actually missing**: the explanation. The exact same root cause got an explicit
"paused, known reason" treatment on Signals/Live Ops
(`memory/finding-liveops-plan-unavailable-banner-2026-12-13.md`, via a `_src` tag check on the
DAR rows: `_src === 'lifelenz' || _src === 'manual'`), but that fix never touched this tile — so
here it still just read as unexplained missing data, which is exactly what the owner flagged.

## What shipped

`src/views/at-a-glance.js`'s `TrackingToPlanTile`:
- `allFallback = todayRows.length > 0 && todayRows.every(r => r._src === 'lifelenz' || r._src === 'manual')`
  — same tag, same check as the Live Ops fix, applied to this component's own `todayRows`.
- Hourly/Daily cells: when the real pace is `null` AND `allFallback` is true, show **"paused"**
  (muted text, not a colored pct) with a sub-line — "QSRSoft hourly plan paused since Nov 17 —
  LifeLenz fallback has no $ plan field" — instead of a bare "—".
- The genuine "no DAR rows loaded for today at all yet" case (`todayRows.length === 0`) is
  unchanged — still shows a plain "—", since that's a different, non-paused cause (e.g. too early
  in the day before any pull has landed) and conflating the two would be its own false signal.

## Not done / explicitly out of scope

- No substitute/derived hourly plan number was fabricated — same "hide/explain, don't guess"
  choice the Live Ops fix made, for the same reason (a derived number has a different methodology
  and meaning than QSRSoft's own plan).
- QSRSoft DAR pull itself is not touched — resuming it stays the owner's compliance call.
- No change to `periodPace()`/Weekly/Monthly/YTD — those were never affected (they source via
  `metric-source.js`'s auto-first chain, never this field).

## Verification

`npm run build` clean (811.87 KB gzip entry, unchanged — same chunk, swapped markup only).
`home-visit-readiness-tracking-to-plan.test.js` + `tracking-to-plan.test.js` (15 tests) pass
unchanged — neither constructs `_src`-tagged fallback rows, so `allFallback` is false in both and
the existing "—"/null-pct assertions still hold exactly as before.
