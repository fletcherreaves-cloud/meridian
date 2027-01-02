// @vitest-environment happy-dom
// @ts-nocheck
// [sweep:panel-contract] (multi-select sweep, 2026-12-07) -- skills-matrix.js IS a genuine
// multi:true candidate found while working through the ~45 un-evaluated `h(LocationSelector,`
// call sites panel-contract.md's "Not wired today" backlog never reached: `store` keeps its own
// 'all'|'fl'|'ok'|'__patch__X'|loc string shape (same as labor-analysis.js/graded-visits.js), so
// this adds the identical parallel `multiLocs` state ahead of that string, plus its own "📝
// Per-store" worksheet button already explicitly supports printing MULTIPLE stores at once
// ("One worksheet per store for the selected scope, page-broken between stores (for handouts)")
// -- a cross-store comparison/handout tool, not a single-store drill-down, so an arbitrary custom
// combination is a real, valuable selection here.
//
// Renders the REAL SkillsMatrixPanel, picks 2 of 3 real stores in the dropdown multi-select, and
// confirms the employee roster narrows to exactly those two.
import { openLocationPicker } from './helpers/open-location-picker.js';
import { describe, it, expect, afterEach, vi } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';

const loadEmployeeSkillsMock = vi.fn();
vi.mock('../lib/supabase.js', () => ({
  // Task: location-selector rollout (2026-12-14) -- PanelControls.js's shared
  // useCustomLocationGroups() hook now reaches through here from any mounted panel
  // that uses LocationSelector's checklist variant.
  loadCustomLocationGroups: async () => [],
  loadEmployeeSkills: (...args) => loadEmployeeSkillsMock(...args),
}));

import { SkillsMatrixPanel } from '../views/skills-matrix.js';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

async function flush(container, maxTicks = 15) {
  let last;
  for (let i = 0; i < maxTicks; i++) {
    await act(async () => { await new Promise(r => setTimeout(r, 0)); });
    if (container.textContent === last) return;
    last = container.textContent;
  }
}

describe('SkillsMatrixPanel -- multi:true (multi-select sweep, 2026-12-07)', () => {
  let container, root;
  afterEach(() => { act(() => { root.unmount(); }); container.remove(); });

  it('picking 2 of 3 real stores in the dropdown multi-select narrows the roster to exactly those two', async () => {
    loadEmployeeSkillsMock.mockResolvedValue([
      { loc: '3708', employee: 'Alex Ardmore', role: 'Crew', skills: { 'DRIVE THRU': 4 }, homeStore: '3708' },
      { loc: '5183', employee: 'Kara Chickasha', role: 'Crew', skills: { 'DRIVE THRU': 3 }, homeStore: '5183' },
      { loc: '6178', employee: 'Chip Chipley', role: 'Crew', skills: { 'DRIVE THRU': 5 }, homeStore: '6178' },
    ]);

    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => { root.render(React.createElement(SkillsMatrixPanel, { ds: {}, onClose: () => {} })); });
    await flush(container);

    expect(container.textContent).toContain('Alex Ardmore');
    expect(container.textContent).toContain('Kara Chickasha');
    expect(container.textContent).toContain('Chip Chipley');

    // 2026-12-14 (location-selector rollout) -- converted from variant:'dropdown' (native
    // <select multiple>) to variant:'checklist' (circle rows); pick via the store rows instead.
    const storeRows = [...(await openLocationPicker(container)).querySelectorAll('[role="checkbox"][data-kind="store"]')];
    const row3708 = storeRows.find(r => r.textContent.includes('3708'));
    const row5183 = storeRows.find(r => r.textContent.includes('5183'));
    expect(row3708 && row5183, 'expected store circle rows not found').toBeTruthy();
    await act(async () => { row3708.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    await act(async () => { row5183.dispatchEvent(new MouseEvent('click', { bubbles: true })); });

    expect(container.textContent).toContain('Alex Ardmore');
    expect(container.textContent).toContain('Kara Chickasha');
    expect(container.textContent).not.toContain('Chip Chipley');
  });
});
