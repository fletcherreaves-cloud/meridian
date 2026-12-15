# At-A-Glance loading-race cluster — 2026-12-15 (Osei)

## The ask
Duet (external production review) flagged a cluster of At-A-Glance home-screen symptoms, all
dated the same day as v6.140's large PM-branch merge:

1. Digital Sales tile reads 0% with "0 of 27 stores reporting," despite `cash_sheet_daily`
   carrying ~$481k in MOP+kiosk sales for Dec 9-13.
2. Service and Controls tiles show Nov 10-17 data instead of the current week (Dec 9-13), even
   though "Service should read `qsr_mcp_service_time_stats`, which has real data through Dec 14."
3. R2P (park rate) is still blank.
4. Numbers change between page loads with no user action — Digital Mix 29.83% then 0.00%
   ("still 0% after 80s"), Controls & Integrity showing December then Nov 11-17, District Health
   67 then 76, tolerance status "23 red of 25/28" then "10 red of 15/28."

Dispatch mandate: these read as a data-loading race / stale-data-persisting-past-refresh class
of bug, not a wrong-data-source bug (Briggs owns two confirmed wrong-source bugs in this same
file's Sales&GuestCounts tile and Store Leaderboard — not touched here). Reuse an existing
ready/settle-flag mechanism if the class of problem matches; never invent a parallel one.

## What was measured (not assumed)

**The underlying tables are NOT missing or stale.** Queried live production Supabase
(`oiajpwdcihgvhofntjcn`) directly for Dec 9-13:

| table | rows | locs | mop | kiosk | deliv | net | newest `updated_at` |
|---|---|---|---|---|---|---|---|
| `sales_ledger_daily` | 135 | 27 | $326,185.41 | $155,180.22 | $127,308.75 | $1,677,178.35 | 2026-12-15 16:19:57Z |
| `cash_sheet_daily` | 135 | 27 | (same, different column shape) | | | $1,677,178.35 | 2026-12-15 16:19:57Z |

Full 5-day × 27-store coverage, real digital sales, `updated_at` timestamps from the same day
this was investigated. The data was never missing or wrong — ruling out a data-sourcing
explanation for symptom 1 specifically and pointing straight at the loading path instead.

**The real mechanism (traced in `src/app/App.js`, not guessed):**

`ds` is `React.useState(null)` — it starts `null`. It is seeded exactly once, by
`performFullIDBRestore`'s own `setDs(restoredDs)` call (`App.js` ~2224), which fires from its
own top-level `React.useEffect(()=>{ performFullIDBRestore(); },[])` (~2292). The T1/T2 startup
loader (the effect starting ~2389, which does the tiered `_stXxx` network fetches) is a
**separate** top-level effect with **no ordering guarantee** against the restore effect's async
completion — `_stLifelenz`'s own 2026-11-21 comment already documents this exact cross-effect
race for the watermark **read** side:

> "this stage and performFullIDBRestore's OPFS restore fire from two SEPARATE top-level
> useEffects with no guaranteed ordering between their async completions"

That comment solved the read side (watermark lives in localStorage, synchronous, no race) but
every one of the ~16 watermark-delta-sync "pilot" call sites still carried the **write side's
unfixed twin**: each one computed its new watermark and called
`localStorage.setItem(KEY, newWatermark)` **before** its matching
`setDs(prev => { if (!prev) return prev; ...merge...; return next; })`. When
`performFullIDBRestore` loses the race (plausible, and demonstrably more likely the more pilots
exist side by side — each pilot shrinks its own fetch to a small delta while
`performFullIDBRestore`'s own IDB-read cost is unchanged or grows with the cache, which is
exactly what changed between v6.139 and v6.140's "a full day's worth of separately-reviewed
PRs"), `prev` is `null`, the updater's guard bails out, and the freshly-fetched delta is
**silently dropped from `ds` for the rest of that session** — but the watermark had **already
advanced**. Every later delta-sync (same session's retry, or the next login) then asks the
server only for rows newer than a point that was **never actually merged in**, so the real data
isn't merely stale — it is unrecoverable from this device until the source table itself advances
past that watermark again on its own.

This single mechanism explains all four symptoms:

- **Symptom 1 (Digital Sales 0%/"0 of 27")**: `_stCloudEmailReport`'s `salesLedgerRows`/
  `cashRows` merge (feeds `at-a-glance.js`'s `channelRows` → `digitalSec`) lost the race; the
  watermark advanced anyway, so the tile has nothing to show and nothing left to ask for — not
  "still loading," which is why it stayed 0% after 80s.
- **Symptom 2 (Service/Controls stuck on Nov 10-17)**: `_stQsrMcp`'s
  `qsrMcpServiceTimeStatsRows` merge (and `_stCloudEmailReport`'s `glimpseRows`/`cashRows` for
  Controls) lost the race on some earlier load, corrupting the watermark; the stale Nov 10-17
  snapshot that was already in OPFS from a prior session is all that's left to show, and no
  later load can recover it because the delta-sync keeps asking past the real data.
- **Symptom 3 (R2P blank)**: `_stQsrsoftActSummary`'s `qsrActSummaryRows` merge — the field
  `at-a-glance.js` layers `r2p` from first — lost the same race.
- **Symptom 4 (numbers flip between loads)**: exactly what you'd see from a race: the load where
  `performFullIDBRestore` wins shows correct data; the load where it loses (or where the
  watermark was already corrupted on a prior loss) shows stale/zero data, with nothing the user
  did in between.

## The fix

Additive, ~16 call sites in `src/app/App.js`, one shared helper:

```js
export const _commitWatermark = (key, value) => { if (value) { try { localStorage.setItem(key, value); } catch {} } };
```

Every pilot (`_stLifelenz`, `_stLifelenzJobHours`, `_stLifelenzAttendance`, `_stScheduleVariance`,
`_stComplianceAudit`, `_stEmployeePerformance`, `_stPayrollReadiness`, `_stLifelenzDar`,
`_stHmeDt`, `_stQsrMcp`'s two reports, `_stSquadle`, `_stQsrsoftActSummary`,
`_stCloudEmailReport`'s three streams) now calls `_commitWatermark(KEY, newWatermark)` **from
inside** its `setDs` updater's success path — after the `if (!prev) return prev` guard, right
alongside the existing `opfsSave(next)` call — instead of calling `localStorage.setItem` before
`setDs` at all.

The watermark now advances **if and only if** the merge actually committed to `ds`:
- **Success path (restore already landed)**: byte-for-byte unchanged — same watermark value,
  same tick, same `opfsSave`.
- **Race-loss path (restore hasn't landed yet)**: the watermark is left untouched, so the next
  attempt (the next T1/T2 cycle in the same session, a later login, or a manual Data Manager
  "↻ Sync") naturally re-asks for the same delta instead of silently skipping it forever.

**No existing settle-flag's meaning or timing was touched.** `cloudStreamsReady`,
`curatedHomeReady`, `laborMergeSettled`, `t3Settled`, `peaksSvcSettled` are all unchanged — this
is a different, lower-level mechanism (producer-side: whether a fetched delta is allowed to be
permanently lost) from what those consumer-side ready flags gate (when a panel may render
against `ds`). The two classes are related (both are about the same `ds`-starts-`null` /
restore-vs-live-fetch race family) but distinct: the settle flags answer "is it safe to read `ds`
yet," while this fix answers "did a write to `ds` actually happen, and should its side effect
(the watermark) be allowed to advance."

## Verification

9 new tests in
`src/__tests__/dispatch-ataglance-loading-race-watermark-commit-2026-12-15.test.js`:

- 3 unit tests on `_commitWatermark` itself (writes on truthy value, no-ops on falsy, swallows a
  write failure).
- 3 tests that directly simulate the race using the REAL exported `maxUpdatedAt`/
  `mergeEmailReportDelta`/`_commitWatermark`: one reproduces the OLD order and shows the
  `sales_ledger_daily` delta is lost permanently across a simulated restore-loses-the-race
  sequence (a second sync attempt gets 0 rows back because the watermark already covers the
  lost data); one shows the NEW order self-heals (watermark stays put on the loss, a retry once
  `ds` exists gets the real rows and the watermark finally advances); one confirms the success
  path (restore wins the race) is unchanged between old and new order.
- 3 structural-guard tests that read the live `src/app/App.js` source text directly (same
  convention as `sync-failure-watch.test.js`) and assert no `localStorage.setItem(...WATERMARK_KEY`
  call exists outside `_commitWatermark`'s own definition, and that every `*_WATERMARK_KEY`
  constant is committed via `_commitWatermark` somewhere in the file.

**Revert-checked**: stashed the `App.js` fix (keeping the new test file) and re-ran the suite —
8 of 9 tests fail against the pre-fix code (the 1 passer is the "swallows a write failure" unit
test, which doesn't depend on call-site ordering). Confirms the tests exercise the actual fix,
not just a reimplementation of the idea in isolation.

Full suite: 1194 files / 11498 tests passing. Build clean, 815.00 KB gzip eager payload (budget
850 KB, 35 KB headroom — unchanged from v6.142's 815.05 KB, since this fix only reorders
existing code, adding no new imports or chunks).

## Not fixed here / scope boundaries

- **Sales&GuestCounts tile / Store Leaderboard sales tab** — not touched. Briggs's parallel
  dispatch owns two confirmed wrong-data-source bugs there; this fix is a different bug class
  (loading race, not wrong source) and this station's own mandate was to leave `salesSec`/the
  leaderboard's sales tab alone. That said: `_stQsrsoftActSummary`'s `qsrActSummaryRows` is also
  one of the inputs those use, and this race could plausibly have been *contributing* to
  symptoms there too (a dropped merge looks the same whether the consumer is At-A-Glance's R2P
  or the Leaderboard's sales column) — worth Briggs re-checking whether any of their "wrong
  source" symptoms also partially resolve now that this race is fixed, since the two bug classes
  can produce overlapping symptoms on a shared stream.
- **Patch Heatmap `pSales`/`pLY`** (`pipeline.js`) — Marlowe's v6.142 fix is unrelated code
  (`pipeline.js`'s `buildStore()`, never touched here) and that PR's own writeup already
  correctly flagged this exact flicker cluster as NOT explained by its own fix and routed it to
  this station. No shared root cause beyond both bugs surfacing the same day post-v6.140 merge —
  Marlowe's was a wrong-source bug in a completely different file; this one is a cross-effect
  startup race in `App.js` affecting many streams at once. Said explicitly in this fix's
  changelog entry so the two are not conflated going forward.
- **The ~16 pilots fixed here are not exhaustive of every `setDs(prev=>{if(!prev)return prev})`
  call site in `App.js`** (there are 32+ total, per the file's own "Startup fires ~32
  independent setDs() calls" comment). Only the ~16 that carry a **watermark** (and therefore
  can corrupt themselves permanently across reloads) were in scope — a non-watermarked stage
  that loses this same race just shows stale/blank data for one load and retries fully next
  time (self-healing by construction, no persistent corruption), which is a materially smaller
  problem. The standalone `loadLaborRows()` merge effect (my own station's prior PR, #2176) is
  one of those non-watermarked ones and was already separately chained into
  `laborMergeSettled`/`curatedHomeReady` for a different reason (CuratedHomePanel's own render
  gate) — untouched here, still correct.
