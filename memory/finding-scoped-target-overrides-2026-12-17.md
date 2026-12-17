# Scoped target overrides (card req-1797474900011, 2026-12-17, v6.196)

## What was true before (measured)
- Three layers could quietly beat an official or bonus target:
  1. Browser personal targets (`mf_targets`, state `userTargets` in `App.js`) and device-only monthly
     overrides (`mf_targets_v2`, `loadTargetsV2`) were spread on top of the official merge in
     `App.js`'s `mergedTargets` (which becomes `settings.targets`, read by `tolMergedTarget`,
     At-A-Glance, Analytics, pipeline, labor-tools, projections, location-intel). `MonthlyTargetManager`
     in `store-dash.js` could edit `tBonusLabor` and `tFOBBonusBase` there. `daily-review.js` read the v2
     store directly (`getTargetsForDate`) and ignored official targets altogether.
  2. `target_overrides` rows had no year or month: applied to every period until removed.
  3. Any field name could be saved or read, bonus fields included, and anyone with `reviews.customize`
     could write.
- Live table measured 2026-12-17 with the service role: `content-range: */0` (zero rows). Calibrated:
  `panel_owner_grants` returned a real count through the same call, and selecting the not-yet-existing
  `year` column returned `42703`.

## What changed
- Scoping: `indexTargetOverrides` keys every row by field, then `year-month`, then scope. `resolveOverrideWithSource`,
  `resolveOverride` and `applyTargetOverrides` (`src/engine/target-overrides.js`) all REQUIRE a period;
  no period, or a row with no valid year and month, means no override ("not applicable", never "all
  periods"). Callers: `mergedTargetsForLoc` (business month of today), `mergedTargetsForLocMonth` (the
  month asked for), `resolveTarget` (month of the date viewed).
- Bonus: `isBonusTargetField` (any field name containing "bonus") is refused on save
  (`saveTargetOverride`, message `BONUS_OVERRIDE_REFUSAL`), dropped when indexing, never applied by
  `applyTargetOverrides`, skipped by `resolveTarget` for the `bonus` lens and any bonus field, and
  blocked by a DB CHECK. On top of that only the names in `OVERRIDABLE_FIELD_NAMES` (= the Targets editor
  registry in `target-override-fields.js`, kept equal by a test) can be overridden at all. The registry
  was split into its own file so its long help strings stay out of the eager bundle.
- Gate: `saveTargetOverride` / `deleteTargetOverride` take `actor = { canEdit: true }` (same contract as
  `applyOfficialTargets`); `App.js` passes `canEditTargets` (from `canEditOfficialTargets`) down
  `PerformanceReviewsPanel` > `CustomizePanel` > `TargetsEditorSection`, which disables Save/Remove and
  says why. DB side: RESTRICTIVE insert/update/delete policies on `can_edit_official_targets()`.
- Marker: `src/components/OverrideMarker.js` (label from `overrideLabel`: "Override: Store 3708, Jan
  2027, set 2026-12-17"; hover shows the uploaded value it replaced). Payload comes from
  `applyTargetOverrides(...)._overrides[field]` and `resolveTarget(...).override`.

## Browser personal targets and device-only overrides: ignored for grading
Chosen: remove their effect on grading, keep the saved data. Why not scope and mark them: they live in
one browser, have no author, no gate and no audit, so they cannot satisfy "tied to a store, year and
month" or "behind the same gate". `App.js` `mergedTargets` now = `mergeTargetsForDate` only;
`daily-review.js` uses `mergeTargetsForDate` (official, month of the day) instead of the v2 store.
`MonthlyTargetManager` still lists and edits the saved values and now says they no longer change any grade.
Side effect to know about: anything a user had typed there to fill a field the uploaded files do not
carry stops filling it (DEFAULT_TARGETS still does). If someone needs one of those numbers, it is a
scoped override now.

## Marker screens (every place an override can change a grade)
Only registry fields can be overridden, so the screens are exactly the readers of those fields:
1. Performance Review KPI grid (`KPIGrid`, target cell): marker while the cell's target equals the override.
2. Targets editor (Performance Reviews > Customize > Targets): list rows carry the marker; the preview
   names the override that wins for the picked store and month.
Not marked, on purpose: Smart Targets history now reads official sheet values only
(`mergedTargetsForLocMonth(..., { overrides: false })`), so it is not graded against an override. The
Daily tab and OEPE windows read `resolveTarget`, which carries `override`, but none of their fields
(`tOepeDay`, `tKvstDay`, `tParkDay`, peaks, bonus) are in the registry, so no override can reach them.
If a field is ever added to the registry that one of those screens reads, show `OverrideMarker` there.

## DDL (written, NOT applied): `supabase/schema-target-overrides-scope-2026-12-17.sql`
Adds nullable `year`/`month`; CHECK period valid and CHECK field !~* 'bonus' (both NOT VALID: enforced on
new/changed rows, existing rows untouched); replaces the unique key with (tenant_id, scope_type,
scope_id, field, year, month); restates `can_edit_official_targets()` idempotently; adds RESTRICTIVE
insert/update/delete policies on it. Reads unchanged. Appended to `schema.sql`.
Before apply the app is safe: rows have no year/month so nothing applies; saving shows a "database update
needed" message.

## Verification
`src/__tests__/scoped-target-overrides-2026-12-17.test.js`: Jan 2027 override vs Feb 2027 / Jan 2028 /
Jan 2026 through `mergedTargetsForLocMonth`, `mergedTargetsForLoc` (faked business date) and
`resolveTarget`; legacy and invalid-period rows ignored; every bonus field refused and inert on every
path; gate refusal on save and delete; rendered `KPIGrid` marker; source checks that `App.js`
`mergedTargets` and `daily-review.js` no longer read the personal stores. Existing cascade tests were
re-stamped to one period.
