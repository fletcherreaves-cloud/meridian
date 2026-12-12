// @ts-nocheck
export default {version:'6.077', date:'2026-12-12', changes:[
  'Added 3 new roles -- Maintenance Department, IT/Tech Department, People and Training '
  + 'Department -- to the Role picker everywhere DEFAULT_ROLES already drives it (Add a user '
  + 'manually, per-user Role & Stores editor, Time Off eligibility). Same shape Office Staff '
  + 'already is: company-wide utility teams outside the store/district operational ladder, '
  + 'conservative MANAGER_PERMS-copy baseline (flagged as a judgment call, not asserted correct, '
  + 'same as Office Staff\'s own precedent). profiles.role CHECK constraint widened live via '
  + 'Supabase Management API; schema.sql kept in sync.',
  'Fixed a real bug: closed stores could never disappear from the DO/OM/operator/supervisor '
  + '"current org" accessors without a manual edit to each name\'s loc array -- store 18213 '
  + '(closed 2026-11-10) was still showing under Hugh Bonner\'s OM/DO coverage and Gary '
  + 'Mornhinweg\'s operator coverage. supervisorGroups()/doGroups()/omGroups()/operatorGroups() '
  + 'now filter every group through the SAME storeLifecycle-aware activeStoreIds() smart-targets.js '
  + 'already uses, via a new setLiveStoreLifecycle() live singleton (constants.js) wired from '
  + 'App.js\'s existing settings-sync effect. A store that closes just needs its real close date '
  + 'set once (Settings -> Store Status) -- every "current org" view picks that up automatically, '
  + 'for this closure and every future one, with no seed/org_config hand-edit required.',
  'Org roster correction: Brad Denley removed from omGroups entirely. Florida structurally has '
  + 'no OM tier at all (unlike OK, which has both OM and AS layers below its DO) -- the real gap '
  + 'in FL is AS, not OM: Brad (DO) personally covers AS duty for 3 of the 7 FL stores Mary '
  + 'Ratliff doesn\'t cover. Hiring another AS for those 3 would let Brad be strictly DO.',
]};
