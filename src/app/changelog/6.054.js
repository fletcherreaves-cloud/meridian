// @ts-nocheck
export default {version:'6.054', date:'2026-12-11', changes:[
  '[sweep:kb-accuracy] — first real run of this standing sweep dimension ' +
  '(`memory/sweep-dimensions.md` #7; confirmed via `git log --grep` that it had never run under ' +
  'the `[sweep:]` tagging scheme while 6 of the other 7 dimensions had). Read-only audit first, ' +
  'against real `panel-registry.js` entries, `App.js` call sites, and the real `sage-chat` ' +
  '`TOOLS` array — see `memory/finding-kb-accuracy-sweep-2026-12-11.md` for the full method and ' +
  'every claim checked.',
  'The in-app Knowledge Base\'s "Panel Index" article (`KB_ARTICLES.panel_index`, ' +
  'src/engine/forecast.js) had drifted significantly: at least 15 real, default-visible sidebar ' +
  'panels had zero mention (Curated Home, Launch Planner, Email Digests, Time Off, Crew ' +
  'Schedule, Pay Rate History, Security, Inventory Control, Inventory, Pricing Engine, Customer ' +
  'Complaints, Layout Planner, Equipment Results, Local News, Opportunity $, Trend Explorer), ' +
  'and the OPERATIONS section still described "End of Month" and "EOM Supervisor" as two ' +
  'standalone panels four months after both were folded into Food Cost / Inventory Control ' +
  '(dispatch #188/#202). Also stale from the HEAD commit\'s own change: the article still said ' +
  '"Settings — app settings" (singular) after Organization Settings/My Settings were split. ' +
  'Rewrote the affected sections; added a HELP category matching the real section:\'help\' ' +
  'sidebar group that now exists.',
  'Fixed one stale panel name in the Troubleshooting panel (src/views/troubleshooting.js): ' +
  '"Calendar now lives inside Events & Tags" -- the real current label is "Events" (the KB\'s ' +
  'own panel_index article already documents this rename; troubleshooting.js had not caught ' +
  'up). Also added the EOM Supervisor -> Inventory Control fold-in as a second example.',
  'Audited and left alone (confirmed current, not stale): the Workflow Guide modal ' +
  '(WORKFLOW_GUIDE_SECTIONS), the Time Off onboarding guide, roles_and_permissions, model_types, ' +
  'the Guest Voice rename, and SAGE\'s buildSystemPrompt (src/views/sage.js) -- the real ' +
  'sage-chat TOOLS array now has 15 tools, not the 14 CLAUDE.md\'s own SAGE section currently ' +
  'claims (check_delivery_tax_rates was added after that doc\'s last correction pass), but ' +
  'sage.js itself already documents all 15 correctly. CLAUDE.md change proposed in the finding ' +
  'doc for an interactive pass, not applied here -- a sweep never edits CLAUDE.md directly.',
  'No Tier B or Tier C findings. Also confirmed (deliberately NOT a finding): panel_index\'s own ' +
  'DAILY/PERFORMANCE/PEOPLE-HR/OPERATIONS categories are a long-standing CURATED taxonomy, not a ' +
  'literal mirror of panel-registry.js\'s section: field (matches memory/panel-catalog.md\'s ' +
  'identical, older grouping) -- e.g. Events and Graded Visits/Visit Readiness are correctly ' +
  'grouped where they always have been, despite a different technical section: value.',
]};
