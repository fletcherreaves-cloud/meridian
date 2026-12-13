// @vitest-environment happy-dom
// @ts-nocheck
// Owner report, live, 2026-12-13: a Live Ops per-store detail row rendered pure internal
// data-pipeline commentary ("QSRSoft's own DAR pull has been paused since 2026-11-16 ... these
// hours are sourced from LifeLenz DAR instead") to WHATEVER ROLE was viewing it -- meaningless
// and confusing to a GM/AS/OM/DO/VP. Owner's exact ask: "if a warning or comment anywhere refers
// to data pulls and so forth, hide it from all users except admin/developer at this time."
//
// This sweep found 7 live instances across the app and gated every one to
// `canSeePipelineDetail(userRole, isDeveloper)` (src/engine/permissions.js) -- the established
// `userRole==='admin'||userRole==='owner'` convention (management.js's "🗄 Data"/"🔄 Data Pulls"
// gate) OR'd with the independent `profiles.is_developer` flag. This file renders the REAL
// consumer component for each one (not just the helper function) and asserts the sentence is
// PRESENT for a privileged viewer and ABSENT for an ordinary one -- the standing "would this
// still pass if the wiring were deleted" rule: a test that only calls canSeePipelineDetail()
// directly could pass unchanged with every one of these call sites left ungated.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

// ONE file-wide mock (vi.mock is hoisted, so it applies to every dynamic import below --
// signals.js and at-a-glance.js each pull in many OTHER supabase.js exports that must stay
// real/functional, so this spreads the actual module and overrides only the three functions
// this file's fixtures need to control, same importOriginal pattern
// dispatch-movers-strip-refreshed-at-2026-11-01.test.js already uses for the same reason.
vi.mock('../lib/supabase.js', async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    loadDtHistory: () => Promise.resolve([
      { _src: 'lifelenz', loc: '3708', dt: '2026-12-09', hour_slot: '07:00',
        product_sales: 200, prod_sales_scrubbed: 200, trans_scrubbed: 20,
        _llOepeSec: 180, _llR2pSec: 40, _llKvsSec: 90 },
    ]),
    loadStoreAssessments: () => Promise.reject(new Error('relation "store_assessments" does not exist')),
    saveStoreAssessment: () => Promise.resolve({ error: null }),
  };
});
vi.mock('chart.js/auto', () => ({ Chart: class { constructor() {} destroy() {} } }));

function mount(Component, props) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => { root.render(React.createElement(Component, props)); });
  return { container, root };
}
function unmount(container, root) {
  act(() => { root.unmount(); });
  container.remove();
}

// ── 0. The shared gate itself ───────────────────────────────────────────────
describe('canSeePipelineDetail (engine/permissions.js)', () => {
  it('true for admin, owner, or is_developer; false for every ordinary role', async () => {
    const { canSeePipelineDetail } = await import('../engine/permissions.js');
    expect(canSeePipelineDetail('admin', false)).toBe(true);
    expect(canSeePipelineDetail('owner', false)).toBe(true);
    expect(canSeePipelineDetail('gm', true)).toBe(true); // is_developer on a non-top-tier role
    expect(canSeePipelineDetail('gm', false)).toBe(false);
    expect(canSeePipelineDetail('vp', false)).toBe(false);
    expect(canSeePipelineDetail('do', false)).toBe(false);
    expect(canSeePipelineDetail('om', false)).toBe(false);
    expect(canSeePipelineDetail('area_supervisor', false)).toBe(false);
    expect(canSeePipelineDetail('manager', false)).toBe(false);
    expect(canSeePipelineDetail(undefined, undefined)).toBe(false);
  });
});

// ── 1. Signals / Live Ops -- the exact owner-reported instance ─────────────
describe('LiveOpsTab (signals.js) -- HourlyDetail LifeLenz-fallback banner', () => {
  let container, root;
  afterEach(() => { if (root) unmount(container, root); container = root = undefined; });

  async function renderExpanded(props) {
    const { LiveOpsTab } = await import('../views/signals.js');
    const now = new Date('2026-12-09T14:37:00'); // mid-afternoon -- no 4am-cutover ambiguity
    vi.useFakeTimers();
    vi.setSystemTime(now);
    const darRows = [
      { loc: '9001', hour_slot: '14:00', product_sales: 500, mean_sales: 400, _src: 'lifelenz' },
    ];
    ({ container, root } = mount(LiveOpsTab, { darRows, refreshDar: () => {}, onExportReady: () => {}, ...props }));
    await act(async () => { await Promise.resolve(); });
    // Expand the one store row -- its header is the only element with the pointer-cursor style.
    const header = [...container.querySelectorAll('div')].find(d => /cursor:\s*pointer/.test(d.getAttribute('style') || '') && d.textContent.includes('Store 9001'));
    expect(header, 'store row header not found').toBeTruthy();
    act(() => { header.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    vi.useRealTimers();
  }

  it('an admin viewer sees the "QSRSoft DAR pull has been paused" sentence', async () => {
    await renderExpanded({ userRole: 'admin' });
    expect(container.textContent).toMatch(/QSRSoft's own DAR pull has been paused since 2026-11-16/);
  });

  it('a developer-flagged GM sees it too', async () => {
    await renderExpanded({ userRole: 'gm', isDeveloper: true });
    expect(container.textContent).toMatch(/QSRSoft's own DAR pull has been paused since 2026-11-16/);
  });

  it('an ordinary GM does NOT see it -- the real owner-reported bug, now fixed', async () => {
    await renderExpanded({ userRole: 'gm', isDeveloper: false });
    expect(container.textContent).not.toMatch(/QSRSoft's own DAR pull has been paused/);
    expect(container.textContent).not.toMatch(/LifeLenz DAR instead/);
  });

  it('with no userRole/isDeveloper prop at all (pre-dispatch call shape), the sentence stays hidden -- fails closed', async () => {
    await renderExpanded({});
    expect(container.textContent).not.toMatch(/QSRSoft's own DAR pull has been paused/);
  });
});

// ── 2. DT Speed of Service -- the parallel fallback banner ─────────────────
describe('DTSpeedOfServicePanel (dt-speedofservice.js) -- fallback-tier banner', () => {
  let container, root;
  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });
  afterEach(() => { unmount(container, root); });

  async function flush() {
    for (let i = 0; i < 10; i++) await act(async () => { await new Promise(r => setTimeout(r, 5)); });
  }

  it('an owner viewer sees the "QSRSoft\'s own DAR pull has been paused" sentence', async () => {
    const { DTSpeedOfServicePanel } = await import('../views/dt-speedofservice.js');
    await act(async () => {
      root.render(React.createElement(DTSpeedOfServicePanel, {
        stores: [{ loc: '3708' }], onClose: () => {}, userRole: 'owner',
      }));
    });
    await flush();
    expect(container.textContent).toMatch(/QSRSoft's own DAR pull has been paused since 2026-11-16/);
  });

  it('an AS (area_supervisor) viewer does not see it, but the real DT number still renders', async () => {
    const { DTSpeedOfServicePanel } = await import('../views/dt-speedofservice.js');
    await act(async () => {
      root.render(React.createElement(DTSpeedOfServicePanel, {
        stores: [{ loc: '3708' }], onClose: () => {}, userRole: 'area_supervisor',
      }));
    });
    await flush();
    expect(container.textContent).not.toMatch(/QSRSoft's own DAR pull has been paused/);
    expect(container.textContent).not.toMatch(/No DT data found/);
    expect(container.textContent).toMatch(/180s/); // the real, unaffected DT figure
  });
});

// ── 3. At A Glance -- Today's Movers tooltip ────────────────────────────────
describe('AtAGlance (at-a-glance.js) -- Today\'s Movers freshness tooltip', () => {
  let container, root;
  afterEach(() => { if (root) unmount(container, root); container = root = undefined; });

  function ledgerRow(loc, { date, allNetSales, updatedAt }) {
    return { loc, date, allNetSales, allNetSalesLY: 10000, updatedAt: updatedAt ?? null };
  }
  const baseProps = {
    stores: [{ loc: '3708' }, { loc: '6178' }],
    settings: { weekStartDay: 3 },
    userEvents: [], lockedProjections: {},
    dateRange: { s: new Date(2026, 11, 1), e: new Date(2026, 11, 1), label: 'Today' },
    onOpenStore: () => {}, onCoachingSaved: () => {}, onOpenProjections: () => {},
    onOpenPVSA: () => {}, onOpenBrief: () => {}, onNav: () => {}, onOpenModal: () => {},
  };

  async function renderMovers(extraProps) {
    const { AtAGlance } = await import('../views/at-a-glance.js');
    const rows = [
      ledgerRow('3708', { date: new Date(2026, 11, 1), allNetSales: 12829, updatedAt: new Date('2026-12-01T18:30:00Z') }),
      ledgerRow('6178', { date: new Date(2026, 11, 1), allNetSales: 8135, updatedAt: new Date('2026-12-01T18:30:00Z') }),
    ];
    ({ container, root } = mount(AtAGlance, { ...baseProps, ds: { loaded: true, salesLedgerRows: rows }, ...extraProps }));
  }

  function freshnessTitle(container) {
    const strip = [...container.querySelectorAll('div')].find(d => d.textContent.includes('Today’s Movers'));
    const span = strip && [...strip.querySelectorAll('span[title]')].find(s => /As of|QSRSoft DAR|paused for compliance/.test(s.title));
    return span && span.title;
  }

  it('an admin viewer gets the full "paused for compliance" / source explanation in the tooltip', async () => {
    await renderMovers({ userRole: 'admin' });
    const title = freshnessTitle(container);
    expect(title).toBeTruthy();
    expect(title).toMatch(/paused for compliance since 2026-11-16/);
  });

  it('a DO viewer gets a plain "as of" timestamp with no pipeline explanation', async () => {
    await renderMovers({ userRole: 'do' });
    const title = freshnessTitle(container);
    expect(title).toBeTruthy();
    expect(title).not.toMatch(/paused for compliance/);
    expect(title).not.toMatch(/QSRSoft DAR/);
    expect(title).toMatch(/^As of /);
  });
});

// ── 4. SwingAlarm -- freshness banner tooltip (raw field name) ─────────────
describe('SwingAlarm (components/SwingAlarm.js) -- freshness tooltip', () => {
  let container, root;
  afterEach(() => { if (root) unmount(container, root); container = root = undefined; });

  async function renderAlarm(extraProps) {
    const { SwingAlarm } = await import('../components/SwingAlarm.js');
    ({ container, root } = mount(SwingAlarm, {
      items: [], acks: {}, onAck: () => {},
      freshness: { latestDate: new Date('2026-11-17'), staleDays: 25, severity: 'crit' },
      ...extraProps,
    }));
  }

  it('the plain-English headline/detail render for EVERYONE, gate or not', async () => {
    await renderAlarm({ userRole: 'gm' });
    expect(container.textContent).toMatch(/frozen since/i);
  });

  it('an admin viewer\'s tooltip names the raw field (qsrActSummaryRows)', async () => {
    await renderAlarm({ userRole: 'admin' });
    const banner = container.querySelector('div[title]');
    expect(banner).toBeTruthy();
    expect(banner.title).toMatch(/qsrActSummaryRows/);
  });

  it('a GM\'s tooltip omits the raw field name but still says the alarm is stale', async () => {
    await renderAlarm({ userRole: 'gm' });
    const banner = container.querySelector('div[title]');
    expect(banner).toBeTruthy();
    expect(banner.title).not.toMatch(/qsrActSummaryRows/);
    expect(banner.title).toMatch(/last advanced/);
  });
});

// ── 5. Store Assessments -- load-failure banner (raw table + schema file) ──
describe('StoreAssessmentsPanel (store-assessments.js) -- load-error banner', () => {
  let container, root;
  afterEach(() => { if (root) unmount(container, root); container = root = undefined; });

  async function renderFailed(extraProps) {
    const { StoreAssessmentsPanel } = await import('../views/store-assessments.js');
    ({ container, root } = mount(StoreAssessmentsPanel, { stores: [{ loc: '3708' }], onClose: () => {}, ...extraProps }));
    for (let i = 0; i < 10; i++) await act(async () => { await Promise.resolve(); });
  }

  it('an admin viewer sees the schema-file/table hint', async () => {
    await renderFailed({ userRole: 'admin' });
    expect(container.textContent).toMatch(/schema-store-assessments\.sql/);
  });

  it('a GM viewer sees that loading failed, but not the raw table/schema-file detail', async () => {
    await renderFailed({ userRole: 'gm' });
    expect(container.textContent).toMatch(/Could not load store assessments/);
    expect(container.textContent).not.toMatch(/schema-store-assessments\.sql/);
    expect(container.textContent).not.toMatch(/store_assessments/);
  });
});

// ── 6. Troubleshooting panel -- "🛠 Developer" mode toggle ──────────────────
describe('TroubleshootingPanel (troubleshooting.js) -- Developer mode gate', () => {
  let container, root;
  afterEach(() => { if (root) unmount(container, root); container = root = undefined; });

  it('an admin viewer sees and can open the "🛠 Developer" mode', async () => {
    const { TroubleshootingPanel } = await import('../views/troubleshooting.js');
    ({ container, root } = mount(TroubleshootingPanel, { onClose: () => {}, userRole: 'admin' }));
    const devBtn = [...container.querySelectorAll('button')].find(b => b.textContent.includes('🛠 Developer'));
    expect(devBtn).toBeTruthy();
    act(() => { devBtn.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    expect(container.textContent).toMatch(/QSRSOFT_TOKEN/);
  });

  it('an ordinary GM never sees the "🛠 Developer" toggle, or any of its content', async () => {
    const { TroubleshootingPanel } = await import('../views/troubleshooting.js');
    ({ container, root } = mount(TroubleshootingPanel, { onClose: () => {}, userRole: 'gm' }));
    const devBtn = [...container.querySelectorAll('button')].find(b => b.textContent.includes('🛠 Developer'));
    expect(devBtn).toBeFalsy();
    expect(container.textContent).not.toMatch(/QSRSOFT_TOKEN/);
    expect(container.textContent).not.toMatch(/GitHub Actions/);
    // The End User content is unaffected.
    expect(container.textContent).toMatch(/A tile says the data is several days old/);
  });

  it('with no userRole/isDeveloper prop at all, the toggle stays hidden -- fails closed', async () => {
    const { TroubleshootingPanel } = await import('../views/troubleshooting.js');
    ({ container, root } = mount(TroubleshootingPanel, { onClose: () => {} }));
    const devBtn = [...container.querySelectorAll('button')].find(b => b.textContent.includes('🛠 Developer'));
    expect(devBtn).toBeFalsy();
  });
});
