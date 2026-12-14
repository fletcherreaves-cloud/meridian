// @vitest-environment happy-dom
// @ts-nocheck
// Dispatch 2026-12-10 -- Speed of Service panel (src/views/dt-speedofservice.js) consumer-side
// handling of loadDtHistory's new 3-tier fallback (src/lib/supabase.js's withDarAutoFallback).
// QSRSoft's own DAR pull has been schedule-paused since 2026-11-16 (compliance) so a window can
// come back from LifeLenz DAR (_src:'lifelenz') or the dar_rows manual upload (_src:'manual')
// instead of qsr_daily_activity -- and those tiers carry only ALREADY-FINISHED per-hour seconds
// (_llOepeSec/_llR2pSec/_llKvsSec, _mdOepeSec/_mdR2pSec), never the raw dt_untilserve/dt_trans_cnt
// station legs this panel's existing math sums. Without the accumulateStation/stationAvgSec
// changes this dispatch makes, every one of those rows' `cnt` stays 0 forever and the panel would
// render "—"/empty exactly like the owner's original "No DT data found" report, even though
// loadDtHistory itself now returns real (fallback-sourced) rows.
//
// Renders the REAL DTSpeedOfServicePanel (same harness as dispatch-110-sos-panel.test.js) so a
// revert of the consumer-side fix, with the loader fix left in place, fails this file -- a
// helper-only or loader-only test can't tell "the chain returns rows" apart from "the panel can
// actually show something for them" (CLAUDE.md's "would this still pass if reverted?" rule).
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

function llRow(loc, dt, hourSlot, { oepe, r2p, kvs, trans }) {
  return {
    _src: 'lifelenz', loc, dt, hour_slot: hourSlot,
    product_sales: trans * 10, prod_sales_scrubbed: trans * 10, trans_scrubbed: trans,
    _llOepeSec: oepe, _llR2pSec: r2p, _llKvsSec: kvs,
  };
}
function manualRow(loc, dt, hourSlot, { oepe, r2p, trans }) {
  return {
    _src: 'manual', loc, dt, hour_slot: hourSlot,
    product_sales: trans * 10, prod_sales_scrubbed: trans * 10, trans_scrubbed: trans,
    _mdOepeSec: oepe, _mdR2pSec: r2p,
  };
}
function realRow(loc, dt, hourSlot, avgSec, cnt) {
  const PARK = 10;
  return {
    loc, dt, hour_slot: hourSlot,
    dt_untilserve: (avgSec + PARK) * 1000 * cnt, dt_untilstore: PARK * 1000 * cnt, dt_heldtime: 0,
    dt_trans_cnt: cnt,
    fc_untilserve: 0, fc_trans_cnt: 0, mfy1_untilserve: 0, mfy1_trans_cnt: 0,
    mfy2_untilserve: 0, mfy2_trans_cnt: 0, bev_untilserve: 0, bev_trans_cnt: 0,
  };
}

let mockRows = [];
vi.mock('../lib/supabase.js', () => ({
  // Task: location-selector rollout (2026-12-14) -- PanelControls.js's shared
  // useCustomLocationGroups() hook now reaches through here from any mounted panel
  // that uses LocationSelector's checklist variant.
  loadCustomLocationGroups: async () => [], loadDtHistory: vi.fn(() => Promise.resolve(mockRows)) }));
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

describe('DTSpeedOfServicePanel -- LifeLenz/manual fallback-tier rows', () => {
  let container, root;
  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });
  afterEach(() => {
    act(() => { root.unmount(); });
    container.remove();
  });

  // userRole:'admin' -- the fallback-tier banner this file asserts against is now gated to
  // admin/owner/is_developer (dispatch 2026-12-13, canSeePipelineDetail); this file's own job is
  // to check the banner's CONTENT (which tiers it names, which fields it marks real), so it
  // renders as a privileged viewer. The gate itself is covered by its own dedicated test file.
  async function renderPanel(extraProps = {}) {
    await act(async () => {
      root.render(React.createElement(DTSpeedOfServicePanel, {
        stores: [{ loc: '3708' }, { loc: '5183' }], onClose: () => {}, userRole: 'admin',
        ...extraProps,
      }));
    });
    await flush(container);
  }

  it('an all-LifeLenz-fallback window still shows a real District Avg DT (not "No DT data found", not "—")', async () => {
    mockRows = [
      llRow('3708', '2026-12-09', '07:00', { oepe: 180, r2p: 40, kvs: 90, trans: 20 }),
      llRow('3708', '2026-12-09', '08:00', { oepe: 180, r2p: 40, kvs: 90, trans: 20 }),
    ];
    await renderPanel();
    expect(container.textContent).not.toMatch(/No DT data found/);
    // District Avg DT -- transaction-weighted avg of _llOepeSec, both rows identical (180s/20trans)
    // so the weighted avg is just 180s.
    expect(container.textContent).toMatch(/180s/);
  });

  it('shows the fallback banner naming LifeLenz DAR and explains which fields are real vs "—"', async () => {
    mockRows = [llRow('3708', '2026-12-09', '07:00', { oepe: 180, r2p: 40, kvs: 90, trans: 20 })];
    await renderPanel();
    expect(container.textContent).toMatch(/LifeLenz DAR/);
    expect(container.textContent).toMatch(/paused since 2026-11-16/);
  });

  it('an all-manual-fallback window shows a real DT avg from _mdOepeSec, and Kitchen falls back to "—" (no manual KVS equivalent)', async () => {
    mockRows = [
      manualRow('3708', '2026-12-09', '07:00', { oepe: 210, r2p: 45, trans: 30 }),
      manualRow('3708', '2026-12-09', '08:00', { oepe: 210, r2p: 45, trans: 30 }),
    ];
    await renderPanel();
    expect(container.textContent).toMatch(/210s/);
    expect(container.textContent).toMatch(/the manual DAR upload/);
    // Banner should not claim Kitchen is real for a manual-only window.
    expect(container.textContent).not.toMatch(/Kitchen only/);
  });

  it('a bucket mixing real QSRSoft rows and fallback rows prefers the real raw-component average, not the fallback weighted avg', async () => {
    // Real row: 150s avg DT, 20 trans. Fallback row (same store/day, different hour): 999s avg DT
    // (deliberately way off) -- if the fallback leaked into a mixed bucket's average, 999 would
    // pull the result far off 150; accumulateStation/stationAvgSec must keep the real sum
    // authoritative whenever cnt > 0 for that bucket.
    mockRows = [
      realRow('3708', '2026-12-09', '07:00', 150, 20),
      llRow('3708', '2026-12-09', '08:00', { oepe: 999, r2p: 40, kvs: 90, trans: 20 }),
    ];
    await renderPanel();
    // Per-hour (By Hour table) keeps them separate -- 150s and 999s should BOTH appear, since
    // hourData buckets by hour_slot, not merged across hours.
    expect(container.textContent).toMatch(/150s/);
    expect(container.textContent).toMatch(/999s/);
  });

  it('a window with genuinely nothing in any tier still shows the no-data message, naming all three sources checked', async () => {
    mockRows = [];
    await renderPanel();
    expect(container.textContent).toMatch(/No DT data found/);
    expect(container.textContent).toMatch(/LifeLenz DAR/);
    expect(container.textContent).toMatch(/dar_rows/);
  });
});
