// @ts-nocheck
export default {version:'5.952', date:'2026-12-06', changes:[
  '5-tier RBAC default-nav preset (task #88 Stage 2, owner-approved 2026-12-06) -- the ' +
  'implementation of memory/master-rbac-release-recommendation-2026-12-05.md §2. Store ' +
  '(gm/sm_am_dm/manager), Patch (area_supervisor), District (om/do) and Executive (vp) each get ' +
  'their §2 IN/OUT default nav via the existing per-role disabledPanels mechanism -- hidden from ' +
  'the sidebar, Test Kitchen and nav search, still reachable via Reports Hub and direct links. ' +
  'admin/owner unchanged (level-1 bypass). Defined once in src/engine/rbac-tier-preset.js; the ' +
  'code defaults (DEFAULT_ROLES) are run through it, and Settings -> Roles has a new "Apply 5-tier ' +
  'preset" button that shows the exact per-role hide/un-hide diff before writing an org\'s saved ' +
  'role list.',
  'Signals: the LiveOps tab stays in every tier\'s default set, but the Scanner, Signal Lab and ' +
  'Graveyard tabs are now gated by a new `analytics.signalsLab` permission key (true for ' +
  'om/do/vp and level-1 roles, false for Store/Patch) -- a whole-panel disabledPanels entry would ' +
  'have hidden LiveOps too. A deep link straight to a gated tab lands on LiveOps instead.',
  'Fixed a live regression from RBAC Stage 1 (#2201): an org\'s saved role list (production\'s was ' +
  'last saved 2026-11-13) has no entry for any permission key added since, and a missing key ' +
  'reads as "no", so the new `data.opsVisibility` key silently took Data Manager / Stream Health ' +
  'away from om/do/vp instead of keeping it for them (and VP/DO never received `payroll.view` / ' +
  '`projections.own`). Saved role lists now get any ABSENT built-in permission key filled from ' +
  'that role\'s code template on load; an explicitly saved true/false is never touched, and custom ' +
  'roles get nothing filled.',
]};
