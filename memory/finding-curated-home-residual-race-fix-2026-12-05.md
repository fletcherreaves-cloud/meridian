# Curated Home residual race — the follow-up fix + measurement (2026-12-05)

Follow-up to `memory/finding-curated-home-race-fix-2026-12-05.md` (v5.918, PR #2172, merged),
whose own "What's still open" section named the gap this dispatch closes. That file's own
writeup is NOT edited here, per CLAUDE.md's citation-rot rule — this file stands alone and
cross-references it by name.

## What v5.918 left open (restated, not re-derived)

v5.918 gated `CuratedHomePanel`'s flag-dependent body on `cloudStreamsReady` (App.js's T1+T2
signal — true once the full auto/cloud stream load has landed in `ds`) and measured 7/8 fresh
Playwright-probe runs converging post-fix. Its own "What's still open" section named two gaps
`cloudStreamsReady` doesn't cover, both read by `assembleBriefStoreData`
(`src/features/morning-brief.js`, the function Curated Home's flag scan reads data through):

1. The standalone `loadLaborRows()` Supabase merge (`App.js`, its own `useEffect`, fired once on
   mount) — never chained into T1/T2/T3 at all, a genuine fire-and-forget race against
   everything else including `cloudStreamsReady` itself.
2. T3 (`fobRows`/`opsRows`/`ctrlRows`) — chained to start only AFTER T2 resolves
   (`_t2.then(() => Promise.all([...T3 stages]))`), while `cloudStreamsReady` is set true
   immediately in T2's OWN `.then()`, registered and resolving BEFORE T3 has even started.

## The third gap (found during this dispatch's own investigation, confirmed by reading the code)

The assignment that produced this follow-up flagged a candidate third gap for verification:
`ds.peaksSvcRows`, also read directly by `assembleBriefStoreData` (the per-store `peaks` filter)
and by `computeStoreNorms`/`getLatestBriefDate` (both also in `morning-brief.js`). Confirmed real,
by reading `src/engine/metric-source.js` directly:

- `peaksSvcRows` IS a `LAZY_FILL_SOURCES` entry (`metric-source.js`'s own comment: added in the
  2026-11-20 egress audit, because the manual "3 Peaks" upload's eager load — 15,612 rows, 400
  days back — was pure dead weight for every recency-filtered consumer once the upload itself
  stopped 2026-06-30). It loads ONLY once some consumer calls `ensureLazyFill('peaksSvcRows')` —
  a completely separate, consumer-triggered timer, independent of App.js's T1/T2/T3 orchestration
  entirely. `_triggerLazyFill` (`metric-source.js`) kicks off a fetch, flips `_lazyState[src]` to
  `'pending'`, and on resolution calls `_lazyFillHook.setDs(...)` — a React state update that
  happens whenever the fetch happens to land, with zero coordination with T1/T2/T3.
- `CuratedHomePanel`'s own `useMemo(() => computeMorningBrief(ds, briefDate, darByLoc), [ds, ...])`
  (curated-home.js:476) runs on EVERY render — including while `bodyReady` is false — so it is
  itself what first calls `ensureLazyFill('peaksSvcRows')` (via `computeStoreNorms`), the instant
  this panel first mounts. That means the fetch starts at mount, not before, and a probe that
  settles before it resolves can still catch the panel between pre-fetch and post-fetch renders.
- **Practical impact today, measured, not assumed:** the 3-Peaks manual upload stopped
  2026-06-30, so every recency-filtered read against `peaksSvcRows` (8-week window in
  `computeStoreNorms`, 3-day window in `assembleBriefStoreData`'s own `peaks` filter) already
  returns empty whether or not the lazy-fill has resolved by render time, for any `targetDate`
  near "today." `getLatestBriefDate`'s own max-date calc also includes `peaksSvcRows`, but since
  `ctrlRows`/`laborRows`/`qsrActSummaryRows` already carry a more recent date in every real
  session, the (stale, pre-June) peaksSvcRows dates never win that `Math.max` either way. So this
  specific gap is NOT what produced the 1/8 differing run either before this fix or in v5.918's
  own 8-run post-fix probe — but the MECHANISM (a genuinely separate, uncoordinated load timer,
  racing render) is real and would start mattering again the moment the 3-Peaks upload resumes,
  or for any other `peaksSvcRows` consumer with a wider date window. Closed anyway, on the same
  reasoning CLAUDE.md's own "manual sourcing is always temporary" and "never break working
  features" rules argue for — not left as a known near-miss.

## The fix

Additive, per the assignment's explicit instruction not to widen `cloudStreamsReady` itself
(`PerformanceReviewsPanel` already depends on its current T2-only timing, dispatch #159) or
invent a bigger architectural change without flagging it first. Three new pieces, one new
composition:

1. **`src/engine/metric-source.js` — `onLazyFillSettled(src, cb)`.** A reactive "this
   `LAZY_FILL_SOURCES` entry has finished its one fetch attempt" notification, additive to the
   existing `pending`/`loaded`/`error` state machine. Fires `cb` once `_triggerLazyFill`'s loader
   promise settles (resolves OR rejects — "settled" the way a Promise settles, not "succeeded";
   without the reject case, a failed fetch would wedge the new readiness signal permanently
   false). Fires `cb` IMMEDIATELY, synchronously, if the source is not currently `'pending'`
   (already settled, or never triggered at all, e.g. no Supabase client configured so the loader
   was never called) — the same non-wedging-fallback shape every other startup-readiness flag in
   `App.js` already uses for that case (`setCloudStreamsReady(true)` when `!supabase`). NOT
   itself a trigger — pairs with `ensureLazyFill(src)`, called first.
2. **`src/app/App.js`:**
   - Eagerly calls `ensureLazyFill('peaksSvcRows')` in the same startup effect that wires
     `configureLazyFill`, instead of leaving it to whichever consumer happens to mount first —
     starts that fetch at the same moment as T1/T2/T3, narrowing the window rather than just
     detecting it.
   - Three new state booleans: `laborMergeSettled` (flipped in a `.finally()` on the
     `loadLaborRows()` merge chain, and also in the `!supabase` early-return branch so it can
     never wedge permanently false in dev/offline, mirroring `cloudStreamsReady`'s own handling
     of that branch), `t3Settled` (flipped right after `await Promise.allSettled([_t2, _t3])`,
     which never rejects, so this always fires once T3 finishes), `peaksSvcSettled` (flipped by
     `onLazyFillSettled('peaksSvcRows', ...)`).
   - `computeCuratedHomeReady({cloudStreamsReady, laborMergeSettled, t3Settled, peaksSvcSettled})`
     — a small, pure, EXPORTED function (same convention as this file's other exported helpers)
     that ANDs all four. Exported specifically so it is unit-testable without mounting the whole
     `App` component — the test calls the real function the render path calls, not a
     reimplementation of its logic.
   - `CuratedHomePanel`'s render site now passes `dataReady:curatedHomeReady` in place of
     `dataReady:cloudStreamsReady`. `cloudStreamsReady` itself, and `PerformanceReviewsPanel`'s
     own `dataReady:cloudStreamsReady` wiring a few lines above it, are UNCHANGED.
3. **`src/views/curated-home.js`** — no logic change. `CuratedHomePanel`'s `dataReady` prop and
   its `bodyReady = dataReady` gate are exactly as v5.918 left them; only the header comment
   above the prop was updated to describe what App.js now threads in.

### `ds.glimpseRows`/`ds.cashRows` — checked, confirmed out of scope

The assignment asked to verify these too, including whether a periodic `mergeEmailReportDelta`
call races independently of `cloudStreamsReady`. Checked directly: `mergeEmailReportDelta`
(`App.js`) has exactly ONE call site in the whole file, and it is INSIDE `_stCloudEmailReport`
itself — one of T1's 5 stages (`await Promise.all([_stMonthlyTargets(), _stYearlyTargets(),
_stCloudEmailReport(), _stOpsReportStream(), _stQsrsoftActSummary(60)])`, fully awaited before T2
starts). There is no second, separate "periodic refresh" effect calling it again later — the
"periodic" framing in the assignment turned out to describe this same single T1 stage, not an
additional one. T1 is already fully covered by `cloudStreamsReady`'s existing T1+T2 scope, so
`glimpseRows`/`cashRows`/`salesLedgerRows` were never a gap here. No change needed.

## Verification

**Pre-fix reproduction** (own throwaway Playwright probe, `browser.newContext()` per iteration,
dismiss the onboarding tour, `networkidle` + 12s settle, read `body.innerText()` — same shape as
both prior dispatches' probes), run against the CURRENT code (post-v5.918/v5.919, pre-this-fix),
8 fresh runs:

- 7/8 runs identical: `28 stores · 1 needs attention` / "1 of 28 stores in your district is
  flagging Manager Not Actively Managing Floor" (Durant-US Hwy 70/22) — the same flag v5.918's own
  probe found.
- 1/8 runs: a genuinely incomplete render (no stores/attention line at all, much shorter
  `innerText`) — the same class of failure both prior dispatches described.

This matches v5.918's own post-fix measurement (7/8 identical, 1/8 differing) almost exactly,
confirming the residual race is real and reproducible before writing any new code.

**Post-fix probe**, 10 fresh runs: **10/10 identical** — `28 stores · 1 needs attention` / "1 of
28 stores in your district is flagging Manager Not Actively Managing Floor", every run. The only
byte-level difference found between any two full-page dumps at this point was an unrelated
transient "⏳ Parsing &lt;filename&gt;…" progress indicator for an in-progress background email-report
import job (a different file name mid-cycle each time) — not part of this race, and not something
this fix touches.

**Full unit suite**: 992 test files / 9044 tests passed (`npx vitest run`), both before committing
this fix (confirming no regression from the fix itself) and as part of final verification. The
`happy-dom` `AbortError` teardown stack traces in stderr are the same pre-existing noise the
v5.918 finding file already documented as unrelated.

**`npm run build`**: clean, within the eager-payload budget (745.61 KB gzip vs 850 KB budget, no
material change — `curated-home.js` stays a lazy chunk).

**New regression test**
(`src/__tests__/dispatch-curated-home-residual-race-2026-12-05.test.js`, 11 tests): covers
`computeCuratedHomeReady`'s AND-composition (true only once all four signals are true; false on
any one of the four alone; a dedicated "revert check" test that reimplements the OLD v5.918
composition inline and shows it would wrongly report ready) and `onLazyFillSettled`'s four cases
(fires on resolve, fires on reject, fires immediately if already settled, fires immediately if
never triggered). Confirmed non-vacuous by two deliberate temporary reverts — one of
`computeCuratedHomeReady`'s body back to `cloudStreamsReady` alone (5 of 11 tests then failed),
one of the two `_notifyLazySettled(src)` call sites inside `_triggerLazyFill` (2 of 11 tests then
hung/failed) — both reverts correctly caught, both restored before the final commit.

**Visual-regression suite** (`npm run test:e2e:visual`): **7/7 passed**, including Curated Home's
own clipped header baseline (`curated-home-header.png`), unchanged — this fix never touches the
header chrome that baseline covers. (One unrelated transient failure was hit and resolved along
the way: a concurrent station's `v5.919` fix for a cold-`?panel=curated-home`-deep-link null-`ds`
crash had not yet been rebased in when the visual suite was first run here, which is not part of
this fix and is now picked up by rebasing onto the latest `origin/main`.)

## Files touched

- `src/engine/metric-source.js` — `_notifyLazySettled`, `onLazyFillSettled`.
- `src/app/App.js` — `computeCuratedHomeReady` (exported), `laborMergeSettled`/`t3Settled`/
  `peaksSvcSettled` state + their settle points, eager `ensureLazyFill('peaksSvcRows')`,
  `CuratedHomePanel`'s render site now passes `dataReady:curatedHomeReady`.
- `src/views/curated-home.js` — header comment only, no logic change.
- `src/__tests__/dispatch-curated-home-residual-race-2026-12-05.test.js` — new regression test.
- `src/app/changelog/5.920.js` + regenerated `src/app/changelog-latest.js`.
