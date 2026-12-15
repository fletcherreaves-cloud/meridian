// @ts-nocheck
export default {version:'6.157', date:'2026-12-16', changes:[
  'Owner decisions on the role/panel bundles (follow-up to v6.154). Panels the first bundle cut handed to some roles '
  + 'are reverted to "keep it as it is currently": GM no longer gains proj, ranking, top-bottom, labor-opportunity-cost, '
  + 'lfz-gap, the forecast reports or the trend reports; Area Supervisor no longer gains above-store, district-lens or '
  + 'operator-summary and keeps priority-brief; SM/AM/DM no longer gains lfz-gap/labor-opportunity-cost; VP no longer '
  + 'gains the two OEPE-without-parked reports; IT/Tech no longer gains stream-health. Done with split bundles '
  + '(B5a, B6a, B7a, B8a, B12a), never by editing the card bundles; a test now proves that for EVERY role the bundle '
  + 'model shows no panel the role does not already have today.',
  'Previously-unassigned panels: live-ops + brief -> OM, DO, VP; forms-library + forms-print -> GM and up; '
  + 'email-digests stays admin-only by explicit decision; daily-review, dicompare, loc-intel and weather-impact are '
  + 'still undecided (admin/owner only). Daily Brief and Log Something stay ON HOLD (owner confirmed) and come back '
  + 'for the roles that have them today the moment the hold lifts (bundle B21).',
  'New sign-ups (role "manager") get basic access only: Time Off + Help, never store data (a null accessible_locs '
  + 'means every store), and the role moves from level 3 to level 7 (code, role_level() SQL, and a reconcile for '
  + 'already-saved lists). At level 3 a brand-new account out-ranked a GM for locked-actual overrides and Time Off '
  + 'blackout overrides.',
  'The card-4 list is now worded as a HOLD, not a kill ("on hold", "turns back on when ..."): the Panel Manager shows '
  + 'every held group with why it is held and what turns it back on, and "What You Can Do" tells a role which of its '
  + 'panels are paused. Admin and owner still see held panels. Held panels now carry a banner on the panel itself and an '
  + '"On hold" pill in the nav (admin/owner only), from one shared place (ModalShell/RoutePanelShell), no per-panel edits.',
  'Hold wording per the owner: the stale-feed group reads "the feed is under 8 days old (it reappears automatically)" '
  + '-- NOTE: automatic freshness hiding is NOT built, it is still a manual hold (backlog note in the memory file); the '
  + 'QSRSoft-paused group reads "a good source is found (paused until then)".',
  'Starred bundles (B7 speed, B9 FOB, B13 Squadle, B14 card 7) stay pending: audited, none has a fully machine-checkable '
  + 'gate (every condition ends in "3 fresh loads" and nothing persists a per-load history; speed and card 7 also wait on a '
  + 'request card closing). Exact conditions, the existing single-load signal and what is missing are recorded per gate.',
  'Held tabs are gated at the tab bar: Time Punches (Crew Schedule) and Skills (Scheduling hub) are hidden from everyone but '
  + 'admin/owner, who see an "On hold" pill and a banner that follows the tab actually shown. The click path refuses a held panel '
  + 'in every mode, including roles still on the legacy model. The unassigned sign-up role (manager) stays manageable by VP and '
  + 'above only, as it was at level 3 (canManageRole special case).',
  'Migration safety: the dry run lists every panel a role would GAIN (from the live list incl. each role\'s disabledPanels) and '
  + 'prints roles already migrated with older bundles; --apply refuses on any gain unless --allow-gains; a dry run no longer '
  + 'writes a backup into memory/.',
  'Migration script: a full --apply no longer resets enabledBundles on roles that already carry them (--force does), and '
  + '--tenant is validated as a UUID before it is used in SQL.',
]};
