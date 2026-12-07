// @ts-nocheck
export default {version:'5.981', date:'2026-12-07', changes:[
  'Time Off Teams: added a "Coverage Gaps" section to Admin > Settings > Teams -- both ' +
  'time_off_approval_routing and time_off_temp_coverage are essentially empty while the owner ' +
  'populates real assignments by hand, so this shows, per real store, whether an active Primary ' +
  'approver resolves at all (a store/patch-specific row, active temp coverage, or the org-wide ' +
  'default), grouped by patch, with a direct "Add assignment →" button that pre-fills the ' +
  'existing add-step form with that store or patch already selected. A toggle distinguishes ' +
  '"no coverage at all" (a real gap) from "org-wide default only" (real coverage, just not ' +
  'store/patch-specific yet) rather than silently picking one definition. Recomputes live from ' +
  'props -- no separate fetch. src/engine/time-off.js: storeCoverageStatus()/' +
  'computeCoverageGaps(). See memory/finding-time-off-coverage-gaps-2026-12-07.md.',
]}
