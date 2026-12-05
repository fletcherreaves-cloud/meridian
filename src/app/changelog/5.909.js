// @ts-nocheck
export default {version:'5.909', date:'2026-12-05', changes:[
  'Reconciled two overlapping backlog asks flagged "to be reconciled, not built twice": letting ' +
  'an admin restrict individual users from specific panels, and letting a role grant panels ' +
  'beyond its own template to roles it manages. Both want the same primitive -- a scoped allow/ ' +
  'deny override on top of today\'s role-template check -- so this ships ONE design for both, ' +
  'not two. Re-measured the live code first: role-based panel toggles and delegated sub-role ' +
  'management (a users.manage.lower holder editing roles below them) are already shipped ' +
  '(2026-11-02); the real unbuilt gap is that the existing disabledPanels mechanism is opt-OUT ' +
  'only -- it can narrow a role\'s panel set but never grant a panel beyond what its perm key ' +
  'already allows, and there is still no per-user override of any kind anywhere in the schema.',
  'New, additive, zero-behavior-change seam in `src/engine/permissions.js`: ' +
  '`resolvePanelOverride(overrides, {panelId, roleId, userId})` (most-specific-wins -- a ' +
  'user-scoped row always beats a role-scoped one) and `canSeePanel(panel, {roleId, userId, ' +
  'roles, overrides, globalList})`, the composed gate both asks need. Verified byte-for-byte ' +
  'parity with today\'s real inline formula (App.js\'s `(!p.perm||perm(p.perm))&&panelOk(p.id)`) ' +
  'across every real panel for both a role with a live disabledPanels list (gm) and a level-1 ' +
  'role (owner) when no overrides are passed -- this function is NOT wired into any render path ' +
  'yet, by design (see below).',
  'The real schema this is designed for (`panel_access_overrides` -- scope_type user|role, ' +
  'scope_id, panel_id, mode allow|deny, RLS) is deliberately NOT created in this PR -- schema/ ' +
  'DDL is Tier C per CLAUDE.md\'s sweep policy, never applied unattended. Full design, exact ' +
  'columns, the one real precedence judgment call (should a per-user DENY override lock out even ' +
  'an admin/owner login? recommended yes, flagged for the owner), and the specific decision ' +
  'needed: `memory/plan-panel-access-overrides-2026-12-05.md`.',
  'Safe, non-schema admin-UI preview in `src/views/admin.js`: a `PANEL_OVERRIDES_UI_ENABLED` ' +
  'flag (false) gates a new per-user "🧩 Panel Access" modal in the Users tab -- local component ' +
  'state only, Save permanently disabled with a note pointing at the design doc, no Supabase ' +
  'read/write anywhere. With the flag false (today\'s state), the Users tab is byte-for-byte ' +
  'unchanged. Also hoisted RolesTab\'s existing TOGGLABLE_PANELS/panel-grouping filter to module ' +
  'scope so the new preview and the existing role-level panel toggles share one definition ' +
  'instead of a second copy drifting.',
]};
