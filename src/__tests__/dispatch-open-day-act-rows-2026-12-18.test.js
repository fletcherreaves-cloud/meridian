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
  vi.setSystemTime(new Date(2026, 11, 18, 9, 0));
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



const STAMP_ROW = { updated_at: '2026-12-18T13:41:00.000+00:00' };

// Full prior days from the manual upload (Dec 9-16); lifelenz_dar carries Dec 17 whole and Dec 18 as 2 early slots.
function llRows(day17Slots = 18) {
  const out = [];
  for (const loc of LOCS) {
    for (let i = 0; i < day17Slots; i++) out.push({ loc: '000' + loc, dt: '2026-12-17', start_time: new Date(Date.UTC(2026, 11, 17, 11 + i)).toISOString(), net_sales: 8000 / day17Slots, transactions: 40, actual_punch_hours: 5, labor_dollars: 60 });
    for (let i = 0; i < 2; i++) out.push({ loc: '000' + loc, dt: '2026-12-18', start_time: new Date(Date.UTC(2026, 11, 18, 11 + i)).toISOString(), net_sales: 25, transactions: 2, actual_punch_hours: 1, labor_dollars: 10 });
  }
  return out;
}
const darDays = () => LOCS.flatMap(loc => DAYS.flatMap(d => dayRows(loc, d, FULL_K)));
const keyOf = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const days = (rows) => [...new Set(rows.map(r => keyOf(r.date)))].sort();

describe('open business day never becomes a qsrActSummaryRows day (v6.247)', () => {
  let container, root, mergeQsrActSummaryDelta;
  afterEach(() => { if (root) act(() => { root.unmount(); }); container?.remove(); container = root = null; });
  beforeEach(async () => {
    __fake['dar_rows'] = { rows: darDays(), probe: [STAMP_ROW] };
    __fake['lifelenz_dar'] = { rows: llRows(), probe: [STAMP_ROW] };
    ({ mergeQsrActSummaryDelta } = await import('../app/App.js'));
  });

  it('FRESH load (rollup + hourly empty): last row is the last CLOSED day, the 2-slot open day is not in it', async () => {
    const rows = await loadQsrActSummary(35, {});
    expect(days(rows)).toContain('2026-12-17');
    expect(days(rows)).not.toContain('2026-12-18');
  });

  it('tail re-check (frozen rollup, delta empty): same', async () => {
    __fake['qsr_daily_activity_rollup'] = { rows: [], probe: [{ dt: '2026-11-17', loc: '0003708' }] };
    const rows = await loadQsrActSummary(35, { since: '2026-11-17T12:00:00Z', tailSeen: null });
    expect(rows.replaceFrom).toBeTruthy();
    expect(days(rows)).toContain('2026-12-17');
    expect(days(rows)).not.toContain('2026-12-18');
  });

  it('a cached open-day row from 6.246 is replaced away by the re-check', async () => {
    __fake['qsr_daily_activity_rollup'] = { rows: [], probe: [{ dt: '2026-11-17', loc: '0003708' }] };
    const cachedBad = LOCS.map(loc => ({ loc, date: new Date(2026, 11, 18), sales: 50, gc: 4 }));
    const rows = await loadQsrActSummary(35, { since: '2026-11-17T12:00:00Z', tailSeen: null });
    expect(days(mergeQsrActSummaryDelta(cachedBad, rows, { daysBack: 60 }))).not.toContain('2026-12-18');
  });

  it('at 2am the business day is STILL yesterday: yesterday\'s rows are the open day and are dropped; the day before stays', async () => {
    vi.setSystemTime(new Date(2026, 11, 18, 2, 0));
    __fake['lifelenz_dar'] = { rows: llRows().map(r => ({ ...r, dt: r.dt === '2026-12-17' ? '2026-12-17' : r.dt })), probe: [STAMP_ROW] };
    const rows = await loadQsrActSummary(35, {});
    expect(days(rows)).not.toContain('2026-12-17');
    expect(days(rows)).toContain('2026-12-16');
  });

  it('after the 4am cutover that same day (04:01) is CLOSED and kept', async () => {
    vi.setSystemTime(new Date(2026, 11, 18, 4, 1));
    const rows = await loadQsrActSummary(35, {});
    expect(days(rows)).toContain('2026-12-17');
  });

  it('through the real Home: Movers anchors on the last closed day and the badge reconciles (open-day stub no longer makes every store -99%)', async () => {
    const lyShadow = [];
    for (const loc of LOCS) for (const d of [...DAYS, '2026-12-17', '2026-12-18']) {
      const dd = new Date(d + 'T00:00:00Z'); dd.setUTCDate(dd.getUTCDate() - 364);
      lyShadow.push({ loc, date: new Date(dd.toISOString().slice(0, 10) + 'T00:00:00'), sales: d === '2026-12-17' ? 6400 : NORMAL_DAY, gc: 720 });
    }
    const ledger = LOCS.flatMap(loc => [...DAYS, '2026-12-17'].map(d => ({ loc, date: new Date(d + 'T00:00:00'), allNetSales: d === '2026-12-17' ? 8000 : NORMAL_DAY })));
    const qsrActSummaryRows = await loadQsrActSummary(35, {});
    container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container);
    const s = new Date('2026-12-16T00:00:00'), e = new Date('2026-12-18T00:00:00');
    act(() => {
      root.render(h(AtAGlance, {
        stores: LOCS.map(loc => ({ loc })), settings: { weekStartDay: 3 }, userEvents: [], lockedProjections: {},
        dateRange: { s, e, label: 'Custom' }, ds: { loaded: true, qsrActSummaryRows, qsrActLyRows: lyShadow, salesLedgerRows: ledger },
        onOpenStore() {}, onCoachingSaved() {}, onOpenProjections() {}, onOpenBrief() {}, onOpenPVSA() {}, onNav() {}, onOpenModal() {},
      }));
    });
    const text = container.textContent;
    expect(text).toContain('as of Dec 17');
    expect(text).not.toContain('as of Dec 18');
    expect(text).not.toMatch(/-9\d\.\d+%/);
    expect(text).not.toMatch(/[1-9]\d* of \d+ comparable stores behind LY/);
    expect(text).toContain('Sales reconciled');
  });
});
