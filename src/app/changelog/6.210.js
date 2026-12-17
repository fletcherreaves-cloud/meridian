// @ts-nocheck
export default {version:'6.210', date:'2026-12-17', headline:'SAGE is now open to area supervisors, operations managers, directors and VPs, still limited to their own stores.', changes:[
  'SAGE now shows in the sidebar, the top bar and search for Area Supervisor, OM, DO and VP, besides Admin and Owner. GM, SM/AM/DM, Manager, Office Staff, Maintenance, IT/Tech, People and Training and Store Support do not get it; GM is planned for later.',
  'No change to what SAGE can see: its server-side access control still limits every one of these roles to the stores on their own profile, so a supervisor asking for sales yesterday for all stores gets only their own stores. sage-chat needs no change and no redeploy.',
  'Code defaults, the bundle model and the 5-tier preset all carry it. SAGE gets its own one-panel bundle (B25) so the rest of the AI summaries bundle (Signals, Why Engine, GM Brief) stays held back for those roles. SAGE is not on the hold list.',
  'The saved Settings -> Roles list gets it through a new step, scripts/migrate-org-roles-sage.mjs: a dry run that prints the exact change per role, --apply with a backup first, --restore to roll back, and a second run changes nothing. It is not run by this release; it needs to be run once against the live list.',
  'Applying the 5-tier preset in Settings -> Roles now also switches the SAGE permission on for the supervisor tiers (never for store roles, never removing a permission), and its confirm screen lists it. No schema change.',
]};
