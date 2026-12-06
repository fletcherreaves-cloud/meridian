// @ts-nocheck
export default {version:'5.931', date:'2026-12-06', changes:[
  'Time Off: Admin tab structure now matches the mockup\'s flat, peer-level underline tabs -- ' +
  'Approvals / Users & Balances / Sync Exceptions / Routing / Reports / Policies sit alongside ' +
  'My Time Off / Team Calendar, no longer nested under a separate "Admin" wrapper tab with its ' +
  'own sub-tab row. New shared component, UnderlineTabs (PersonBadge.js) -- bold text + accent ' +
  'bottom border on the active tab, muted/borderless on the rest -- promoting a visual idiom ' +
  '~15 files already hand-rolled inline, not inventing a new one. Judgment call: an admin now ' +
  'always sees Approvals, even with nothing pending (matching the mockup\'s always-present tab); ' +
  'a non-admin who merely oversees someone keeps the prior behavior (shown only when they ' +
  'actually have something to decide).',
  'Time Off > Users & Balances: added the three pieces the owner\'s screenshot was missing -- an ' +
  '"All Stores" location-scope dropdown (the app\'s existing shared LocationSelector, same one ' +
  'composite-indices.js/above-store-onepager.js already use, not a second hand-rolled picker), ' +
  'an "Invite from LifeLenz Roster" picker, and a "+ Add User Manually" form (name/email/role/' +
  'store/App-access toggle). Both invite paths send a REAL magic-link sign-in ' +
  '(supabase.auth.signInWithOtp, byte-identical to admin.js\'s own Users-tab invite) -- closing a ' +
  'real pre-existing gap where Sync Exceptions\' own "Invite" button only ever marked a candidate ' +
  '"invited" without sending anything. The manual-add form\'s role/store selection is applied ' +
  'best-effort right after sending (profiles.update, same calls admin.js\'s own Users tab makes) ' +
  'and reports the real outcome honestly, including the real RLS limitation that this can fail ' +
  'for a Time Off Admin who isn\'t literally role \'admin\' (schema.sql\'s "profiles: admin all" ' +
  'policy, pre-existing, untouched). The App-access toggle is real and interactive but its ' +
  '"Time Off only" position does not restrict anything yet -- a parallel dispatch is wiring the ' +
  'real panel_access_overrides table this would need; every invite ships with normal role-based ' +
  'access for now, with an honest inline note next to the toggle saying so.',
  'Time Off: new Reports tab (Admin > Reports) -- utilization & balance reporting, built entirely ' +
  'from balances/policies this panel already loads, no new Supabase read. Scope selector ' +
  '(Organization/Operator/Patch/Location, via the same shared LocationSelector, plus an ' +
  'Individual leaf that selector doesn\'t have, added as a second control once a Location is ' +
  'picked) drives a KPI row (Days granted / Days used / Utilization % / At risk of forfeiture), ' +
  'a per-store utilization breakdown, and an at-risk-of-forfeiture banner driven by the REAL, ' +
  'already-editable carryover policy (use-it-or-lose-it forfeits every unused day; capped-' +
  'carryover forfeits only the amount over the cap; unlimited-carryover never forfeits anything) ' +
  '-- not a guessed threshold. Export CSV reuses the shared exportReportCSV contract ' +
  '(utils/report-export.js) instead of a 21st hand-rolled CSV-via-Blob.',
  'New pure engine functions (engine/time-off.js): timeOffUtilizationReport, ' +
  'timeOffReportCsvRows. New pure view helper: visibleTimeOffTabs (the flat-tab rule, extracted ' +
  'so it\'s testable without mounting the whole shell).',
  '25 new unit/render tests (dispatch-time-off-admin-ia-reports-2026-12-06.test.js): the flat-tab ' +
  'rule and its Approvals judgment call, UnderlineTabs rendering, the utilization report\'s ' +
  'bucket aggregation/scope filtering/all three carryover formulas/district-patch handling, the ' +
  'CSV shape, the Reports tab\'s KPIs and banner, the Users & Balances location filter actually ' +
  'narrowing the list, and both invite modals\' real signInWithOtp calls (including the honest ' +
  'no-email and deferred-toggle messages). Full suite and build both clean; this panel is lazy-' +
  'loaded (lazyPanel) so the eager payload is unchanged (749.11 KB gzipped, same before/after) -- ' +
  'the lazy time-off chunk grew from 15.92 KB to 19.67 KB gzipped.',
]};
