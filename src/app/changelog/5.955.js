// @ts-nocheck
export default {version:'5.955', date:'2026-12-06', changes:[
  'Fixed the notification bell leaking company-wide broadcasts (incl. Projections lock/unlock ' +
  'events) to a Time-Off-only panel_access_overrides-locked account: owner report, confirmed via ' +
  'a live test account. Root cause was NotificationBell (src/app/shell.js) gating its entire self ' +
  'on a single `perm(\'analytics.store\')` check, written before panel_access_overrides existed -- ' +
  'blind to per-user DENY overrides, so a role template that still grants that permission sailed ' +
  'straight through regardless of override state. Replaced with per-source/per-row filtering ' +
  'against `seesPanel` (src/engine/permissions.js\'s override-aware `canSeePanel`, already threaded ' +
  'through App.js): the EOM-count source is suppressed entirely when the viewer can\'t see ' +
  '`eom-dashboard`; each generic `app_notifications` row is checked against the panel its own ' +
  '`link` points to, with a `panel_ownership`-type/linkless row mapped to the `proj` panel it\'s ' +
  'actually about. An unmapped/unknown target now fails CLOSED (hidden), not open -- the opposite ' +
  'of the old blanket gate\'s failure direction. This also fixes the flip side of the same bug: a ' +
  'role genuinely lacking `analytics.store` used to get NO bell at all, not even for its own ' +
  '`time_off` status notifications; it now always renders, filtered per-row instead of all-or-' +
  'nothing. `seesPanel` is now threaded into both the real AppTopbar and MinimalTimeOffShell (the ' +
  'actual restricted-account shell) so the fix lands under both.' +
  '\n\n' +
  'Also fixed the "flashed the entire site before rendering" report on the same account\'s first ' +
  'load: `userRole` defaults to \'admin\' at mount (so local dev, where AuthGate bypasses auth, ' +
  'isn\'t stuck with no role) -- in production that default rendered the FULL AppSidebar/AppTopbar ' +
  'shell for every fresh login until the async profile+overrides fetch resolved and flipped to ' +
  'MinimalTimeOffShell a beat later. New `identityResolved` gate renders a lightweight, role-blind ' +
  'loading screen instead of either real shell until both the role AND panel_access_overrides have ' +
  'actually loaded (or the fetch has settled on no-user/error), closing the gap at its source ' +
  'instead of racing it.' +
  '\n\n' +
  '8 new/updated tests across src/__tests__/eom-count-notification-bell.test.js and ' +
  'dispatch-minimal-timeoff-shell-2026-12-06.test.js (the old "hides itself"/"renders nothing" ' +
  'assertions, written for the blanket gate, are replaced with assertions on the new per-row ' +
  'behavior). Full suite + build clean.',
]}
