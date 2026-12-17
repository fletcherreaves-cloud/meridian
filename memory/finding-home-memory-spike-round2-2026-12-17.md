# Home memory spike, round 2 -- 2026-12-17 (Osei). Stacked on #2569 (claude/home-memory-spike).

## Harness (same as round 1)
Throwaway owner user (role owner, accessible_locs null; created and DELETED, auth + profile confirmed gone), production build via `vite preview` on 127.0.0.1, Chromium + iPhone 15 descriptor
(WebKit not installed here), reads only (writes answered locally), 4 requests in flight so Supabase never 429s, 40 s window per pass, 3 runs per build, median and max.
Pass 1 = fresh device (first load; also ingests ~100 email + ~50 manual reports after settle). Pass 2 = second open on a device whose reports are already synced (the harness answers
pending_reports with [] in pass 2 -- without that, the harness re-ingests the PDFs every load because its blocked writes never set `processed`; that artifact inflated round 1's "after" numbers).
"Until settle+3s" = peak while Home loads and renders; "after" = peak during the post-settle ingest/scanner.

## Result (peak JS heap, MB; base = #2569 tip, mine = this branch)
| | base median / max | mine median / max |
| second open, total | 800 / 822 | 636 / 692 |
| second open, until settle+3s | 607 / 711 | 596 / 603 |
| fresh device, total | 1,390 / 1,392 | 1,056 / 1,079 |
| fresh device, until settle+3s | 1,390 / 1,392 | 640 / 764 |
| fresh device, after settle (150-report ingest) | 1,115 / 1,222 | 1,056 / 1,079 |
Target (about 700 MB): MET for the second open (max 692). NOT met for a fresh device's first load: the load itself is now 640-764 MB, but the post-settle ingest of ~150 reports (xlsx/PDF parse, retained workbook data) peaks ~1.05 GB.
(Round 1 / #2569 base on the same harness before the pending_reports fix: second open 1,150-1,250 MB.)

## What changed (output identical; tests compare against the old behaviour)
1. opfsSaveSoon (db/index.js): the ~14 startup-stage `opfsSave(next)` calls (each a full strip + JSON.stringify of ds, ~120-225 MB of garbage per call) now coalesce -- latest ds wins after 2.5 s, flushed at once on pagehide / hidden, superseded by any immediate opfsSave.
2. scanAllPairs: pair arrays only kept for pairs that clear the effect-size floor (golden-file test against the pre-change output); Pearson computed over reusable Float64Array scratch (no {x,y} per candidate pair); per-metric key counts computed once instead of two Object.keys() per pair (was ~257 MB).
3. Scanner Pulse: 12 s after Home settles AND an idle callback (was 3 s).
## Tried and dropped
- Batching the post-settle report ingest (6 reports per handleFiles): measured WORSE (second open 1.5 GB median) -- every handleFiles call saves; reverted to the single sequential pass.
- (4) concurrency cap, tested on the base build, one run each, pass 2 / pass 1 total: cap 12 = 796 / 1,351; cap 4 = 800 / 1,390; cap 2 = 805 / 1,195. A lower cap shaves a little off the fresh-device load and nothing off the second open. It does NOT flatten the spike, so "everything answering together since 10:00" is not the main driver. Not shipped.
## Not done
- (1) computeEventFactors "run once": already memoised on input references in #2569 (a flush that does not replace laborRows/userEvents/pmixRows reuses it); a cheap data-version key would not change that.
- (3) Home render at homeReady: a 7 s allocation profile right after homeReady showed only ~950 MB total, led by opfsSave (now coalesced); no whole-ds derived structure per tile stood out.
- (5) fresh-device ingest retains workbook data (~1 GB peak): needs parse-and-drop per report inside handleFiles, a bigger change.

## How Fletcher can check (Mac Chrome Task Manager)
Chrome menu > Window > Task Manager (or Shift+Esc). Open meridianbi.vercel.app in its own tab, reload, and watch the "Memory footprint" and "JavaScript memory" columns for that tab through the first 60 s. Before the fix the JS memory climbs past ~1.3 GB around the time the tiles fill in; the target is to stay near 700 MB on a second open.
## Safari Web Inspector on the iPhone
iPhone: Settings > Apps > Safari > Advanced > Web Inspector ON. Mac: Safari > Settings > Advanced > Show features for web developers. Connect the iPhone by cable, open the page on the phone, Mac Safari > Develop > [iPhone name] > meridianbi.vercel.app. Timelines tab > record "JavaScript Allocations" + "Memory" while the page loads; the Memory graph's top-line is the footprint iOS kills on.
