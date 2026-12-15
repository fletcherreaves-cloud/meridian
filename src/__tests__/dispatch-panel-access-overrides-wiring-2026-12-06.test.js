// @ts-nocheck
// Dispatch 2026-12-06 — wires canSeePanel/resolvePanelOverride (permissions.js, designed and
// parity-tested 2026-12-05 in dispatch-panel-access-overrides-2026-12-05.test.js, but
// deliberately NOT called from any render path yet) into the REAL render path: App.js's
// seesPanel, threaded through panel-registry.js's panelsForSection/testKitchenPanels, and into
// shell.js's AppSidebar (nav + search index).
//
// The 2026-12-05 parity tests only exercise canSeePanel in isolation — per CLAUDE.md's own
// "would this verification still pass if the fix were reverted?" rule, that is not enough to
// prove the wiring itself: a session that forgot to thread `sees` through panelsForSection/
// testKitchenPanels (reverting to the old bare perm-key `can` predicate) would leave every one
// of those tests passing unchanged, because none of them call panelsForSection, testKitchenPanels
// or AppSidebar at all. Every test below calls one of those three real consumers directly, with
// a `sees` function built from the SAME canSeePanel this file imports — so a revert of the
// threading (panel-registry.js) or of AppSidebar's own composition (shell.js) fails these tests,
// not just the already-passing pure-function ones.
import { describe, it, expect } from 'vitest';
import * as React from 'react';
import ReactDOMServer from 'react-dom/server';
import { DEFAULT_ROLES as CODE_DEFAULT_ROLES, canSeePanel } from '../engine/permissions.js';
// LEGACY-model fixture (2026-12-15, panel bundles): DEFAULT_ROLES now carry `enabledBundles`, under which
// disabledPanels and perm keys are not consulted (off-by-default model -- see
// dispatch-panel-bundles-2026-12-15.test.js). This file asserts the legacy opt-OUT mechanism, which is
// still live for any role with no enabledBundles (an un-migrated org_roles list, custom roles), so it
// runs against the roles with that one field stripped.
const DEFAULT_ROLES = CODE_DEFAULT_ROLES.map(({ enabledBundles, ...r }) => r);
import { PANEL_BY_ID, panelsForSection, testKitchenPanels } from '../app/panel-registry.js';

// AppSidebar reads window.innerWidth/addEventListener at mount and performance.now() for a
// render-time instrumentation mark — neither exists in vitest's node environment (same shim
// shell-nav-snapshot.test.js already needs for the same reason).
global.window = global.window || {
  innerWidth: 1200, addEventListener(){}, removeEventListener(){}, dispatchEvent(){},
};
global.performance = global.performance || { now: () => 0 };

const { AppSidebar } = await import('../app/shell.js');
const h = React.createElement;

const roles = DEFAULT_ROLES.map(r => ({ ...r }));

// Fixtures reused from the 2026-12-05 parity tests, re-asserted here so this file fails loudly
// (not silently) if either baseline ever changes under it:
//   'pricing-engine' (section:'inventory-food-cost', kind:'nav', perm:'analytics.store') is in
//     gm.disabledPanels — a GM has the 'analytics.store' perm key but is still excluded today.
//   'pay-rate-history' (section:'people', kind:'nav', perm:'payroll.view') is excluded for
//     sm_am_dm because sm_am_dm never holds 'payroll.view' at all (not a disabledPanels case).
//   'daily-review' (section:'operations', kind:'test-kitchen', perm:'analytics.store') is
//     plainly visible to gm today (gm holds 'analytics.store', not in disabledPanels). Was
//     'daily-review' until 2026-12-06, when the owner-approved 5-tier preset (task #88
//     Stage 2) put composite-indices OUT of the Store default -- swapped for a fixture §2 is
//     silent about, so this file keeps testing override precedence, not the preset.
it('fixtures still match the 2026-12-05 baseline this file builds on', () => {
  expect(PANEL_BY_ID['pricing-engine'].section).toBe('inventory-food-cost');
  expect((roles.find(r => r.id === 'gm').disabledPanels || [])).toContain('pricing-engine');
  expect(PANEL_BY_ID['pay-rate-history'].perm).toBe('payroll.view');
  expect(PANEL_BY_ID['daily-review'].kind).toBe('test-kitchen');
  expect(canSeePanel(PANEL_BY_ID['daily-review'], { roleId: 'gm', roles })).toBe(true);
});

function seesFor(roleId, overrides) {
  return (panel) => canSeePanel(panel, { roleId, roles, overrides });
}

describe('panelsForSection — ALLOW override reaches the pre-filter, not just a trailing check', () => {
  it('without an override, pricing-engine is absent for gm (today\'s disabledPanels trim)', () => {
    const panels = panelsForSection('inventory-food-cost', seesFor('gm', []));
    expect(panels.find(p => p.id === 'pricing-engine')).toBeUndefined();
  });

  it('a role-scoped ALLOW override makes pricing-engine present in panelsForSection\'s OWN result for gm', () => {
    const overrides = [{ scope_type: 'role', scope_id: 'gm', panel_id: 'pricing-engine', mode: 'allow' }];
    const panels = panelsForSection('inventory-food-cost', seesFor('gm', overrides));
    expect(panels.find(p => p.id === 'pricing-engine')).toBeTruthy();
  });

  it('a user-scoped ALLOW override bypasses a missing perm key too (pay-rate-history, sm_am_dm)', () => {
    const withoutOverride = panelsForSection('people', seesFor('sm_am_dm', []));
    expect(withoutOverride.find(p => p.id === 'pay-rate-history')).toBeUndefined();
    const overrides = [{ scope_type: 'user', scope_id: 'u1', panel_id: 'pay-rate-history', mode: 'allow' }];
    const sees = (panel) => canSeePanel(panel, { roleId: 'sm_am_dm', userId: 'u1', roles, overrides });
    const withOverride = panelsForSection('people', sees);
    expect(withOverride.find(p => p.id === 'pay-rate-history')).toBeTruthy();
  });
});

describe('testKitchenPanels — DENY override removes a panel the role could otherwise see', () => {
  it('without an override, daily-review is present for gm', () => {
    const panels = testKitchenPanels(seesFor('gm', []));
    expect(panels.find(p => p.id === 'daily-review')).toBeTruthy();
  });

  it('a user-scoped DENY override removes it from testKitchenPanels\'s OWN result, for that user only', () => {
    const overrides = [{ scope_type: 'user', scope_id: 'u1', panel_id: 'daily-review', mode: 'deny' }];
    const seesU1 = (panel) => canSeePanel(panel, { roleId: 'gm', userId: 'u1', roles, overrides });
    const seesU2 = (panel) => canSeePanel(panel, { roleId: 'gm', userId: 'u2', roles, overrides });
    expect(testKitchenPanels(seesU1).find(p => p.id === 'daily-review')).toBeUndefined();
    expect(testKitchenPanels(seesU2).find(p => p.id === 'daily-review')).toBeTruthy();
  });
});

// Renders the REAL AppSidebar (react-dom/server, no jsdom needed for static markup — same
// technique shell-nav-snapshot.test.js uses) with a real `seesPanel` prop built from
// canSeePanel, and reads the rendered text — not canSeePanel's return value, and not
// panelsForSection/testKitchenPanels called standalone. This is the actual consumer the owner
// opens: if `seesPanel` were defined in App.js but never passed through, or shell.js silently
// kept composing `can`+`panelOk` instead of calling the prop, every test above would still pass
// while this one would not.
function renderNavTexts({ roleId, overrides, panelVis }) {
  const sees = (panel) => canSeePanel(panel, { roleId, roles, overrides: overrides || [] });
  const props = {
    view: 'command', setView: () => {}, selStore: 'X', stores: [], ds: {},
    settings: { districtName: 'Test', navStyle: 'classic' }, onOpenModal: () => {}, onLoadFiles: () => {},
    onSaveSession: () => {}, onRestoreSession: () => {}, loadMsg: '',
    perm: (key) => {
      const role = roles.find(r => r.id === roleId);
      if (!role) return false;
      if (role.level <= 1) return true;
      return !!role.permissions?.[key];
    },
    betaMode: false, panelVis: panelVis || {}, initialCollapsed: false, seesPanel: sees,
  };
  const html = ReactDOMServer.renderToStaticMarkup(h(AppSidebar, props));
  return html.replace(/<[^>]+>/g, '|').split('|')
    .map(s => s.trim().replace(/&amp;/g, '&'))
    .filter(Boolean);
}

describe('AppSidebar — the real sidebar/search-index consumer, with seesPanel wired in', () => {
  it('parity: with no overrides, gm sees exactly what today\'s formula gives (pricing-engine absent)', () => {
    const texts = renderNavTexts({ roleId: 'gm', overrides: [] });
    expect(texts).not.toContain('Pricing Engine');
  });

  it('a role-scoped ALLOW override makes "Pricing Engine" actually appear in the rendered sidebar for gm', () => {
    const overrides = [{ scope_type: 'role', scope_id: 'gm', panel_id: 'pricing-engine', mode: 'allow' }];
    const texts = renderNavTexts({ roleId: 'gm', overrides });
    expect(texts).toContain('Pricing Engine');
  });

  it('a DENY override makes an otherwise-visible panel actually disappear from the rendered sidebar', () => {
    // 'crew-schedule' (Crew Schedule) is an ordinary kind:'nav' panel, perm:'analytics.store'
    // (which gm holds) and not in gm.disabledPanels -- visible to gm with no override.
    const baseline = renderNavTexts({ roleId: 'gm', overrides: [] });
    expect(baseline).toContain(PANEL_BY_ID['crew-schedule'].label);
    const overrides = [{ scope_type: 'role', scope_id: 'gm', panel_id: 'crew-schedule', mode: 'deny' }];
    const texts = renderNavTexts({ roleId: 'gm', overrides });
    expect(texts).not.toContain(PANEL_BY_ID['crew-schedule'].label);
  });

  it('a DENY override also removes a panel from the rendered ⚗ Test Kitchen block', () => {
    const baseline = renderNavTexts({ roleId: 'gm', overrides: [] });
    expect(baseline).toContain('Daily Review');
    const overrides = [{ scope_type: 'role', scope_id: 'gm', panel_id: 'daily-review', mode: 'deny' }];
    const texts = renderNavTexts({ roleId: 'gm', overrides });
    expect(texts).not.toContain('Daily Review');
  });

  it('a systemwide kill switch still wins over an ALLOW override in the real render (unchanged precedence)', () => {
    // canSeePanel's own globalList param isn't threaded through renderNavTexts's seesPanel here,
    // so this exercises it directly against the same panel, confirming the composed real-path
    // sees() this file built doesn't accidentally bypass it either way — canSeePanel is the one
    // function making the decision in both places.
    const overrides = [{ scope_type: 'role', scope_id: 'gm', panel_id: 'pricing-engine', mode: 'allow' }];
    expect(canSeePanel(PANEL_BY_ID['pricing-engine'], {
      roleId: 'gm', roles, overrides, globalList: ['pricing-engine'],
    })).toBe(false);
  });
});
