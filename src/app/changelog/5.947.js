// @ts-nocheck
export default {version:'5.947', date:'2026-12-06', changes:[
  '"Time Off only" App-access toggle (PR #2194): replaced the role-template approximation with a ' +
  'genuine, independently-enforced lockdown. The old mechanism pinned the new user to `manager` ' +
  '(lowest-privilege role) and wrote one belt-and-suspenders ALLOW override for the `time-off` ' +
  'panel -- "every other panel is hidden" was an emergent property of manager\'s own permission ' +
  'template (which still says yes to every perm:null panel -- about/workflow/troubleshoot/sage/' +
  'kb/forms-library/forms-print/role-explainer/quick-capture/email-digests/report/task-queue -- ' +
  'and to whatever manager\'s real perm keys grant), never an independent fact about the person. ' +
  'If their role were ever changed, or manager\'s template ever widened for an unrelated reason, ' +
  'nothing was denying the rest of the app on its own.',
  'New engine/permissions.js functions: timeOffLockdownPanelIds() (every real panel id except ' +
  'time-off, derived from the live PANELS registry, not hand-maintained) and ' +
  'buildTimeOffOnlyOverrideRows(userId) (an explicit DENY panel_access_overrides row for every ' +
  'one of those, plus one ALLOW for time-off). Feeds the already-live canSeePanel/' +
  'resolvePanelOverride DENY-wins-even-over-a-level-1-bypass precedence (2026-12-05 dispatch), so ' +
  'the lockdown holds even if the person\'s role is later changed to admin/owner -- verified ' +
  'directly against every DEFAULT_ROLES id, not assumed.',
  'New lib/supabase.js savePanelAccessOverridesBatch() -- one upsert for the whole row set (~190 ' +
  'rows today) instead of one round trip per panel, per CLAUDE.md\'s standing batch-write rule.',
  'Wired into both call sites: time-off.js\'s AddUserManuallyModal (new-user invite flow) now ' +
  'writes the real lockdown instead of the single ALLOW row; admin.js\'s per-user Panel Access ' +
  'editor gained a "🔒 Apply Time Off only lockdown" button (and a locked-state indicator) so an ' +
  'EXISTING user can be given the same independent restriction at any time, not just at invite.',
  'Honest residual gap, flagged rather than hidden: a lockdown written today denies every panel ' +
  'that exists today. A panel added to the registry afterward has no DENY row until the lockdown ' +
  'is re-applied (the same button). Closing that for good would need a schema-level default-deny ' +
  'flag on the profile -- a real product decision (Tier C), left as an explicit follow-on rather ' +
  'than added unattended.',
  '19 new tests (dispatch-timeoff-only-hard-lockdown-2026-12-06.test.js): the override-row builder ' +
  'itself; the composed canSeePanel/isRestrictedToTimeOffOnly property across every real role ' +
  '(including a role CHANGED to admin/owner after lockdown, and a hypothetically-widened manager ' +
  'template); a negative control proving the OLD mechanism genuinely did not satisfy this ' +
  'property; and a render-through check (panelsForSection/testKitchenPanels collapse to nothing ' +
  'but time-off, and the real MinimalTimeOffShell renders with none of the full sidebar\'s nav ' +
  'labels present). 3 existing tests in dispatch-time-off-admin-ia-reports-2026-12-06.test.js ' +
  'updated for the new batch call/copy; both now pass alongside the new suite.',
  'Build clean, within the 850 KB gzip budget (752.29 KB eager, 97.71 KB headroom). No schema/DDL ' +
  '-- panel_access_overrides already supports DENY rows (2026-12-06 migration, already live).',
]};
