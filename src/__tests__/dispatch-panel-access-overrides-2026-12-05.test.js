// @ts-nocheck
// Dispatch 2026-12-05 (Priya, Entremétier) — reconciling two overlapping backlog asks:
// (1) per-user panel restriction ahead of outside-operator logins, (2) letting a role grant
// panel access BEYOND its own template to roles it manages. Both want the same primitive: a
// scoped allow/deny override on top of the existing role-template check. This file tests the
// new, safe (non-schema) seam in permissions.js: resolvePanelOverride + canSeePanel.
//
// The real Supabase table (`panel_access_overrides`) this seam is designed to be fed from does
// NOT exist yet — see memory/plan-panel-access-overrides-2026-12-05.md. These tests pass plain
// arrays of override rows, matching that table's proposed shape exactly, so they keep validating
// this logic once real rows exist with zero changes to the assertions themselves.
import { describe, it, expect } from 'vitest';
import {
  DEFAULT_ROLES as CODE_DEFAULT_ROLES, hasPermission, isPanelEnabledForRole, isPanelGloballyEnabled,
  resolvePanelOverride, canSeePanel,
} from '../engine/permissions.js';
// LEGACY-model fixture (2026-12-15, panel bundles): DEFAULT_ROLES now carry `enabledBundles`, under which
// disabledPanels and perm keys are not consulted (off-by-default model -- see
// dispatch-panel-bundles-2026-12-15.test.js). This file asserts the legacy opt-OUT mechanism, which is
// still live for any role with no enabledBundles (an un-migrated org_roles list, custom roles), so it
// runs against the roles with that one field stripped.
const DEFAULT_ROLES = CODE_DEFAULT_ROLES.map(({ enabledBundles, ...r }) => r);
import { PANEL_BY_ID } from '../app/panel-registry.js';

const roles = DEFAULT_ROLES.map(r => ({ ...r }));

describe('resolvePanelOverride — most-specific-wins precedence', () => {
  it('returns null when no override row matches this panel at all', () => {
    expect(resolvePanelOverride([], { panelId: 'proj', roleId: 'gm', userId: 'u1' })).toBeNull();
    expect(resolvePanelOverride(undefined, { panelId: 'proj', roleId: 'gm', userId: 'u1' })).toBeNull();
  });

  it('a role-scoped row applies when there is no more-specific user-scoped row', () => {
    const overrides = [{ scope_type: 'role', scope_id: 'gm', panel_id: 'proj', mode: 'allow' }];
    expect(resolvePanelOverride(overrides, { panelId: 'proj', roleId: 'gm', userId: 'u1' })).toBe('allow');
  });

  it('a user-scoped row beats a role-scoped row for the same panel (ask #1 outranks ask #2)', () => {
    const overrides = [
      { scope_type: 'role', scope_id: 'gm', panel_id: 'proj', mode: 'allow' },
      { scope_type: 'user', scope_id: 'u1', panel_id: 'proj', mode: 'deny' },
    ];
    expect(resolvePanelOverride(overrides, { panelId: 'proj', roleId: 'gm', userId: 'u1' })).toBe('deny');
    // A different user with the same role still gets the role-scoped grant.
    expect(resolvePanelOverride(overrides, { panelId: 'proj', roleId: 'gm', userId: 'u2' })).toBe('allow');
  });

  it('only matches on the exact panel id — a row for a different panel never leaks across', () => {
    const overrides = [{ scope_type: 'user', scope_id: 'u1', panel_id: 'proj', mode: 'deny' }];
    expect(resolvePanelOverride(overrides, { panelId: 'signals', roleId: 'gm', userId: 'u1' })).toBeNull();
  });
});

describe('canSeePanel — composed gate, parity with today\'s inline formula when no overrides exist', () => {
  // App.js's real composition: `isPanelGloballyEnabled && (!p.perm || perm(p.perm)) && panelOk(p.id)`.
  // canSeePanel must reproduce this EXACTLY with overrides omitted — it is not wired into any
  // render path yet, so this parity is the only thing standing between "safe to merge" and
  // "silently changes live behavior."
  function todaysFormula(panel, roleId) {
    return isPanelGloballyEnabled(panel.id, []) &&
      (!panel.perm || hasPermission(roleId, panel.perm, roles)) &&
      isPanelEnabledForRole(panel.id, roleId, roles);
  }

  it('matches today\'s formula across every real panel, for a role with a real disabledPanels list (gm)', () => {
    for (const panel of Object.values(PANEL_BY_ID)) {
      expect(canSeePanel(panel, { roleId: 'gm', roles })).toBe(todaysFormula(panel, 'gm'));
    }
  });

  it('matches today\'s formula for a level-1 role (owner) across every real panel', () => {
    for (const panel of Object.values(PANEL_BY_ID)) {
      expect(canSeePanel(panel, { roleId: 'owner', roles })).toBe(todaysFormula(panel, 'owner'));
    }
  });

  it('a global kill switch wins even over an explicit ALLOW override', () => {
    const overrides = [{ scope_type: 'user', scope_id: 'u1', panel_id: 'proj', mode: 'allow' }];
    expect(canSeePanel(PANEL_BY_ID.proj, {
      roleId: 'gm', userId: 'u1', roles, overrides, globalList: ['proj'],
    })).toBe(false);
  });

  // ⚠️ CORRECTED 2026-12-10 (decision dec-panel-override-admin-bypass-2026-12-05, resolved on The
  // Pass) — this test used to assert the OPPOSITE: that a DENY override wins even for a level-1
  // role. The owner was given two options (1: DENY wins even over admin/owner; 2: admin/owner
  // stay unconditionally un-restrictable) and picked option 2 verbatim ("I think 2 is the better
  // choice"). canSeePanel's precedence was flipped to match — the level-1 bypass now runs BEFORE
  // the override lookup. Do not revert this test to the old assertion.
  it('an explicit DENY override is IGNORED for a level-1 role — admin/owner stay unconditionally un-restrictable', () => {
    const overrides = [{ scope_type: 'user', scope_id: 'owner-1', panel_id: 'settings', mode: 'deny' }];
    expect(canSeePanel(PANEL_BY_ID.settings, { roleId: 'owner', userId: 'owner-1', roles, overrides })).toBe(true);
    expect(canSeePanel(PANEL_BY_ID.settings, { roleId: 'admin', userId: 'owner-1', roles, overrides: [
      { scope_type: 'user', scope_id: 'owner-1', panel_id: 'settings', mode: 'deny' },
    ] })).toBe(true);
  });

  it('an explicit DENY override still applies to every role below the admin/owner tier', () => {
    // 'crew-schedule' is plainly visible to gm by default (perm:'analytics.store', which gm
    // holds, and not in gm.disabledPanels) — same baseline fact the sibling wiring test file
    // (dispatch-panel-access-overrides-wiring-2026-12-06.test.js) already pins for this panel.
    const overrides = [{ scope_type: 'user', scope_id: 'gm-1', panel_id: 'crew-schedule', mode: 'deny' }];
    expect(canSeePanel(PANEL_BY_ID['crew-schedule'], { roleId: 'gm', userId: 'gm-1', roles, overrides })).toBe(false);
    // Unaffected for every other gm login.
    expect(canSeePanel(PANEL_BY_ID['crew-schedule'], { roleId: 'gm', userId: 'gm-2', roles, overrides })).toBe(true);
  });

  it('a role-scoped DENY targeting the admin/owner role ids themselves is also ignored', () => {
    const overrides = [
      { scope_type: 'role', scope_id: 'admin', panel_id: 'settings', mode: 'deny' },
      { scope_type: 'role', scope_id: 'owner', panel_id: 'settings', mode: 'deny' },
    ];
    expect(canSeePanel(PANEL_BY_ID.settings, { roleId: 'admin', roles, overrides })).toBe(true);
    expect(canSeePanel(PANEL_BY_ID.settings, { roleId: 'owner', roles, overrides })).toBe(true);
  });

  it('an explicit ALLOW override grants a panel the role\'s own template would otherwise hide (ask #2\'s real gap)', () => {
    // 'pricing-engine' is in gm.disabledPanels today (2026-11-03 trim) — confirm the baseline
    // first, so this test fails loudly if that list ever changes under it.
    expect(canSeePanel(PANEL_BY_ID['pricing-engine'], { roleId: 'gm', roles })).toBe(false);
    const overrides = [{ scope_type: 'role', scope_id: 'gm', panel_id: 'pricing-engine', mode: 'allow' }];
    expect(canSeePanel(PANEL_BY_ID['pricing-engine'], { roleId: 'gm', roles, overrides })).toBe(true);
  });

  it('a role-scoped ALLOW can also bypass a missing perm key entirely, not just disabledPanels', () => {
    // 'pay-rate-history' is gated by payroll.view, which sm_am_dm never holds.
    expect(canSeePanel(PANEL_BY_ID['pay-rate-history'], { roleId: 'sm_am_dm', roles })).toBe(false);
    const overrides = [{ scope_type: 'role', scope_id: 'sm_am_dm', panel_id: 'pay-rate-history', mode: 'allow' }];
    expect(canSeePanel(PANEL_BY_ID['pay-rate-history'], { roleId: 'sm_am_dm', roles, overrides })).toBe(true);
  });

  it('with no roleId/userId and no overrides, behaves exactly like calling hasPermission/isPanelEnabledForRole on an unrecognized role (fails closed)', () => {
    expect(canSeePanel(PANEL_BY_ID.proj, { roles })).toBe(false);
  });
});
