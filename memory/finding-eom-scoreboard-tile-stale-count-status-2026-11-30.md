---
name: finding-eom-scoreboard-tile-stale-count-status-2026-11-30
description: "Owner, driving, 2026-11-30: 'should i be seeing data for eom we worked on last night? It may just be the tile on AAG that is not wired to receive it yet.' Correct hunch, wrong exact mechanism — the AAG 'EOM Count Progress' tile was correctly wired to Supabase, but the specific table it read (eom_count_status) had been dead for 13 days as a side effect of the 2026-11-16 QSRSoft compliance pause. Fixed the tile; flagged a larger, related, NOT-yet-fixed exposure in the EOM digest/notification pipeline for the owner to decide on."
metadata:
  type: finding
---

# AAG "EOM Count Progress" tile frozen at Nov 17 for 13 days — root cause + fix (2026-11-30)

## What was observed

Owner's screenshot (MacBook, live production): "EOM Count Progress" tile showed **28 Not
Started / 0 everywhere else**, with "Last 3 days · imported Nov 17 at 11:02 AM" — 13 days stale,
despite real on-hand counting clearly happening (the SAME session had just backfilled 10,632
fresh `qsr_onhand` rows, many dated 2026-11-28/29, as part of the Operations Report pipeline
fix). Owner's own hunch: "may just be the tile on AAG that is not wired to receive it yet."

## Root cause (measured, not assumed)

The hunch was half right. **The tile WAS correctly wired to Supabase** — `EOMScoreboardTile`
(`at-a-glance.js`) calls the real `loadEomCountStatus({period})`, no stub, no dead mock. The
real problem is the TABLE it reads: `eom_count_status`'s `items_total`/`items_counted`/
`pct_counted`/`food_done`/`condiment_done`/`paper_done` columns are **only ever recomputed and
upserted by `scripts/qsrsoft-onhand-pull.mjs`** (confirmed: grepped every writer of
`eom_count_status` repo-wide — exactly one, line 925 of that script). That script is the
automated QSRSoft credential-login pull, and its cron schedule has been **commented out in
`.github/workflows/qsrsoft-onhand-pull.yml` since 2026-11-16** (QSRSoft Operator Security Notice
compliance pause, CLAUDE.md). `workflow_dispatch` and the script itself are untouched — only the
*schedule* is gone.

**Measured directly against the live table** (not inferred): queried `eom_count_status` for
period `2026-11` — all 28 stores show `items_counted: 0`, `pct_counted: 0`, and a single uniform
`updated_at` of **2026-11-17T17:02:4x** across every row (one batch, one run — the last time the
paused script fired, or just after the pause took effect). Zero rows have moved since.

Meanwhile `qsr_onhand` itself (the raw count data) is genuinely fresh — the new local-watcher
pipeline (manual On-Hand Inventory export → `uploadReportFile`/`ingest-report` →
`qsrsoft-email-parse.mjs`) keeps feeding it correctly, confirmed by the 10,632-row backfill
earlier the same session. **The raw data never stopped flowing; only the derived rollup table
did**, because nothing was ever built to recompute that rollup from the new data source when the
old one got paused.

## Why the real EOM Dashboard never showed this bug

`eom-dashboard.js`'s own Scoreboard (`allRows`, the thing a click on this tile opens) computes
per-store progress **live** from `qsr_onhand` via `computeCountProgress()` — it never reads
`eom_count_status` for count-progress fields at all, only for `diagnosisStatus`/`commsStatus`
(real human actions: did someone review it, did comms go out — these have no live equivalent
and are correctly cache-backed). So the main dashboard was never wrong; only the simplified AAG
summary tile, which took the shortcut of reading the now-dead write path directly instead of
recomputing live, inherited the staleness.

## Fix

`EOMScoreboardTile` now computes `pctCounted`/`believesDone`-equivalent **live** from
`loadQsrOnHand({period})` via the SAME `computeCountProgress()` engine `eom-dashboard.js`
already uses — so this tile can never disagree with what opening the real dashboard shows.
`diagnosisStatus`/`commsStatus` still come from `eom_count_status` (blended in, not replaced —
those fields are genuinely only set by a human clicking something in the EOM Dashboard, with no
live source to recompute from). The freshness label changed from "imported <eom_count_status's
updated_at>" (a script's own last-run timestamp, misleading once that script stopped running) to
"last count <live lastActivityAt across qsr_onhand>" — the actual thing worth knowing.

Scope note: the live recompute does NOT pass `acceptEarly`/count-date exceptions the way
`eom-dashboard.js`'s `allRows` does (that needs `eom_count_exceptions`, a separate load) — a
store with an owner-approved early count could show slightly under-credited on this summary
tile vs. the real dashboard. Minor, not attempted here; same minimal-blast-radius call as the
diagnosis/comms fields staying cache-backed.

## Tests

`src/__tests__/at-a-glance-eom-scoreboard-tile-live-2026-11-30.test.js` — renders the real
`AtAGlance` → `EOMScoreboardTile` call site (not the component in isolation). Proves: (1) a store
counted live today buckets correctly even though its `eom_count_status` row says 0%; (2) a human
`diagnosisStatus:'reviewed'` on that same stale-count-status row still shows through (the blend
works both ways); (3) an uncounted store still correctly reads Not Started; (4) the freshness
label reflects real count activity, not the word "imported".

## Related, bigger, NOT-yet-fixed exposure — flagged for the owner, not touched

`scripts/eom-digest-send.mjs`'s own header comment states explicitly: *"Data sources — reads
ONLY tables `scripts/qsrsoft-onhand-pull.mjs` already writes"* — `eom_count_status`,
`eom_count_progress_log`, `eom_count_notifications`. **All three are written exclusively by the
same paused script**, so the EOM digest emails and coaching/comms notifications this script
sends have almost certainly been running on the same 13-day-frozen data since 2026-11-16 — not
just a dashboard display bug, but a real-world email/notification correctness issue (wrong
"nobody has started counting" state going out to supervisors, or digests silently not firing
meaningful content). **Not independently measured or fixed in this pass** — recomputing live
progress for a Node script (not just a React tile) is a bigger, more involved change (needs
`qsr_onhand` loading + `computeCountProgress` wired into the digest script, plus deciding what
`eom_count_progress_log`'s per-class-pct snapshot and `eom_count_notifications`'s uncounted-$
figure should become once they're not computed by the paused script either). Flagged to the
owner as its own decision — this finding file documents the trail, not a shipped fix.

## Verification

Full suite + `npm run build` — see commit body for counts. Direct DB query confirming the
13-day-frozen `eom_count_status` state (not assumed from the screenshot alone) is reproduced in
the "Root cause" section above.
