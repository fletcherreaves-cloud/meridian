// @ts-nocheck
export default {version:'6.015', date:'2026-12-09', changes:[
  'RBAC: relabeled the \'owner\' role "Owner / Operator" (was "Owner / Developer") app-wide -- ' +
  'the \'owner\' role id/level/permissions are UNCHANGED (zero RLS/schema impact; every RLS ' +
  'policy and permission check keys off the id, never the label). Genuine engineering/developer ' +
  'capability is now its own additive `profiles.is_developer` flag, independent of role, and ' +
  'moved exactly three gates onto it: the Panel Manager\'s systemwide "disable for everyone" ' +
  'kill switch, Settings\' "🛠 Dev" tab, and Feature Requests\' dev_notes edit field. Every other ' +
  'admin/owner-gated capability (payroll views, Security, SAGE\'s prompt library, Time Off admin, ' +
  'etc.) is unchanged -- a business owner/operator keeps full app-wide access, losing only these ' +
  'three engineering-only capabilities. Owner go-ahead, 2026-12-09.',
  'Admin > Users: new "📋 Report" button per user opens a read-only Profile & Permissions ' +
  'Report -- personal info on hand (name, work/sign-in email, LifeLenz-sourced email+phone where ' +
  'linked, hire date, position, store/patch scope) plus app permissions granted (resolved role ' +
  'label, accessible_locs resolved to real store/patch names, and any panel_access_overrides ' +
  'rows that apply to this person resolved into a readable per-panel ALLOW/DENY list). Never ' +
  'shows ssn/DOB/address/emergency-contact/wage data. Multi-role assignment is explicitly out of ' +
  'scope -- deferred to its own RBAC pass.',
  'See memory/finding-rbac-owner-operator-is-developer-2026-12-09.md for the full is_developer ' +
  'boundary and what was deliberately left alone.',
]}
