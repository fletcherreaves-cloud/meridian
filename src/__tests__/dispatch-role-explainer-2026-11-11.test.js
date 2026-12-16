// @vitest-environment happy-dom
// @ts-nocheck
// Fresh-eyes role audit (2026-11-11, memory/finding-fresh-eyes-role-audit-2026-11-11.md §4
// Q11a): "no in-app way for a user to SEE which panels their own role has access to without
// opening Settings -> Roles & Permissions and reading a table meant for an admin." Renders the
// REAL RoleExplainerPanel, and asserts it reads from the SAME PANELS/PERMISSION_GROUPS data the
// admin table and real sidebar use (no second, hand-written description to drift).
import { describe, it, expect, afterEach } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import { RoleExplainerPanel } from '../views/role-explainer.js';
import { PERMISSION_GROUPS, hasPermission, canSeePanel, DEFAULT_ROLES } from '../engine/permissions.js';
import { PANELS, PANEL_BY_ID } from '../app/panel-registry.js';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

async function mount(props) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => { root.render(React.createElement(RoleExplainerPanel, props)); });
  return { container, root };
}

describe('RoleExplainerPanel — "What You Can Do"', () => {
  let container, root;
  afterEach(() => { act(() => { root?.unmount(); }); container?.remove(); });

  it('a GM sees their real granted permission labels and real visible nav panels, both pulled live from the shared registries', async () => {
    ({ container, root } = await mount({ userRole: 'gm', accessibleLocs: ['3708'], onClose: () => {} }));
    const text = container.textContent;
    expect(text).toContain('What You Can Do');
    expect(text).toContain('GM (General Manager)');
    expect(text).toContain('one store');

    // Every permission GM actually has, by the real hasPermission() check, must be named.
    const grantedLabels = PERMISSION_GROUPS.flatMap(g => g.items).filter(it => hasPermission('gm', it.key)).map(it => it.label);
    expect(grantedLabels.length).toBeGreaterThan(0);
    for (const label of grantedLabels) expect(text).toContain(label);

    // A permission GM does NOT have must not be falsely claimed as granted.
    const deniedLabels = PERMISSION_GROUPS.flatMap(g => g.items).filter(it => !hasPermission('gm', it.key)).map(it => it.label);
    const deniedButUnique = deniedLabels.filter(l => !grantedLabels.includes(l));
    for (const label of deniedButUnique.slice(0, 5)) expect(text).not.toContain(label);
  });

  it('a GM\'s own disabledPanels (role.disabledPanels, e.g. Pricing Engine) never appear as something they can do', async () => {
    ({ container, root } = await mount({ userRole: 'gm', accessibleLocs: null, onClose: () => {} }));
    const pricingEngine = PANELS.find(p => p.id === 'pricing-engine');
    expect(pricingEngine, 'pricing-engine panel not found in registry').toBeTruthy();
    expect(container.textContent).not.toContain(pricingEngine.label);
  });

  it('an admin sees "All N stores" and the altitude blurb for district scope', async () => {
    ({ container, root } = await mount({ userRole: 'admin', accessibleLocs: null, onClose: () => {} }));
    expect(container.textContent).toMatch(/All \d+ stores/);
    expect(container.textContent).toContain('district-wide visibility');
  });

  // Panel Readiness triage (2026-12-13) — "What You Can Do must reflect REAL per-user
  // overrides, not just role defaults." Both assertions below would pass unchanged if the
  // `seesPanel` wiring were reverted back to the old bare hasPermission/isPanelEnabledForRole
  // formula ONLY by accident if the reverted formula happened to agree with the override — so
  // each one picks a panel where the override and the role template actively DISAGREE, the
  // same "would this verification still pass if the change were reverted" bar CLAUDE.md's Dev
  // Rules ask for.
  it('a per-user DENY override hides a panel the role template would otherwise show (one-pager, a real nav panel every store-tier role has by default)', async () => {
    const onePager = PANEL_BY_ID['one-pager'];
    expect(onePager, 'one-pager panel not found in registry').toBeTruthy();
    expect(hasPermission('gm', onePager.perm)).toBe(true); // sanity: the role template alone grants it
    const overrides = [{ scope_type: 'user', scope_id: 'u1', panel_id: 'one-pager', mode: 'deny' }];
    const seesPanel = (p) => canSeePanel(p, { roleId: 'gm', userId: 'u1', roles: DEFAULT_ROLES, overrides });
    ({ container, root } = await mount({ userRole: 'gm', orgRoles: DEFAULT_ROLES, accessibleLocs: ['3708'], seesPanel, onClose: () => {} }));
    expect(container.textContent).not.toContain(onePager.label);
  });

  it('a per-user ALLOW override surfaces a panel the role template alone would hide (pricing-engine, gm.disabledPanels)', async () => {
    const pricingEngine = PANEL_BY_ID['pricing-engine'];
    expect(pricingEngine, 'pricing-engine panel not found in registry').toBeTruthy();
    const overrides = [{ scope_type: 'user', scope_id: 'u1', panel_id: 'pricing-engine', mode: 'allow' }];
    const seesPanel = (p) => canSeePanel(p, { roleId: 'gm', userId: 'u1', roles: DEFAULT_ROLES, overrides });
    ({ container, root } = await mount({ userRole: 'gm', orgRoles: DEFAULT_ROLES, accessibleLocs: ['3708'], seesPanel, onClose: () => {} }));
    expect(container.textContent).toContain(pricingEngine.label);
  });

  it('back button calls onClose', async () => {
    let closed = false;
    ({ container, root } = await mount({ userRole: 'gm', accessibleLocs: null, onClose: () => { closed = true; } }));
    const backBtn = [...container.querySelectorAll('button')].find(b => b.getAttribute('aria-label') === 'Back');
    expect(backBtn, 'back button not found').toBeTruthy();
    act(() => { backBtn.click(); });
    expect(closed).toBe(true);
  });
});

// ── On hold (owner 2026-12-15: a pause, not a kill) ────────────────────────────────────────────────
describe('RoleExplainerPanel — panels on hold', () => {
  let container, root;
  afterEach(() => { act(() => { root?.unmount(); }); container?.remove(); });
  const roles = DEFAULT_ROLES.map(r => r.id === 'area_supervisor' ? { ...r, enabledBundles: ['B23', 'B16'] } : r);

  it('a role that WOULD have a held panel is told it is on hold and what turns it back on', async () => {
    ({ container, root } = await mount({ userRole: 'area_supervisor', orgRoles: roles, accessibleLocs: null, heldIds: ['priority-brief', 'perf-reviews'], onClose: () => {} }));
    const t = container.querySelector('[data-testid="on-hold"]').textContent;
    expect(t).toContain('On Hold For Now');
    expect(t).toContain('Priority Actions');
    expect(t).toContain('Turns back on when card 7 passes');
    expect(t).toContain('not removed');
    expect(t).not.toContain('Performance Reviews'); // AS's bundles never held it: nothing to pause
    expect(t).not.toMatch(/kill|disabled/i);
  });
  it('nothing on hold for this role -> no section', async () => {
    ({ container, root } = await mount({ userRole: 'area_supervisor', orgRoles: roles, accessibleLocs: null, heldIds: [], onClose: () => {} }));
    expect(container.querySelector('[data-testid="on-hold"]')).toBeNull();
    ({ container, root } = await mount({ userRole: 'manager', orgRoles: DEFAULT_ROLES, accessibleLocs: null, heldIds: ['not-a-panel'], onClose: () => {} }));
  });
  it('admin/owner are told they still see held panels', async () => {
    ({ container, root } = await mount({ userRole: 'admin', accessibleLocs: null, heldIds: ['morning-brief'], onClose: () => {} }));
    const t = container.querySelector('[data-testid="on-hold"]').textContent;
    expect(t).toContain('Admin and owner still see held panels');
    expect(t).toContain('Daily Brief');
  });
});
