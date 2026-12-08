# LocationSelector `checklist` variant + Adjust-button relocation (2026-12-08)

## What shipped

**1. New `variant: 'checklist'` on `LocationSelector` (`src/components/PanelControls.js`)**

Owner reaction to the native `<select multiple>` dropdown variant in the "Role & Stores" modal
screenshot: "change the location picker to the one i like please" (referring to a circle-style
per-row picker he'd seen elsewhere in the app). Added a third `multi:true` rendering mode,
additive — existing `'pills'` (default) and `'dropdown'` variants are untouched, byte-identical
behavior for every other call site.

`checklist` renders the same quick-add-group `<select>` + All/Clear/count toolbar the `dropdown`
variant has, but replaces the native listbox with clickable per-store rows, each showing a 16px
circular selection indicator (filled `var(--accent,#f5bc00)` + inner 6px dot when selected,
bordered `var(--bdr2)` when not) and the store label. Grouped by state header for `mode:'full'`,
flat list for `mode:'store'` — same grouping logic the other variants already use.

**2. Wired into `RoleStoresEditModal` (`src/views/time-off.js`)** — the exact modal in the
screenshot — changed from `variant: 'dropdown'` to `variant: 'checklist'`. No other
`LocationSelector` call site touched (RosterInviteModal, AdminSyncTab, admin.js's UsersTab all
still use their existing variants) — scoped to the one call site the owner's screenshot showed,
not a blanket conversion.

**3. Moved the "Adjust" button in `AdminUsersTab`'s Users & Balances table** — previously sat in
the Actions cluster between Invite and Make-admin; moved to sit directly beside the Vacation
balance figure in that row's Vacation cell, since Adjust already opens a combined vacation+PTO
edit in one `isEditing` state (one trigger point is enough, not two).

## Tests

- `src/__tests__/dispatch-location-selector-checklist-2026-12-08.test.js` (new, 6 tests): no
  native `<select multiple>` renders in checklist mode; circles render per-store with correct
  `aria-checked`; click toggles via `onChange`; All/Clear still work; `mode:'store'` renders flat
  with no group select.
- `src/__tests__/dispatch-timeoff-role-stores-from-timeoff-2026-12-07.test.js` +
  `dispatch-pending-invites-2026-12-08.test.js` — re-verified green against the variant swap (17
  tests).
- `src/__tests__/dispatch-timeoff-users-ia-balances-report-2026-12-07.test.js` — extended with 1
  new test confirming the Adjust button's new DOM location (sibling to the vacation balance text,
  not the Make-admin button). 14 tests total, all passing.

Full suite + build both pass clean (see commit).
