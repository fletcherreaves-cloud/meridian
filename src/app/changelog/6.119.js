// @ts-nocheck
export default {version:'6.119', date:'2026-12-14', changes:[
  'Location selector: added an Operator tier (`buildLocationHierarchy`\'s new `operators`, '
  + 'sourced live from the real, already-editable operatorOf()/operatorGroups() in constants.js '
  + '-- the same data Settings\' Operators editor already writes, never a static re-derivation) '
  + 'alongside the existing State/Patch/Group tiers. `locationSelectorLocs()` resolves a new '
  + '"operator" level the same way it already resolves state/patch/group.',
  'Owner\'s corrected ask (2nd message, the controlling spec over the first): "make sure they '
  + 'both have the circle selection options beside each store or group... make that set up '
  + 'persistent across all panels as appropriate." The multi-select `checklist` variant (the '
  + 'round selection-circle UI shipped 2026-12-08 for individual stores) now ALSO renders a '
  + 'circle row per Patch/Operator/Group member, each toggling every one of its stores at once -- '
  + 'not just a bulk-apply action. The existing "+ Add group..." quick-pick <select> stays exactly '
  + 'as it was (explicitly asked to keep it) and gained its own Operator optgroup for parity. The '
  + 'single-pick pill variant and the native multi-select dropdown variant got the same Operator '
  + 'tier added to their own State/Patch/Group rows, for consistency, though the checklist variant '
  + 'is now the one being rolled out as the standard.',
  'Rolled `variant:"checklist"` out to 32 of the 71 real `LocationSelector` call sites in the app '
  + '(every genuine `mode:"full", multi:true` dropdown/pills site, including Opportunity $ -- the '
  + 'panel that started this ask) -- see memory/finding-location-selector-rollout-2026-12-14.md '
  + 'for the exact per-site list, the 39 sites deliberately left alone and why (25 `mode:"progressive"` '
  + 'single-pick reveal-one-tier-at-a-time pickers, which never consult `variant` at all by design; '
  + '8 `mode:"store"` single-pick native selects; 2 `mode:"full"` single-pick native selects; 1 '
  + '`mode:"full"` single-pick flat-pill picker, already fixed for tier-labeling 2026-12-13), and '
  + 'curated-home.js\'s one real cleanup: it used to fake an Operator picker by passing '
  + 'operatorGroups() in AS `customGroups` (so operators rendered mislabeled under "Group") -- now '
  + 'that a real Operator tier exists, it gets real custom groups instead and the real tier for free.',
  'New `useCustomLocationGroups()` hook in PanelControls.js (one `loadCustomLocationGroups()` '
  + 'load, shared) so every converted call site -- and a few pre-existing checklist ones that '
  + 'hadn\'t been wired up yet -- can actually offer custom groups, not just the 2 of 58 panels '
  + '(Store Dashboard / Store Analytics) that previously had them.',
  'New Settings page, "🔧 Custom Groups" (Organization Settings sidebar) -- a second, more '
  + 'discoverable entry point onto the SAME existing addLocationGroup/updateLocationGroup/'
  + 'removeLocationGroup/loadCustomLocationGroups/saveCustomLocationGroups functions and the SAME '
  + 'LocationGroupPicker modal Store Dashboard\'s/Store Analytics\' own inline pencil/trash editor '
  + 'already use (owner, message 1: "the set up for the custom grouping is in settings in QSR '
  + 'Soft... ability to set it up would be nice"). No new backend; those two inline entry points '
  + 'are untouched.',
  '19 new/updated tests: dispatch-location-selector-rollout-2026-12-14.test.js (Operator tier '
  + 'resolution + live override, locationSelectorLocs\' new "operator" level, and the checklist '
  + 'variant\'s Patch/Operator/Group circle rows -- rendered, clicked, and checked-state); fixed '
  + 'dispatch-location-selector-checklist-2026-12-08.test.js\'s row count (real seeded Patch/'
  + 'Operator data for its real test-fixture store locs now ALSO renders tier rows, so a bare '
  + '[role="checkbox"] count is no longer "just the stores" -- scoped to the new `data-kind="store"` '
  + 'attribute instead); updated dispatch-report-shell-location-multi-2026-12-13.test.js for '
  + 'ReportShell\'s locationMulti:true path, which now renders circle rows instead of a native '
  + '<select multiple>.',
  'Entry chunk: 1,631,588 B / 483,718 B gzip baseline (coordinator branch HEAD, measured in a '
  + 'separate worktree) -> 1,640,561 B / 486,586 B gzip after this task\'s full diff (Operator '
  + 'tier + circle rows + useCustomLocationGroups + Settings manager + all 32 call-site '
  + 'conversions) -- +8,973 B / +2,868 B gzip, well inside the 2.8 MB / 850 KB budget.',
]}
