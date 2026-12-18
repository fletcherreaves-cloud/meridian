// @vitest-environment happy-dom
// @ts-nocheck
// v6.245 -- a CLOSED business day that exists only as a zero-filled mid-day DAR snapshot must not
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
          if (st.isProbe) return resolve({ data: [], error: null });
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

describe('loader: a zero-filled in-progress snapshot of a closed day is not a day', () => {
  it('partial closed day (sales stop 08:30, zero tail) is dropped for every store; full days are kept', async () => {
    __fake['dar_rows'] = { rows: buildDarRows({ lastDay: PARTIAL_K }) };
    const rows = await loadQsrActSummary(35, {});
    const days = byDay(rows);
    expect(Object.keys(days)).not.toContain('2026-12-17');
    expect(days['2026-12-16']).toHaveLength(LOCS.length);
    expect(days['2026-12-16'][0].sales).toBeCloseTo(NORMAL_DAY, 5);
    expect(Object.keys(days)).toHaveLength(DAYS.length);
  });

  it('the SAME day fully uploaded (owner re-upload) is read whole -- the overwrite path keeps working', async () => {
    __fake['dar_rows'] = { rows: buildDarRows({ lastDay: FULL_K }) };
    const rows = await loadQsrActSummary(35, {});
    const d17 = byDay(rows)['2026-12-17'];
    expect(d17).toHaveLength(LOCS.length);
    expect(d17[0].sales).toBeCloseTo(NORMAL_DAY, 5);
  });

  it('a real low-sales day that traded to its normal close is NOT treated as partial', async () => {
    const rows17 = buildDarRows({ lastDay: FULL_K }).map(r => (r.date === '2026-12-17' && r.sales > 0 ? { ...r, sales: 20, gc: 2 } : r));
    __fake['dar_rows'] = { rows: rows17 };
    const d17 = byDay(await loadQsrActSummary(35, {}))['2026-12-17'];
    expect(d17).toHaveLength(LOCS.length);
    expect(d17[0].sales).toBeCloseTo(72 * 20, 5);
  });

  it('LifeLenz has the day -> falls through to it instead of the partial manual snapshot', async () => {
    __fake['dar_rows'] = { rows: buildDarRows({ lastDay: PARTIAL_K }) };
    // lifelenz_dar: one row per store-hour for 2026-12-17 (UTC start times = Central 05:00..22:00 -> +6h).
    const ll = [];
    for (const loc of LOCS) for (let hr = 5; hr <= 22; hr++) {
      ll.push({ loc: '000' + loc, dt: '2026-12-17', start_time: new Date(Date.UTC(2026, 11, 17, hr + 6)).toISOString(), net_sales: 400, transactions: 40, actual_punch_hours: 5, labor_dollars: 60 });
    }
    __fake['lifelenz_dar'] = { rows: ll };
    const d17 = byDay(await loadQsrActSummary(35, {}))['2026-12-17'];
    expect(d17).toHaveLength(LOCS.length);
    expect(d17[0].sales).toBeCloseTo(18 * 400, 5);     // LifeLenz's whole day, not the 1,400 manual stub
  });

  it('TODAY (in-progress, not yet closed) is not judged by the closed-day rule (and 6.247 keeps it out of the daily summary)', async () => {
    const rows = buildDarRows({ lastDay: FULL_K }).map(r => (r.date === '2026-12-17' ? { ...r, date: '2026-12-18' } : r))
      .map(r => (r.date === '2026-12-18' && r.sales > 0 && slotLabel(1) && false ? r : r));
    // make the 12-18 rows a partial morning snapshot
    const today = [];
    for (const loc of LOCS) today.push(...dayRows(loc, '2026-12-18', 12));
    __fake['dar_rows'] = { rows: [...rows.filter(r => r.date !== '2026-12-18'), ...today] };
    // v6.247: the closed-day rule leaves today alone, but the DAILY summary no longer carries any
    // fallback-tier row for the open business day at all (dispatch-open-day-act-rows-2026-12-18).
    const d18 = byDay(await loadQsrActSummary(35, {}))['2026-12-18'];
    expect(d18).toBeUndefined();
  });
});

describe('consumers: alert + Today\'s Movers + sales-sources badge', () => {
  let container, root;
  afterEach(() => { if (root) act(() => { root.unmount(); }); container?.remove(); container = root = null; });

  async function dsFor(lastDay) {
    __fake['dar_rows'] = { rows: buildDarRows({ lastDay }) };
    const qsrActSummaryRows = await loadQsrActSummary(35, {});
    return { loaded: true, qsrActSummaryRows, qsrActLyRows: lyShadow(), salesLedgerRows: ledger() };
  }

  function Host({ ds, stores, dateRange }) {
    const feed = useAttentionFeed({ ds, stores, dateRange, max: 50 });
    return h('pre', null, JSON.stringify(feed));
  }

  it('behind-LY alerts: none for a store whose only recent day is a partial snapshot', async () => {
    const ds = await dsFor(PARTIAL_K);
    container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container);
    const day17 = new Date('2026-12-17T00:00:00');
    act(() => { root.render(h(Host, { ds, stores: LOCS.map(loc => ({ loc })), dateRange: { s: day17, e: day17 } })); });
    expect(container.textContent).not.toContain('behind last year');
  });

  it('behind-LY alerts: the same partial day DOES alert once the loader no longer guards it (proves the fixture bites)', async () => {
    // Feed the consumer the unguarded shape directly: a 1,400 day against a 7,200 LY day.
    const ds = {
      loaded: true, qsrActLyRows: lyShadow(), salesLedgerRows: ledger(),
      qsrActSummaryRows: LOCS.flatMap(loc => [
        ...DAYS.map(d => ({ loc, date: new Date(d + 'T00:00:00'), sales: NORMAL_DAY, gc: 720 })),
        { loc, date: new Date('2026-12-17T00:00:00'), sales: 1400, gc: 140 },
      ]),
    };
    container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container);
    const day17 = new Date('2026-12-17T00:00:00');
    act(() => { root.render(h(Host, { ds, stores: LOCS.map(loc => ({ loc })), dateRange: { s: day17, e: day17 } })); });
    expect(container.textContent).toContain('behind last year');
  });

  function renderGlance(ds) {
    container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container);
    const s = new Date('2026-12-16T00:00:00'), e = new Date('2026-12-17T00:00:00');
    act(() => {
      root.render(h(AtAGlance, {
        stores: LOCS.map(loc => ({ loc })), settings: { weekStartDay: 3 }, userEvents: [], lockedProjections: {},
        dateRange: { s, e, label: 'Custom' }, ds,
        onOpenStore() {}, onCoachingSaved() {}, onOpenProjections() {}, onOpenPVSA() {}, onOpenBrief() {}, onNav() {}, onOpenModal() {},
      }));
    });
  }

  it('Today\'s Movers is anchored on the last complete day, not the partial one, and nobody is "behind LY"', async () => {
    renderGlance(await dsFor(PARTIAL_K));
    const text = container.textContent;
    expect(text).toContain('as of Dec 16');
    expect(text).not.toContain('as of Dec 17');
    expect(text).not.toMatch(/3 of 3 stores? behind/i);
  });

  it('"Sales sources differ" does not fire on the partial day; DAR and Sales Ledger reconcile', async () => {
    renderGlance(await dsFor(PARTIAL_K));
    const text = container.textContent;
    expect(text).not.toContain('Sales sources differ');
    expect(text).toContain('Sales reconciled');
  });
});
