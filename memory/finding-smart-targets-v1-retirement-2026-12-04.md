# Retiring the dormant Smart Targets v1 engine turned out to not be simple (2026-12-04)

The owner answered "yes, retire it" to a Decision card framed as: dead code, no nav entry, zero
risk. That framing was incomplete, caught mid-execution rather than after.

## What was actually there

`src/features/smart-targets.js` (`SmartTargetPanel`, `computeSmartTargets`, modal key
`smart-targets`) genuinely had no reachable nav entry (`panel-registry.js` marked it
`kind:'internal'`) and no live UI affordance ever set `modal==='smart-targets'` — confirmed by
grep, not assumed. That part of the original framing was correct, and it's now fully removed:
the file, its App.js import/state/render wiring, and its panel-registry entry.

## What the framing missed

1. **`trendSlope` (one of its 6 exports) was a real, live dependency** of
   `src/engine/fob-reference.js`'s trend-arrow logic — and it is NOT the same function as
   `src/engine/smart-targets.js`'s (the v2 engine's) same-named export: v1's version returns a
   slope *normalized to a per-4-period fraction of the series mean*; v2's returns a raw OLS
   slope in the series' own units. Deleting the file wholesale would have silently broken FOB
   Reference's trend arrows (wrong units feeding the same `|slope| < 0.02` deadband check).
   Relocated as `_relativeTrendSlope`, deliberately renamed and commented to prevent exactly
   this confusion recurring, with 2 new genuine up/down-direction tests added to
   `fob-reference.test.js` (the existing coverage only exercised the flat/deadband case).

2. **A real, owner-requested feature was built here and never actually delivered.** The
   owner asked, 2026-11-04: *"Under Smart Targets, let's expand the lookback periods
   available... pre-defined options as well as a custom option."* That request was fully
   implemented and tested (`computeSmartTargets`'s 5th `lookbackWeeks` param,
   `dispatch-smart-targets-lookback-2026-11-04.test.js`) — inside the unreachable v1 panel.
   The live panel (`src/views/smart-targets.js`'s `SmartTargetsPanel`, the one with a real nav
   entry) still only offers 3 fixed presets (60/90/180d), no custom option, a month after the
   request. **It never reached the owner.**

   Delivered fresh against the live panel instead of porting the dead v1 math: `windowDays`
   there was already a generic, unvalidated numeric parameter threaded through the whole
   engine, so this was a small, safe UI addition — a "Custom…" option on the existing lookback
   `<select>` plus a bounded (7–730 day) number input — not a port of v1's different
   cascade-based computation model. New test file:
   `dispatch-smart-targets-lookback-2026-12-04.test.js` (4 tests, all passing).

## Test files affected

- Deleted (tested only the retired code, no live surface protected):
  `dispatch-smart-targets-lookback-2026-11-04.test.js`, `smart-targets-numeric-helpers.test.js`.
- Trimmed (kept the describe blocks protecting real, live components; removed only the
  ones exercising the dead panel/function):
  `dispatch-167-tpph-scheduled-target.test.js` (kept the `ProjectionWorkflow` block, which
  independently reconciles against `computeScheduleSummary` and never depended on the v1 file),
  `dispatch-1221-target-merge-chain-sweep.test.js` (kept the `AtAGlance`/`FOBAnalysisPanel`
  blocks, which test separate fixes made in the same GH #1221 sweep).
- `ratchet-modal-backdrop-bypass.test.js`'s `CEILING` lowered 39→38 (the retired panel held one
  of the counted hand-rolled backdrops; the test's own error message names this as expected
  "ratchet upkeep," not a bug).

## Verification

Full suite (983 files / 8951 tests) green, two full runs — one real pre-existing flake
(`dispatch-141-retention-rollup.test.js`) confirmed unrelated by running it in isolation both
with and without this change (passes cleanly either way; only misbehaves under full-suite
ordering, a pre-existing issue, not introduced here). Build clean, eager payload actually
shrank slightly (removing the dead file helped: 742.51 KB vs. the prior 748.43 KB).

## The actual lesson

A Decision card I write is only as good as my own investigation behind it. "No nav entry" is a
necessary check, not a sufficient one for "safe to delete" — a file can be unreachable as a UI
and still hold a live shared utility, and dead code can still contain a request that was never
really closed out. Measure what a file's exports actually do before asking the owner to approve
deleting it, not just whether a user could click their way to it.
