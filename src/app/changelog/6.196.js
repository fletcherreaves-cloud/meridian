// @ts-nocheck
export default {version:'6.196', date:'2026-12-17', headline:'Every target override now belongs to one store and one month, can never change a bonus target, and shows a marker where it changes a grade.', changes:[
  'Overrides are scoped: target_overrides rows carry a year and month (supabase/schema-target-overrides-scope-2026-12-17.sql, written but NOT applied). An override set for one month has no effect on any other month or year. A row with no year and month is ignored, never read as all periods, so the app works before and after the migration.',
  'No override can change a bonus target. Any field with bonus in its name is refused on save (saveTargetOverride), ignored on read (indexTargetOverrides, resolveOverrideWithSource, resolveTarget) and blocked by a database check. Only the fields listed in the Targets editor registry can be overridden at all.',
  'Saving or removing an override now needs the same designated-editor gate as official targets (canEditOfficialTargets); the database policies match. Everyone can still read them.',
  'Targets saved in this browser (mf_targets, mf_targets_v2) no longer feed grading: App.js mergedTargets and Daily Review read official targets only. The saved data is kept and still shows in Monthly Targets, with a note saying it does not change grades.',
  'One shared marker (src/components/OverrideMarker.js) names the override (scope, month, date set). It shows in the Performance Review KPI grid next to a target an override changed, and in the Targets editor list and preview.',
  'The Smart Targets history comparison reads official sheet values only; a scoped override is not official.',
]};
