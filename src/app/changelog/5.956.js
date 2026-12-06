// @ts-nocheck
export default {version:'5.956', date:'2026-12-06', changes:[
  'Time Off admin tabs: consolidated Reports + Settings (owner follow-up, same night, on top of ' +
  'the earlier flat-tab restructure: "reports and settings still not consolidated? also, in ' +
  'settings come up with a way to better separate the various settings so they dont appear to ' +
  'run on with one another"). Sync Exceptions moved from its own top-level peer tab to a ' +
  'sub-section inside Reports (its own detection/dismiss/invite logic unchanged, just ' +
  're-parented); Routing and Policies merged into one Settings tab. An admin now sees 6 flat ' +
  'peer tabs (My Time Off / Team Calendar / Approvals / Users & Balances / Reports / Settings), ' +
  'not 8 -- `visibleTimeOffTabs()`\'s ids updated accordingly.' +
  '\n\n' +
  'Reports gets its own Utilization / Sync Exceptions sub-nav (UnderlineTabs, PersonBadge.js), ' +
  'with a live exception count on the Sync Exceptions label. The "→ Review exceptions" links in ' +
  'Approvals and Users & Balances now land directly on that sub-section via a jump signal, not ' +
  'just on the Reports tab\'s default view.' +
  '\n\n' +
  'Settings splits the former single-scroll Policies tab (Grant & Carryover form, Blackout ' +
  'Dates, Time Off Admins list, all stacked with no visual separation) into four clearly bounded ' +
  'sub-sections via the same UnderlineTabs sub-nav: Grant & Carryover, Blackout Dates, Time Off ' +
  'Admins, Routing. Each is its own extracted component (AdminGrantCarryoverTab, ' +
  'AdminAdminsListTab -- new; AdminBlackoutsTab, AdminRoutingTab -- unchanged, just re-parented) ' +
  'instead of one continuous card stack, so switching domains reads as a deliberate context ' +
  'change rather than a scroll position. A routing suggestion from Users & Balances still jumps ' +
  'straight to the Routing sub-section and pre-fills its form, same as before.' +
  '\n\n' +
  'One exact-tab-list assertion in dispatch-time-off-admin-ia-reports-2026-12-06.test.js ' +
  'rewritten for the 6-tab list -- every other existing test (258 across the Time Off suite) ' +
  'passed unchanged, since none of them hardcoded the removed sync/routing/policies ids. Full ' +
  'suite + build clean. No schema change -- purely a client-side tab/IA reorganization over data ' +
  'this panel already loaded.',
]}
