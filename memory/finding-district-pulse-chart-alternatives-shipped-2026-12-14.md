# District Pulse: chart-alternative mockups shipped as a tab switcher (2026-12-14)

## What this closes

Task #237 ("Build District Pulse chart-alternative mockups artifact") built a
comparison artifact — "District Pulse — chart alternatives"
(`https://claude.ai/artifact/NJN57U2uFh2e4LQey2jckT`) — presenting three
alternatives to the radar chart (At-A-Glance → District Pulse) but never named
a winner, and nothing was ever wired into the live app. `v6.026`/`v6.040`
(both *after* that artifact) were still styling the radar's center-score
circle, confirming it. The owner raised this directly on 2026-12-14 ("I
thought we landed on different charting options for district pulse"),
clarifying on follow-up: **use all three, user-selectable** — not a pick-one
replacement.

## What shipped

`src/views/at-a-glance.js`, the `radar` section (still keyed `id:'radar'` —
unchanged panel-registry/collapse id, only the rendered content changed). A
`pulseView` state (`'bullet'|'scorecard'|'gauge'`, default `'bullet'`) plus a
3-button tab bar switches between the three mockup designs, all computed from
the exact same `METRICS`/`overallScore`/`scoreClr` the old radar used — no
score math changed, no new data source:

- **Bullet graph** — one bar per metric, actual vs. the metric's own score.
- **Scorecard grid** — same card idiom (left accent bar + big number) the rest
  of At-A-Glance already uses, plus an Overall card.
- **Gauge + list** — a half-circle SVG gauge for the overall score (closest
  swap for the old radar's "one number at a glance"), with the full metric
  breakdown promoted to primary view beside it.

The old 5-axis radar SVG (`gPoly`/`dataPoly`/`pt`/polygon rendering) is
removed entirely — it was the thing being replaced, not a 4th tab, since the
whole point of the mockups was the radar's structural problem (five different
units forced onto one shared ring; a missing metric read as a dent in the
shape instead of "no data"). None of the three replacements share that flaw.

## Not done / explicitly out of scope

- No change to the `METRICS` scoring formulas, `_spanTag` freshness tagging,
  or the `collapsedSecs['radar']` collapse behavior — all unchanged.
- No persistence of the user's `pulseView` choice across sessions (resets to
  `'bullet'` on reload) — this was a same-session toggle in the mockup too;
  add `localStorage`/cloud persistence only if the owner asks for it.
- The stale "-6.40%" red bar the owner's screenshot showed on the 6-Week
  District Sales Trend chart (Nov 11 week) is a client cache issue, unrelated
  to this change — see `memory/finding-nov17-dar-pause-partial-day-correction-2026-12-14.md`
  for the underlying Supabase fix (confirmed correct server-side: +2.15%).

## Verification

`npm run build` clean, 811.87 KB gzip entry (budget 850 KB, headroom 38.13
KB). Full suite run — see this commit's own CI/local run for the pass count;
no test exercises the radar/pulse render directly (the only `district-pulse`
test file, `district-pulse-issue-rule-map.test.js`, covers an unrelated
"This Week's Focus" issue-bucket map in `analytics.js`, not this component).
