// @ts-nocheck
export default {version:'6.038', date:'2026-12-10', changes:[
  'Pre-populate Roles & Assignments from Org Structure (long-pending backlog item) — the Admin > ' +
  'Users invite wizard (InviteUserWizard, src/views/admin.js) now surfaces a dismissible, never- ' +
  'auto-applied "Prefill from Org Structure" suggestion above the Role picker (Step 2) and the ' +
  'Stores picker (Step 3) whenever the typed name/email matches data Meridian already has: the ' +
  'org_email_directory contact list (loadOrgEmailDirectory) and/or the real, hand-maintained org ' +
  'chart (supervisorGroups()/doGroups()/omGroups()/operatorGroups(), src/constants.js). New pure ' +
  'matching engine, src/engine/org-structure-match.js (buildOrgStructureSuggestion) — zero new ' +
  'Supabase table, zero new pull, reads only already-ingested data. Confidence is always shown, ' +
  'never overstated: "exact" (email match, or an exact name match after diacritic-folding ' +
  'normalization — constants.js\'s real "ZüKarr Eaves" seed and a plain-ASCII "Zukarr Eaves" ' +
  'typed by an admin resolve to the same identity, not a fuzzy near-miss), "fuzzy" (shows both ' +
  'compared strings, labeled "verify spelling"), or "ambiguous" (every tied candidate listed with ' +
  'its own independent "Use this" action, none pre-selected). Role-suggestion precedence is ' +
  'deliberately conservative: an org-chart-map name match always outranks the directory\'s own ' +
  'roleHint; within the directory, only \'gm\'/\'supervisor\' ever suggest a role at all (mirrors ' +
  'bulk-onboarding.js\'s existing positionTagHintFromRoleHint reasoning — an \'operator\' hint ' +
  'alone is ambiguous between the owner/vp tiers). A real name match against operatorGroups() IS ' +
  'allowed to suggest role \'owner\' — CLAUDE.md\'s own RBAC section names the real operators in ' +
  'that exact map (Ryan Thorley, Gary Mornhinweg) as who the \'owner\' role id is for, so that\'s ' +
  'this app\'s own documented mapping, not a guess, and it is still only ever a one-click ' +
  'suggestion inside a wizard whose Step 5 already reviews level-1 roles before anything sends. ' +
  'Measured, not assumed, that org_email_directory carries no per-store loc at all (dropped on ' +
  'save by saveOrgEmailDirectory, confirmed against its own code and schema-org-email-directory- ' +
  '2026-12-06.sql) — so a bare GM-roleHint directory match suggests the gm role but no store; ' +
  'adding a loc column would close that gap but is schema/DDL, flagged as a separate follow-on, ' +
  'not built here. 25 new tests (dispatch-org-structure-prefill-2026-12-10.test.js), including ' +
  'five that drive the real InviteUserWizard end-to-end through to its Review step. Full writeup: ' +
  'memory/finding-org-structure-prefill-2026-12-10.md.',
]};
