// @ts-nocheck
// Owner-approved 2026-11-03 (memory/plan-role-based-panel-gating-2026-11-03.md): applying the
// GM disabledPanels recommendation drafted from the real GM/OM/Supervisor routines (prior
// operator, 2022). GM's DEFAULT_ROLES entry now carries 18 panel ids read as multi-store/
// strategic analytical tooling never named in the GM routine -- this is a pure trim on top of
// the existing analytics.store-gated panel set, not a new restriction mechanism (see
// isPanelEnabledForRole, dispatch-role-panel-toggles-2026-11-02.test.js).
import { describe, it, expect } from 'vitest';
import { DEFAULT_ROLES as CODE_DEFAULT_ROLES, isPanelEnabledForRole } from '../engine/permissions.js';
// LEGACY-model fixture (2026-12-15, panel bundles): DEFAULT_ROLES now carry `enabledBundles`, under which
// disabledPanels and perm keys are not consulted (off-by-default model -- see
// dispatch-panel-bundles-2026-12-15.test.js). This file asserts the legacy opt-OUT mechanism, which is
// still live for any role with no enabledBundles (an un-migrated org_roles list, custom roles), so it
// runs against the roles with that one field stripped.
const DEFAULT_ROLES = CODE_DEFAULT_ROLES.map(({ enabledBundles, ...r }) => r);
import { PANEL_BY_ID } from '../app/panel-registry.js';
import { TIER_PRESET, tierDisabledPanels } from '../engine/rbac-tier-preset.js';

// ⚠️ SUPERSEDED IN PART 2026-12-06 by the owner-approved 5-tier preset (task #88 Stage 2,
// memory/dispatch-rbac-5tier-preset-2026-12-06.md): GM_DISABLED below is still the literal
// pre-preset baseline in DEFAULT_ROLES, but the effective list is now
// (GM_DISABLED − Store-tier IN) ∪ Store-tier OUT. The 2026-11-03 trims §2 is silent about (e.g.
// 'ranking') still hold; the ones §2 explicitly puts IN the Store default (signals, trends,
// loc-intel, ...) are now visible. The "exactly 18" assertion was retired for that reason.

const GM_DISABLED = ['pricing-engine', 'promo-roi', 'loc-intel', 'trends', 'signals', 'ranking',
  'conversion-efficiency', 'oil-efficiency', 'weather-impact', 'price-change-impact',
  'item-velocity', 'channel-mix', 'labor-opportunity-cost', 'cash-variance-pattern',
  'controls-food-cost-link', 'fob-reference-table', 'loss-prevention', 'custom-reports'];

// Direct-match panels the plan's own GM table names as "keep visible, no change needed" --
// these must stay reachable for a real GM (reverting the trim or over-widening it both fail
// this).
const GM_KEEP_VISIBLE = ['fob-analysis', 'fob-eom', 'eom-dashboard', 'count-cycle', 'inventory',
  'crew-schedule', 'sched-hub', 'security', 'customer-complaints', 'equipment-results',
  'perf-reviews', 'dt-sos', 'smg-voice', 'visit-readiness', 'graded-visits', 'task-queue',
  'one-pager', 'weekly-count-status'];

describe('GM disabledPanels — applied from the role-routines plan (2026-11-03)', () => {
  const gmRole = DEFAULT_ROLES.find(r => r.id === 'gm');

  it('every recommended panel id is a real, current panel-registry.js entry', () => {
    for (const id of GM_DISABLED) expect(PANEL_BY_ID[id], `unknown panel id: ${id}`).toBeTruthy();
    for (const id of GM_KEEP_VISIBLE) expect(PANEL_BY_ID[id], `unknown panel id: ${id}`).toBeTruthy();
  });

  it('DEFAULT_ROLES gm = (2026-11-03 trim − §2 Store IN) ∪ §2 Store OUT', () => {
    const storeIn = new Set(TIER_PRESET.store.in);
    const expected = new Set([...GM_DISABLED.filter(id => !storeIn.has(id)), ...tierDisabledPanels('store')]);
    expect([...gmRole.disabledPanels].sort()).toEqual([...expected].sort());
  });

  it('isPanelEnabledForRole denies every trim-list panel §2 does not put IN the Store default, and allows the ones it does', () => {
    const storeIn = new Set(TIER_PRESET.store.in);
    for (const id of GM_DISABLED) expect(isPanelEnabledForRole(id, 'gm', DEFAULT_ROLES), id).toBe(storeIn.has(id));
    expect(isPanelEnabledForRole('ranking', 'gm', DEFAULT_ROLES)).toBe(false); // §2-silent trim kept
    expect(isPanelEnabledForRole('signals', 'gm', DEFAULT_ROLES)).toBe(true);  // §2 Store IN (LiveOps)
  });

  it('isPanelEnabledForRole still allows every direct-match routine panel for gm', () => {
    for (const id of GM_KEEP_VISIBLE) expect(isPanelEnabledForRole(id, 'gm', DEFAULT_ROLES)).toBe(true);
  });

  it('the gm trim never leaks to area_supervisor/om -- they only lose what their OWN tier\'s §2 OUT names', () => {
    for (const id of GM_DISABLED) {
      expect(isPanelEnabledForRole(id, 'area_supervisor', DEFAULT_ROLES), id).toBe(!tierDisabledPanels('patch').includes(id));
      expect(isPanelEnabledForRole(id, 'om', DEFAULT_ROLES), id).toBe(!tierDisabledPanels('district').includes(id));
    }
  });

  it('admin/owner (level-1) bypass the trim entirely, same as every other disabledPanels list', () => {
    for (const id of GM_DISABLED) {
      expect(isPanelEnabledForRole(id, 'admin', DEFAULT_ROLES)).toBe(true);
      expect(isPanelEnabledForRole(id, 'owner', DEFAULT_ROLES)).toBe(true);
    }
  });
});
