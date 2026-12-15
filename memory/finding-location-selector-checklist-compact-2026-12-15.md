# Location selector checklist: compact layout (owner, live, 2026-12-15)

Owner: "still multiple panels like this for selector. not good at all. can we please resolve this"
(screenshot: Daily Performance Scorecard, panel id `report`, `DateRangeReport` in `analytics.js`).

## What was wrong (read from code, then rendered)
`LocationSelector` `variant:'checklist'` (`src/components/PanelControls.js`) rendered each
Patch/Operator/Group/Store as a full-width row with a 16px circle inside
`maxHeight:280; overflowY:auto`. With real data (7 patches, 4 operators, 28 stores) the PATCH tier
and its header alone filled the 280px, so Operator / Group / all Stores were below an invisible
scroll. Tall sparse column, inconsistent with the pill/select toolbar above it.

## What changed
- Tiers (Patch/Operator/Group): wrapping chip toggles, `_pillStyleSolid(on)`, label `Name (n)`.
- Stores: per-state CSS grid `repeat(auto-fill,minmax(min(150px,100%),1fr))`, small checkbox box with
  a CSS-drawn tick, label clamps to 2 lines (full text in `title`).
- NO inner scroll / maxHeight. Every section is in normal flow; the host panel/modal scrolls.
- Kept: `+ Add group...`, All, Clear, "N selected", `toggleLocs`, `role:'checkbox'`, `aria-checked`,
  `data-kind`. Added: `data-section`, `data-grid`, `data-checklist-body`, tabIndex + Enter/Space.

## Measured (headless Chromium, harness mounting the real component with the real 27-store
## STORE_NAMES/INV_ORG_COORDS + one custom group; the sandbox has no Supabase data so the live
## panel itself has an empty store list here)
- 1100px: 4 grid columns, body 688x591. 400px: 2 columns, body 368x863, `scrollWidth == innerWidth`.
- 7 patch + 4 operator + 1 group chips and 28 store items all present at both widths.
- Old code at same data: Patch tier + header consumed the whole 280px box.

## Callers (all fixed at once by the shared component)
34 `variant:'checklist'` call sites in 26 view files + `ReportShell.js` (`locationMulti` opt-in, used by
custom-report-builder). See the PR body for the list.

## Not changed / noticed
- Stores with no `INV_ORG_COORDS` entry have no state, so full-mode checklist never lists them (same
  as before; reachable only via All). Not widened here.
- `LocationGroupPicker.js` (group editor: tabs + search, own `maxHeight` scroll lists inside
  `ModalShell`) and `admin.js` `LocationsEditorModal` (already an auto-fill grid) and `calendar.js`
  event-tag chips are hand-rolled lookalikes, left alone: not trivial swaps.
