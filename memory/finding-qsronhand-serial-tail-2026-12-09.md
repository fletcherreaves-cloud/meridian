# qsr_onhand serial pagination tail — found and fixed (2026-12-09)

## Background

Flagged alongside the mf_events quota issue, from the same live trace this session already
root-caused once (see `memory/finding-qsr-act-summary-empty-delta-fallback-2026-12-09.md`'s "Still
open" section): a long serial-pagination tail naming `audit_rows`/`qsr_onhand`/`qsr_fob`, running
for several seconds after the app was already usable. Owner gave discretion: "2nd is fine for what
you want or think is best."

## What's actually a bug here, and what isn't

Checked each of the three named tables against the real code before touching anything (CLAUDE.md's
"measure it, don't reason about it" rule):

- **`qsr_fob`**: already on `_pagedParallel` (parallel pagination), fired as part of App.js's own
  deliberately-tiered T2 background load — confirmed by its own 2026-08-11 comment. This is working
  as designed; T2 fires in the background *after* paint on purpose, so it showing up in a post-
  usable trace is expected, not a bug.
- **`audit_rows`**: already on `_pagedParallel`, and deliberately a load-on-open lazy-fill source —
  it only fetches when Data Manager (or Register Audit) is actually opened. It appearing in the
  trace means the owner had that panel open around the same time, not a startup regression.
- **`qsr_onhand`**: the real find. Two At-A-Glance tiles — `CountFobPulseTile` (always-on, no date
  gate) and `EOMScoreboardTile` (gated to the last 3 days of the month) — each call
  `loadQsrOnHand({period})` on every mount of the home screen, with **no cache at all**.
  `CountFobPulseTile` alone fires it twice every single AAG view (current period + previous
  period, needed to diff new WRINs). The loader itself was also still on `fetchAll`'s strictly
  sequential one-page-then-wait loop — the exact "serial pagination" shape `audit_rows`/`qsr_fob`
  were already moved off of (2026-08-07/2026-08-11), but `qsr_onhand` never got the same
  treatment.

## Fix

`loadQsrOnHand` (`src/lib/supabase.js`):
1. Switched from `fetchAll` to `_pagedParallel` — the same, already-proven-safe change previously
   applied to `audit_rows`/`qsr_fob`. Ordered by `loc` (stable, matches the table's real PK
   `loc,period,wrin`).
2. Added a TTL cache keyed by `period` (`_onHandCache`/`_ONHAND_TTL`, 5 minutes) — same shape as
   this file's own `_varHistCache`/`_VARHIST_TTL` a few hundred lines up. A real recount only ever
   lands via the Node pull-script process, never through this in-browser client, so a short TTL
   costs nothing in freshness a user would notice, and it means re-mounting At-A-Glance (or opening
   both tiles' date windows) within the same 5 minutes no longer re-runs the fetch at all.

Deliberately did NOT touch `qsr_fob`'s or `audit_rows`' loaders, App.js's T1/T2/T3 tiering, or the
At-A-Glance tiles themselves — none of that is broken, and CLAUDE.md's own history is full of
cautionary tales about touching that carefully-measured tiering without a specific, proven need.

Tests: `src/__tests__/dispatch-qsr-onhand-pagination-cache-2026-12-09.test.js` — confirms the
parallel head-count+range-page shape (not fetchAll), confirms the period filter is applied via the
real query, confirms a same-period repeat call within the TTL makes no further network calls, and
confirms a different period is NOT served from another period's cache entry.
