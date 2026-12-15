// @vitest-environment happy-dom
// @ts-nocheck
// Review of #2462, items 1 and 2 (2026-12-15): Time Punches (inside Crew Schedule) and Skills (inside the Scheduling
// hub) are TABS of a held panel, not routes -- so the tab bars themselves are the gate, and the on-hold banner has
// to follow the tab actually shown. Everything here renders the REAL tab hosts (CrewSchedulePanel, App.js's
// SchedulingHubPanel) and clicks real buttons; reverting the tab-bar filter, the pill, or the HoldTabScope fails.
import { describe, it, expect, afterEach, vi } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
vi.mock('../lib/supabase.js', async (importOriginal) => ({
  ...(await importOriginal()),
  loadLifeLenzShiftAssignments: async () => [], loadPunchTimes: async () => [], logAppAccess: async () => ({ error: null }),
}));
const { CrewSchedulePanel } = await import('../views/crew-schedule-panel.js');
const { SchedulingHubPanel } = await import('../app/App.js');
const { PanelHoldContext, holdContextForApp } = await import('../components/PanelHold.js');
const { DEFAULT_ROLES, buildBundleMigration } = await import('../engine/permissions.js');
const { KILL_SWITCH_IDS } = await import('../engine/panel-bundles.js');

const h = React.createElement;
const roles = buildBundleMigration(DEFAULT_ROLES);
const ctxFor = (roleId, heldIds = KILL_SWITCH_IDS, routePanel) => holdContextForApp({ globalDisabledPanels: heldIds, effectiveRole: roleId, orgRoles: roles, routePanel });

let root, container;
afterEach(() => { try { act(() => root.unmount()); } catch {} container?.remove(); });
async function mount(ctx, node) {
  container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container);
  await act(async () => { root.render(h(PanelHoldContext.Provider, { value: ctx }, node)); });
  return container;
}
const click = async (el) => { await act(async () => { el.dispatchEvent(new MouseEvent('click', { bubbles: true })); }); };
const btnWith = (c, text) => [...c.querySelectorAll('button')].find(b => b.textContent.includes(text));
const banner = (c) => c.querySelector('[data-testid="panel-hold-banner"]');
const crew = (initialTab) => h(CrewSchedulePanel, { stores: [], initialTab, onClose() {} });
const hub = (initialTab) => h(SchedulingHubPanel, { ds: { schedRows: [], jobHours: [] }, stores: [{ loc: '6838' }], settings: {}, perm: () => true, initialTab, onClose() {} });

describe('Crew Schedule: the Punches tab (Time Punches) under a hold', () => {
  it('admin opens Crew Schedule normally -> no banner; clicking Punches -> banner for time-punches; clicking Schedule -> gone', async () => {
    const c = await mount(ctxFor('admin', undefined, 'crew-schedule'), crew());
    expect(banner(c)).toBeNull();
    expect(btnWith(c, 'Punches').querySelector('[data-testid="nav-hold-pill"]')).toBeTruthy();        // pill on the held tab
    expect(btnWith(c, 'Schedule').querySelector('[data-testid="nav-hold-pill"]')).toBeNull();
    await click(btnWith(c, 'Punches'));
    expect(banner(c)).toBeTruthy();
    expect(banner(c).getAttribute('data-hold-panel')).toBe('time-punches');
    expect(banner(c).textContent).toContain('only Admin and above can see this panel');
    await click(btnWith(c, 'Schedule'));
    expect(banner(c)).toBeNull();
  });
  it('admin arrives by the time-punches deep link (initialTab punches) -> banner at once; clicking Schedule removes it', async () => {
    const c = await mount(ctxFor('admin', undefined, 'crew-schedule'), crew('punches'));
    expect(banner(c)?.getAttribute('data-hold-panel')).toBe('time-punches');
    await click(btnWith(c, 'Schedule'));
    expect(banner(c)).toBeNull();
    await click(btnWith(c, 'Punches'));
    expect(banner(c)?.getAttribute('data-hold-panel')).toBe('time-punches');
  });
  it('a GM never reaches it: no Punches tab at all, a deep link to it lands on Schedule, and there is no banner', async () => {
    for (const initial of [undefined, 'punches']) {
      const c = await mount(ctxFor('gm', undefined, 'crew-schedule'), crew(initial));
      expect(btnWith(c, 'Punches')).toBeUndefined();
      expect(btnWith(c, 'Schedule')).toBeTruthy();
      expect(banner(c)).toBeNull();
      act(() => root.unmount()); container.remove();
    }
  });
  it('with nothing on hold the tab is there for everyone, with no pill and no banner', async () => {
    for (const r of ['admin', 'gm']) {
      const c = await mount(ctxFor(r, [], 'crew-schedule'), crew('punches'));
      expect(btnWith(c, 'Punches')).toBeTruthy();
      expect(c.querySelector('[data-testid="nav-hold-pill"]')).toBeNull();
      expect(banner(c)).toBeNull();
      act(() => root.unmount()); container.remove();
    }
  });
});

describe('Scheduling hub: the Skills tab (Skills Matrix) under a hold', () => {
  it('admin: Skills tab carries the pill; clicking it shows the banner; clicking another tab removes it', async () => {
    const c = await mount(ctxFor('admin', undefined, 'sched-hub'), hub());
    expect(banner(c)).toBeNull();
    const skills = btnWith(c, 'Skills');
    expect(skills.querySelector('[data-testid="nav-hold-pill"]')).toBeTruthy();
    await click(skills);
    expect(banner(c)?.getAttribute('data-hold-panel')).toBe('skills-matrix');
    expect(banner(c).textContent).toContain('Turns back on when a current skills import has landed.');
    await click(btnWith(c, 'Pay Events'));
    expect(banner(c)).toBeNull();
  });
  it('a GM (perm passes for every tab) still never gets a Skills tab, and a Skills deep link falls back to the first tab', async () => {
    for (const initial of [undefined, 'skills']) {
      const c = await mount(ctxFor('gm', undefined, 'sched-hub'), hub(initial));
      expect(btnWith(c, 'Skills')).toBeUndefined();
      expect(btnWith(c, 'Pay Events')).toBeTruthy();   // the rest of the hub is untouched
      expect(banner(c)).toBeNull();
      act(() => root.unmount()); container.remove();
    }
  });
  it('nothing on hold: Skills is there for a GM and carries no pill', async () => {
    const c = await mount(ctxFor('gm', [], 'sched-hub'), hub());
    expect(btnWith(c, 'Skills')).toBeTruthy();
    expect(c.querySelector('[data-testid="nav-hold-pill"]')).toBeNull();
  });
});
