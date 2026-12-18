# Home white-on-scroll, 6.243 vs 6.234 -- 2026-12-18 (Osei)

Trigger: 6.243 (326679f1) white-screened on the owner's iPhone while scrolling At a Glance past Patch Heatmap; coordinator rolled back to 6.234 (e18c0832).

## Harness (rebuilt; the old one had no scroll)
Prod builds served by `vite preview` on 127.0.0.1, Chromium + iPhone 15 descriptor (WebKit/iOS not available here), throwaway owner user (tenant copied from an existing profile, created and DELETED afterwards), reads only, 3 requests in flight, `EMPTYPR` on pass 2 (a device whose reports are already synced). Pass 1 loads and fills OPFS; pass 2 is measured: wait for settle (+3 s), then scroll the scrolling DIV 0.8 viewport per step, 2.5 s per step, to the bottom (about 25 steps, scrollHeight about 9,400 px). Heap = performance.memory.usedJSHeapSize sampled every 250 ms; long tasks via PerformanceObserver; CPU via CDP Profiler on non-minified builds. 3 runs per build.

## Result 1: no memory difference between 6.234 and 6.243
Peak heap over load + full scroll (MB): 6.234 = 691 / 794 / 714; 6.243 = 724 / 739 / 692. Same shape both builds: 230-320 MB at step 1, climbs to 620-790 around steps 3-10 (about 22-50 s after navigation), then collapses to about 240-260 MB and stays flat for the rest of the scroll (including past Patch Heatmap). No blank steps (text length never dropped), no page crash. The resolver (#2566) is NOT the cost: `officialTargetsForLoc`/`tolMergedTarget` measured 37 us/call (27 stores x 120 target fields), about 400 calls per At a Glance recompute = about 15 ms; it does not appear in the CPU profile's top self-time at all. Per-function CPU diff 6.243 vs 6.234 (2 profiles each): nothing over about 1 s except `_opfsWrite` (#2580 chunked writes, replaces `opfsSave`, net -0.6 s) and `scanAllPairs` run-to-run noise.

## Result 2: what DOES block the main thread while the owner scrolls (both builds)
Longest non-idle run in the profile, both builds: `scanAllPairs` (Scanner Pulse, At a Glance) as ONE 2.3-3.9 s task starting about 12 s after settle (it is gated at settle + 12 s + idle callback, i.e. exactly when someone starts scrolling). Second: At a Glance's homeReady render, 1.9-2.4 s in `useMemo` -> `metricSeriesWithSource` (unchanged, NOT fixed here). Desktop figures; a phone is several times slower. A page whose main thread is blocked shows blank where you scroll into unpainted area (WebKit paints tiles on the main thread), which fits "white below Patch Heatmap" without any memory kill. Not proven on iOS: unproven hypothesis, no WebKit here. It also does not explain why 6.234 held on his phone; it was likely just not scrolled during that window (last night's test was open, wait 30 s, reopen).
runtime_error_reports empty + ended_cleanly=false + last_state visible is consistent with either a memory kill or a hung renderer; this data cannot separate them.

## Fix (6.244)
`signal-registry.js`: `scanAllPairs` body is now a generator (`_scanAllPairsGen`) that yields between metrics, every 24 pairs and every 6 spearman results. `scanAllPairs` drives it synchronously (output identical; golden file `scan-golden-2026-12-17.json` still passes, all other callers unchanged). New `scanAllPairsAsync(ds, opts, {sliceMs:12, yieldFn, isCancelled})` hands back a macrotask (MessageChannel) every 12 ms. At a Glance's Scanner Pulse uses it.
Measured after (3 runs): longest task over 1 s dropped from 2.6-5.0 s (6.234/6.243) to 2.25 s max (the At a Glance render, unchanged). Peak heap NOT lowered: 799 / 772 / 675 MB vs 6.234's 691 / 794 / 714 (noise; target "at or below 6.234" is met only in the sense of equal). Do not claim a memory fix.
Tests: `scanner-cooperative-2026-12-18.test.js` (7; async == sync == golden, hands back many times, real macrotask yields, cancel, no ds); `dispatch-home-memory-gates` now mocks `scanAllPairsAsync` and fails if the Pulse goes back to the synchronous sweep (verified by reverting). Full suite 12,967 passed; eager budget 732.24 KB of 850.

## Left alone / next
- At a Glance's homeReady render (1.9-2.4 s of `metricSeriesWithSource` memos at once) is still one long task. Next candidate: stagger the heavy memos or gate lower tiles by IntersectionObserver.
- Resolver memo not added: measured about 15 ms, and result objects are mutated downstream in places, so a shared cache is a risk for no measured gain.
- Real answer needs the phone: Safari Web Inspector (Timelines > CPU + Memory) while scrolling 6.244 on the iPhone, or a staged 6.244 on his device.
