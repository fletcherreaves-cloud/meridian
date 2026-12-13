---
name: finding-location-selector-sweep-2026-12-05
description: "Two UI-consistency backlog items (location-picker mode sweep, unstyled <select> cleanup) -- what was actually found vs the backlog's stale premise, and the exact remainder"
metadata:
  node_type: memory
  type: finding
---

# Location-picker + dropdown-cleanup sweep (2026-12-05)

Two queued UI-consistency items, dispatched together (same flavor of work): `memory/project-backlog.md`
§A (location-selector mode sweep, Queued 2026-11-01) and the `_selectStyle` promotion from
`memory/finding-ui-consistency-audit-2026-11-07.md` (Notes 73 #2). Both are "measure the real
current state first" items — this is the measurement, and what followed from it.

## Item 1 — Location-selector mode consistency: already resolved, nothing to fix

The dispatch brief, following the 2026-11-01 backlog entry, said 5 panels were still on the
cluttered `mode:'full'` pill-dump and that `eom-dashboard.js` disagreed with itself internally.
**Re-grepped every `h(LocationSelector, …)` call site in `src/views/` + `src/components/`
(48 call sites, every `mode`/`variant`/`multi` combination read directly from source) on
2026-12-05. That premise is now stale — all of it was already fixed, by other dispatches, between
2026-11-01 and today:**

- `eom-dashboard.js` — both its main-header `locationSlot` (line ~3428) and its EOM Digest modal's
  inline Scope selector (line ~4083) are `mode:'progressive'`. The self-inconsistency the backlog
  described (full header + progressive modal) is gone; `git blame` dates the header's current
  `mode:'progressive'` to the same point other dispatch #225 work landed.
- `visit-readiness.js`, `weekly-count-status-report.js`, `count-timing-report.js`,
  `missed-count-report.js` — all four are now `mode:'full', variant:'dropdown', multi:true`.
  `git blame` dates these to 2026-11-16 and 2026-11-30 (both after the 2026-11-01 backlog
  snapshot) — a compact multi-select dropdown (quick-add `<select>` + "N selected" label +
  All/Clear), not the flat pill wall the backlog described.

**The literal flat-pill-dump shape (`mode:'full'` default + `variant:'pills'` default, no
`multi`) exists in exactly ONE place in the whole app: `above-store-onepager.js`.** That one is
deliberate, not drift — its own comment and `src/__tests__/dispatch-160-panel-contract.test.js`
pin pills specifically ("button hierarchy... instead of the old dropdowns") because the panel
used to have a clunky multi-`<select>` UI, pills replaced it, and a dropdown conversion was tried
once during the app-wide dropdown rollout and reverted after that test caught it. **Do not touch
this panel for this or any future location-selector sweep without first re-reading dispatch
#160's reasoning** — converting it would UNDO a fix, not extend one.

One more pre-existing, already-documented exception: `analytics.js`'s Food Cost
all/ok/fl/`storeId` `<select>` is hand-rolled, not `LocationSelector`, because its value shape
(a district-weighted-average toggle) doesn't map onto `{level,id}` without a translation layer —
flagged out-of-scope by dispatch #188, not revisited here (would be "a real conversion, not a
drop-in swap," per that panel's own comment).

**Net result: zero code changes for item 1.** `memory/project-backlog.md` §A updated in this
same commit to mark it ✅ RESOLVED (re-measured 2026-12-05), with the original 2026-11-01 table
kept in a collapsed `<details>` block for history rather than deleted, per this repo's own
"measure, don't reason" / "fix the stale doc in the same pass" convention.

**⚠️ Follow-on 2026-12-13 — the pills shape itself still had a real, separate bug, now fixed;
re-read this before touching `above-store-onepager.js`'s LocationSelector again.** Owner
screenshotted the one-pager's location row and reported it as an undifferentiated wall: all of
All Locations/states/patches/stores in one flex-wrap run with no tier separation at all — a
genuine readability bug in `LocationSelector`'s own default `mode:'full'`+`variant:'pills'`
(single-pick) render, **not** a reason to convert this panel off pills (dispatch #160's pin above
is unchanged and still correct — pills stays the right variant here). Fixed in
`src/components/PanelControls.js`: each populated tier (State/Patch/Group/Store) now renders in
its own row with a small uppercase label (`_tierLabel`, same treatment the `checklist` variant's
state-group header already used), instead of one shared flex-wrap div. The sibling `multi:true`+
default-`variant` branch (still no live caller, per this file's own measurement above) got the
identical fix so it doesn't drift from the single-pick one. Tests:
`src/__tests__/dispatch-location-selector-tier-labels-2026-12-13.test.js`. Same dispatch also
converted `analytics.js`'s `DateRangeReport` ("Date-Range Comprehensive Report") off its own
hand-rolled "All Stores" button + flat `stores.map(...)` row — a genuine duplicate-of-the-shared-
component case this file's own sweep never looked at, found separately — onto the real
`LocationSelector` (`multi:true`); see `src/__tests__/dispatch-daterange-report-locationselector-
2026-12-13.test.js`.

## Item 2 — Unstyled `<select>` cleanup: shared style exported + 8 call sites converted

`memory/finding-ui-consistency-audit-2026-11-07.md` (Notes 73 #2, 2026-11-07) found 113 hand-rolled
native `<select>` call sites across 37 files, no shared style, and planned: promote
`PanelControls.js`'s private `_selectStyle` to an export, then convert call sites opportunistically
(never a 113-call-site mechanical sweep in one pass — explicitly flagged as disproportionate risk
for a cosmetic change).

**Step 1 — done.** `src/components/PanelControls.js`: `_selectStyle` promoted to
`export const simpleSelectStyle = {...}` (same literal values — `background: var(--surf)`,
`border: .5px solid var(--bdr)`, `borderRadius: var(--r)`, `color: var(--text)`,
`fontSize: '11px'`, `padding: '4px 8px'`). `const _selectStyle = simpleSelectStyle;` kept so
every existing internal caller (`DateRangeControl`'s dropdown variant, `LocationSelector`'s
dropdown variant / quick-add select) is byte-identical, zero behavior change.

**Step 2 — converted 8 call sites across 6 files**, prioritizing the audit's own named
self-inconsistent example plus its concrete style-drift examples:

| File | Call site(s) converted | Why this one |
|---|---|---|
| `event-impact.js` | header toolbar event-type `<select>` (was `fontSize:'11px', borderRadius:5, padding:'4px 7px'`) | The audit's named self-disagreement case — this file had TWO selects 29 lines apart with different values. This is the toolbar one. |
| `customer-complaints.js` | status-filter `<select>` | One of the audit's two near-matching clusters |
| `graded-visits.js` | visit-type-filter `<select>` | Other half of that same cluster (byte-identical to customer-complaints.js pre-fix, now both read the one shared constant instead of two independent copies) |
| `count-timing-report.js` | mode `<select>` + trend-periods `<select>` (2 call sites) | Named in the audit's style-cluster table |
| `fob-reference-table.js` | metric-picker `<select>` | Named in the audit's style-cluster table, paired with count-timing-report.js as a "loosely agreeing" cluster that should read one shared source instead |
| `delivery-reconciliation-panel.js` | remit-period `<select>` | Found while re-grepping for literal `simpleSelectStyle`-identical inline objects — a free, zero-risk dedup (values were already byte-identical) |

**Deliberately NOT converted — a real difference, not drift:** `event-impact.js`'s per-row
`storeType` `<select>` (inside a `<td>`, line ~125) is a dense table-cell control
(`fontSize:'10px', padding:'2px 4px'`), legitimately smaller than a toolbar filter to fit inline
editing in a tight row. Forcing it to the toolbar's `simpleSelectStyle` would make every row
taller for no reason — this is the "exceptions of when they have to be different" the owner's own
framing (quoted in the 2026-11-07 audit) carves out, not a style bug to converge.

**Honest remainder — NOT converted, left exactly as the 2026-11-07 audit found them:**
105 call sites across 31 files (113 total minus the 8 above), spanning the rest of `src/views/`
and `src/features/`. Same opportunistic plan as that audit's own: convert a file's selects the
next time it's touched for something else, not a dedicated mechanical sweep. The three named
style clusters in that audit's table are now partially converged (the two pairs it called out are
done); nothing else was touched. The audit's flagged-but-unsized fourth category (tab/pill-row
switchers — no shared component at all) is also untouched; it still needs its own dedicated
grep-and-categorize pass before any fix, per that file's own recommendation.

## Verification

- `npx vitest run` — see PR description for the exact pass count measured on this branch.
- `npm run build` — must pass clean (panel-contract + Dev Rules standing rule).
- No data logic touched anywhere in this dispatch — scope was strictly the picker/dropdown markup
  and its wiring, per instruction.
