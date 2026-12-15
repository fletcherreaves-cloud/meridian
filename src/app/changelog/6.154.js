// @ts-nocheck
export default {version:'6.154', date:'2026-12-15', changes:[
  'Panels are now OFF by default (Claude role and panel plan, cards 2-5, owner-approved). A role sees a '
  + 'panel only if one of its panel bundles holds it (19 named bundles, B1-B19, plus two documented '
  + 'subsets); a panel in no bundle is admin/owner only, so a newly registered panel no longer shows to '
  + 'every role the day it ships. Roles are set from the approved card, not translated from the old '
  + 'per-role off-lists, which are left untouched in place.',
  'Roll-out is safe by construction: a role only switches to bundles when a PERSISTED role carries an '
  + 'enabledBundles list (DEFAULT_ROLES carry none). Shipping this code changes nobody until scripts/migrate-org-roles-bundles.mjs (dry run by '
  + 'default, backs up the live org_roles/globally_disabled_panels JSON first) writes those lists; '
  + 'rollback is the --restore flag, deleting enabledBundles from a role, or Settings > Roles & '
  + 'Permissions > "Back to the old per-panel list".',
  'The systemwide kill-switch list (org_config globally_disabled_panels) now hides a panel from every '
  + 'role EXCEPT admin/owner, whatever the bundles say (it used to hide it from admin/owner too). '
  + 'The card-4 list (27 panels, each with why-off / turn-back-on condition) is in '
  + 'src/engine/panel-bundles.js. Per-person Allow/Deny overrides still apply on top of roles.',
  'One decider for SAGE: for a role on bundles the analytics.sageBeta permission is derived from '
  + 'whether its bundles hold the SAGE panel, so the permission switch and the panel entry can no '
  + 'longer disagree. The click path (onOpenModal) is bundle-aware too, so a panel a bundle shows can '
  + 'actually be opened by a role that lacks its old permission key.',
  'Role setup fixes: role_level() now returns 7 for office_staff/maintenance/it_tech/people_training/'
  + 'store_support (was null; supabase/schema-panel-bundles-roles-2026-12-15.sql); the migration '
  + 'saves all 14 roles (the four department roles + store support were never in org_roles) and '
  + 'removes payroll.view from OM; Settings\' "Roles" tab is renamed "Staff assignments"; every role '
  + 'shows a one-line description flagged "Claude\'s reading - Fletcher to confirm".',
  '"Theft Signal" is reworded to "Sales and guest count moving apart" and the flag is shown to area '
  + 'supervisors and up only.',
  'Scope: the Needs You Today / Controls and Integrity / Digital Sales tiles, Product Outage and SAGE findings '
  + 'from card 4 are NOT delivered -- they live on Home, which is not a registry panel; every other DONE-WHEN '
  + 'holds for registry panels only.',
  'Finding closed as a side effect: "Time Off only" restricted users were a deny-list (a panel added '
  + 'later leaked to them); for roles on bundles a new panel is now invisible until a bundle holds it.',
  'Tests: new dispatch-panel-bundles-2026-12-15.test.js (62), dispatch-curated-home-role-arg-2026-12-15.test.js (2), '
  + 'dispatch-migrate-org-roles-script-2026-12-15.test.js (7). Only the assertions whose semantics deliberately '
  + 'changed were edited (kill switch no longer hides from admin; the route guard is now the pure routeStillAllowed).',
]};
