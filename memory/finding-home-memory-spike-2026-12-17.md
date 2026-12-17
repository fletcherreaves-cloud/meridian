# Home white screen / "Aw, Snap" code 5 -- memory spike, 2026-12-17 (Osei)

## What was measured (throwaway owner user, role owner, accessible_locs null; production build via `vite preview` on 127.0.0.1; iPhone 15 descriptor in Chromium -- WebKit is not installed here; reads only, writes answered locally; requests throttled to 4 in flight so Supabase did not 429; user + profile DELETED afterwards)
Peak `performance.memory.usedJSHeapSize`, 40 s window, owner-sized data (DOM ~1,900 nodes once Home renders):
| build | first open | second open |
| 17fc0eb2 main (6.228) | 1,419 MB | 1,465 MB |
| c704b03f (the rollback target, 6.226) | 1,454 MB | 1,366 MB |
| 40e1d615 (6.221) | 3,523 MB | 1,411 MB |
| 966bf535 (6.219, before every suspect) | 2,604 MB | 1,381 MB |
Runs where Supabase answered 429 never loaded the full data (peak 130-250 MB) and are NOT comparable -- that is why the first bisect looked clean.
=> Every build back to 6.219 spikes >1.3 GB on owner-sized data. #2543 / #2558 / #2549 / #2559 did NOT introduce it, and the rollback target has the same peak.
Nothing crashed in desktop Chromium (no OOM; the live set after GC is ~230-370 MB). A white screen on iPhone / Aw Snap on a Mac is consistent with a ~1.4 GB transient, but I did NOT reproduce a crash, and WebKit/iOS jetsam was not measured.

## Why it started today (not proven)
org_events is unchanged (1,115 rows, last write 12-15), the big tables did not jump today, so (b) "a table grew" has no evidence. (a) fits: the RLS wrap + indexes (applied 15:26 UTC) and #2553 made every stream answer fast and TOGETHER, so the garbage from all of them lands in one burst instead of trickling in behind 500s/timeouts.

## Where the churn is (CDP sampling heap profiler incl. collected objects, second open, 30 s, non-minified build)
total allocation 11.8 GB (main). Top allocators: computeEventFactors (Date - Date valueOf + filter/map/sort per event; ~1.2 GB per call, called on every ds flush by At a Glance's weekProjections), scanAllPairs (Scanner Pulse; ~680 MB, ran the moment ds.loaded flipped), forecastAdaptiveDI/ewmaWindow (~370 MB, 189 forecastDay calls per weekProjections), streamFreshness/_latestDateOf (~340 MB, full-row scan every render), _stOrgEventsHydration 179 MB, spearman 130 MB, supabase processResponse 160 MB (JSON, unavoidable).

## Changes (output identical; tests)
1. utils/events.js computeEventFactors: numeric timestamps + Float64Array baselines, naive factors memoised on (laborRows ref + length, userEvents ref, pmixRows ref); the closure pass is NOT cached. Compared against a verbatim copy of the old implementation.
2. at-a-glance.js: Scanner Pulse waits for allStreamsReady + 3 s (was 50 ms after ds.loaded); weekProjections returns null until homeReady (its only consumer tile is already homeReady-gated).
3. stream-freshness.js _latestDateOf: per-array cached max date (exact; falls back to the full scan if a future-dated row exists).
Result (same harness): cumulative allocation 11.8 GB -> 9.6 GB (second open, 30 s, before change 3). Peak heap on desktop Chromium did NOT drop below ~1.1-1.4 GB (1,244 / 1,413 MB in the last run; run-to-run noise is +-150 MB because V8 collects lazily on a big-RAM desktop). Not "well under 1 GB". Be honest about that: this lowers the churn, it is not proven to keep an iPhone tab alive.

## Not done / next
- Remaining top allocators: scanAllPairs itself (now late), forecast ewmaWindow (needs a per-store memo of the DI window), the one-shot AtAGlance render when homeReady flips (DOM 465 -> 1,735 at once), the fresh-device ingest (100 email + 50 manual reports parsed after settle: ~+200 MB on a new device).
- Verify on the phone with Safari Web Inspector (Timelines > JavaScript Allocations) or a Mac Chrome Task Manager during load.
