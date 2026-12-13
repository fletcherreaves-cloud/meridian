// @vitest-environment happy-dom
// @ts-nocheck
// Panel Readiness triage (2026-12-13) — owner review: "Forms Library: gate forms by role."
// FormsLibraryPanel took no role prop at all before this dispatch and rendered every cascade
// level (Owner→DO district scorecard, DO→Supervisor patch scorecard, Supervisor→GM store
// scorecard) to every signed-in role. one-pager.js's own resolveDiscussionNames confirms the
// review direction each level implies (o_d: Owner reviews a DO; d_s: a DO reviews an Area
// Supervisor; s_g: a Supervisor reviews a GM) — this file's visibleCascadeLevels() shows each
// level only to the tier that fills it out plus every tier above it ("revealing upstream is
// useful and warranted" — the owner's own repeated principle).
import { describe, it, expect, afterEach } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import { FormsLibraryPanel, visibleCascadeLevels } from '../views/forms-library.js';
import { CASCADE_LEVELS } from '../views/one-pager.js';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

async function mount(props) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => { root.render(React.createElement(FormsLibraryPanel, props)); });
  return { container, root };
}

describe('visibleCascadeLevels (pure)', () => {
  it('a store-tier role (gm/sm_am_dm/manager) sees only s_g — never d_s or o_d', () => {
    for (const roleId of ['gm', 'sm_am_dm', 'manager']) {
      const ids = visibleCascadeLevels(roleId).map(l => l.id);
      expect(ids).toEqual(['s_g']);
    }
  });
  it('a patch-tier role (area_supervisor) sees s_g and d_s, but not o_d', () => {
    const ids = visibleCascadeLevels('area_supervisor').map(l => l.id);
    expect(ids.sort()).toEqual(['d_s', 's_g']);
    expect(ids).not.toContain('o_d');
  });
  it('a district-tier role (om/do) sees every level', () => {
    for (const roleId of ['om', 'do']) {
      const ids = visibleCascadeLevels(roleId).map(l => l.id).sort();
      expect(ids).toEqual(['d_s', 'o_d', 's_g']);
    }
  });
  it('an executive-tier role (vp) sees every level', () => {
    expect(visibleCascadeLevels('vp').map(l => l.id).sort()).toEqual(['d_s', 'o_d', 's_g']);
  });
  it('admin/owner (no tier — level-1 bypass) see every level', () => {
    for (const roleId of ['admin', 'owner']) {
      expect(visibleCascadeLevels(roleId).length).toBe(CASCADE_LEVELS.length);
    }
  });
  it('an unrecognized role id fails OPEN here (no tier to compare against) — same direction as the rest of this file, never fails closed into crashing', () => {
    expect(visibleCascadeLevels('made-up-role').length).toBe(CASCADE_LEVELS.length);
  });
  it('with no userRole at all (undefined), shows everything — matches the pre-dispatch behavior for a caller that never passes the prop', () => {
    expect(visibleCascadeLevels(undefined).length).toBe(CASCADE_LEVELS.length);
  });
});

describe('FormsLibraryPanel — real render, would fail if the wiring were reverted', () => {
  let container, root;
  afterEach(() => { act(() => { root?.unmount(); }); container?.remove(); });

  it('a GM never sees the Owner → DO cascade-level tag in the real rendered DOM', async () => {
    ({ container, root } = await mount({ userRole: 'gm', onClose: () => {} }));
    const oD = CASCADE_LEVELS.find(l => l.id === 'o_d');
    expect(container.textContent).not.toContain(oD.label);
    const sG = CASCADE_LEVELS.find(l => l.id === 's_g');
    expect(container.textContent).toContain(sG.label);
  });

  it('an admin sees every cascade level label in the real rendered DOM', async () => {
    ({ container, root } = await mount({ userRole: 'admin', onClose: () => {} }));
    for (const lvl of CASCADE_LEVELS) expect(container.textContent).toContain(lvl.label);
  });
});
