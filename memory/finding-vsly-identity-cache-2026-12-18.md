# Lever 5: identity-keyed vs-ly indexes + memo, metric-source index (v6.257, 2026-12-19)

## Measured first (6.255, prod build, iPhone profile, 3 runs, CPU profile + counters)
- The suspected cause (metric-source's per-ds day index rebuilt on every setDs) is real but small: each source indexed 10-15x per open, ~0.35-0.42 s of 9-14 s longtasks.
- The big cost was `matchedVsLY`: 1.1-1.6k calls per open, 72% with inputs identical to an earlier call (same six source-array identities, locs, range, kind), each re-scanning whole
  qsrActSummaryRows/laborRows per store with a toISOString per row (~1.2-1.4M date-key calls per open).  ~2.0-3.0 s of wall time under the profiler, ~1.6-2.0 s of it repeats.
  Call sites: At-a-Glance sections (about 14 calls per section x up to 27 stores) and per-store grids that recompute on every ds change.

## Change
- `vs-ly.js`: rows indexed ONCE per source-array identity (WeakMap: loc -> [{k: ISO day, r}], order kept so first-wins/last-wins are unchanged); `autoFirstDaily` and `matchedVsLY` memoized on
  the identities+lengths+first/last row ids of the six arrays they read plus loc/range/kind (bounded Map, 1500 entries, oldest evicted); `matchedVsLY` returns a copy so callers never share the memoized object.
  `firstRealTradingDate`/`lyQuality` use the same index.  Same LY rules (364-day shadow, own-LY partial guard, ledger LY) and the same 4am-day behaviour: only WHERE rows are looked up changed.
- `metric-source.js`: `_srcIdx`/`_srcDates` cached by source-array identity (WeakMap) instead of non-enumerably on ds.

## In-place mutation audit (before any cache)
Grepped every `push/pop/shift/unshift/splice/sort/reverse/fill` and `.length =`/index assignment on the 20 metric source arrays, and row-field assignments (`r.sales =`, `r.date =` ...).
Only hits: `engine/pipeline.js` buildDS/mergeDS pushes, which operate on FRESH copies (`[...existing.laborRows]`) before the ds is published (reads inside buildDS happen after the pushes);
`_fresh*Rows.push` in App.js are local arrays.  No sort/splice/index/length writes and no row-field writes on source rows (price-change-impact/promo-roi mutate their own local objects).
Defence in depth: an index entry is dropped and a memo key changes when an array's length or first/last row changes (catches an in-place push/pop/splice/shift); a middle-element in-place edit would NOT be seen,
and none exists today.  Loaders replace arrays (`{...prev, [src]: rows}`), which is a new identity and a clean miss.

## Tests
`dispatch-vsly-identity-cache-2026-12-18.test.js`: randomized equality against a frozen copy of the uncached 6.255 implementation (`fixtures/vs-ly-uncached-reference-6.255.js`; padded/unpadded locs, partial LifeLenz days,
an open business day); identical calls read rows once; a new array recomputes while an untouched source is not re-read; in-place push/splice detected; memo bounded; metric-source index keeps/refreshes correctly.
Note: `dispatch-liveops-fallback-banner` fails in the 00:00-04:00 business-day window (clock dependent, unrelated; same on main).
