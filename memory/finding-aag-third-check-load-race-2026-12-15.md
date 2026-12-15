# At-A-Glance "third check" (Duet cards 1 / 6 / 8) — consumer-side load race — 2026-12-15 (v6.149, Osei)

Follow-up to `finding-ataglance-loading-race-watermark-commit-2026-12-15.md` (v6.143, the PRODUCER
side: don't advance a watermark unless the merge committed) and to the "Still open" paragraph of
`finding-qsr-act-summary-rollup-tail-fill-2026-12-15.md` (v6.146). Observed on v6.146, desktop.

## How it was measured (reusable harness recipe)
Real app, real data, no deploy: `npm run dev` on :4319 (`AuthGate` bypasses on localhost) + Playwright
(`/opt/pw-browsers/chromium`) with a **fresh browser context per load** and every `*/rest/v1/*` request
re-issued from Node with the service-role key (`route.fetch({headers})`, UA overridden — `sb_secret_`
keys are refused from a browser UA), `/auth/v1/user` faked to the owner's profile id, `/functions/v1`
aborted. Read-only. Snapshot `document.body.innerText` every ~1.5 s and regex the tiles. **Gotchas:** run
ONE load at a time (3 parallel loads tripped Supabase 429s and 70 s T1s); restart Vite after any
`git checkout`-style file swap (its transform cache served stale base code and produced a bogus
"fix did nothing" run); never print the key (`curl -v` is rightly blocked).

## Card 8 — what a pre-fix fresh load actually showed (one load, 1.5 s resolution)
- `No data loaded — Upload Operations Report` rendered continuously from ~17 s to ~57 s.
- `N stores at red model health` read 9, then 1, then vanished as streams landed.
- Digital Mix `0.00% / 0/27 stores reporting digital` for ~10 s (Ledger rows not flushed yet; `lab`
  channel rows with dtSales but no mop/kiosk made `digitalSec` non-null with zero digital), then
  `36.05% / 27/27`.
- Patch Heatmap counter walked `1/5/22` → `14/9/5` → `20/8/0` critical/watch/clean over the same load.
- Net Sales walked `$1,918,060` → `$1,788,788` when the T1 flush landed.
Cause: AtAGlance rendered every tile against whatever subset of `ds` existed at that instant.

## Card 1 — root causes, each measured
1. **Consumer race.** Startup stages push `setDs` updaters into a queue; `_flushDs()` applies them at
   T1/T2/T3. Nothing made a flush wait for `performFullIDBRestore` to seed `ds`. Flush on a null `ds`
   drops everything (`if(!prev) return prev`) and the restore's later `setDs(restoredDs)` replaces `ds`
   wholesale with the stale OPFS snapshot. → `dsSeedRef` gate, awaited before every flush and before the
   loadLaborRows / labor_analysis_daily / launch-plan merges.
2. **T3 behind T2's slowest stage.** `ctrl_rows`/`ops_rows` are now the ONLY live source of Controls OT
   hours (qsr_cash_sheet / qsr_labor_summary are schedule-paused), but T3 started only after all ~46 T2
   stages finished (measured T2 stage durations in one clean load: lifelenz 22 s, voiceDaypart 26 s,
   smgComments 27 s, scheduleVariance 27 s, qsrsoftFob 28 s, jobHours 30 s, daypartActivity 35 s,
   lifelenzDar 35 s, **complianceAudit 54 s**). Controls tile at 95 s of a load: `OT Hours 0.0h`.
   → T3 starts after T1 and settles on its own completion.
3. **`since` delta + frozen rollup** (the v6.146 flagged item): `loadQsrActSummary` skips its dar_rows
   tail-fill on a `since` call; `qsr_daily_activity_rollup` has no rows after 2026-11-17; so a returning
   browser (November-ending cache + watermark) gets `[]`, hits `if (since && !rows.length) return`, and
   never gets December. → `_stQsrsoftActSummary` redoes that call as a full load when
   `qsrActCacheBehind(cache, delta)` (newest day older than 2.5 days). The loader itself untouched.
4. **Service tile never read the MCP stream.** `qsr_mcp_service_time_stats` holds 162 store-days for
   Dec 9-14 (all 27 stores). `svcEffective` layered qsrActSummaryRows/opsServiceRows/glimpse/opsRows only,
   so R2P and DT Parked had no post-pause source at all. MCP `r2p`/`dt_pct_pull_forward` are EXACT vs
   QSRSoft's own DAR-derived values (2026-11-16, 3 stores: r2p 95.0389/141.3711/75.6622 vs
   95.0/141.4/75.7; park 0.1342/0.0750/0.1364 identical). Added as the LOWEST layer.
   (dar_rows `r2p` gc-weighted is only within 3-7% and LifeLenz `avgFcServiceTime` is a different
   definition entirely — 133 s vs 95 s — so neither was used.)
   DB reference for the Service OEPE done-when: Dec 9-14 MCP `oepe_no_park` plain avg 157.49 s,
   trans-weighted 159.01 s; glimpse `oepe` plain avg 158.48 s (what the tile shows, 158 s).
5. **Critical path.** `_t2Home` = all T2 stages except the 11 in `T2_BACKGROUND_STAGES`; `homeReady`
   needs only those. `_t2`/`cloudStreamsReady` unchanged.

## Card 6
Hover now = that tile's figures; counter excludes closed stores (Lindsay-Wal-Mart 18213 closed
2026-11-10 was the 28th cell against 27 patch members — `supervisorGroups()` already filters closures,
the cell list did not); patch tiles carry the member split and say their totals exclude Controls (the
dollar-weighted patch rollup leaves Controls out BY DESIGN, so a patch can read healthy while 0 of its
stores are individually clean).

## Open / not fixed (do not re-diagnose from scratch)
- **Net Sales is source-dependent, not load-dependent**, for Dec 9-14: sales_ledger_daily all_net_sales
  $1,957,434; labor_analysis_daily-merged laborRows $1,918,060; qsrActSummaryRows via
  withDarAutoFallback's LifeLenz tier $1,788,788; raw dar_rows $2,509,438 (store 3708 12/12: dar_rows
  $21,770 vs ledger $12,752). withDarAutoFallback is the coordinator's lane (v6.148).
- Closed store 18213 is still in `stores` (28) for the Tolerance tile, "projection commits", model
  health — only the heatmap was fixed here.
- `leaderboard`/`service` are gated on `homeReady` (they read the MCP stream, a T2 stage).
