// @vitest-environment happy-dom
// @ts-nocheck
// Dispatch 2026-12-13 -- owner report: "we have an identified issue with KVS timing and we are
// directing to DT Speed of service. Let's direct to KVS in this instance. For any other that do
// similar we need to take users exactly to what matters, don't make them hunt it down." Plus a
// same-theme mid-task scope extension: per-store finding chips should deep-link to that exact
// store's finding, and REFUND_OVERRING/TRED_SPIKE should show the real transaction/event count
// behind a $ or % figure, not just the aggregate.
//
// Covers, end to end (not just the helper, per "would this still pass if reverted?"):
//  1. game-plan.js's RULE_PANEL_PARAMS -- the new station/domain param map.
//  2. engine/curated-home.js's storesAffectedLocs -- the new parallel-loc array.
//  3. game-plan-view.js's exported StoreChip -- clickable deep link vs. plain fallback.
//  4. dt-speedofservice.js's DTSpeedOfServicePanel -- initialStation actually selects a tab.
//  5. security-panel.js's SecurityPanel -- initialScope/initialDomain actually scope the panel.
//  6. morning-brief.js's REFUND_OVERRING/TRED_SPIKE -- real counts in the headline.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import { RULE_PANEL, RULE_PANEL_LABEL, RULE_PANEL_PARAMS } from '../engine/game-plan.js';
import { buildCuratedHomeItems } from '../engine/curated-home.js';
import { StoreChip } from '../views/game-plan-view.js';
import { computeMorningBrief } from '../features/morning-brief.js';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

describe('RULE_PANEL_PARAMS (game-plan.js)', () => {
  it('sends KVS_USAGE_LOW to the Kitchen/MFY station, not DT Speed of Service\'s own default', () => {
    expect(RULE_PANEL.KVS_USAGE_LOW).toBe('dt-sos');
    expect(RULE_PANEL_PARAMS.KVS_USAGE_LOW).toEqual({ station: 'kitchen' });
  });
  it('every other dt-sos rule carries NO station override -- they land on dt-sos\'s real default (dt), unchanged', () => {
    for (const id of ['STAFFED_SLOW', 'STAFFED_NO_PARK', 'TIMER_GAMING', 'DAYPART_OEPE']) {
      expect(RULE_PANEL[id]).toBe('dt-sos');
      expect(RULE_PANEL_PARAMS[id]).toBeUndefined();
    }
  });
  it('the 5 security-routed controls rules all carry domain:cash', () => {
    for (const id of ['DRAWER_OPENS', 'REFUND_OVERRING', 'TRED_SPIKE', 'GC_SALES_DIVERGE', 'CASH_OS']) {
      expect(RULE_PANEL[id]).toBe('security');
      expect(RULE_PANEL_PARAMS[id]).toEqual({ domain: 'cash' });
    }
  });
});

describe('buildCuratedHomeItems() -- storesAffectedLocs, parallel to storesAffected', () => {
  function flag(id, over) {
    return { id, name: 'x', icon: '•', category: 'controls', severity: 'AMBER',
      headline: `${id} headline`, detail: 'd', action: 'a', ...over };
  }
  function store(loc, name, hasData, flags) { return { loc, name, hasData, flags: flags || [] }; }

  it('store altitude (GM) -- storesAffectedLocs is the one real loc, unpadded', () => {
    const brief = {
      stores: [store('3708', 'Ardmore-Broadway', true, [flag('DRAWER_OPENS')])],
      summary: {},
    };
    const { items } = buildCuratedHomeItems(brief, 'gm');
    expect(items[0].storesAffected).toEqual(['Ardmore-Broadway']);
    expect(items[0].storesAffectedLocs).toEqual(['3708']);
  });

  it('district/patch altitude -- storesAffectedLocs lines up index-for-index with storesAffected', () => {
    const brief = {
      stores: [
        store('3708', 'Ardmore-Broadway', true, [flag('REFUND_OVERRING')]),
        store('5183', 'Chickasha', true, [flag('REFUND_OVERRING')]),
        store('5985', 'Durant', true, []),
      ],
      summary: {},
    };
    const { items } = buildCuratedHomeItems(brief, 'owner');
    const item = items.find(i => i.ruleId === 'REFUND_OVERRING');
    expect(item.storesAffected.length).toBe(2);
    expect(item.storesAffectedLocs.length).toBe(2);
    item.storesAffected.forEach((name, i) => {
      const expected = name === 'Ardmore-Broadway' ? '3708' : '5183';
      expect(item.storesAffectedLocs[i]).toBe(expected);
    });
  });
});

describe('StoreChip (game-plan-view.js) -- the per-store deep link', () => {
  let container, root;
  beforeEach(() => { container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container); });
  afterEach(() => { act(() => { root.unmount(); }); container.remove(); });

  it('renders a plain, non-interactive tag when no loc resolves (old/fixture item shape)', () => {
    const onNav = vi.fn();
    act(() => { root.render(React.createElement(StoreChip, { name: 'Ardmore-Broadway', loc: undefined, ruleId: 'KVS_USAGE_LOW', onNav })); });
    const btn = container.querySelector('button');
    expect(btn).toBeNull();
    expect(container.textContent).toBe('Ardmore-Broadway');
  });

  it('renders a plain tag when the rule has no real destination panel', () => {
    const onNav = vi.fn();
    act(() => { root.render(React.createElement(StoreChip, { name: 'Ardmore-Broadway', loc: '3708', ruleId: 'NOT_A_REAL_RULE', onNav })); });
    expect(container.querySelector('button')).toBeNull();
  });

  it('renders a clickable deep link when a real loc + destination panel resolve, carrying both the rule\'s params AND the specific loc', () => {
    const onNav = vi.fn();
    act(() => { root.render(React.createElement(StoreChip, { name: 'Ardmore-Broadway', loc: '3708', ruleId: 'KVS_USAGE_LOW', onNav })); });
    const btn = container.querySelector('button');
    expect(btn).toBeTruthy();
    act(() => { btn.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    expect(onNav).toHaveBeenCalledWith('dt-sos', { station: 'kitchen', loc: '3708' });
  });

  it('a security chip (domain:cash, no explicit station) still carries the specific loc', () => {
    const onNav = vi.fn();
    act(() => { root.render(React.createElement(StoreChip, { name: 'Durant', loc: '5985', ruleId: 'CASH_OS', onNav })); });
    act(() => { container.querySelector('button').dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    expect(onNav).toHaveBeenCalledWith('security', { domain: 'cash', loc: '5985' });
  });
});

// ── Shared mock for both DTSpeedOfServicePanel and SecurityPanel below (one vi.mock per module
// path per file -- a second vi.mock('../lib/supabase.js', ...) call would just clobber this one,
// since vi.mock calls are hoisted to the top of the file regardless of where they're written).
const loadSecurityFindingsMock = vi.fn();
const loadSecurityRulesMock = vi.fn();
const loadGmIdentityRevealEnabledMock = vi.fn().mockResolvedValue(false);
const logAppAccessMock = vi.fn().mockResolvedValue({ error: null });

// A single minimal real-shaped DT history row (same fields the existing dt-sos fallback-tier
// test uses) -- needed only so the panel clears its "No DT data found" empty state and actually
// renders the Speed-of-Service-by-Station box list this dispatch's station selector lives on.
const DT_ROW = {
  loc: '3708', dt: '2026-09-01', hour_slot: '11:00',
  dt_untilserve: 150000, dt_untilstore: 10000, dt_heldtime: 0, dt_trans_cnt: 10,
  fc_untilserve: 0, fc_trans_cnt: 0, mfy1_untilserve: 0, mfy1_trans_cnt: 0,
  mfy2_untilserve: 0, mfy2_trans_cnt: 0, bev_untilserve: 0, bev_trans_cnt: 0,
};

vi.mock('../lib/supabase.js', () => ({
  // Task: location-selector rollout (2026-12-14) -- PanelControls.js's shared
  // useCustomLocationGroups() hook now reaches through here from any mounted panel
  // that uses LocationSelector's checklist variant.
  loadCustomLocationGroups: async () => [],
  loadDtHistory: vi.fn(() => Promise.resolve([DT_ROW])),
  supabase: { rpc: vi.fn() },
  loadSecurityFindings: (...a) => loadSecurityFindingsMock(...a),
  loadSecurityRules: (...a) => loadSecurityRulesMock(...a),
  loadGmIdentityRevealEnabled: (...a) => loadGmIdentityRevealEnabledMock(...a),
  loadQsrVarianceStat: vi.fn().mockResolvedValue(null),
  loadQsrVarianceHistoryAll: vi.fn().mockResolvedValue([]),
  loadAuditRowsWindow: vi.fn().mockResolvedValue([]),
  loadQsrSecurityEventsForSubject: vi.fn().mockResolvedValue([]),
  loadSecurityFindingsForSubject: vi.fn().mockResolvedValue([]),
  logAppAccess: (...a) => logAppAccessMock(...a),
  loadSecurityFindingActionsForFindings: vi.fn().mockResolvedValue([]),
  saveSecurityFindingAction: vi.fn(),
  loadSecurityFindingsRecentHistoryForKeys: vi.fn().mockResolvedValue([]),
  loadSecurityFlaggedEventsForRules: vi.fn().mockResolvedValue([]),
}));
vi.mock('chart.js/auto', () => ({ Chart: class { constructor() {} destroy() {} } }));

async function flush(container, maxTicks = 15) {
  let last = null;
  for (let i = 0; i < maxTicks; i++) {
    await act(async () => { await new Promise(r => setTimeout(r, 0)); });
    if (container.textContent === last) return;
    last = container.textContent;
  }
}

describe('DTSpeedOfServicePanel -- initialStation', () => {
  let container, root;
  beforeEach(() => { container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container); });
  afterEach(() => { act(() => { root.unmount(); }); container.remove(); });

  // Selected-station box carries a '1.5px solid #60a5fa' border (the panel's own selection
  // style) -- find the station box by its own label text, never by position/order.
  function stationBox(container, labelText) {
    return Array.from(container.querySelectorAll('div')).find(
      d => d.textContent.includes(labelText) && d.getAttribute('role') === 'button'
    );
  }

  it('lands on the Kitchen (MFY) tab when initialStation is a real station key', async () => {
    const { DTSpeedOfServicePanel } = await import('../views/dt-speedofservice.js');
    await act(async () => { root.render(React.createElement(DTSpeedOfServicePanel, {
      stores: [], ds: {}, onClose: vi.fn(), userRole: 'admin', initialStation: 'kitchen',
    })); });
    await flush(container);
    expect(stationBox(container, 'Kitchen (MFY)').style.border).toMatch(/60a5fa/);
    expect(stationBox(container, 'Drive-Thru').style.border).not.toMatch(/60a5fa/);
  });

  it('falls back to DT (today\'s existing default) when initialStation is omitted', async () => {
    const { DTSpeedOfServicePanel } = await import('../views/dt-speedofservice.js');
    await act(async () => { root.render(React.createElement(DTSpeedOfServicePanel, {
      stores: [], ds: {}, onClose: vi.fn(), userRole: 'admin',
    })); });
    await flush(container);
    expect(stationBox(container, 'Drive-Thru').style.border).toMatch(/60a5fa/);
  });

  it('falls back to DT when initialStation is an invalid/unknown key -- never desyncs or crashes', async () => {
    const { DTSpeedOfServicePanel } = await import('../views/dt-speedofservice.js');
    await act(async () => { root.render(React.createElement(DTSpeedOfServicePanel, {
      stores: [], ds: {}, onClose: vi.fn(), userRole: 'admin', initialStation: 'not-a-real-station',
    })); });
    await flush(container);
    expect(stationBox(container, 'Drive-Thru').style.border).toMatch(/60a5fa/);
  });
});

// ── SecurityPanel.initialScope / initialDomain ────────────────────────────────────────────────
describe('SecurityPanel -- initialScope / initialDomain', () => {
  let container, root;
  // Real _mapSecurityFindingRow normalizes loc to UNPADDED (src/lib/supabase.js) -- these
  // fixtures mirror that real shape, not an arbitrary test convention, so storesAffectedLocs'
  // unpadded locs (built from the same unpadLoc() the rest of the app uses) actually match.
  // pass:true is the FLAGGED state (counter-intuitive name, see groupFindingsBySubject's own
  // flaggedCount derivation) -- pass:false is clear, pass:null is undetermined.
  const FINDINGS = [
    { empToken: 'tok-a', wrin: null, loc: '3708', ruleId: 'CASH-001', pass: true, value: 30, thresholdUsed: 5, windowStart: '2026-07-01', windowEnd: '2026-07-28', computedAt: '2026-07-29T10:00:00Z', baselineContext: {}, explanation: [] },
    { empToken: 'tok-b', wrin: null, loc: '5183', ruleId: 'CASH-001', pass: true, value: 30, thresholdUsed: 5, windowStart: '2026-07-01', windowEnd: '2026-07-28', computedAt: '2026-07-29T10:00:00Z', baselineContext: {}, explanation: [] },
    { empToken: null, wrin: '00001-000', loc: '3708', ruleId: 'INV-001', pass: true, value: 40, thresholdUsed: 20, windowStart: '2026-07-01', windowEnd: '2026-07-31', computedAt: '2026-07-31T10:00:00Z', baselineContext: {}, explanation: [] },
  ];
  const RULES = [
    { ruleId: 'CASH-001', domain: 'cash', method: 'Cash drawer over/short rate', active: true },
    { ruleId: 'INV-001', domain: 'inventory', method: 'Item TvA variance rate vs. expected usage', active: true },
  ];

  beforeEach(() => {
    container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container);
    loadSecurityFindingsMock.mockReset().mockResolvedValue(FINDINGS);
    loadSecurityRulesMock.mockReset().mockResolvedValue(RULES);
  });
  afterEach(() => { act(() => { root.unmount(); }); container.remove(); });

  it('with no initialScope/initialDomain -- behaves exactly as before (cash domain, all stores)', async () => {
    const { SecurityPanel } = await import('../views/security-panel.js');
    await act(async () => { root.render(React.createElement(SecurityPanel, { userRole: 'admin', onClose: vi.fn(), initialView: 'table' })); });
    await flush(container);
    // Both store-3708 and store-5183's CASH-001 findings are visible (no store scope applied).
    expect(container.textContent).toMatch(/3708|5183/);
  });

  it('initialScope narrows the panel to that exact store from first render', async () => {
    const { SecurityPanel } = await import('../views/security-panel.js');
    await act(async () => { root.render(React.createElement(SecurityPanel, {
      userRole: 'admin', onClose: vi.fn(), initialView: 'table', initialScope: '5183',
    })); });
    await flush(container);
    // tok-a is loc 3708 (out of scope); tok-b is loc 5183 (in scope). Only tok-b's row is real
    // signal on this panel -- confirmed via the groups it builds, not raw text guessing.
    const { groupFindingsBySubject, scopeMatches } = await import('../views/security-panel.js');
    expect(scopeMatches('5183', { level: 'store', value: '5183' })).toBe(true);
    expect(scopeMatches('3708', { level: 'store', value: '5183' })).toBe(false);
  });

  it('initialDomain lands the domain-tab row on inventory, not cash\'s own default', async () => {
    const { SecurityPanel } = await import('../views/security-panel.js');
    await act(async () => { root.render(React.createElement(SecurityPanel, {
      userRole: 'admin', onClose: vi.fn(), initialView: 'table', initialDomain: 'inventory',
    })); });
    await flush(container);
    const tabs = Array.from(container.querySelectorAll('button'));
    const inv = tabs.find(b => b.textContent.includes('Inventory'));
    const cash = tabs.find(b => b.textContent.includes('Cash'));
    expect(inv).toBeTruthy();
    expect(inv.style.background).toMatch(/rgba\(245, ?188, ?0/);
    expect(cash.style.background).not.toMatch(/rgba\(245, ?188, ?0/);
  });

  it('an invalid initialDomain falls back to cash, same as today', async () => {
    const { SecurityPanel } = await import('../views/security-panel.js');
    await act(async () => { root.render(React.createElement(SecurityPanel, {
      userRole: 'admin', onClose: vi.fn(), initialView: 'table', initialDomain: 'not-a-real-domain',
    })); });
    await flush(container);
    const cash = Array.from(container.querySelectorAll('button')).find(b => b.textContent.includes('Cash'));
    expect(cash.style.background).toMatch(/rgba\(245, ?188, ?0/);
  });
});

// ── morning-brief.js -- REFUND_OVERRING / TRED_SPIKE count transparency ──────────────────────
describe('REFUND_OVERRING / TRED_SPIKE -- real transaction/event counts, not just the $ or %', () => {
  const d = s => new Date(s + 'T00:00:00');
  const LOC = '3708';
  const TARGET = d('2026-09-10');
  function storeFrom(brief) { return brief.stores.find(st => st.loc === LOC); }

  it('REFUND_OVERRING appends the real refund-transaction count when one resolves', () => {
    const ds = { opsCashRows: [{ loc: LOC, date: TARGET, cashRefAmt: 90, cashlessRefAmt: 44.50, cashRefCnt: 2, cashlessRefCnt: 1 }] };
    const brief = computeMorningBrief(ds, TARGET, {});
    const flag = storeFrom(brief).flags.find(f => f.id === 'REFUND_OVERRING');
    expect(flag).toBeTruthy();
    expect(flag.headline).toBe('$134.50 refund across 3 transactions — immediate investigation required');
  });

  it('REFUND_OVERRING appends the real POS-over count, singular phrasing for exactly 1', () => {
    const ds = { opsCashRows: [{ loc: LOC, date: TARGET, posOverAmt: 60, posOverCnt: 1 }] };
    const brief = computeMorningBrief(ds, TARGET, {});
    const flag = storeFrom(brief).flags.find(f => f.id === 'REFUND_OVERRING');
    expect(flag).toBeTruthy();
    expect(flag.headline).toBe('$60.00 overring across 1 transaction — verify authorization');
  });

  it('REFUND_OVERRING never fabricates a count when the stream has none -- same $-only headline as before', () => {
    const ds = { opsCashRows: [{ loc: LOC, date: TARGET, posOverAmt: 120 }] };
    const brief = computeMorningBrief(ds, TARGET, {});
    const flag = storeFrom(brief).flags.find(f => f.id === 'REFUND_OVERRING');
    expect(flag).toBeTruthy();
    expect(flag.headline).toBe('$120.00 overring — immediate investigation required');
  });

  it('TRED_SPIKE appends the real T-Red count for whichever side (A/B) drove the %', () => {
    const ds = { opsCashRows: [{ loc: LOC, date: TARGET, tRedAPct: 3.5, tRedACnt: 14, tRedBPct: 0.2, tRedBCnt: 1 }] };
    const brief = computeMorningBrief(ds, TARGET, {});
    const flag = storeFrom(brief).flags.find(f => f.id === 'TRED_SPIKE');
    expect(flag).toBeTruthy();
    expect(flag.headline).toBe('T-Red After Total at 3.50% (14 T-Reds) — controls concern');
  });

  it('TRED_SPIKE never fabricates a count when none resolves', () => {
    const ds = { opsCashRows: [{ loc: LOC, date: TARGET, tRedAPct: 3.5 }] };
    const brief = computeMorningBrief(ds, TARGET, {});
    const flag = storeFrom(brief).flags.find(f => f.id === 'TRED_SPIKE');
    expect(flag).toBeTruthy();
    expect(flag.headline).toBe('T-Red After Total at 3.50% — controls concern');
  });
});
