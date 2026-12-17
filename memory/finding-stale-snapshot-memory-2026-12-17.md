# Stale-snapshot / second-open memory (2026-12-17, v6.242)

Trigger: production 6.237 white-screened on mobile; coordinator rolled back to 6.234. Hypothesis to test: #2572's snapshot-behind-watermark full reload makes a phone pay fresh-device peak on every open, and a kill before the OPFS save lands loops.

## Measured (prod builds, Playwright iPhone-15 profile, desktop Chromium, owner-sized throwaway user, JS heap peak, 3 runs unless noted)
Second open, pending-report ingest neutralised (EMPTYPR, i.e. a device whose reports are already synced, as in production):
| commit | fresh | second open |
|---|---|---|
| e18c0832 (6.234) | 1068 median | 603 |
| 00c093af (#2572) | 1258 | 606 |
| fa598468 (main 6.237) | 1057 | 602 |
**No commit after 6.234 raised the healthy second-open peak.** The 844-942 MB second-open numbers quoted earlier came from the same harness WITHOUT EMPTYPR: the harness blocks writes, so every open re-ingested the pending PDFs. Harness artifact, not a regression. (Measure with EMPTYPR for pass 2+.) MCP tables are ~1k rows each: negligible, although they do full-load whenever a watermark exists because they are never in the snapshot.
Stale snapshot (all 16 watermarks aged past the snapshot, `STALE=1`), main: stale open 1288 / 1060 MB, then the NEXT open is healthy (604-636 MB, zero watermark commits): it converges in one open IF the page survives until the first snapshot write closes. Measured first save close at 16-19 s, first watermark commit at the same moment, peak at 32-53 s. A kill before ~16 s (slower on a phone) leaves everything behind and the next open repeats the full reload: the loop is possible, not reproduced on desktop.

## Root cause of the peak
`_opfsWrite` did `.map(strip)` over every stream (a full second copy of ~100k rows) and one `JSON.stringify` of everything, 4 times per open, and saves OVERLAPPED (2.5 s timer vs multi-second writes). Measured heap peaks coincided with the save closes. Also a correctness hazard: with overlapping writes the one that closed last won the file, so an older ds could overwrite a newer one AFTER the newer one's watermark committed.

## Fix (src/db/index.js)
- chunked write: same JSON, 1500 rows at a time, no whole-snapshot copy or string; `opfsLoad` unchanged.
- one write at a time (`_enqueueWrite`/`_pumpWrites`); requests during a write collapse into ONE follow-up of the newest ds and their waiters settle with that write, so #2572's guarantee (watermark only after a snapshot that includes the data is durable) holds.
## Result (same harness, 3 runs)
fresh 1057 -> ~735; stale open 1060-1288 -> 730-770; healthy second open ~600 -> 520-590. Stale device still converges in one open. Not reached: the ~700 target on stale (median ~733); first snapshot save still lands ~15 s in.
## Not reproduced
The 6.237 white screen itself (desktop Chromium never crashes; iOS WebKit not measurable here).
