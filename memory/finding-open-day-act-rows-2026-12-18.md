# Finding: the OPEN business day leaked into ds.qsrActSummaryRows and became Movers' "as of" day (v6.247, 2026-12-18)

## Symptom (owner, 9:01 AM CT, on 6.246)
Movers "as of Dec 18": Elgin -99.77%, Ardmore-Broadway -99.13%, Ada-Country Club -99.08%, "21 of 21 behind LY",
badge "Sales sources differ 52.84%", Data label "Dec 18 (0d ago)".

## Measured (service role / Management API, coordinator)
lifelenz_dar by dt: 12-17 = 28 locs / 672 slots / $327,963; 12-18 (open day) = 28 locs / 56 slots / $5,786 (updated 13:41 UTC).
dar_rows tops out at 12-17 (partial; flagged by 6.245's closed-day rule).

## Hypothesis verified
6.246's tail re-check re-reads the last 8 days via withDarAutoFallback; the LifeLenz tier includes the open day;
nothing filters it (6.245's detector judges closed days only, on purpose); Movers and the badge anchor on max(date).

## Pre-6.246 on a FRESH (non-cached) load
Measured with the real loader against the same fixture with the fix removed: a fresh load (no `since`) ALSO returned the
open-day LifeLenz stub (hourly-fallback path and rollup-tail path share the same withDarAutoFallback call). So this was a
latent bug the cache masked: the delta path never carried today. 6.246 exposed it for returning devices. Nothing that worked
regressed: today's partial row is the only thing removed, and it was never on the cached path.

## Layer chosen: (a) at the loader, fallback-tier rows only
`_dropOpenDayFallbackRows` (supabase.js) applied at all three places fallback rows are produced for qsrActSummaryRows
(tail re-check, rollup tail, hourly fallback). Drops rows with `_src` (lifelenz/manual) and dt >= businessDate() (4am rule).
Why (a) not (b): ~15 readers pick/anchor on max(date) or sum a range (Movers, salesRecon badge, data-age label, projection
actual, leaderboard, pulse, swing...). Capping each is a wide, easy-to-miss edit; one drop at the source covers them all and a
daily row for an unfinished day is partial by definition. Why fallback-only: QSRSoft's own rollup/hourly rows carry no `_src`
and, if its intraday pull is ever resumed, may legitimately carry today; this keeps that door open.
Intraday "today so far" views read the hourly loaders (darRows / loadDailyActivity...), not this summary -- confirmed by
grep: none of the summary's today-aware consumers depended on a fallback-tier today row on the cached path (the normal path).
Not changed: dar_rows/lifelenz raw readers, the 6.245 closed-day rule.

## Healing already-poisoned phones
Tail watermark key bumped to `mf_qsr_act_tail_watermark_v2` so every device re-checks once; the re-check REPLACES its window
(`replaceFrom`) so a cached open-day row is removed.

## Tests
`src/__tests__/dispatch-open-day-act-rows-2026-12-18.test.js` (5 of 6 fail without the fix): fresh load, tail re-check,
cached poisoned row replaced, 2:00 AM (yesterday still open -> dropped, day before kept), 4:01 AM (closed -> kept),
real AtAGlance (as-of day, no -9x%, no behind count, badge reconciles).
