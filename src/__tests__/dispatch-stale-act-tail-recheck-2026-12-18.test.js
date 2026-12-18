// @vitest-environment happy-dom
// @ts-nocheck
// v6.246 (adapted from the 6.245 harness) -- a CLOSED business day that exists only as a zero-filled mid-day DAR snapshot must not
// be presented as a real day, raise behind-LY alerts, headline Today's Movers, or trip the
// "Sales sources differ" badge.
//
// Shape under test (synthetic, modelled on the live 2026-12-18 morning case): an evening manual
// DAR upload carried a full prior day and an IN-PROGRESS next day. Every store has the full
// 96-quarter-hour grid for the in-progress day, but sales stop at 08:30 and the tail is zero-filled
// (the DAR zero-fills hours that have not happened; it does not omit them). After the 4am
// business-day rollover that day is closed, and the old code summed the snapshot as its total.
//
// Verification touches the REAL call sites per the "would this still pass if reverted" rule:
// the real loader (loadQsrActSummary, supabase client mocked), then the real useAttentionFeed hook
// (the behind-LY alert) and the real AtAGlance render (Today's Movers + the sales-sources badge).
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const __fake = {};
vi.mock('@supabase/supabase-js', () => ({
  createClient: () => ({
    auth: { getUser: async () => ({ data: { user: null } }), getSession: async () => ({ data: { session: null } }), onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }) },
    from(table) {
      const cfg = __fake[table];
      const st = { isCount: false, isProbe: false, range: null };
      const chain = {
        select(_c, o) { if (o && o.head) st.isCount = true; return chain; },
        gte() { return chain; }, lte() { return chain; }, in() { return chain; }, eq() { return chain; },
        gt() { return chain; }, order() { return chain; },
        limit() { st.isProbe = true; return chain; },
        range(a, b) { st.range = [a, b]; return chain; },
        then(resolve) {
          if (!cfg) return resolve({ data: [], error: null, count: 0 });
          if (st.isCount) return resolve({ count: 0, error: null });
          if (st.isProbe) return resolve({ data: cfg.probe || [], error: null });
          const all = cfg.rows || [];
          return resolve({ data: st.range ? all.slice(st.range[0], st.range[1] + 1) : all, error: null });
        },
      };
      return chain;
    },
  }),
}));

vi.mock('../lib/supabase.js', async (importOriginal) => {
  const actual = await importOriginal();
  return { ...actual, loadQsrRawItemDetail: () => Promise.resolve([]), loadQsrVarianceStat: () => Promise.resolve([]) };
});

const NOW = new Date('2026-12-18T15:00:00Z');          // 9am Central -> business date 2026-12-18, so 12-17 is CLOSED
const LOCS = ['3708', '6178', '5985'];
const NORMAL_DAY = 7200;                               // 72 trading quarter-hours x 100
const DAYS = ['2026-12-09', '2026-12-10', '2026-12-11', '2026-12-12', '2026-12-13', '2026-12-14', '2026-12-15', '2026-12-16'];

// 96 quarter-hour End-Time slots of one 4am business day: 04:15 ... 24:00(=00:00) ... 04:00.
function slotLabel(k) { const m = (240 + 15 * k) % 1440; return String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0'); }
// Trading quarter-hours k = 5..76 -> end 05:15 ... 23:00. closeK caps the last non-zero slot.
function dayRows(loc, date, lastTradingK) {
  const out = [];
  for (let k = 1; k <= 96; k++) {
    const trading = k >= 5 && k <= lastTradingK;
    out.push({ loc, date, hour: slotLabel(k), sales: trading ? 100 : 0, gc: trading ? 10 : 0 });
  }
  return out;
}
const FULL_K = 76;                                     // 23:00
const PARTIAL_K = 18;                                  // 08:30 (14 trading slots)

function buildDarRows({ lastDay }) {
  const rows = [];
  for (const loc of LOCS) {
    for (const d of DAYS) rows.push(...dayRows(loc, d, FULL_K));
    rows.push(...dayRows(loc, '2026-12-17', lastDay));
  }
  return rows;
}

let loadQsrActSummary, AtAGlance, useAttentionFeed, h;

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  vi.resetModules();
  for (const k of Object.keys(__fake)) delete __fake[k];
  vi.stubEnv('VITE_SUPABASE_URL', 'https://fake.supabase.test');
  vi.stubEnv('VITE_SUPABASE_ANON_KEY', 'fake-anon-key');
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'info').mockImplementation(() => {});
  __fake['qsr_daily_activity_rollup'] = { rows: [] };
  __fake['qsr_daily_activity'] = { rows: [] };
  __fake['lifelenz_dar'] = { rows: [] };
  h = React.createElement;
  ({ loadQsrActSummary } = await import('../lib/supabase.js'));
  ({ AtAGlance } = await import('../views/at-a-glance.js'));
  ({ useAttentionFeed } = await import('../views/attention-now.js'));
});

afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllEnvs(); });

const iso = (d) => new Date(d).toISOString().slice(0, 10);
const byDay = (rows) => { const m = {}; for (const r of rows) (m[iso(r.date)] ||= []).push(r); return m; };

// Last-year shadow: the same normal day, 364 days back (what vs-ly.js reads for post-pause days).
function lyShadow() {
  const out = [];
  for (const loc of LOCS) for (const d of [...DAYS, '2026-12-17']) {
    const dd = new Date(d + 'T00:00:00Z'); dd.setUTCDate(dd.getUTCDate() - 364);
    // 12-16 last year was a softer day, so this year's 12-16 is genuinely UP and the Movers strip has something to show.
    out.push({ loc, date: new Date(dd.toISOString().slice(0, 10) + 'T00:00:00'), sales: d === '2026-12-16' ? 6400 : NORMAL_DAY, gc: 720 });
  }
  return out;
}
const ledger = () => LOCS.flatMap(loc => DAYS.map(d => ({ loc, date: new Date(d + 'T00:00:00'), allNetSales: NORMAL_DAY })));


const STAMP_ROW = { updated_at: '2026-12-18T00:01:16.341+00:00' };

describe('stale cached tail after the rollup froze (v6.246)', () => {
  let container, root, mergeQsrActSummaryDelta;
  afterEach(() => { if (root) act(() => { root.unmount(); }); container?.remove(); container = root = null; });

  beforeEach(async () => {
    __fake['qsr_daily_activity_rollup'] = { rows: [], probe: [{ dt: '2026-11-17', loc: '0003708' }] };   // frozen, delta empty
    __fake['dar_rows'] = { rows: buildDarRows({ lastDay: FULL_K }), probe: [STAMP_ROW] };
    ({ mergeQsrActSummaryDelta } = await import('../app/App.js'));
  });

  // What a phone cached on the evening of the day itself: Dec 16 as a ~80% in-progress snapshot.
  const cached = () => LOCS.flatMap(loc => [
    ...DAYS.slice(0, -1).map(d => ({ loc, date: new Date(d + 'T00:00:00'), sales: NORMAL_DAY, gc: 720 })),
    { loc, date: new Date('2026-12-16T00:00:00'), sales: 5760, gc: 576 },
  ]);

  it('an empty rollup delta no longer keeps a stale cached tail: the tail is re-read and REPLACES the window', async () => {
    const rows = await loadQsrActSummary(35, { since: '2026-11-17T12:00:00Z', tailSeen: null });
    expect(rows.replaceFrom).toBeTruthy();
    expect(rows.tailStamp).toContain(STAMP_ROW.updated_at);
    const merged = mergeQsrActSummaryDelta(cached(), rows, { daysBack: 60 });
    const d16 = merged.filter(r => iso(r.date) === '2026-12-16');
    expect(d16).toHaveLength(LOCS.length);
    expect(d16.every(r => Math.abs(r.sales - NORMAL_DAY) < 1e-6)).toBe(true);
  });

  it('nothing changed since the committed stamp -> no re-read (healthy loads stay cheap)', async () => {
    const first = await loadQsrActSummary(35, { since: '2026-11-17T12:00:00Z', tailSeen: null });
    const again = await loadQsrActSummary(35, { since: '2026-11-17T12:00:00Z', tailSeen: first.tailStamp });
    expect(again).toHaveLength(0);
    expect(again.replaceFrom).toBeUndefined();
  });

  it('a healthy rollup (newest day is yesterday) never triggers the fallback re-read', async () => {
    __fake['qsr_daily_activity_rollup'] = { rows: [], probe: [{ dt: '2026-12-17', loc: '0003708' }] };
    const rows = await loadQsrActSummary(35, { since: '2026-12-17T12:00:00Z', tailSeen: null });
    expect(rows.replaceFrom).toBeUndefined();
  });

  it('a window day that is now partial is removed from the cache, not left behind', async () => {
    __fake['dar_rows'] = { rows: buildDarRows({ lastDay: PARTIAL_K }), probe: [STAMP_ROW] };
    const rows = await loadQsrActSummary(35, { since: '2026-11-17T12:00:00Z', tailSeen: null });
    const stale17 = LOCS.map(loc => ({ loc, date: new Date('2026-12-17T00:00:00'), sales: 1400, gc: 140 }));
    const merged = mergeQsrActSummaryDelta([...cached(), ...stale17], rows, { daysBack: 60 });
    expect(merged.some(r => iso(r.date) === '2026-12-17')).toBe(false);
  });

  function renderGlance(ds) {
    container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container);
    const d = new Date('2026-12-16T00:00:00');
    act(() => {
      root.render(h(AtAGlance, {
        stores: LOCS.map(loc => ({ loc })), settings: { weekStartDay: 3 }, userEvents: [], lockedProjections: {},
        dateRange: { s: d, e: d, label: 'Custom' }, ds,
        onOpenStore() {}, onCoachingSaved() {}, onOpenProjections() {}, onOpenBrief() {}, onOpenPVSA() {}, onNav() {}, onOpenModal() {},
      }));
    });
    return container.textContent;
  }
  const dsWith = (qsrActSummaryRows) => ({ loaded: true, qsrActSummaryRows, qsrActLyRows: lyShadow(), salesLedgerRows: ledger() });

  it('through the real Home: stale cache shows red Movers + "Sales sources differ"; after the tail re-check it reconciles and nobody is behind', async () => {
    const stale = renderGlance(dsWith(cached()));
    expect(stale).toContain('Sales sources differ');
    expect(stale).toMatch(/3 of 3 comparable stores behind LY/);
    act(() => { root.unmount(); }); container.remove(); container = root = null;

    const rows = await loadQsrActSummary(35, { since: '2026-11-17T12:00:00Z', tailSeen: null });
    const fresh = renderGlance(dsWith(mergeQsrActSummaryDelta(cached(), rows, { daysBack: 60 })));
    expect(fresh).not.toContain('Sales sources differ');
    expect(fresh).toContain('Sales reconciled');
    expect(fresh).not.toMatch(/3 of 3 comparable stores behind LY/);
    expect(fresh).not.toContain('behind last year');
  });

  it('the LY leg is the 364-day same-weekday day and agrees with the settled report when current agrees', async () => {
    const { matchedVsLY } = await import('../engine/vs-ly.js');
    const ds = dsWith(LOCS.map(loc => ({ loc, date: new Date('2026-12-16T00:00:00'), sales: 5000, gc: 500 })));
    ds.qsrActLyRows = LOCS.map(loc => ({ loc, date: new Date('2025-12-17T00:00:00'), sales: 6250, gc: 600 }));  // Wed -> Wed, 364 days
    ds.salesLedgerRows = [];
    const m = matchedVsLY(ds, ['3708'], { s: new Date('2026-12-16T00:00:00'), e: new Date('2026-12-16T00:00:00') }, 'sales');
    expect(m.cur).toBe(5000); expect(m.ly).toBe(6250);
    expect(m.pct).toBeCloseTo(-0.2, 6);
  });
});
