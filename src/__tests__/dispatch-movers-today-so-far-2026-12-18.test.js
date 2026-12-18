// @vitest-environment happy-dom
// @ts-nocheck
// v6.249 -- Movers becomes a real "Today so far" snapshot again: each store's sales through the last COMPLETE
// LifeLenz hour of the current 4am business day vs the same weekday last year (364 days, trading basis) through the
// SAME hour; before ~8 AM it falls back to the last closed day, labeled Yesterday.
process.env.TZ = 'America/Chicago';           // businessDate() is local-clock based; the stores are Central
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import { todaySoFar, completeHoursByStore, lyThrough, MIN_THROUGH_HOUR } from '../engine/movers-today.js';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const LOCS = ['3708', '6178', '5985'];
let LY_ROWS = [];
vi.mock('../lib/supabase.js', async (importOriginal) => {
  const actual = await importOriginal();
  return { ...actual, loadQsrRawItemDetail: () => Promise.resolve([]), loadQsrVarianceStat: () => Promise.resolve([]),
    loadDailyActivityRange: () => Promise.resolve(LY_ROWS) };
});
const { AtAGlance } = await import('../views/at-a-glance.js');
const h = React.createElement;

// Central (CST, UTC-6 in December) wall-clock -> Date
const ct = (y, mo, d, hh, mm = 0) => new Date(Date.UTC(y, mo - 1, d, hh + 6, mm));

// One store-hour of LifeLenz DAR. startCT = Chicago clock hour the hour STARTS (4 = 4-5 AM = slot end 5).
function llHour(loc, dt, dayStartUTC, startCT, sales, pulledAt, extra = {}) {
  const startMs = dayStartUTC + (startCT - 0) * 3600e3;
  return { loc: '000' + loc, dt, startTime: new Date(startMs).toISOString(), netSales: sales, transactions: Math.round(sales / 10), missingActuals: false,
    avgDtServiceTime: 200 + (loc === '6178' ? 60 : 0), updatedAt: pulledAt.toISOString(), ...extra };
}
// Dec 18 2026 00:00 Chicago in UTC ms
const DEC18_0 = Date.UTC(2026, 11, 18, 6), DEC17_0 = Date.UTC(2026, 11, 17, 6);
// hours CT 4..lastStartCT, 100/hr from 6 AM, 0 before (closed overnight, flagged missing_actuals like the real feed)
function todayRows(lastStartCT, pulledAt, perHour = { 3708: 100, 6178: 100, 5985: 100 }) {
  const out = [];
  for (const loc of LOCS) for (let c = 4; c <= lastStartCT; c++) {
    const open = c >= 6;
    out.push(llHour(loc, '2026-12-18', DEC18_0, c, open ? perHour[loc] : 0, pulledAt, open ? {} : { missingActuals: true }));
  }
  return out;
}
// LY day 2025-12-19 (Fri, 364 days before Fri 2026-12-18). hour_slot = END of the hour. 60 per hour for slots 07..23,
// plus a SPIKE in slot 11:00 that must NOT count when the through-hour is 10.
function lyRows() {
  const out = [];
  for (const loc of LOCS) for (let hr = 5; hr <= 28; hr++) {
    out.push({ loc: '000' + loc, dt: '2025-12-19', hour_slot: String(hr).padStart(2, '0') + ':00', product_sales: hr === 11 ? 5000 : (hr >= 7 && hr <= 23 ? 60 : 0) });
  }
  return out;
}

describe('engine: what counts as a complete hour', () => {
  it('a partially-landed hour (pull ran before it ended) is excluded', () => {
    const pulled = ct(2026, 12, 18, 10, 30);                 // pulled 10:30 -> the 10-11 AM hour has NOT ended
    const rows = todayRows(10, pulled);                      // rows for CT hours 4..10 (slot ends 5..11)
    const per = completeHoursByStore(rows, { dt: '2026-12-18' });
    expect(per.get('3708').through).toBe(10);                // through the 9-10 AM hour only
    expect(per.get('3708').sales).toBe(400);                 // hours 6,7,8,9 x 100 -- not the 5th
  });
  it('a hole (missing row) stops the run; a missing_actuals zero AFTER first sales stops it too', () => {
    const pulled = ct(2026, 12, 18, 12);
    let rows = todayRows(9, pulled).filter(r => !(r.loc === '0003708' && r.startTime === new Date(DEC18_0 + 8 * 3600e3).toISOString()));
    expect(completeHoursByStore(rows, { dt: '2026-12-18' }).get('3708').through).toBe(8);     // hole at CT 8 -> through slot 8
    rows = todayRows(9, pulled).map(r => (r.loc === '0006178' && r.startTime === new Date(DEC18_0 + 8 * 3600e3).toISOString() ? { ...r, netSales: 0, missingActuals: true } : r));
    expect(completeHoursByStore(rows, { dt: '2026-12-18' }).get('6178').through).toBe(8);
  });
  it('LY through-hour uses END-of-hour slots: slot 10:00 counts, 11:00 does not', () => {
    const m = lyThrough(lyRows(), 10);
    expect(m.get('3708').atH).toBe(60 * 4);                  // slots 07..10
    expect(m.get('3708').full).toBe(60 * 16 + 5000);         // 07..23 minus the spiked 11, plus the spike
  });
});

describe('engine: today vs yesterday', () => {
  it('2 hours in (before 8 AM) -> falls back to yesterday', () => {
    const now = ct(2026, 12, 18, 7, 15);
    const r = todaySoFar({ llRows: todayRows(6, ct(2026, 12, 18, 7, 6)), lyRows: lyRows(), locs: LOCS, now });
    expect(r.mode).toBe('yesterday');
  });
  it('6 complete hours -> same-hour comparison against the SAME hours last year, no -9x%', () => {
    const now = ct(2026, 12, 18, 11, 15);
    const r = todaySoFar({ llRows: todayRows(9, ct(2026, 12, 18, 11, 6)), lyRows: lyRows(), locs: LOCS, now });
    expect(r.mode).toBe('today');
    expect(r.through).toBe(10);
    expect(r.asOfLabel).toBe('10 AM');
    expect(r.lyDate).toBe('2025-12-19');
    const s = r.perStore.find(p => p.loc === '3708');
    expect(s.cur).toBe(400);                                 // CT hours 6..9 = slots 7..10 = 4 hours x 100
    expect(s.ly).toBe(240);                                  // LY slots 07..10, NOT the 11:00 spike
    expect(s.salesVsLYPct).toBeCloseTo((400 - 240) / 240 * 100, 6);
    expect(r.perStore.every(p => p.salesVsLYPct > -90)).toBe(true);
  });
  it('2 AM is still yesterday\'s business day', () => {
    const now = ct(2026, 12, 18, 2, 5);
    const rows = [];
    for (const loc of LOCS) for (let c = 4; c <= 25; c++) {     // Dec 17 business day: CT clock 4:00 Dec 17 .. 01:00 Dec 18
      rows.push(llHour(loc, '2026-12-17', DEC17_0, c, c >= 6 ? 100 : 0, ct(2026, 12, 18, 2, 3)));
    }
    const r = todaySoFar({ llRows: rows, lyRows: [], locs: LOCS, now });
    expect(r.dt).toBe('2026-12-17');
    expect(r.lyDate).toBe('2025-12-18');
  });
});


describe('real Home: the Movers strip', () => {
  let container, root;
  beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }); LY_ROWS = lyRows(); });
  afterEach(() => { vi.useRealTimers(); if (root) act(() => { root.unmount(); }); container?.remove(); container = root = null; });

  // Closed-day (Dec 17) rows so the Yesterday count/fallback has something real.
  const closed = () => LOCS.map(loc => ({ loc, date: new Date(2026, 11, 17), sales: 4000, gc: 400 }));
  const lyClosed = () => LOCS.map(loc => ({ loc, date: new Date(2025, 11, 18), sales: 5000, gc: 500 }));   // 364 days before 12-17
  async function render(now, llRows) {
    vi.setSystemTime(now);
    container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container);
    const d = new Date(2026, 11, 17);
    await act(async () => {
      root.render(h(AtAGlance, {
        stores: LOCS.map(loc => ({ loc })), settings: { weekStartDay: 3 }, userEvents: [], lockedProjections: {},
        dateRange: { s: d, e: d, label: 'Custom' },
        ds: { loaded: true, qsrActSummaryRows: closed(), qsrActLyRows: lyClosed(), salesLedgerRows: [], lifelenzDarRows: llRows },
        onOpenStore() {}, onCoachingSaved() {}, onOpenProjections() {}, onOpenPVSA() {}, onOpenBrief() {}, onNav() {}, onOpenModal() {},
      }));
    });
    await act(async () => { await Promise.resolve(); });
    return container.textContent;
  }

  it('6 complete hours: header "Today so far", exact same-hour caption, +% vs same hours LY, closed-day count labeled Yesterday', async () => {
    const t = await render(ct(2026, 12, 18, 11, 15), todayRows(9, ct(2026, 12, 18, 11, 6), { 3708: 100, 6178: 100, 5985: 50 }));
    expect(t).toContain('Today so far');
    expect(t).toContain('Today through 10 AM vs Fri, Dec 19, 2025 through 10 AM');
    expect(t).toContain('▲');                                  // +66% stores
    expect(t).not.toMatch(/-9\d\.\d+%/);
    expect(t).toMatch(/Yesterday: \d+ of \d+ comparable stores behind LY/);
    expect(t).not.toContain('Yesterday’s Movers');
  });

  it('2 hours in: falls back to the last closed day and says Yesterday, not Today', async () => {
    const t = await render(ct(2026, 12, 18, 7, 15), todayRows(6, ct(2026, 12, 18, 7, 6)));
    expect(t).not.toContain('Today so far');
    expect(t).toContain('Yesterday’s Movers');
    expect(t).toContain('as of Dec 17');
  });
});
