// @ts-nocheck
export default {version:'5.930', date:'2026-12-06', changes:[
  'Time Off: added a Team Calendar tab -- a real month grid (same repeat(7,1fr)/firstDOW-blank ' +
  'convention src/features/calendar.js already uses) derived from the SAME requests/blackouts ' +
  'state every other tab in this panel already loads (teamCalendarMonth, engine/time-off.js) -- ' +
  'no new query, no new table. Color-coded by bucket (vacation/PTO/unpaid, theme tokens only, ' +
  'never a hardcoded hex), a banner for any blackout window active today, and click a day to open ' +
  'a drill-down listing who is covered by it -- with Approve/Deny right there for a pending ' +
  'request the viewer oversees, reusing the exact decideTimeOffRequest() the Approvals tab calls.',
  'Time Off: "click a name to open an individual" -- one shared PersonDrilldownModal, opened from ' +
  'Admin > Users & Balances, Admin > Sync Exceptions, Approvals, and the new Team Calendar. Shows ' +
  'balance + full request history (read straight off this viewer\'s own already-RLS-scoped ' +
  'balances/requests arrays -- no new query, no loosened check: a row that RLS never returned to ' +
  'this viewer simply never reaches this modal either) and, admin-only, account status / LifeLenz ' +
  'sync history. A roster-only person with no Time Off account yet gets an honest "no account" ' +
  'message instead of fabricated balance numbers.',
  'Verified the "add topbar links/alerts/profile" half of the ask was already satisfied, not a ' +
  'gap: src/app/App.js renders AppTopbar (nav sidebar, notification bell, profile menu) ' +
  'unconditionally as a sibling of the routed content area, and Time Off\'s RoutePanelShell is an ' +
  'inline div, not a full-screen overlay -- confirmed both by reading the render tree and by a ' +
  'live screenshot with Time Off open (sidebar/topbar/bell/profile all visible and reachable). No ' +
  'change made there; duplicating that chrome inside the panel would have been the actual bug.',
  'Tidy-up: hoisted the pending/approved/denied/cancelled status-pill color map to module scope ' +
  '(was a duplicate-in-waiting local const inside RequestTab) so Approvals/Team Calendar/the new ' +
  'drill-down modal can\'t drift from it.',
  '12 new unit/render tests (dispatch-time-off-team-calendar-2026-12-06.test.js) + 2 new E2E specs ' +
  '(desktop click-through, phone-width with a horizontal-overflow assertion) added to the existing ' +
  'e2e/time-off.spec.js. Full suite 999 files / 9164+ tests passing. Build clean; this panel is ' +
  'lazy-loaded so the EAGER payload is unchanged (749.09 KB gzipped, same before/after) -- the lazy ' +
  'time-off chunk itself grew from 13.35 KB to 15.92 KB gzipped, well within its own budget.',
]};
