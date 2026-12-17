// @vitest-environment happy-dom
// @ts-nocheck
// Card req-1797365100007, "Alert quality, before any alert reaches a store role" (role plan 7 of 10).
//
// Every assertion here goes through a REAL consumer, not just the engine: the Needs You Today tile
// (AtAGlance), the notification bell (shell.js's NotificationBell), the Daily Brief (computeMorningBrief
// + useBriefDarByLoc) and the DT Speed of Service panel it must agree with. Mock data has duplicate causes,
// a fallback-window value, and a missing feed, so reverting the engine OR its wiring fails a test.
//
// The cash cards use the REAL settled-first evaluator (cash-integrity.js): "match the cash sheet" now means
// "match cash-integrity.js's settled-first value" (owner ruling 2026-12-15), and the fixture has an emailed
// snapshot that disagrees with the Operations Report to prove which one a card follows.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

// ── mocks: DT history for dt-sos, app notifications for the bell ────────────────────────────────
let mockDtRows = [];
let mockAppRows = [];
vi.mock('chart.js/auto', () => ({ Chart: class { constructor() {} destroy() {} } }));
vi.mock('../lib/supabase.js', async (orig) => {
  const real = await orig();
  const { countVisibleUnread } = await import('../engine/app-notifications.js');
  return {
    ...real,
    loadCustomLocationGroups: async () => [],
    loadDtHistory: vi.fn(() => Promise.resolve(mockDtRows)),
    loadEomCountNotifications: async () => [],
    countUnreadEomCountNotifications: async () => 0,
    loadAppNotifications: vi.fn(async () => mockAppRows),
    // the REAL count logic over the mock rows -- what the DB poll does in production
    countUnreadAppNotifications: vi.fn(async (uid, { isVisible } = {}) => countVisibleUnread(mockAppRows, { forUserId: uid, isVisible })),
    markAppNotificationRead: vi.fn(async () => ({ saved: 1 })),
    dismissAppNotification: vi.fn(async () => ({ saved: 1 })),
  };
});

const { AtAGlance } = await import('../views/at-a-glance.js');
const { NotificationBell } = await import('../app/shell.js');
const { DTSpeedOfServicePanel } = await import('../views/dt-speedofservice.js');
const { computeMorningBrief, useBriefDarByLoc } = await import('../features/morning-brief.js');
const { attachFindingMeta } = await import('../engine/finding-rules.js');
const { evaluateCashIntegrity, cashIntegrityFinding } = await import('../engine/cash-integrity.js');
const { topAlertsFor, dedupeAlerts, rankByDollars, isUsableAlert, causeOf, MAX_CARDS_PER_USER, dedupeNotifications } = await import('../engine/alert-quality.js');
const { buildAttentionFeed } = await import('../engine/attention-feed.js');
const { lastClosedBusinessDay, addD } = await import('../utils/date.js');
const { STORE_NAMES } = await import('../constants.js');

const NOOP = () => {};
const baseProps = {
  settings: { weekStartDay: 3 }, userEvents: [], lockedProjections: {},
  onOpenStore: NOOP, onCoachingSaved: NOOP, onOpenProjections: NOOP, onOpenPVSA: NOOP, onOpenBrief: NOOP, onOpenModal: NOOP, onNav: NOOP,
};

// ── the Needs You Today fixture ─────────────────────────────────────────────────────────────────
const END = lastClosedBusinessDay();
const mk = d => new Date(d.toISOString().slice(0, 10) + 'T00:00:00');
const SALES = 10000;
// 30 closed days of cash rows for one store: `settled(i)` is the Operations Report (ctrlRows) cash O/S $,
// `snapshot(i)` the early emailed Cash Sheet / Glimpse figure for the same day.
function cashRowsFor(loc, { settled, snapshot }) {
  const ctrlRows = [], cashRows = [], glimpseRows = [];
  for (let i = 0; i < 30; i++) {
    const date = mk(addD(END, -i));
    const sn = snapshot(i), st = settled(i);
    if (sn != null) { cashRows.push({ loc, date, cashOS: sn, cashOSPct: sn / SALES, allNetSales: SALES }); glimpseRows.push({ loc, date, cashOS: sn, allNetSales: SALES }); }
    if (st != null) ctrlRows.push({ loc, date, cashOSAmt: st, cashOSPct: st / SALES, netSalesAmt: SALES });
  }
  return { ctrlRows, cashRows, glimpseRows };
}
// 5985: a real shortage the Operations Report confirms. 33222: Operations Report says on target, but the early
// email shows the day's deposit as short on 20 days (the owner's measured artifact) -- must NOT raise a card.
const durant = cashRowsFor('5985', { settled: i => (i % 4 === 0 ? -400 : -2), snapshot: i => (i % 4 === 0 ? -400 : -2) });
const elgin = cashRowsFor('33222', { settled: i => (i % 3 === 0 ? 2.5 : -1.5), snapshot: i => (i % 3 === 0 ? 2.5 : -1750) });
const cashDs = {
  ctrlRows: [...durant.ctrlRows, ...elgin.ctrlRows], cashRows: [...durant.cashRows, ...elgin.cashRows],
  glimpseRows: [...durant.glimpseRows, ...elgin.glimpseRows], laborRows: [], opsRows: [], loaded: true, targets: {},
};

// A finding in buildBrief's vocabulary ({rule,t,m}); attachFindingMeta turns it into the structured finding the
// feed reads, using the same `p` buildBrief had.
const finding = (rule, t, m) => ({ rule, t, m });
function storeWith(loc, findings, p = {}) {
  const pp = { weeklySales: 70000, avgRate: 10, ...p };
  attachFindingMeta(findings, pp, {}, loc);
  return { loc, findings, p: pp };
}
const fresh = (n) => new Date(Date.now() - n * 864e5);
// Real DAR-summary rows so each store passes the "feed is live in the last 3 closed days" gate.
const liveRows = (loc, extra = {}) => Array.from({ length: 20 }, (_, i) => ({ loc, date: fresh(i + 1), sales: 1000, lySales: 1000, gc: 100, lyGc: 100, ...extra }));

// 5985: the REAL cash finding (settled-first evaluator) AND a deposit finding -> the same root cause, one card.
const ci5985 = evaluateCashIntegrity(cashDs, '5985');
const cashF5985 = cashIntegrityFinding(ci5985, STORE_NAMES['5985'] || 'Store 5985');
const s5985 = storeWith('5985', [
  { ...cashF5985 },
  finding('deposit', 'crit', 'CRITICAL — DEPOSIT: Avg deposit is 18.00% of sales vs 20.00% expected baseline for this location. Consistent shortfall is a cash diversion indicator.'),
], { _cashIntegrity: ci5985, depositBaseline: '20.00%', depositVsSalesRatio: 0.18, depositSuspect: true });
// 33222: real evaluator on the same ds says the settled truth is fine -> cashIntegrityFinding returns null.
const ci33222 = evaluateCashIntegrity(cashDs, '33222');
const cashF33222 = cashIntegrityFinding(ci33222, 'Elgin');
const s33222 = storeWith('33222', cashF33222 ? [{ ...cashF33222 }] : [], { _cashIntegrity: ci33222 });
// Thin/fallback: an OEPE finding backed by only 2 real days in its window (p._cov.oepe = 2) -> no card.
const sThin = storeWith('7001', [finding('oepe', 'watch', 'WATCH — OEPE: 210s vs 140s target (+70s). Review the window.')], { oepe: 210, _cov: { oepe: 2 } });
// Six more stores, each with one overtime finding at a different dollar value (ranked by dollars at stake).
const otStores = [['10001', 9], ['10002', 8], ['10003', 7], ['10004', 6], ['10005', 5], ['10006', 4]]
  .map(([loc, hrs]) => storeWith(loc, [finding('overtime', 'crit', `CRITICAL — OVERTIME: Averaging ${hrs} hrs/day of OT.`)], { otHrs: hrs, _cov: { otHrs: 20 } }));

describe('Needs You Today -- one card per store per cause, ranked by dollars, at most 5, usable only', () => {
  let container, root;
  beforeEach(() => { localStorage.clear(); container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container); });
  afterEach(() => { act(() => { root.unmount(); }); container.remove(); });

  const stores = [s5985, s33222, sThin, ...otStores].map(s => ({ ...s }));
  const ds = { ...cashDs, qsrActSummaryRows: ['5985', '33222', '7001', '10001', '10002', '10003', '10004', '10005', '10006'].flatMap(l => liveRows(l)), loaded: true };
  const dateRange = { s: fresh(10), e: fresh(1) };
  const render = (extra = {}) => act(() => { root.render(React.createElement(AtAGlance, { ...baseProps, ds: { ...ds, ...extra.ds }, stores: extra.stores || stores, dateRange })); });
  const tile = () => {
    const heading = [...container.querySelectorAll('div')].find(d => d.textContent === 'Needs You Today');
    return heading.parentElement.parentElement.parentElement;
  };
  const cards = () => [...tile().querySelectorAll('[data-testid="alert-action"]')].map(a => a.parentElement.parentElement);
  // the dollar CHIP is the last "$N/day" on the card (the prose above it can quote other dollar figures)
  const dollars = card => { const m = [...card.textContent.matchAll(/\$([\d,]+)\/day/g)]; return m.length ? Number(m[m.length - 1][1].replace(/,/g, '')) : 0; };

  it('DONE WHEN 2: at most 5 cards, and a "See all N" link carries the rest', () => {
    render();
    expect(cards().length).toBe(MAX_CARDS_PER_USER);
    const total = topAlertsFor({ items: [] }).total; // sanity: engine over nothing is empty
    expect(total).toBe(0);
    // 1 cash cause (5985, two findings merged) + 6 overtime stores = 7 alerts; 5 shown, 2 behind the link.
    expect(tile().textContent).toContain('See all 7 alerts');
  });

  it('DONE WHEN 1: no two cards share a cause for the same store (5985\'s cash finding + deposit finding are ONE card)', () => {
    render();
    const text = tile().textContent;
    const name5985 = STORE_NAMES['5985'] || 'Store 5985';
    // exactly one card mentions that store, and it carries the folded-in note for the merged deposit finding
    const mine = cards().filter(c => c.textContent.includes(name5985));
    expect(mine.length).toBe(1);
    expect(mine[0].textContent).toContain('1 related flag');
    expect(text).not.toMatch(/DEPOSIT/); // the loser is folded in, not shown beside it
  });

  it('(b) ranks by dollars at stake, largest first', () => {
    render();
    const d = cards().map(dollars);
    expect(d.length).toBe(5);
    expect([...d].sort((a, b) => b - a)).toEqual(d);
    expect(d[0]).toBeGreaterThan(d[4]);
  });

  it('(d) every card says what happened (number and target) and ONE action to take today', () => {
    render();
    for (const c of cards()) {
      const action = c.querySelector('[data-testid="alert-action"]').textContent;
      expect(action.startsWith('Do today: ')).toBe(true);
      expect(action.length).toBeGreaterThan(25);
    }
    // the cash card is not the old canned "Immediate video audit and deposit cross-reference required" sentence
    expect(tile().textContent).not.toContain('Immediate video audit and deposit cross-reference required');
  });

  it('(e) no card fires on a thin-window value (2 real days) or a store whose feed went quiet', () => {
    // 3708 has slow drive-thru rows only 6-9 days back and nothing in the last 3 closed days (a missing feed);
    // 5183 has the same slow rows through yesterday (a live feed, control).
    const slow = (loc, from, to) => Array.from({ length: to - from + 1 }, (_, i) => ({ loc, date: fresh(from + i), sales: 1000, lySales: 1000, gc: 100, lyGc: 100, oepe: 400 }));
    render({
      stores: [{ loc: '3708' }, { loc: '5183' }, sThin],
      ds: { qsrActSummaryRows: [...slow('3708', 6, 9), ...slow('5183', 1, 9)], ctrlRows: [], cashRows: [], glimpseRows: [] },
    });
    const text = tile().textContent;
    expect(text).not.toContain(STORE_NAMES['3708'] + ' — drive-thru slow');
    expect(text).toContain(STORE_NAMES['5183'] + ' — drive-thru slow');
    expect(text).not.toMatch(/OEPE: 210s/); // the thin-window OEPE finding
  });

  it('(e) a range that silently fell back (isFallback) contributes no window-based cards', () => {
    const slow = (loc) => Array.from({ length: 9 }, (_, i) => ({ loc, date: fresh(i + 1), sales: 1000, lySales: 1000, gc: 100, lyGc: 100, oepe: 400 }));
    act(() => { root.render(React.createElement(AtAGlance, { ...baseProps, ds: { qsrActSummaryRows: slow('5183'), loaded: true }, stores: [{ loc: '5183' }], dateRange: { ...dateRange, isFallback: true } })); });
    expect(tile().textContent).not.toContain('drive-thru slow');
  });

  it('DONE WHEN 4: the remaining cash card carries cash-integrity.js\'s settled-first figure, and the store the emailed snapshot alone would flag raises none', () => {
    render();
    const text = tile().textContent;
    const pct = (Math.abs(ci5985.pct) * 100).toFixed(2) + '%';
    expect(ci5985.level).toBe('crit');
    expect(text).toContain(pct);                       // the card's number IS the evaluator's number
    expect(ci33222.level).toBe('ok');                  // settled truth for the second store is on target ...
    expect(text).not.toContain('Elgin');               // ... so no card, even though its emailed snapshot breaches
    // and the emailed snapshot really would have disagreed (guards the fixture, not the code)
    const snapOnly = evaluateCashIntegrity({ ...cashDs, ctrlRows: [] }, '33222');
    expect(snapOnly.pct).toBeLessThan(-0.005);
  });
});

describe('engine contracts the surfaces share', () => {
  const it1 = (o) => ({ severity: 'warn', dollars: 0, ...o });
  it('dedupeAlerts keeps the best of a store+cause group and never sums dollars', () => {
    const out = dedupeAlerts([
      it1({ id: 'finding-5-overtime', loc: '0000005', severity: 'warn', dollars: 300, title: 'a' }),
      it1({ id: 'finding-5-labor', loc: '5', severity: 'crit', dollars: 900, title: 'b' }),
      it1({ id: 'finding-6-overtime', loc: '6', severity: 'crit', dollars: 100, title: 'c' }),
    ]);
    expect(out.length).toBe(2);
    const five = out.find(o => String(o.loc).endsWith('5'));
    expect(five.id).toBe('finding-5-labor');
    expect(five.dollars).toBe(900);               // not 1,200
    expect(five.mergedCount).toBe(1);
  });
  it('the shared cash evaluator speaks for the cash cause even when a deposit finding\'s own estimate is bigger', () => {
    const out = dedupeAlerts([
      it1({ id: 'finding-5-cashOS', loc: '5', severity: 'crit', dollars: 108, title: 'cash' }),
      it1({ id: 'finding-5-deposit', loc: '5', severity: 'crit', dollars: 900, title: 'deposit' }),
    ]);
    expect(out.length).toBe(1);
    expect(out[0].id).toBe('finding-5-cashOS');
  });
  it('rankByDollars: a real dollar figure outranks none; ties break on severity', () => {
    const r = rankByDollars([it1({ id: 'z', loc: '1', severity: 'crit', dollars: 0 }), it1({ id: 'a', loc: '2', severity: 'info', dollars: 50 }), it1({ id: 'b', loc: '3', severity: 'crit', dollars: 50 })]);
    expect(r.map(x => x.id)).toEqual(['b', 'a', 'z']);
    // the one exception: a store-less critical (data health) leads, since every dollar below it is suspect
    const withStale = rankByDollars([it1({ id: 'a', loc: '2', severity: 'warn', dollars: 900 }), it1({ id: 'stale', severity: 'crit', dollars: 0 })]);
    expect(withStale[0].id).toBe('stale');
  });
  it('isUsableAlert refuses thin / fallback / missing / unverified / suspect values', () => {
    expect(isUsableAlert({ id: 'x' })).toBe(true);
    for (const basis of [{ thin: true }, { fallback: true }, { missing: true }, { unverified: true }]) expect(isUsableAlert({ id: 'x', basis })).toBe(false);
    expect(isUsableAlert({ id: 'x', suspect: true })).toBe(false);
  });
  it('causeOf maps the feed, findings and brief ids onto shared causes', () => {
    expect(causeOf({ id: 'finding-1-cashOS' })).toBe('cash');
    expect(causeOf({ id: 'finding-1-deposit' })).toBe('cash');
    expect(causeOf({ id: 'dt-1' })).toBe(causeOf({ id: 'finding-1-oepe' }));
    expect(causeOf({ briefId: 'DRAWER_OPENS' })).toBe(causeOf({ briefId: 'TRED_SPIKE' }));
  });
  it('buildAttentionFeed (what Needs Attention reads) is deduped, usable-only and dollar-ranked at the source', () => {
    const fs = [
      { rule: 'overtime', severity: 'crit', loc: '5', title: 'CRITICAL — OVERTIME', detail: 'x', dollars: 90, basis: { thin: false } },
      { rule: 'labor', severity: 'warn', loc: '5', title: 'WATCH — LABOR', detail: 'x', dollars: 400 },
      { rule: 'oepe', severity: 'warn', loc: '6', title: 'WATCH — OEPE', detail: 'x', dollars: 999, basis: { thin: true, days: 2 } },
      { rule: 'tpph', severity: 'warn', loc: '7', title: 'WATCH — THROUGHPUT', detail: 'x', dollars: 300 },
    ];
    const feed = buildAttentionFeed({ briefFindings: fs, storeName: l => 'S' + l, max: Infinity });
    expect(feed.map(i => i.loc)).toEqual(['7', '5']);        // loc 6 dropped (thin); loc 5's two labor findings are one; ranked by $
    expect(feed[1].id).toContain('overtime');               // the crit speaks for the cause; dollars are not summed
    expect(feed[1].dollars).toBe(90);
    expect(feed[1].mergedCount).toBe(1);
  });
  it('topAlertsFor(scope, n): scopes to locs, caps at n, reports total and hidden', () => {
    const items = Array.from({ length: 8 }, (_, i) => it1({ id: 'finding-' + (i + 1) + '-overtime', loc: String(i + 1), severity: 'crit', dollars: (i + 1) * 100, title: 'S' + (i + 1), detail: 'Averaging 6 hrs/day of OT. Second sentence.' }));
    const all = topAlertsFor({ items }, 3);
    expect(all.cards.map(c => c.loc)).toEqual(['8', '7', '6']);
    expect(all.total).toBe(8); expect(all.hidden).toBe(5);
    expect(all.cards[0].action).toBeTruthy();
    const mine = topAlertsFor({ items, locs: ['0000002', '4'] }, 5);
    expect(mine.cards.map(c => c.loc)).toEqual(['4', '2']);
    expect(mine.hidden).toBe(0);
  });
  it('owner 2026-12-17: a critical with no dollar figure always makes the top five, displacing the lowest non-critical', () => {
    const warns = Array.from({ length: 6 }, (_, i) => it1({ id: 'finding-' + (i + 1) + '-overtime', loc: String(i + 1), severity: 'warn', dollars: (i + 1) * 100, title: 'S' + (i + 1), detail: 'Averaging 6 hrs/day of OT.' }));
    const foodSafety = it1({ id: 'finding-20-foodsafety', loc: '20', severity: 'crit', title: 'Food safety miss', detail: 'Holding log missed.' });
    // the full ranked list still puts it last (no invented dollars) ...
    expect(rankByDollars([...warns, foodSafety]).at(-1).id).toBe('finding-20-foodsafety');
    // ... but the five cards carry it, in place of the smallest-dollar warn
    const top = topAlertsFor({ items: [...warns, foodSafety] }, 5);
    expect(top.cards.map(c => c.loc)).toEqual(['6', '5', '4', '3', '20']);
    expect(top.total).toBe(7); expect(top.hidden).toBe(2);
    // when criticals already fill every slot, nothing non-critical is left to displace
    const crits = Array.from({ length: 5 }, (_, i) => it1({ id: 'finding-' + (i + 31) + '-overtime', loc: String(i + 31), severity: 'crit', dollars: (i + 1) * 100, title: 'C' + i, detail: 'x.' }));
    const full = topAlertsFor({ items: [...crits, foodSafety] }, 5);
    expect(full.cards.every(c => c.dollars > 0)).toBe(true);
    expect(full.hidden).toBe(1);
  });
});

// ── the bell ────────────────────────────────────────────────────────────────────────────────────
describe('the bell -- DONE WHEN 5: the badge equals the unread alerts that pass the rules', () => {
  let container, root;
  const row = (id, o = {}) => ({ id, type: 'sync_failure', loc: null, severity: 'warn', title: 'T' + id, detail: null, link: 'analytics', resolve_key: null, payload: null, target_user_ids: null, read_at: null, created_at: new Date(Date.now() - 60000).toISOString(), ...o });
  beforeEach(() => { container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container); });
  afterEach(() => { act(() => { root.unmount(); }); container.remove(); });

  it('re-fired duplicates of one condition count once; read rows count zero; list and badge agree', async () => {
    mockAppRows = [
      // the same condition re-inserted five times by a producer that does not dedupe (the "99+" shape)
      ...[1, 2, 3, 4, 5].map(i => row('dup' + i, { resolve_key: 'stale:lifelenz', title: 'LifeLenz stale', created_at: new Date(Date.now() - i * 60000).toISOString() })),
      row('other', { resolve_key: 'stale:qsr', title: 'QSR stale' }),
      row('read', { read_at: new Date().toISOString(), title: 'Already read' }),
    ];
    await act(async () => { root.render(React.createElement(NotificationBell, { myId: 'me', onOpenModal: NOOP })); });
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });
    const badge = [...container.querySelectorAll('span')].find(s => /^\d+\+?$/.test(s.textContent.trim()));
    expect(badge && badge.textContent).toBe('2');
    await act(async () => { container.querySelector('button[title="Notifications"]').click(); await Promise.resolve(); await Promise.resolve(); });
    const rows = [...document.body.querySelectorAll('[data-notif-row]')];
    const unreadShown = rows.filter(r => !/Already read/.test(r.textContent));
    expect(unreadShown.length).toBe(2);                       // == the badge
    expect([...document.body.querySelectorAll('[data-notif-row]')].filter(r => r.textContent.includes('LifeLenz stale')).length).toBe(1);
    // a row with no resolve_key is a distinct event and is never merged on a guess
    expect(dedupeNotifications([row('a', { title: 'same' }), row('b', { title: 'same' })]).length).toBe(2);
  });
});

// ── the Daily Brief vs the DT Speed of Service report ───────────────────────────────────────────
describe('Daily Brief -- DONE WHEN 3: OEPE comes from the same source as the DT Speed of Service report', () => {
  let container, root;
  beforeEach(() => { container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container); });
  afterEach(() => { act(() => { root.unmount(); }); container.remove(); });

  const DAY = '2026-12-09';
  // 10s of parked/store time on every car: the old Brief formula (Σuntilserve/Σcars) reads 10s high.
  const dar = (loc, slot, avgSec, cnt) => ({
    loc, dt: DAY, hour_slot: slot, product_sales: cnt * 12, proj_sales_dollars: cnt * 12,
    dt_untilserve: (avgSec + 10) * 1000 * cnt, dt_untilstore: 10 * 1000 * cnt, dt_heldtime: 0, dt_trans_cnt: cnt,
    fc_untilserve: 0, fc_trans_cnt: 0, mfy1_untilserve: 0, mfy1_trans_cnt: 0, mfy2_untilserve: 0, mfy2_trans_cnt: 0, bev_untilserve: 0, bev_trans_cnt: 0,
  });
  const ROWS = [dar('3708', '07:00', 180, 20), dar('3708', '08:00', 200, 30), dar('5183', '07:00', 150, 40)];

  function briefFor(rows, ds = {}) {
    let map = null;
    const Probe = () => { map = useBriefDarByLoc(new Date(DAY + 'T12:00:00Z'), rows); return null; };
    act(() => { root.render(React.createElement(Probe)); });
    return computeMorningBrief({ loaded: true, ...ds }, new Date(DAY + 'T12:00:00'), map, {}, ['3708', '5183']);
  }

  it('matches what dt-sos renders for the same stores and day, within 1 second', async () => {
    const brief = briefFor(ROWS);
    const byLoc = Object.fromEntries(brief.stores.map(s => [s.loc, s.oepe]));
    // dt-sos, same rows, one store at a time (its own per-store figure)
    const dtSos = async (loc) => {
      mockDtRows = ROWS.filter(r => r.loc === loc);
      const c = document.createElement('div'); document.body.appendChild(c);
      const r = createRoot(c);
      await act(async () => { r.render(React.createElement(DTSpeedOfServicePanel, { stores: [{ loc }], onClose: NOOP, userRole: 'admin' })); });
      for (let i = 0; i < 12; i++) await act(async () => { await new Promise(res => setTimeout(res, 5)); });
      const txt = c.textContent;
      act(() => { r.unmount(); }); c.remove();
      return txt;
    };
    for (const loc of ['3708', '5183']) {
      const txt = await dtSos(loc);
      const shown = [...txt.matchAll(/(\d{3})s/g)].map(m => Number(m[1]));
      expect(byLoc[loc]).toBeGreaterThan(0);
      expect(shown.some(v => Math.abs(v - byLoc[loc]) <= 1)).toBe(true);
    }
    expect(byLoc['3708']).toBe(192);   // (180*20 + 200*30) / 50 -- NOT 202, the old Σuntilserve/Σcars figure
    expect(byLoc['5183']).toBe(150);
  });

  it('never shows "OEPE 0s": all-zero 3-Peaks rows and no DAR read as no data', () => {
    const brief = briefFor([], { peaksSvcRows: [{ loc: '3708', date: new Date(DAY + 'T00:00:00'), oepe: 0, kvst: 0 }] });
    expect(brief.stores.find(s => s.loc === '3708').oepe).toBeNull();
  });

  it('(e) a Daily Glimpse from a different week is not borrowed for the day', () => {
    const weekAgo = new Date('2026-12-02T00:00:00');
    const brief = briefFor([], { glimpseRows: [{ loc: '3708', date: weekAgo, oepe: 333, kvst: 90, parkedPct: .2, allNetSales: 9000 }] });
    const s = brief.stores.find(x => x.loc === '3708');
    expect(s.oepe).toBeNull();
    expect(s.hasGlimpse).toBe(false);
  });

  it('(a) drawer opens + a large refund + a T-Red spike on one store are ONE register flag, with the rest folded in', () => {
    const date = new Date(DAY + 'T00:00:00');
    const brief = briefFor(ROWS, { ctrlRows: [{ loc: '3708', date, drawerOpens: 12, refundAmt: 140, tRedAPct: 0.04 }], opsCashRows: [] });
    const s = brief.stores.find(x => x.loc === '3708');
    const register = s.flags.filter(f => ['DRAWER_OPENS', 'REFUND_OVERRING', 'TRED_SPIKE'].includes(f.id));
    expect(register.length).toBe(1);
    expect(register[0].merged.length).toBeGreaterThan(0);
    expect(brief.summary.totalFlags).toBe(brief.stores.reduce((n, st) => n + st.flags.length, 0));
  });
});
