// @ts-nocheck
// Projection/Targets ownership — owner request 2026-11-07. See
// supabase/schema-panel-ownership-2026-11-07.sql's header comment for the full rationale.
//
// Two layers decide who may lock/edit Projections, apply Smart Targets "Apply as Official", or
// save a Monthly/Yearly Targets row: the role-baseline 'projections.own' permission (DO/VP and
// above by default, src/engine/permissions.js), OR a named panel_owner_grants row for a user who
// doesn't hold one of those roles (the owner's "different organization" delegation case). Pure,
// no Supabase/React coupling — App.js fetches grants once and passes the array down; these
// functions just answer the gate question from it.
import { hasPermission } from './permissions.js';

// true if `userId` may lock/edit the named zone, via either the role baseline or an active grant.
export function canOwnPanel(panelId, roleId, grants, userId, orgRoles) {
  if (hasPermission(roleId, 'projections.own', orgRoles)) return true;
  if (!userId) return false;
  return (grants || []).some(g => g && g.panel_id === panelId && g.user_id === userId && !g.revoked_at);
}

// Who should be notified that an owner just acted in this zone -- every role-baseline role PLUS
// every active named grantee for this panel, minus the actor themself (no self-notify). Returns
// the two app_notifications columns (schema-app-notifications.sql's target_roles +
// schema-panel-ownership-2026-11-07.sql's target_user_ids) ready to spread into
// buildAppNotification()'s payload.
const OWNER_BASELINE_ROLES = ['admin', 'owner', 'vp', 'do'];

export function ownerNotificationTargets(panelId, grants, actorUserId) {
  const granteeIds = (grants || [])
    .filter(g => g && g.panel_id === panelId && !g.revoked_at && g.user_id && g.user_id !== actorUserId)
    .map(g => g.user_id);
  const target_user_ids = [...new Set(granteeIds)];
  return {
    target_roles: OWNER_BASELINE_ROLES,
    target_user_ids: target_user_ids.length ? target_user_ids : null,
  };
}

// ── Official targets gate (owner decision 2026-12-16, card req-1797474900010) ──────────────────
// Who may change OFFICIAL targets: Smart Targets "Apply as Official", the monthly and yearly
// upload, and the in-app grid editors. Owner's rule: one designated person is in charge; Admin's
// power is to DESIGNATE, not to edit. So NO role passes by itself (not owner, not admin) -- the
// only way through is an active, unrevoked panel_owner_grants row in the 'official-targets' zone
// for that user. Mirrors the DB function can_edit_official_targets(). Only role admin may assign
// or revoke (OFFICIAL_TARGETS_ASSIGNER_ROLES; RLS enforces the same on the grants table).
// Never tied to is_developer or a named account: a future org's admin designates their own person.
// Fails closed. ONE gate: every target write calls this; the color-band editor should too.
export const OFFICIAL_TARGETS_PANEL = 'official-targets';
export const OFFICIAL_TARGETS_ASSIGNER_ROLES = ['admin'];
export const OFFICIAL_TARGETS_REFUSAL =
  'Only the person an Admin has put in charge of targets can change official targets';

// roleId is accepted for call-site symmetry and deliberately unused: role never grants this.
export function canEditOfficialTargets(roleId, grants, userId) {
  if (!userId) return false;
  return (grants || []).some(g => g && g.panel_id === OFFICIAL_TARGETS_PANEL && g.user_id === userId && !g.revoked_at);
}

// What handleFiles reports for a targets/projections workbook the signed-in user may not apply.
// A hand-picked upload gets the visible refusal; a background auto-ingest (opts.background) gets
// null -- skipped silently (no saveErr, no toast), the data already lives in the tables.
export function targetsUploadRefusalEntry({ background, name, type }) {
  if (background === true) return null;
  return { name, type, saveErr: OFFICIAL_TARGETS_REFUSAL + ' — this file was not loaded.' };
}
