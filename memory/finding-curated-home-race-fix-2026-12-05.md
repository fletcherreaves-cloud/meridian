# Curated Home cloud-data race — fix + measurement (2026-12-05)

Companion to `memory/finding-visual-regression-2026-12-05.md`'s "determinism finding" section,
which found the race but left it as an explicit follow-up ("a separate, larger investigation...
left untouched"). This dispatch is that follow-up. The visual-regression suite's own clipped
screenshot for Curated Home is a deliberate, permanent workaround for a *test* harness limitation
and was **not** touched here — this fix is for the real race underneath it, which is a product
bug independent of whether any test happens to catch it.

## Reproduction (measured before writing any fix)

An 8-run fresh-browser-context Playwright probe against `?panel=curated-home` (own throwaway
script, same shape as the original finding's — `browser.newContext()` per iteration, dismiss the
onboarding tour, `networkidle` + a settle wait, read `body.innerText()`), run against the
unmodified code:

- Run 1: `28 stores / 1 need attention` — "1 of 28 stores in your district is flagging Manager
  Not Actively Managing Floor" (Durant-US Hwy 70/22)
- Run 2: identical to Run 1
- Run 3: **no sidebar row count at all and no attention/pattern text** — a genuinely incomplete
  render caught mid-settle
- Run 4: **no flagged pattern, all-clear** — a different real outcome from the identical URL

Same class of non-determinism the original finding described (different flag presence/count on
reload of the identical URL), now reproduced against The Bridge — the new district-altitude
default format (`DEFAULT_FORMAT_BY_ALTITUDE.district`), which the original finding's probe
predates (it measured the old Checklist-default render). The underlying cause is the same either
way: `CuratedHomePanel`'s `brief`/`scopedBrief` (`computeMorningBrief` → `buildCuratedHomeItems`)
is a pure function of whatever rows have landed in `ds` at render time, and that set of rows is
not stable across fresh loads.

## Root cause

`computeMorningBrief`'s `assembleBriefStoreData` (`src/features/morning-brief.js`) reads the
labor/controls/glimpse/cash/peaks cloud streams directly off `ds`, not through
`metric-source.js`'s auto-first helpers. `App.js` assembles `ds` through several independently
racing stages (T1/T2/T3, plus some fire-and-forget effects outside that staged chain at all — see
"What's still open" below). Curated Home is a **lazy-loaded** panel (`lazyPanel()`), so by the
time its chunk has fetched and the component mounts, different amounts of that staged loading
have completed on different page loads purely from network/scheduling timing — the flag engine
itself is deterministic given its inputs; the inputs were the moving part.

## The fix

Reused the exact existing precedent for this same race, rather than inventing a new signal, per
CLAUDE.md's "check whether a helper exists before writing one": `App.js`'s `cloudStreamsReady`
state (true once **T2** — the full auto/cloud stream load — resolves) is already threaded into
`PerformanceReviewsPanel` as a `dataReady` prop, gating `KPITab`'s own `canAutoFill`
(`performance-reviews.js`, dispatch #159) for the identical "component renders real data before
the cloud streams it depends on have landed" failure mode.

1. `src/app/App.js` — `CuratedHomePanel`'s render site now also passes `dataReady:cloudStreamsReady`.
2. `src/views/curated-home.js` — `CuratedHomePanel` accepts `dataReady = true` (default true, so
   any render path or test that never passes it — this panel had 40+ pre-existing tests — keeps
   working exactly as before). A new `bodyReady` constant gates every format's actual
   flag-dependent body (`GamePlanFormat`/`ShiftScoreboardFormat`/`PatchPlanFormat`/`BridgeFormat`/
   `OperatorLedgerFormat`, and the generic Checklist/Bullets/Narrative renderer) behind it, with a
   plain "Still loading live data from the cloud…" message in its place while not ready. The
   stable header chrome above it (Huddle banner, format picker, scope tag, Count Follow-Up
   prompt) is untouched in either state — this is deliberate, since the visual-regression suite's
   clipped baseline for this panel depends on exactly that chrome staying stable, and this fix
   must not need to touch that workaround.

### Why `bodyReady = dataReady`, not `!!ds?.loaded && dataReady` (performance-reviews.js's literal gate)

The assignment that produced this fix pointed at `performance-reviews.js`'s `canAutoFill =
!!ds?.loaded && dataReady` as the precedent and explicitly asked to verify the condition shape
against this component rather than copy it blind. Checked both halves before deciding:

- `ds.loaded` flips true off the local IDB restore alone (`App.js`), well **before**
  `cloudStreamsReady` ever can — by the time this lazy-loaded panel's own chunk has fetched and
  mounted, `ds.loaded` is already true in every real session. It adds no protection against the
  actual race this fix closes. `computeMorningBrief` itself already defaults a null/undefined
  `ds` to `{}` internally (its own comment cites exactly this panel, from the earlier "Curated
  Home set as the default landing panel" dispatch), so there's no crash risk here needing a
  separate `ds?.loaded` guard the way `performance-reviews.js`'s own crash history justifies for
  *its* gate.
- Every one of this panel's 40+ pre-existing tests (`curated-home-panel.test.js`,
  `curated-home-game-plan.test.js`, `curated-home-bridge.test.js`, `curated-home-patch-plan.test.js`,
  `curated-home-operator-ledger.test.js`, `curated-home-shift-scoreboard.test.js`,
  `curated-home-phase2-2026-11-07.test.js`, `curated-home-view-as-scope-2026-11-08.test.js`,
  `dispatch-gameplan-*-2026-11-11.test.js`) mounts with a plain `ds: {}` fixture and asserts real
  flagged content renders immediately, with no `loaded` field and no awareness of this prop.
  Measured directly: adding `ds?.loaded` to the gate broke 40 of them (all failing the same way —
  the real content never appeared because `ds.loaded` was never set in the fixture). Dropping it
  and gating on `dataReady` alone restored all 992 test files to passing, with no loss of
  protection against the actual race (which `dataReady` alone already closes for the T1/T2
  portion — see "What's still open").

## Verification

- **Pre-fix probe** (above): 3 distinct outcomes across 4 fresh runs — reproduced the real
  non-determinism before writing any code, per CLAUDE.md's "measure it, don't reason about it."
- **Fix applied**, full suite re-run: **992 test files / 9044 tests passed**, 0 failures (one
  `happy-dom` `AbortError` teardown stack trace in stderr, same pre-existing noise the
  visual-regression finding file already documented as unrelated).
- **`npm run build`**: clean. Eager payload 745.46 KB gzip (budget 850 KB, 104.54 KB headroom) —
  `curated-home.js` stays a lazy chunk (`lazyPanel()`), so this change adds nothing to the entry
  bundle.
- **New regression test**
  (`src/__tests__/dispatch-curated-home-cloud-race-2026-12-05.test.js`, 4 tests): mounts the real
  `CuratedHomePanel` with `dataReady:false`/`true`/omitted, mirroring dispatch #159's own
  `dispatch-159-review-autofill-button-gate.test.js` two-case shape. Confirmed against a
  deliberate temporary revert (`bodyReady = true` unconditionally) that 2 of the 4 new tests fail
  with the real (premature) content visible instead of the loading message — the standing "would
  this verification still pass if the change were reverted?" bar, applied and actually checked,
  not just asserted.
- **Visual-regression suite** (`npm run test:e2e:visual`): **7/7 passed**, including Curated
  Home's own clipped header baseline (`curated-home-header.png`) — unchanged, as expected, since
  this fix never touches the chrome that baseline covers.
- **Post-fix probe**, 8 fresh runs, 12s settle (longer than the original 5s, since `dataReady`
  can take longer than a short settle window to flip): **7 of 8 runs identical**
  (`28 stores / 1 need attention` — the same "Manager Not Actively Managing Floor" flag every
  time); **1 of 8 runs differed** (an all-clear/0-flag render). This is a large, measured
  reduction from the pre-fix spread (3 distinct outcomes in 4 runs, including a genuinely
  incomplete/empty render) — but **not a full elimination**, and this file says so plainly rather
  than overclaiming. See the next section for exactly why, and what closing it fully would need.

## What's still open — NOT fixed here, and NOT claimed fixed

`cloudStreamsReady`/`dataReady` is set true once **T2** resolves (`App.js`, ~L3680-3712). Reading
`App.js` closely while verifying this fix surfaced that **not every stream Curated Home's
`assembleBriefStoreData` reads is actually covered by T2**:

- The labor cloud-merge (`App.js`'s `loadLaborRows().then(...)` effect, ~L2106) is its own
  standalone `useEffect`, fired once on mount and never awaited as part of the T1/T2/T3 staged
  sequence at all — it is a genuine fire-and-forget race against everything else, including
  `cloudStreamsReady` itself.
- T3 (the "manual-fallback backfill" stage — the controls/ops/FOB rows this same assembly
  function reads) is chained to run **after** T2 resolves (`_t2.then(() => Promise.all([T3
  fobRows, T3 opsRows, T3 ctrlRows]))`), and `cloudStreamsReady` is set true immediately on T2
  settling, **before** T3 has even started, let alone finished.

Either of these landing after `dataReady` flips true, but before this component's one-time render
of the now-ready body, reproduces a smaller version of the exact same race this fix closes for
T1/T2 — this is the most likely explanation for the single differing run in the 8-run post-fix
probe above, though it was not isolated further (e.g. by instrumenting exact resolve timestamps)
within this dispatch's scope.

**Deliberately not fixed in this pass**, per the assignment's own explicit instruction not to
improvise a bigger change than the named precedent: `cloudStreamsReady` is shared, load-bearing
infrastructure that `PerformanceReviewsPanel` already depends on at its current T2-only timing,
and widening its meaning (or adding a second "every source is settled" signal) is exactly the
"something broader than gating on `cloudStreamsReady`" the assignment asked to flag rather than
improvise. A follow-up task has been filed to close this fully (see the task queue /
`spawn_task` note from this session) rather than silently expanding this fix's blast radius.

## Files touched

- `src/app/App.js` — threads `dataReady:cloudStreamsReady` into `CuratedHomePanel`'s render site.
- `src/views/curated-home.js` — `dataReady` prop, `bodyReady` gate, `LoadingBody` component, and
  the five format-branch + one generic-branch render sites gated on it.
- `src/__tests__/dispatch-curated-home-cloud-race-2026-12-05.test.js` — new regression test.
- `src/app/changelog/5.918.js` + regenerated `src/app/changelog-latest.js`.
