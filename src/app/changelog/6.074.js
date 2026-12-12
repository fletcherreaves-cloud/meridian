// @ts-nocheck
export default {version:'6.074', date:'2026-12-12', changes:[
  'LifeLenz job-title codes: expanded JOB_TITLE_CODE_NAMES (src/engine/lifelenz-shift-jobs.js) '
  + 'from 7 to 29 confirmed codes, from the owner\'s own LifeLenz job-title code table -- '
  + 'resolving the two previously-unmapped codes (00671 Primary Main. Person, 10002 Dept Mgr II '
  + 'w/ Crew Punches) that this file\'s own comment had deliberately left out rather than guess. '
  + 'Also seeded the same table into a new Supabase lookup, `lifelenz_job_titles` (code/title/tier, '
  + 'public-read, service-role write), for any raw-SQL or Edge Function consumer.',
  'Extended JOB_TIER/_TIER_BY_CODE with every code whose own name unambiguously says GM/SM/DM '
  + '(00045/00541 GM variants, 00845/00846/00847/10002/20107 DM variants). Codes that read '
  + '"manager-ish" without a clear GM/SM/DM rung (Store Mgr Trainee-F, Floor Supervisor, Manager '
  + 'OJE, Administrative Assistant) stay Unclassified in this tier -- unchanged, never guessed -- '
  + 'since Time Off\'s approval-hierarchy routing depends on it.',
  'New MANAGEMENT_JOB_CODES/MAINTENANCE_JOB_CODES exports -- the owner\'s own explicit answer to '
  + '"which codes count as management" (15 codes) plus a separate maintenance set (2 codes) for '
  + 'roster-style reporting. Deliberately separate from the Time Off tier above and from the '
  + 'existing benefit-tier/tenure-eligibility code lists in time-off-grants.js/tenure-roles.js, '
  + 'each of which is calibrated to its own purpose.',
]};
