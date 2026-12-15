// @vitest-environment happy-dom
// @ts-nocheck
// 5-tier RBAC default-nav preset (task #88 Stage 2, owner-approved 2026-12-06) -- the
// implementation of memory/master-rbac-release-recommendation-2026-12-05.md §2. Full write-up:
// memory/dispatch-rbac-5tier-preset-2026-12-06.md.
//
// "Would this still pass if the change were reverted?" -- every per-tier block below resolves
// visibility through the REAL decision path (permissions.js's canSeePanel against DEFAULT_ROLES,
// i.e. perm key + disabledPanels + kill switch), and one role per tier is additionally RENDERED
// through shell.js's AppSidebar with App.js's own seesPanel composition. Reverting the preset
// (DEFAULT_ROLES' applyTierPreset wrap) makes e.g. sm_am_dm see Pricing Engine / Custom Report
// Builder again (both perm:'analytics.store', true for sm_am_dm) and makes gm lose Signals /
// Trend Explorer again (its pre-preset 2026-11-03 trim) -- both asserted below. Reverting the
// Signals tab gate (the prop or App.js's wiring) breaks the SignalsPanel render + wiring tests.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as React from 'react';
import ReactDOMServer from 'react-dom/server';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import * as fs from 'node:fs';
import * as path from 'node:path';

vi.mock('../lib/supabase.js', async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    loadHourlyProjectionAccuracy: () => Promise.resolve([]),
  };
});

const {
  DEFAULT_ROLES: CODE_DEFAULT_ROLES, ROLE_PERMISSION_TEMPLATES, hasPermission, isPanelEnabledForRole, canSeePanel,
  mergeMissingPermissionKeys, getOrgRoles,
} = await import('../engine/permissions.js');
// LEGACY-model fixture (2026-12-15, panel bundles): DEFAULT_ROLES now carry `enabledBundles`, under which
// disabledPanels and perm keys are not consulted (off-by-default model -- see
// dispatch-panel-bundles-2026-12-15.test.js). This file asserts the legacy opt-OUT mechanism, which is
// still live for any role with no enabledBundles (an un-migrated org_roles list, custom roles), so it
// runs against the roles with that one field stripped.
const DEFAULT_ROLES = CODE_DEFAULT_ROLES.map(({ enabledBundles, ...r }) => r);
const {
  TIER_OF_ROLE, TIER_PRESET, TIERS, tierDisabledPanels, applyTierPresetToRole, applyTierPreset,
  tierPresetDiff, EXPRESSIBLE_KINDS,
} = await import('../engine/rbac-tier-preset.js');
const { PANELS, PANEL_BY_ID } = await import('../app/panel-registry.js');
const { SignalsPanel, visibleSignalsTabIds, SIGNALS_ANALYST_TAB_IDS } = await import('../views/signals.js');

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const ROLES = DEFAULT_ROLES;
const sees = (roleId, id) => canSeePanel(PANEL_BY_ID[id], { roleId, roles: ROLES, globalList: [] });
const permOk = (roleId, id) => { const p = PANEL_BY_ID[id]; return !p.perm || hasPermission(roleId, p.perm, ROLES); };
const expressible = (id) => EXPRESSIBLE_KINDS.has(PANEL_BY_ID[id]?.kind);
const rolesOf = (tier) => Object.keys(TIER_OF_ROLE).filter(r => TIER_OF_ROLE[r] === tier);

describe('5-tier preset — transcription integrity', () => {
  it('every IN/OUT id names a real panel-registry id, and no tier lists an id as both IN and OUT', () => {
    for (const tier of TIERS) {
      const t = TIER_PRESET[tier];
      for (const id of [...t.in, ...t.out]) expect(PANEL_BY_ID[id], `${tier}: ${id}`).toBeTruthy();
      expect(t.in.filter(id => t.out.includes(id)), tier).toEqual([]);
    }
  });

  it('only nav/test-kitchen kinds ever go into disabledPanels VIA THE TIER PRESET (optional = Panel Manager stays reachable; hub-tab/internal = inert)', () => {
    for (const tier of TIERS) for (const id of tierDisabledPanels(tier)) {
      expect(['nav', 'test-kitchen'], `${tier}: ${id}`).toContain(PANEL_BY_ID[id].kind);
    }
  });

  // One deliberate, named exception to "no optional panel is ever disabled" (Panel Readiness
  // triage, 2026-12-13): district-lens is kind:'optional', so the tier-preset mechanism checked
  // just above can never suppress it for Patch even though §2's own PATCH_OUT text calls it out
  // by name ("district-lens (too abstract at this altitude despite having the permission)" --
  // master-rbac-release-recommendation-2026-12-05.md). area_supervisor's analytics.district
  // permission is itself correct and unchanged (priority-brief, a real Patch-tier panel, needs
  // it) -- the gap was that an optional panel's OWN Panel Manager toggle runs through the exact
  // same canSeePanel() this disabledPanels entry feeds, so nothing had ever actually closed this
  // one "despite having the permission" finding. A hand-added literal entry on the PRE-preset
  // baseline (permissions.js's DEFAULT_ROLES, not routed through tierDisabledPanels/
  // EXPRESSIBLE_KINDS at all) is exactly the escape hatch this suite's own prior comment named
  // ("only allowed if it was in the pre-preset literal") -- so this is an intentional, explained
  // update to that allow-list, not a weakening of the invariant: every OTHER optional panel for
  // every OTHER role is still asserted clean below.
  it('district-lens is the one named optional-panel exception on area_supervisor; no other role/optional-panel pair is ever disabled', () => {
    for (const r of ROLES) for (const id of r.disabledPanels || []) {
      if (PANEL_BY_ID[id]?.kind !== 'optional') continue;
      const allowed = r.id === 'area_supervisor' && id === 'district-lens';
      if (!allowed) throw new Error(`${r.id} disables optional panel ${id} (not the named exception)`);
    }
    expect((ROLES.find(r => r.id === 'area_supervisor').disabledPanels || [])).toContain('district-lens');
  });

  it('data-manager / stream-health are gated by the data.opsVisibility perm key, never by disabledPanels', () => {
    for (const r of ROLES) {
      expect(r.disabledPanels || []).not.toContain('data-manager');
      expect(r.disabledPanels || []).not.toContain('stream-health');
    }
    for (const role of ['gm', 'sm_am_dm', 'manager', 'area_supervisor']) {
      expect(sees(role, 'data-manager'), role).toBe(false);
      expect(sees(role, 'stream-health'), role).toBe(false);
    }
    for (const role of ['om', 'do', 'vp']) {
      expect(sees(role, 'data-manager'), role).toBe(true);
      expect(sees(role, 'stream-health'), role).toBe(true);
    }
  });

  it('admin/owner are untouched (level-1 bypass, out of scope per §2)', () => {
    for (const id of ['admin', 'owner']) {
      const r = ROLES.find(x => x.id === id);
      expect(r.disabledPanels).toBeUndefined();
      for (const p of PANELS) expect(canSeePanel(p, { roleId: id, roles: ROLES, globalList: [] })).toBe(true);
    }
  });
});

// One block per tier, one case per role in that tier: every expressible IN panel the role's perm
// key allows is visible; every expressible OUT panel is hidden.
describe.each(TIERS)('tier %s — DEFAULT_ROLES resolves to §2\'s default nav through canSeePanel', (tier) => {
  it.each(rolesOf(tier))('%s', (roleId) => {
    const t = TIER_PRESET[tier];
    const inVisible = t.in.filter(expressible).filter(id => permOk(roleId, id));
    expect(inVisible.length).toBeGreaterThan(10);
    for (const id of inVisible) expect(sees(roleId, id), `${roleId} should see IN ${id}`).toBe(true);
    for (const id of tierDisabledPanels(tier)) expect(sees(roleId, id), `${roleId} should NOT see OUT ${id}`).toBe(false);
    // Hidden from the default nav is NOT a permission revocation: the perm key still passes, so
    // App.js's onOpenModal/route/Reports Hub paths (perm-key-only checks) still reach it.
    for (const id of tierDisabledPanels(tier)) {
      expect(isPanelEnabledForRole(id, roleId, ROLES)).toBe(false);
    }
  });
});

describe('revert-sensitive spot checks (these flip if the preset is removed)', () => {
  it('Store: sm_am_dm/manager lose Pricing Engine, Custom Report Builder, Promo ROI despite holding analytics.store', () => {
    for (const r of ['sm_am_dm', 'manager']) {
      expect(hasPermission(r, 'analytics.store', ROLES)).toBe(true);
      for (const id of ['pricing-engine', 'custom-reports', 'promo-roi', 'price-change-impact', 'metric-lineage']) {
        expect(sees(r, id), `${r}/${id}`).toBe(false);
      }
    }
  });
  it('Store: gm regains the §2-IN panels its 2026-11-03 trim had hidden, but keeps the §2-silent ranking trim', () => {
    for (const id of ['signals', 'trends', 'loc-intel', 'conversion-efficiency', 'oil-efficiency']) {
      expect(sees('gm', id), id).toBe(true);
    }
    expect(sees('gm', 'ranking')).toBe(false);
  });
  it('Store: the seven precondition-pending reports (no decisionLine yet) stay OUT for Store but are IN for Patch', () => {
    // 2026-12-10: weather-impact/channel-mix/cash-variance-pattern/item-velocity joined the
    // original three (loss-prevention/labor-opportunity-cost/fob-reference-table) in STORE_PENDING
    // per Priya's role-panel-curation memo §2.2 -- same defect, same gating mechanism.
    for (const id of ['loss-prevention', 'labor-opportunity-cost', 'fob-reference-table', 'weather-impact', 'channel-mix', 'cash-variance-pattern', 'item-velocity']) {
      for (const r of ['gm', 'sm_am_dm', 'manager']) expect(sees(r, id), `${r}/${id}`).toBe(false);
      expect(sees('area_supervisor', id), id).toBe(true);
    }
  });
  it('Patch: area_supervisor loses Above-Store / Org Summary / Custom Reports / Forecast Models / DI Calibration / Settings-side panels', () => {
    for (const id of ['custom-reports', 'controls-food-cost-link', 'price-change-impact', 'model-assign', 'dialedin', 'metric-lineage']) {
      expect(sees('area_supervisor', id), id).toBe(false);
    }
    for (const id of ['pricing-engine', 'pvsa', 'dt-oepe-report', 'opportunity-dollars']) expect(sees('area_supervisor', id), id).toBe(true);
  });
  it('District: om and do share one set; do additionally reaches pay-rate-history via payroll.view', () => {
    for (const id of ['launch-planner', 'fcst-ref', 'delivery-reconciliation', 'access-log']) {
      expect(sees('om', id), id).toBe(false);
      expect(sees('do', id), id).toBe(false);
    }
    for (const id of ['model-assign', 'dialedin', 'proj', 'pvsa', 'above-store', 'trend-report', 'yoy-trends', 'pricing-engine']) {
      expect(sees('om', id), id).toBe(true);
      expect(sees('do', id), id).toBe(true);
    }
    expect(sees('do', 'pay-rate-history')).toBe(true);
    expect(sees('om', 'pay-rate-history')).toBe(false);
  });
  it('Executive: vp loses the granular Store/Patch drill-downs but keeps composite-indices / fcst-ref / launch-planner', () => {
    for (const id of ['dt-oepe-report', 'daypart-oepe-report', 'spot-check-ruler-report', 'weekly-count-status', 'checklist-fill', 'delivery-reconciliation']) {
      expect(sees('vp', id), id).toBe(false);
    }
    for (const id of ['composite-indices', 'fcst-ref', 'launch-planner', 'model-assign']) expect(sees('vp', id), id).toBe(true);
  });
});

// ── Rendered through the real nav consumer ──────────────────────────────────────────────────────
global.window.innerWidth = global.window.innerWidth || 1200;
global.performance = global.performance || { now: () => 0 };
const { AppSidebar } = await import('../app/shell.js');

function navTextsFor(roleId) {
  const perm = (k) => hasPermission(roleId, k, ROLES);
  const props = {
    view: 'command', setView: () => {}, selStore: 'X', stores: [], ds: {},
    settings: { districtName: 'Test', navStyle: 'classic' }, onOpenModal: () => {}, onLoadFiles: () => {},
    loadMsg: '', perm, betaMode: false, panelVis: {}, initialCollapsed: false,
    panelEnabled: (id) => isPanelEnabledForRole(id, roleId, ROLES),
    seesPanel: (p) => canSeePanel(p, { roleId, roles: ROLES, globalList: [] }),
  };
  const html = ReactDOMServer.renderToStaticMarkup(React.createElement(AppSidebar, props));
  return new Set(html.replace(/<[^>]+>/g, '|').split('|').map(s => s.trim().replace(/&amp;/g, '&')).filter(Boolean));
}

describe.each([
  // Labels updated for the Panel Readiness promotions/renames (owner review, 2026-12-13):
  // Signals -> Intelligence Signals (AI); Market Intelligence -> Market Intelligence (AI);
  // Loss Prevention Summary -> Controls Summary; Spot-Check Ruler -> Weekly Inventory Check.
  ['gm', 'store', ['Intelligence Signals (AI)', 'Trend Explorer', 'Market Intelligence (AI)', 'Targets vs Actual'], ['Pricing Engine', 'Custom Report Builder', 'Controls Summary', 'DT OEPE w/o Parked']],
  ['area_supervisor', 'patch', ['Pricing Engine', 'Controls Summary', 'DT OEPE w/o Parked', 'Proj vs Actuals'], ['Custom Report Builder', 'Org Summary', 'DI Calibration', 'Metric Lineage']],
  ['om', 'district', ['Org Summary', 'Custom Report Builder', 'DI Calibration', 'Data Manager', 'Stream Health'], ['Launch Planner', 'Fcst Reference', 'Delivery Reconciliation']],
  ['vp', 'executive', ['Org Summary', 'Composite Indices', 'Fcst Reference', 'Launch Planner'], ['DT OEPE w/o Parked', 'Weekly Inventory Check', 'Weekly Count Status', 'Digital Checklists']],
])('rendered AppSidebar for %s (%s tier)', (roleId, _tier, present, absent) => {
  it('shows the IN entries and omits the OUT entries', () => {
    const texts = navTextsFor(roleId);
    for (const l of present) expect(texts.has(l), `${roleId} nav should show "${l}"`).toBe(true);
    for (const l of absent) expect(texts.has(l), `${roleId} nav should NOT show "${l}"`).toBe(false);
  });
});

// ── Signals tab-level gate ──────────────────────────────────────────────────────────────────────
describe('Signals: Scanner/Signal Lab only at District/Executive', () => {
  it('analytics.signalsLab: false for Store/Patch, true for District/Executive', () => {
    for (const r of ['gm', 'sm_am_dm', 'manager', 'area_supervisor']) expect(hasPermission(r, 'analytics.signalsLab', ROLES), r).toBe(false);
    for (const r of ['om', 'do', 'vp', 'admin', 'owner']) expect(hasPermission(r, 'analytics.signalsLab', ROLES), r).toBe(true);
    // and the panel itself stays IN for every tier
    for (const r of Object.keys(TIER_OF_ROLE)) expect(sees(r, 'signals'), r).toBe(true);
  });

  // Live Ops relocated out of Signals entirely (owner decision, 2026-12-11 -- see
  // src/views/live-ops.js's header comment) -- it is no longer one of Signals' tabs for ANY
  // tier, so 'liveops' is asserted absent here, not present. visibleSignalsTabIds' job is now
  // just the analyst-tab split (Scanner/Signal Lab/Graveyard at District/Executive only).
  it('visibleSignalsTabIds fails closed and strips exactly the analyst tabs', () => {
    expect(visibleSignalsTabIds(undefined)).not.toContain('scanner');
    expect(visibleSignalsTabIds(false).some(t => SIGNALS_ANALYST_TAB_IDS.includes(t))).toBe(false);
    expect(visibleSignalsTabIds(false)).not.toContain('liveops');
    expect(visibleSignalsTabIds(true)).not.toContain('liveops');
    expect(visibleSignalsTabIds(true)).toEqual(expect.arrayContaining(['projacc', 'lab', 'scanner', 'graveyard', 'corr']));
  });

  it('App.js passes perm(\'analytics.signalsLab\') into SignalsPanel', () => {
    const app = fs.readFileSync(path.resolve(__dirname, '../app/App.js'), 'utf8');
    expect(app).toMatch(/h\(SignalsPanel,\{[^}]*canSeeAnalystTabs:perm\('analytics\.signalsLab'\)/);
  });

  let container, root;
  beforeEach(() => { container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container); });
  afterEach(() => { act(() => root.unmount()); container.remove(); });
  const renderSignals = async (roleId, initialTab) => {
    await act(async () => {
      root.render(React.createElement(SignalsPanel, {
        stores: [{ loc: '3708' }], ds: {}, signals: [], customSignalDefs: [], darRows: [], refreshDar: () => {},
        initialTab, canSeeAnalystTabs: hasPermission(roleId, 'analytics.signalsLab', ROLES),
      }));
    });
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });
    return [...container.querySelectorAll('button')].map(b => b.textContent);
  };

  it.each(['gm', 'area_supervisor'])('%s: tab bar has no Daily Activity Feed (relocated) and no Scanner / Signal Lab / Graveyard', async (roleId) => {
    const btns = await renderSignals(roleId, 'projacc');
    expect(btns.some(t => t.includes('Daily Activity Feed'))).toBe(false);
    expect(btns.some(t => t.includes('Scanner'))).toBe(false);
    expect(btns.some(t => t.startsWith('Signal Lab'))).toBe(false);
    expect(btns.some(t => t.includes('Graveyard'))).toBe(false);
  });

  it.each(['om', 'vp'])('%s: tab bar includes Scanner and Signal Lab, but no Daily Activity Feed (relocated)', async (roleId) => {
    const btns = await renderSignals(roleId, 'projacc');
    expect(btns.some(t => t.includes('Daily Activity Feed'))).toBe(false);
    expect(btns).toContain('🔎 Scanner');
    expect(btns.some(t => t.startsWith('Signal Lab'))).toBe(true);
  });
});

// ── Applying to a persisted org list ────────────────────────────────────────────────────────────
describe('applyTierPreset / tierPresetDiff', () => {
  it('is idempotent and leaves non-tiered roles (admin/owner/custom) as the same object', () => {
    const once = applyTierPreset(ROLES);
    expect(applyTierPreset(once)).toEqual(once);
    expect(tierPresetDiff(ROLES)).toEqual([]);
    const custom = { id: 'regional_x', level: 4, permissions: {}, disabledPanels: ['proj'] };
    expect(applyTierPresetToRole(custom)).toBe(custom);
  });
  it('keeps a §2-silent manual trim, removes a §2-IN one, adds §2-OUT, and reports the diff', () => {
    const persisted = [{ id: 'om', label: 'OM', level: 4, permissions: {}, disabledPanels: ['pricing-engine', 'forms-reviews', 'gm-brief'] }];
    const [after] = applyTierPreset(persisted);
    expect(after.disabledPanels).not.toContain('pricing-engine'); // District IN
    expect(after.disabledPanels).toContain('forms-reviews');      // §2 silent -> kept
    expect(after.disabledPanels).toContain('launch-planner');     // District OUT
    const [d] = tierPresetDiff(persisted);
    expect(d.unhide).toEqual(['pricing-engine']);
    expect(d.hide).toEqual(expect.arrayContaining(['launch-planner', 'fcst-ref', 'delivery-reconciliation', 'access-log']));
  });
});

// ── Persisted-list permission-key fill (the production regression this dispatch found) ──────────
describe('mergeMissingPermissionKeys', () => {
  it('fills only absent keys from the built-in template; an explicit persisted value always wins', () => {
    const persisted = [
      { id: 'om', level: 4, permissions: { 'analytics.store': true, 'payroll.view': true } },
      { id: 'gm', level: 6, permissions: { 'data.upload': false } },
      { id: 'custom_x', level: 4, permissions: {} },
    ];
    const [om, gm, custom] = mergeMissingPermissionKeys(persisted);
    expect(om.permissions['data.opsVisibility']).toBe(true);      // absent -> OM template
    expect(om.permissions['analytics.signalsLab']).toBe(true);
    expect(om.permissions['payroll.view']).toBe(true);            // explicit, kept (template says false)
    expect(gm.permissions['data.upload']).toBe(false);            // explicit false kept (template says true)
    expect(Object.keys(gm.permissions).sort()).toEqual(Object.keys(ROLE_PERMISSION_TEMPLATES.gm).sort());
    expect(custom).toBe(persisted[2]);                            // custom role: nothing filled
  });

  it('getOrgRoles(): a persisted list that predates data.opsVisibility no longer silently strips it from District', () => {
    const store = {};
    const orig = globalThis.localStorage;
    globalThis.localStorage = { getItem: k => store[k] ?? null, setItem: (k, v) => { store[k] = v; }, removeItem: k => { delete store[k]; } };
    try {
      const stale = ROLES.map(r => {
        const { ['data.opsVisibility']: _a, ['analytics.signalsLab']: _b, ...rest } = r.permissions;
        return { ...r, permissions: rest };
      });
      store.mf_org_roles_v1 = JSON.stringify(stale);
      const roles = getOrgRoles();
      expect(hasPermission('om', 'data.opsVisibility', roles)).toBe(true);
      expect(hasPermission('vp', 'analytics.signalsLab', roles)).toBe(true);
      expect(hasPermission('gm', 'data.opsVisibility', roles)).toBe(false);
    } finally { globalThis.localStorage = orig; }
  });
});
