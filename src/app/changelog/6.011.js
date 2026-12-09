// @ts-nocheck
export default {version:'6.011', date:'2026-12-09', changes:[
  'Fixed the mf_events QuotaExceededError the owner flagged last night. Root cause: ' +
  'loadOrgEvents() fetches every org_events row ever, unbounded, and a district-wide event ' +
  'fans out into many per-store day-map entries in the local mf_events cache -- so it grew ' +
  'without limit. The original "just delete the write" idea (owner approved it, but it was ' +
  'based on a wrong read of the code) would have broken real event-tagging/cloud-sync, since ' +
  'mf_events is NOT dead/superseded -- it is the actively-synced local day-map every Event ' +
  'Calendar add/edit/delete and auto-tag flow reads and writes. Fixed instead with a bounded ' +
  'merge: a new mergeOrgEventsIntoLocalDayMap() helper (events-import.js) windows the LOCAL ' +
  'day-map cache to a trailing ~18mo / leading ~12mo range, still never clobbers a hand-entered ' +
  'event, and prunes previously-cloud-sourced entries that age out of the window. ds.orgEventRows ' +
  '(the full unbounded array Signals\' correlation reads) is untouched. See ' +
  'memory/finding-mf-events-quota-window-2026-12-09.md.',
]}
