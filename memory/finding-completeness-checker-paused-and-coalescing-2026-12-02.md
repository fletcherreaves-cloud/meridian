# Data-completeness checker: paused-stream flood + date-creep duplication (2026-12-02)

Two bugs in `scripts/check-data-completeness.mjs`'s `checkStream()`, found while chasing why
the Incidents tab showed 102 open rows.

## Bug 1 — no paused-stream suppression

`qsr_service_stats`/`qsr_daily_activity`'s own pulls are under the QSRSoft Operator Security
Notice compliance pause (CLAUDE.md, 2026-11-16). Every day since has zero rows for either
stream, by design — the pull itself is deliberately off, not broken. `checkStream()` had no
way to tell the difference and wrote a fresh "missing" incident for every store on every
paused day.

Measured: ~95 of the Incidents tab's 102 open rows were this single wave — same Nov 17–30
window, every store, same two streams.

Fix: `STREAMS` entries now carry a `pausedKey` mapping into
`scripts/lib/scheduled-pull-registry.mjs`'s `PULL_REGISTRY` — the same `paused` flag
`stream-freshness.js`'s own freshness checklist already trusts. When
`PULL_REGISTRY[stream.pausedKey]?.paused` is true, `checkStream()` skips new-incident
generation entirely for that run. The recovery pass (`closeRecoveredIncidents`) still runs
unconditionally beforehand — an incident opened *before* the pause can still legitimately
close if it was backfilled.

`qsr_daily_activity` has no registry entry of its own — the registry's `dar` key is bound to
`qsr_daily_activity_rollup`, the rollup table `stream-freshness.js` actually reads — but both
tables are written by the same paused pull (`qsrsoft-dar-pull.yml` writes the raw hourly rows
and the rollup in one run), so `dar` is still the correct pause signal for the raw table too.

## Bug 2 — `date_start` creep duplicates an incident instead of extending it

An outage whose front keeps getting backfilled one day at a time shifts the computed gap's
`date_start` forward every run. The upsert key is `(tenant_id,loc,stream,date_start)`, so a
shifted `date_start` never matches the existing row — a brand-new row gets inserted instead of
extending it, and the stale row (whose tail can never fully backfill while the outage
continues) stays `open` forever.

Measured live: store `0044689` ("Lindsay") had accumulated **44 duplicate open rows** this way
across `qsr_service_stats`/`qsr_daily_activity`, each one day later than the last
(`date_start` running 2026-09-10 → 2026-11-18). Four other stores had smaller-scale copies of
the same pattern (2–4 rows each): `0010034`, `0043701`, `0006178`.

Fix: for any newly-computed gap whose exact `date_start` has no match in the existing-incident
lookup, check whether an OPEN incident for the same `(loc,stream)` touches or overlaps it
(within 1 day either direction). If so, that is the same ongoing outage with a shifted start —
`UPDATE` that row in place (re-date it, addressed by its OLD `date_start`, the only way under
the current unique key) rather than inserting a second row. A genuinely new, non-adjacent gap
still inserts normally.

## Production cleanup — DONE (2026-12-02)

Measured the 5 affected `(loc,stream)` groups and confirmed the "keep the row with the latest
`date_start`, delete the rest" cleanup is safe (each group's duplicates are all overlapping
copies of the same ongoing outage, and the "latest" row in every one of these 5 groups turns
out to be the Nov 17→30 compliance-pause window itself — i.e. none of the duplicates are
independently-resolved past outages that would be lost by keeping only the newest).

✅ **Executed directly against production with the owner's explicit go-ahead** (the DELETE was
initially blocked by this session's own destructive-write permission classifier; the owner
authorized it). Removed exactly 46 duplicate rows (23+21 for `0044689` across the two streams,
3 for `0010034`, 2 each for `0043701`/`0006178`). Verified after: zero `(loc,stream)` groups
remain with more than one open row, and total open incidents dropped from 102 to 56.

```sql
with ranked as (
  select id, row_number() over (partition by loc, stream order by date_start desc) as rn
  from data_completeness_incidents
  where recovery_status='open' and (loc,stream) in (
    ('0044689','qsr_service_stats'), ('0044689','qsr_daily_activity'),
    ('0010034','qsr_service_stats'), ('0043701','qsr_service_stats'), ('0006178','qsr_service_stats')
  )
)
delete from data_completeness_incidents where id in (select id from ranked where rn>1);
```

## Testing

No existing test file covered this script at all (no exports, a bare `main()` call at module
load). Added the same CLI-run guard every other script in this repo already uses
(`if (import.meta.url === \`file://${process.argv[1]}\`) { main().catch(...) }`) and exported
`checkStream`/`groupConsecutive`/`closeRecoveredIncidents`/`isKnownLegitimate`/`STREAMS` so a
test file can import them without firing a live run on import.

`src/__tests__/dispatch-completeness-paused-coalescing-2026-12-02.test.js` fakes the
`@supabase/supabase-js` wire protocol directly (a small in-memory table store) rather than
testing around it — this is the same situation `dispatch-218-fetchall-retry.test.js` was in
(testing the query/retry orchestration itself, not business logic that merely calls Supabase),
not the `eom-notification-resend.test.js` situation (which deliberately avoids faking the wire
protocol because the thing under test there — `buildResendRow()` — doesn't need it). 7 tests:
paused-stream suppression (zero new incidents, recovery pass still runs), the date-creep shift
(re-dated in place, not duplicated), a genuinely new non-adjacent gap still inserting normally,
an exact unchanged repeat upserting without disturbing a human's prior classification, and
`groupConsecutive`'s own run-grouping.
