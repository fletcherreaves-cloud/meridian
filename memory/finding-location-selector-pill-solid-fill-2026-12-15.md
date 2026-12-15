# Location selector re-audit (owner, live, 2026-12-14/15) — what was actually wrong, measured

Owner's message, verbatim: *"location selector work needs the same rigo[r]. still wrong here, and
still lots not converted."* Two screenshots of the Opportunity $ drill-down panel (`💰 Opportunity
$` → Month to Date), callback to dispatch #72 (location-picker consistency sweep) and task #206
("Continue solid-fill rollout beyond AAG"). Standing instruction from the coordinator: **do not
report anything as fixed without actually rendering it and looking at it.**

## Reproduction (real app, headless Chromium, `?panel=opportunity-dollars`, real production data
via the dev server's existing Supabase anon key — AuthGate bypasses auth on localhost)

Screenshot before any change matched the owner's description exactly: `+ Add group…` native
`<select>`, then `All` / `Clear` / `All stores` toolbar, then a `PATCH` list (Amanda Estrada (3),
Ashley Podraza (3), Brad Denley (7), …) and an `OPERATOR` list below it, each row a plain circle +
label.

## Traced the real code first (per the dispatch's own instruction not to guess)

`src/views/opportunity-dollars.js` already imports and uses the shared `LocationSelector`
(`src/components/PanelControls.js`) with `variant:'checklist', multi:true` — confirmed before this
dispatch started, and still true. So "still wrong" is **not** "this panel was never converted" —
the PATCH/OPERATOR circle rows are `LocationSelector`'s own `checklist` variant (`tierRow`/
`circleIndicator`), a custom-styled `<div role="checkbox">`, never a raw `<input type="radio">`
(confirmed: zero real radio inputs anywhere in `src/`, `grep -rn "type: 'radio'"` only matches
QSRSoft Forms *data-model* fixtures, a `type:'radio'` question-type string in test data, not a DOM
element). The circle-selection idiom itself is also not a bug — it's the owner's own explicit,
live 2026-12-08 request ("change the location picker to the one i like please — a per-store row
with a selection CIRCLE next to it"), extended to Patch/Operator/Group tier rows by his own
2026-12-14 follow-up, both already shipped in commit `6b0f12da` (same day, before this dispatch's
HEAD). Clicking a Patch row filled its circle solid gold and highlighted the row — functionally
correct, confirmed by screenshot (`02-opportunity-patch-selected.png` equivalent, re-verified
live).

## The real, measured bug: a stale (pre-Daybreak) pill style sitting one screen below a converted one

Computed styles, scoped to the panel's own toolbar (not the topbar, which has its own same-text
"All" button and produced a false read on the first pass of this measurement):

| Element | Computed `background` | Computed `border-color` |
|---|---|---|
| Panel's "All" pill (LocationSelector checklist toolbar) — **before fix** | `rgba(255, 90, 31, 0.1)` | `rgba(245, 158, 11, 0.4)` |
| Topbar "All" pill (shell.js's OK/FL/All scope filter, `CapsuleToggle`) | `rgb(10, 10, 10)` (solid) | n/a (no border) |

The topbar scope filter sits directly above the panel content in the exact same screenshot, and
was converted to `CapsuleToggle`'s solid fill in the 2026-12-10 Daybreak topbar pass
(`src/app/shell.js`, see its own comment there). `LocationSelector`'s own pill style
(`_pillStyle` in `PanelControls.js`) was never touched in that pass — it's the literal
10%-tint-on-border pattern PersonBadge.js's own `AlertBanner`/`StatusPill` comments describe as
what Daybreak replaced everywhere else ("flat full-saturation backgrounds... replacing the old
10%-tint-on-border look everywhere it's used"). That's the real "still wrong here": not a broken
component, a **stale one sitting next to an already-fixed sibling**.

This isn't scoped to Opportunity $ — `_pillStyle` backs every `LocationSelector` pill row across
all **84** `h(LocationSelector,` call sites in the app (68 of them `variant:'checklist'`), so every
one of those panels' "All"/State/Patch/Operator/Group/Store pills had the same stale look.

## Fix

`src/components/PanelControls.js`: added `_pillStyleSolid` (solid `var(--accent,#f5bc00)` fill +
black text when active, transparent/bordered when not — the same fill the checklist variant's own
`circleIndicator` already uses for "on," so a selected pill and a selected circle now read as one
idiom) and swapped it in for every `_pillStyle(` call site **inside `LocationSelector`** (the
checklist toolbar's All/Clear, the dropdown-variant multi toolbar's All/Clear, every multi-mode
tier pill, and every single-pick mode's State/Patch/Operator/Group/Store pill — 23 call sites).

**Deliberately left alone:** `DateRangeControl`'s own `variant:'pills'` (2 call sites, lines ~197/
200) still uses the original `_pillStyle` — a different control the owner did not flag this round;
converting it would have widened this dispatch's blast radius past "the location selector" itself.
Flagged below as related follow-on work, not silently dropped.

Not `CapsuleToggle`: `LocationSelector`'s pills are independently toggleable (several tiers "fully
selected" at once in `multi` mode), not one mutually-exclusive segmented choice, so a shared
single-active container doesn't fit the semantics — a new, purpose-built solid-fill pill style was
the right lever, not a forced reuse.

### Verified, not assumed

- Re-ran the real app after the fix (`?panel=opportunity-dollars`, fresh browser, real data):
  the panel's own "All" pill now computes to a solid `var(--accent,#f5bc00)` fill with no border
  and black text — screenshot confirms it visually matches the already-converted topbar pill in
  boldness (different color family — gold vs. black — deliberately, matching the circle rows'
  existing gold-fill convention right next to it).
- Re-ran `above-store-onepager.js` (`?panel=above-store`) — the other named reference point in
  PanelControls.js's own comments for the single-pick `mode:'full'` pill branch — confirmed the
  "All Locations" pill is solid-filled and every State/Patch/Operator/Store pill renders correctly,
  no regression, real data (28 stores, real Patch/Operator names).
- Clicked a Patch circle row in the checklist variant (unrelated to this pill-style change, since
  circles are a separate render path) to confirm toggle selection, row highlight and `$` totals
  still recompute correctly post-fix — no behavioral regression.
- 4 new tests (`src/__tests__/dispatch-location-selector-pill-solid-fill-2026-12-15.test.js`)
  assert the raw serialized `style` attribute on the DOM node (not a `.style.border` getter —
  happy-dom's shorthand-property parser reconstructs `border:none` and `var()`-color borders
  lossily, so reading the raw attribute is what actually proves what React rendered): active pill
  has no `rgba(` anywhere and does have `var(--accent`; inactive pill is still transparent/
  bordered; both the `checklist` toolbar AND the single-pick `pills` branch get the new style.
  All existing `LocationSelector`/`DateRangeControl` tests (31 across 3 files) still pass
  unchanged — no test hardcoded the old color literals.

## Re-measured adoption numbers (owner asked explicitly not to trust the old claim)

- **Shared `simpleSelectStyle` adoption (Notes 73 #2 / dispatch #72's own prior sweep):** still
  **8 external call sites** (`store-analytics.js`, `event-impact.js`, `fob-reference-table.js`,
  `graded-visits.js`, `count-timing-report.js`, `customer-complaints.js`,
  `delivery-reconciliation-panel.js`, plus `PanelControls.js`'s own internal `_selectStyle` alias)
  out of 161 raw `h('select'` render call sites app-wide. Unchanged since the prior dispatch —
  nothing regressed, nothing further converted in the interim. Most of the remaining 153 are
  `LocationSelector`/`DateRangeControl`'s own dropdown-variant `<select>`s (already on this same
  shared style internally) or genuinely dense per-row table-cell selects the prior audit already
  identified as intentionally left alone, not an unaudited backlog.
- **Raw `<input type="radio">` anywhere in `src/`:** **zero** (confirmed above) — the "radio
  button" read in the owner's screenshot is a visual impression of the custom circle component,
  not an actual unconverted native radio input.
- **`LocationSelector` call sites:** 84 total, 68 using `variant:'checklist'`. All 84 now render
  the solid-fill pill via the single shared `_pillStyleSolid` function (one fix, propagates
  everywhere the component is used — not a per-panel patch).

## Flagged, not fixed — out of scope for this one pass

1. **`DateRangeControl`'s `variant:'pills'`** (date-range preset pills, used widely across the
   app) still has the old `_pillStyle` tint-on-border look. Same conversion, deliberately not
   done here to keep this dispatch scoped to "the location selector" as asked — a natural, small
   follow-on.
2. **`above-store-onepager.js`'s own `PANELS` toggle row** (the "✓ Sales / GC", "✓ FOB / Food
   Cost", … checkmark-prefixed pills directly below the location tiers) is a separate, hand-rolled
   component with the identical old amber-tint pastel look — not `LocationSelector`, so the fix
   above doesn't reach it. Another small, separate follow-on.
3. **A genuine "which panels still hand-roll location/store scoping instead of `LocationSelector`"
   audit** — grepped for files that reference `STORE_NAMES[` without importing `LocationSelector`
   (`at-a-glance.js`, `attention-now.js`, `coaching-modal.js`, `daily-review.js`,
   `equipment-survey-view.js`, `gm-monthly-recap.js`, `pay-event-modal.js`, `quick-capture.js`,
   `scheduling.js`, `smart-targets.js`, `features/lifelenz.js`, `features/projections.js`) — found
   **12 candidate files**, not independently verified file-by-file whether each one (a) needs a
   location-scoping control at all (several are single-store modals that may not), or (b) already
   has one via some other shared path this grep didn't match. Flagging the list rather than
   claiming a count — verifying each is a real, separate pass, not something to rush through to
   close out this dispatch.
4. The native `+ Add group…` `<select>`'s on-screen appearance (checkmark, optgroup headers, the
   screenshot's "overlaps content awkwardly" read) is the **browser's own native `<select>` popup
   chrome** — confirmed it is a genuine `<select>` element (not a custom app-rendered floating
   menu), and per the CSS/HTML spec a native select's dropdown popup is never subject to an
   ancestor's `overflow`/`z-index` the way the three custom floating menus fixed earlier this
   session (NotificationBell/ProfileMenu/DatePicker) were. There is no portal/z-index bug here to
   fix — this is expected, OS-controlled rendering, not a regression class match. Already uses the
   shared `simpleSelectStyle`/`_selectStyle` for its own CSS (confirmed in code), which is the only
   part of its appearance the app controls.

## Files touched

- `src/components/PanelControls.js` — `_pillStyleSolid` added; 23 `_pillStyle(` call sites inside
  `LocationSelector` swapped to it (grep `_pillStyleSolid(` to find all of them; `_pillStyle` itself
  is unchanged and still backs `DateRangeControl`).
- `src/__tests__/dispatch-location-selector-pill-solid-fill-2026-12-15.test.js` — new, 4 tests.
