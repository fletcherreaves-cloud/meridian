// @ts-nocheck
export default {version:'6.170', date:'2026-12-16', headline:'The Ops Manager role keeps its payroll view through the role migration.', changes:[
  'Owner decision (2026-12-16): "the OM role loses payroll.view (true to false). I don\'t recall you approving that. Keep it?" Answer: "they can keep the view". '
  + 'The role migration (buildBundleMigration in permissions.js, run by scripts/migrate-org-roles-bundles.mjs) no longer sets payroll.view to false on OM. '
  + 'It now leaves every role\'s saved permission map exactly as saved; it only adds the bundle list and fills missing descriptions. This reverses the '
  + 'payroll.view line in v6.154\'s role-setup note, which described the drop.',
  'Dry run, read-only: the "payroll.view true -> false" line for OM is gone from the diff, and OM\'s visible count after migration reads 60 instead of 59 (the Pay '
  + 'bundle, below). Nothing else in the dry-run output changed, and every role still gains zero panels.',
  'The Pay Rate History panel is kept too. Under the bundle model that panel is decided by the Pay bundle (B15) alone, and OM\'s bundle list did not carry '
  + 'it, so keeping the permission by itself would still have taken the panel away from OM. OM\'s default bundle list now includes B15. The live OM sees '
  + 'that panel today, so this is not a gain: OM goes from 59 to 60 visible panels after the migration, and every role still gains zero panels versus today.',
  'Still open, for the owner: the code default for OM (DEFAULT_ROLES) still says payroll.view false; the saved live value is what carries true.',
  'Not changed: every other role and every other permission (VP still has no Pay bundle). The tests pin OM true and every role\'s permission map identical before and after, through the '
  + 'migration\'s own computeTargets call and the app\'s normalizeOrgRoles and hasPermission.',
]};
