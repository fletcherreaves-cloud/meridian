// @ts-nocheck
export default {version:'5.994', date:'2026-12-09', changes:[
  'Real OM (Operations Manager) org data, seeded from the owner\'s updated ' +
  'Organization_Structure.xlsx (new DO/OM columns on the Locations sheet). ' +
  'DEF_SETTINGS.omGroups was an empty scaffold since it was first added -- "no OM names ' +
  'seeded yet" -- now holds the real assignment (Ashley Podraza + Hugh Bonner covering the 21 ' +
  'Oklahoma stores, Brad Denley all 7 Florida stores; several stores show the DO also as OM, ' +
  'which is the real org chart where that seat is vacant, not a data error). doGroups was ' +
  're-checked against the same file and already matched exactly (Hugh Bonner 21 / Brad Denley ' +
  '7) -- no change needed there. Time Off\'s org-tier reports (omGroups()) pick this up with ' +
  'no further change via the existing live-singleton fallback. App.js\'s settings merge (both ' +
  'the localStorage-seed path and the Supabase app_settings hydration path) now also merges ' +
  'doGroups/omGroups the same way operators/supervisorGroups already were, so a previously ' +
  'persisted empty omGroups:{} can\'t shallow-overwrite the new seed for the panels that read ' +
  'settings.omGroups directly (One-Pager scope picker, Settings org-chart dropdown, nav).',
]}
