// @vitest-environment happy-dom
// @ts-nocheck
// [sweep:panel-contract] (multi-select sweep, 2026-12-07) -- dt-speedofservice.js IS a genuine
// multi:true candidate found while working through the ~45 un-evaluated `h(LocationSelector,`
// call sites panel-contract.md's "Not wired today" backlog never reached: `orgFilter` keeps its
// own 'all'|'fl'|'ok'|'__patch__X'|loc string shape (same as labor-analysis.js/skills-matrix.js/
// graded-visits.js), so this adds the identical parallel `multiLocs` state ahead of it. This
// panel's own Store Ranking table + `trendMode:'store'` (one trend line per store) ALREADY
// compare an arbitrary set of stores against each other -- picking a custom cross-patch
// combination to rank/compare is this panel's own feature, not a bolt-on.
//
// Renders the REAL DTSpeedOfServicePanel (mocking loadDtHistory + chart.js/auto the same way
// dispatch-110-sos-panel.test.js already does, since happy-dom has no canvas 2D context), picks
// 2 of 3 real stores in the dropdown multi-select, and confirms the Store Ranking table narrows
// to exactly those two.
import { describe, it, expect, afterEach, vi } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const PARK_SEC = 10;
const rows = [];
function addRow(loc, dt, hourSlot, avgSec, cnt) {
  rows.push({
    loc, dt, hour_slot: hourSlot,
    dt_untilserve: (avgSec + PARK_SEC) * 1000 * cnt, dt_untilstore: PARK_SEC * 1000 * cnt, dt_heldtime: 0,
    dt_trans_cnt: cnt,
    fc_untilserve: 0, fc_trans_cnt: 0, mfy1_untilserve: 0, mfy1_trans_cnt: 0,
    mfy2_untilserve: 0, mfy2_trans_cnt: 0, bev_untilserve: 0, bev_trans_cnt: 0,
  });
}
for (const [loc, avg] of [['3708', 150], ['5183', 250], ['6178', 200]]) {
  addRow(loc, '2026-08-03', '08:00', avg, 20);
  addRow(loc, '2026-08-04', '12:00', avg, 20);
}

vi.mock('../lib/supabase.js', () => ({ loadDtHistory: vi.fn(() => Promise.resolve(rows)) }));
vi.mock('chart.js/auto', () => ({ Chart: class { constructor() {} destroy() {} } }));

const { DTSpeedOfServicePanel } = await import('../views/dt-speedofservice.js');

async function flush(container, maxTicks = 15) {
  let last;
  for (let i = 0; i < maxTicks; i++) {
    await act(async () => { await new Promise(r => setTimeout(r, 5)); });
    if (container.textContent === last) return;
    last = container.textContent;
  }
}

describe('DTSpeedOfServicePanel -- multi:true (multi-select sweep, 2026-12-07)', () => {
  let container, root;
  afterEach(() => { act(() => { root.unmount(); }); container.remove(); });

  it('picking 2 of 3 real stores in the dropdown multi-select narrows the Store Ranking table to exactly those two', async () => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => {
      root.render(React.createElement(DTSpeedOfServicePanel, { stores: [{ loc: '3708' }, { loc: '5183' }, { loc: '6178' }], onClose: () => {} }));
    });
    await flush(container);

    expect(container.textContent).toContain('Ardmore-Broadway');
    expect(container.textContent).toContain('Chickasha-So 4th');
    expect(container.textContent).toContain('Chipley-St Rd 77');

    const select = container.querySelector('select[multiple]');
    expect(select, 'dropdown multi-select not found').toBeTruthy();
    const opt3708 = [...select.options].find(o => o.value === '3708');
    const opt5183 = [...select.options].find(o => o.value === '5183');
    expect(opt3708 && opt5183, 'expected store options not found in the multi-select').toBeTruthy();
    opt3708.selected = true;
    opt5183.selected = true;
    await act(async () => { select.dispatchEvent(new Event('change', { bubbles: true })); });
    await flush(container);

    // The multi-select's own <option> list legitimately still lists every store as a pickable
    // candidate even once narrowed, so strip the <select> subtrees before the "not rendered"
    // check (same caveat dispatch-sweep-panel-contract-visit-readiness-multi-2026-12-01.test.js's
    // own multi-select test documents).
    const clone = container.cloneNode(true);
    clone.querySelectorAll('select').forEach(s => s.remove());
    expect(clone.textContent).toContain('Ardmore-Broadway');
    expect(clone.textContent).toContain('Chickasha-So 4th');
    expect(clone.textContent).not.toContain('Chipley-St Rd 77');
  });
});
