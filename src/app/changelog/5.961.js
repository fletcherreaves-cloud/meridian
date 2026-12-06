// @ts-nocheck
export default {version:'5.961', date:'2026-12-06', changes:[
  'Time Off > Admin > Reports > Utilization scope selector: corrected a real mislabeling (owner ' +
  'report, same night as v5.960). "Operator" used to map to the State tier (OK/FL), on the ' +
  'reasoning that OK/FL were MCDOK/Emerald Arches 1:1 -- but the app already has a REAL, separate ' +
  'Operator concept (constants.js\'s operatorGroups()/operatorOf(), dispatch #224: actual franchise ' +
  'owner/operators -- Ryan Thorley, Gary Mornhinweg, Rick/Kathy Thorley, Jacob Thorley -- who are ' +
  'NOT nested one-per-state; Ryan Thorley operates stores in both Oklahoma and Florida). Each real ' +
  'concept now gets its own tier: "Organization" is the McDOK/Emerald Arches choice, PLUS an ' +
  'explicit "All (combined)" option (the owner\'s own phrasing: "still need to see both combined") ' +
  '-- previously only an implicit always-everything default with no real picker. "Operator" now ' +
  'means the real thing.',
  'New "DO" and "OM" tiers (doGroups()/omGroups(), constants.js) surface Hugh Bonner/Brad Denley ' +
  '(DO) and whoever the owner seeds as OM via the existing Settings > Org Chart > "Operations ' +
  'Manager (OM) Groups" editor (management.js -- already live, no new UI needed for that half). ' +
  '"Patch" (supervisorGroups, unchanged) still separately shows Brad Denley\'s own AS-level patch ' +
  '-- he appears under BOTH tiers, same as the real org chart, since these are independent flat ' +
  'maps, not a nested tree; nothing special-cased for his dual role.',
  'Added doGroups()/omGroups() live-sync singletons to constants.js (setLiveDoGroups/' +
  'setLiveOmGroups), mirroring operatorGroups()\'s own live-or-seed pattern -- settings.doGroups/' +
  'settings.omGroups already existed and already had a live-edit path, just no live-SYNC singleton ' +
  'for a panel (Time Off) that never receives the app-wide `settings` object as a prop. Wired into ' +
  'App.js\'s existing org-settings sync effect, same free extra field off the same already-fetched ' +
  'row every other org map already uses.',
  'The "change →" instance picker now gets a text search box once a tier\'s own list is long ' +
  'enough to need one (owner ask: "as the users grow, consider a search option… to narrow down ' +
  'lists faster") -- a short list (Organization, DO) stays uncluttered without it.',
]}
