// @vitest-environment happy-dom
// @ts-nocheck
// Owner report 2026-12-16 (screenshot): "the momentum watch is not current. list Nov 10-17" — the
// banner read "Pauls Valley — sales up +22.1% vs LY (2 weeks running) (Nov 10–Nov 17)" on Dec 16.
//
// ROOT CAUSE (see swing-feed.js's buildSwingFeedFromDs header): the feed read ONE array
// (ds.qsrActSummaryRows) with each row's OWN lySales. Every post-2026-11-17 row is a compliance-
// pause TAIL row (LifeLenz / dar_rows via withDarAutoFallback) with lySales = 0, pctSeries drops
// base-0 weeks, so the newest week that survived was the last one the paused pull stamped with LY
// — and swingFeedFreshness read "ok" because the rows themselves run to yesterday.
//
// Standard (dispatch-qsr-act-summary-dar-manual-fallback-2026-12-14.test.js): real numbers out of
// the fallback path, through the real consumer, failing if the wiring is reverted. The first block
// REPRODUCES the bug with the legacy entry point so the fix is provably the thing that changes it.
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import fs from 'node:fs';
import path from 'node:path';
import { buildSwingFeed, buildSwingFeedFromDs, swingFeedFreshness, swingWindowAgeDays, SWING_MAX_WINDOW_AGE_DAYS } from '../engine/swing-feed.js';
import { SWING_DEFAULTS } from '../engine/swing-detect.js';
import { SwingAlarm } from '../components/SwingAlarm.js';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const NOW = new Date('2026-12-16T12:00:00');          // business date Dec 16 -> last CLOSED day Dec 15
const iso = (d) => d.toISOString().slice(0, 10);
const addIso = (k, n) => { const d = new Date(k + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return iso(d); };
const days = (from, to) => { const out = []; for (let k = from; k <= to; k = addIso(k, 1)) out.push(k); return out; };

// Pauls Valley: LY is a flat $10,000 / 800 guests a day. This year runs flat through Nov 3, +22.1% Nov 4-17 (the
// frozen window the owner saw), +5% Nov 18-Dec 1 (no run), and +30% from Dec 2 (the CURRENT story).
const LOC = '31357';
const LY_SALES = 10000, LY_GC = 800;
const curSales = (k) => k <= '2026-11-03' ? 10000 : k <= '2026-11-17' ? 12210 : k <= '2026-12-01' ? 10500 : 13000;
const curGc = (k) => k <= '2026-11-03' ? 800 : k <= '2026-11-17' ? 928 : k <= '2026-12-01' ? 840 : 1000;

// Rollup rows (qsr_daily_activity_rollup, through Nov 17) carry their OWN LY. The 11-17 pull was
// partial (the real-data trap autoFirstDaily's PARTIAL_LY_FRACTION guard exists for): own LY $3,000.
const rollupRows = (loc = LOC) => days('2026-10-18', '2026-11-17').map(k => ({
  loc, date: new Date(k + 'T00:00:00'), sales: curSales(k), allNetSales: curSales(k), gc: curGc(k),
  lySales: k === '2026-11-17' ? 3000 : LY_SALES, lyGc: LY_GC,
}));
// The compliance-pause tail (withDarAutoFallback -> LifeLenz/dar_rows): real current numbers, NO LY.
const tailRows = (loc = LOC) => days('2026-11-18', '2026-12-15').map(k => ({
  loc, date: new Date(k + 'T00:00:00'), sales: curSales(k), allNetSales: curSales(k), gc: curGc(k),
  lySales: 0, lyGc: 0,
}));
// loadQsrActLyShadow's rows: the 364-day-back rollup days, stamped on the LAST-YEAR date.
const lyShadow = (loc = LOC) => days('2026-10-18', '2026-12-15').map(k => ({
  loc, date: new Date(addIso(k, -364) + 'T00:00:00'), sales: LY_SALES, allNetSales: LY_SALES, gc: LY_GC, _isLyShadow: true,
}));
const dsOf = (extra = {}) => ({ qsrActSummaryRows: [...rollupRows(), ...tailRows()], qsrActLyRows: lyShadow(), ...extra });

describe('REPRODUCTION — the legacy single-array feed anchors on the last week that carried its own LY', () => {
  it('buildSwingFeed(ds.qsrActSummaryRows) reports the Nov 10–Nov 17 window and swingFeedFreshness says "ok"', () => {
    const rows = [...rollupRows(), ...tailRows()];
    const items = buildSwingFeed(rows, { now: NOW, storeName: () => 'Pauls Valley-Ballard Rd' });
    expect(items).toHaveLength(1);
    expect(items[0].swing.to).toBe('2026-11-17');                  // a month old, shown as current
    expect(items[0].swing.from).toBe('2026-11-10');
    // The existing freshness guard (#224/#229) cannot see it: rows run through yesterday.
    const f = swingFeedFreshness(rows, { now: NOW });
    expect(f.severity).toBe('ok');
  });
});

describe('buildSwingFeedFromDs — current weeks, matched-day vs LY, same thresholds', () => {
  it('evaluates the most recent closed weeks (Dec 8–Dec 15) with real numbers from the fallback tail + LY shadow', () => {
    const { items, currentRows, suppressedStale } = buildSwingFeedFromDs(dsOf(), { now: NOW, storeName: () => 'Pauls Valley-Ballard Rd' });
    expect(suppressedStale).toBe(0);
    expect(items).toHaveLength(1);
    const sw = items[0].swing;
    expect(sw.to).toBe('2026-12-15');
    expect(sw.from).toBe('2026-12-08');
    expect(sw.run).toBe(2);
    expect(sw.rule).toBe('sustained-up');
    // two weeks x 7 days x ($13,000 - $10,000)
    expect(sw.dollars).toBe(42000);
    expect(sw.pct).toBeCloseTo(30, 6);
    expect(sw.guestPct).toBeCloseTo(25, 6);                        // 1000 vs 800 a day
    expect(items[0].title).toMatch(/up \+30\.0% vs LY \(2 weeks running\)/);
    expect(items[0].detail).toMatch(/2026-12-08 → 2026-12-15/);
    // Freshness is measured over the feed's own current-value legs: newest day is the last closed day.
    expect(currentRows.map(r => iso(r.date))).toEqual(['2026-12-15']);
    expect(swingFeedFreshness(currentRows, { now: NOW }).severity).toBe('ok');
  });

  it('detection thresholds are untouched (same SWING_DEFAULTS, same detectSwing)', () => {
    expect(SWING_DEFAULTS).toEqual({ critPct: -10, warnPct: -8, spikePct: -13, minRun: 2, upCritPct: 15, upWarnPct: 12 });
  });

  it('the Nov 17 partial own-LY ($3,000) no longer poisons a window: it resolves to the 364-day shadow ($10,000)', () => {
    // Evaluate AS OF Nov 18 so Nov 10-17 is the newest window. If the partial own-LY leaked in,
    // the Nov 17 week would read far above +22.1%.
    const out = buildSwingFeedFromDs({ qsrActSummaryRows: rollupRows(), qsrActLyRows: lyShadow() },
      { now: new Date('2026-11-18T12:00:00') });
    expect(out.items).toHaveLength(1);
    expect(out.items[0].swing.to).toBe('2026-11-17');
    expect(out.items[0].swing.pct).toBeCloseTo(22.1, 6);
  });

  it('NEVER presents a month-old window as current: no LY for the tail -> the stale Nov window is suppressed, not shown', () => {
    const ds = { qsrActSummaryRows: [...rollupRows(), ...tailRows()], qsrActLyRows: [] };   // shadow not loaded / empty
    const { items, suppressedStale } = buildSwingFeedFromDs(ds, { now: NOW });
    expect(items).toEqual([]);
    expect(suppressedStale).toBe(1);                              // the Nov 10-17 run existed, was refused as stale
  });

  it('matched-day: a week with a day that has no LY is NOT summed against a partial base', () => {
    // Dec 12 loses its LY day -> the Dec 15 week is incomplete (6/7 matched) and is skipped.
    const shadow = lyShadow().filter(r => iso(r.date) !== addIso('2026-12-12', -364));
    const { items } = buildSwingFeedFromDs({ qsrActSummaryRows: [...rollupRows(), ...tailRows()], qsrActLyRows: shadow }, { now: NOW });
    // Remaining weeks: Dec 8 (+30%), Dec 1 (+5%) -> no 2-week run; crucially nothing off 6 days vs 6 days labelled Dec 15.
    expect(items.every(i => i.swing.to !== '2026-12-15')).toBe(true);
  });

  it('an evaluable window up to SWING_MAX_WINDOW_AGE_DAYS old is still shown (one skipped week), older is suppressed', () => {
    expect(SWING_MAX_WINDOW_AGE_DAYS).toBe(7);
    const build = (loseLy) => {
      const shadow = lyShadow().filter(r => !loseLy.includes(iso(r.date)));
      const tail = tailRows().map(r => iso(r.date) >= '2026-11-18' ? { ...r, sales: 13000, allNetSales: 13000 } : r);
      return buildSwingFeedFromDs({ qsrActSummaryRows: [...rollupRows(), ...tail], qsrActLyRows: shadow }, { now: NOW });
    };
    // Lose one LY day in the Dec 15 week -> newest complete matched week ends Dec 8 (age 7) -> shown.
    const ok = build([addIso('2026-12-12', -364)]);
    expect(ok.items).toHaveLength(1);
    expect(ok.items[0].swing.to).toBe('2026-12-08');
    expect(swingWindowAgeDays('2026-12-08', { now: NOW })).toBe(7);
    // Lose one LY day in BOTH the Dec 15 and Dec 8 weeks -> newest ends Dec 1 (age 14) -> suppressed.
    const stale = build([addIso('2026-12-12', -364), addIso('2026-12-05', -364)]);
    expect(stale.items).toEqual([]);
    expect(stale.suppressedStale).toBe(1);
  });

  it('a genuinely frozen feed (rows stop Nov 17, nothing else) yields no alarm and freshness goes crit', () => {
    const { items, currentRows } = buildSwingFeedFromDs({ qsrActSummaryRows: rollupRows(), qsrActLyRows: lyShadow() }, { now: NOW });
    expect(items).toEqual([]);
    const f = swingFeedFreshness(currentRows, { now: NOW });
    expect(f.severity).toBe('crit');
    expect(f.staleDays).toBe(28);
  });

  it('the Sales Ledger leg feeds the alarm too when the DAR tail has nothing (auto-first chain, not one array)', () => {
    const ds = { qsrActSummaryRows: rollupRows(), qsrActLyRows: lyShadow(),
      salesLedgerRows: days('2026-11-18', '2026-12-15').map(k => ({ loc: LOC, date: new Date(k + 'T00:00:00'),
        allNetSales: curSales(k), gc: curGc(k), allNetSalesLY: LY_SALES })) };
    const { items } = buildSwingFeedFromDs(ds, { now: NOW });
    expect(items).toHaveLength(1);
    expect(items[0].swing.to).toBe('2026-12-15');
    expect(items[0].swing.pct).toBeCloseTo(30, 6);
  });

  it('allowedLocs (View As Role) scopes stores', () => {
    const other = '3708';
    const ds = { qsrActSummaryRows: [...rollupRows(), ...tailRows(), ...rollupRows(other), ...tailRows(other)],
      qsrActLyRows: [...lyShadow(), ...lyShadow(other)] };
    const all = buildSwingFeedFromDs(ds, { now: NOW });
    expect(all.items.map(i => i.loc).sort()).toEqual([other, LOC].sort());
    const scoped = buildSwingFeedFromDs(ds, { now: NOW, allowedLocs: new Set([LOC]) });
    expect(scoped.items.map(i => i.loc)).toEqual([LOC]);
  });
});

describe('buildSwingFeedFromDs — a missing week is a series break (review fix 1)', () => {
  // Everything from Nov 18 on runs +30% so every matched week is a "up" week; only the holes differ.
  const build = (loseLyDays) => {
    const shadow = lyShadow().filter(r => !loseLyDays.includes(iso(r.date)));
    const tail = tailRows().map(r => ({ ...r, sales: 13000, allNetSales: 13000 }));
    return buildSwingFeedFromDs({ qsrActSummaryRows: [...rollupRows(), ...tail], qsrActLyRows: shadow }, { now: NOW });
  };
  const ly = (k) => addIso(k, -364);

  it('a hole in the middle ends the run: Dec 15 + Dec 8 are "2 weeks running", NOT 3+ reaching across the Dec 1 gap to Nov 24', () => {
    const out = build([ly('2026-11-28')]);                          // Nov 25-Dec 1 week loses a LY day -> 6/7 -> hole
    expect(out.items).toHaveLength(1);
    const sw = out.items[0].swing;
    expect(sw.to).toBe('2026-12-15');
    expect(sw.from).toBe('2026-12-08');                              // would be 2026-11-10 or so if the hole were stepped over
    expect(sw.run).toBe(2);
    expect(out.items[0].title).toMatch(/\(2 weeks running\)/);
    expect(sw.dollars).toBe(42000);                                  // two weeks only, nothing from beyond the hole
  });

  it('weeks ending Dec 8 and Nov 24 with the Dec 1 week missing are NOT consecutive: no run, no alarm', () => {
    // Dec 15 week also a hole -> newest evaluable week is Dec 8; Dec 1 is a hole; Nov 24 is evaluable but not adjacent.
    const out = build([ly('2026-12-12'), ly('2026-11-28')]);
    expect(out.items).toEqual([]);                                   // reverted (hole skipped): 2+ "consecutive" up weeks -> a false item
    expect(out.evaluable).toBe(0);                                   // a lone newest week cannot be judged on a run
  });

  it('an unbroken run is unaffected by the break rule (control)', () => {
    const out = build([]);
    expect(out.items[0].swing.to).toBe('2026-12-15');
    expect(out.items[0].swing.run).toBe(6);                          // every adjacent week back to the week ending Nov 10 is up >= 12%
    expect(out.items[0].swing.from).toBe('2026-11-10');
  });
});

describe('buildSwingFeedFromDs — guest legs use the same matched days as sales (review optional)', () => {
  it('a 7/7 sales week with a guest-count day missing carries NO guest figure, not a 6-day guest ratio', () => {
    // Dec 9-15 guests run 1200 (+50% vs LY) except Dec 12, which has no guest count at all.
    const rows = [...rollupRows(), ...tailRows()].map(r => iso(r.date) === '2026-12-12' ? { ...r, gc: 0 }
      : iso(r.date) >= '2026-12-09' ? { ...r, gc: 1200 } : r);
    const shadow = lyShadow();                                       // LY guests present on every day
    const out = buildSwingFeedFromDs({ qsrActSummaryRows: rows, qsrActLyRows: shadow }, { now: NOW });
    expect(out.items).toHaveLength(1);
    expect(out.items[0].swing.to).toBe('2026-12-15');
    expect(out.items[0].swing.pct).toBeCloseTo(30, 6);               // sales unaffected
    // Dec 8 week has full guests (+25%); the Dec 15 week has 6/7 -> no guest figure. A 6-day ratio would read +50% and average to +37.5%.
    expect(out.items[0].swing.guestPct).toBeCloseTo(25, 6);
  });
});

describe('buildSwingFeedFromDs — noCurrentWindow state (review fix 2)', () => {
  it('true when stores are in scope but none has a recent run of full matched weeks (frozen at Nov 17 + no LY tail)', () => {
    const out = buildSwingFeedFromDs({ qsrActSummaryRows: rollupRows(), qsrActLyRows: lyShadow() }, { now: NOW });
    expect(out.items).toEqual([]);
    expect(out.scoped).toBe(1);
    expect(out.evaluable).toBe(0);
    expect(out.noCurrentWindow).toBe(true);
  });
  it('false when a current window is evaluable (even if it fires nothing)', () => {
    const quiet = buildSwingFeedFromDs({ qsrActSummaryRows: [...rollupRows(), ...tailRows().map(r => ({ ...r, sales: 10000, allNetSales: 10000 }))], qsrActLyRows: lyShadow() }, { now: NOW });
    expect(quiet.items).toEqual([]);
    expect(quiet.evaluable).toBe(1);
    expect(quiet.noCurrentWindow).toBe(false);
    expect(buildSwingFeedFromDs(dsOf(), { now: NOW }).noCurrentWindow).toBe(false);
  });
  it('false when nothing is loaded or nothing is in scope (no data is not a "cannot compare" claim)', () => {
    expect(buildSwingFeedFromDs({}, { now: NOW }).noCurrentWindow).toBe(false);
    expect(buildSwingFeedFromDs(dsOf(), { now: NOW, allowedLocs: new Set(['99999']) }).noCurrentWindow).toBe(false);
  });
});

describe('SwingAlarm banner — through the real component', () => {
  let container, root;
  beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(NOW); });
  afterEach(() => {
    vi.useRealTimers();
    if (root) act(() => root.unmount());
    if (container) container.remove();
    container = root = undefined;
  });
  const mount = (props) => {
    container = document.createElement('div'); document.body.appendChild(container);
    root = createRoot(container);
    act(() => root.render(React.createElement(SwingAlarm, { acks: {}, onAck: () => {}, onOpenPanel: () => {}, ...props })));
  };

  it('feed -> banner: shows the CURRENT Dec window, not Nov 10–Nov 17', () => {
    const feed = buildSwingFeedFromDs(dsOf(), { now: NOW, storeName: () => 'Pauls Valley-Ballard Rd' });
    mount({ items: feed.items, freshness: swingFeedFreshness(feed.currentRows, { now: NOW }) });
    const t = container.textContent;
    expect(t).toMatch(/MOMENTUM WATCH/);
    expect(t).toMatch(/up \+30\.0% vs LY/);
    expect(t).toMatch(/\(Dec 8–Dec 15\)/);
    expect(t).not.toMatch(/Nov 10/);
    expect(t).not.toMatch(/old window|frozen data|not current/);
  });

  it('with no current LY the banner HIDES (no month-old window) and the quiet pause pill carries the explanation', () => {
    const feed = buildSwingFeedFromDs({ qsrActSummaryRows: rollupRows(), qsrActLyRows: lyShadow() }, { now: NOW });
    mount({ items: feed.items, freshness: swingFeedFreshness(feed.currentRows, { now: NOW }) });
    expect(container.textContent).not.toMatch(/MOMENTUM WATCH/);
    expect(container.textContent).toMatch(/DAR paused — data as of Nov 17/);
  });

  it('silent-hide fix: with no current window the alarm SAYS so in a small muted line (no banner, no emoji), next to the pause pill', () => {
    const feed = buildSwingFeedFromDs({ qsrActSummaryRows: rollupRows(), qsrActLyRows: lyShadow() }, { now: NOW });
    mount({ items: feed.items, noCurrentWindow: feed.noCurrentWindow, freshness: swingFeedFreshness(feed.currentRows, { now: NOW }) });
    const line = container.querySelector('[data-testid="swing-no-window"]');
    expect(line).not.toBeNull();
    expect(line.textContent).toMatch(/no full recent week with last-year numbers to compare/);
    expect(line.textContent).not.toMatch(/[\u{1F300}-\u{1FAFF}\u2600-\u27BF]/u);
    expect(container.textContent).not.toMatch(/MOMENTUM WATCH/);
    expect(container.textContent).toMatch(/DAR paused — data as of Nov 17/);
  });
  it('the muted line is absent when the feed is simply quiet, and absent when a real banner is showing', () => {
    mount({ items: [], noCurrentWindow: false });
    expect(container.querySelector('[data-testid="swing-no-window"]')).toBeNull();
    act(() => root.unmount()); container.remove();
    const feed = buildSwingFeedFromDs(dsOf(), { now: NOW });
    mount({ items: feed.items, noCurrentWindow: feed.noCurrentWindow });
    expect(container.textContent).toMatch(/MOMENTUM WATCH/);
    expect(container.querySelector('[data-testid="swing-no-window"]')).toBeNull();
  });

  it('defense in depth: handed an old window anyway, the banner says how old it is and greys out', () => {
    const rows = [...rollupRows(), ...tailRows()];
    const legacy = buildSwingFeed(rows, { now: NOW, storeName: () => 'Pauls Valley-Ballard Rd' });
    mount({ items: legacy, freshness: swingFeedFreshness(rows, { now: NOW }) });
    const t = container.textContent;
    expect(t).toMatch(/\(Nov 10–Nov 17\)/);
    expect(t).toMatch(/window ended 28 days ago, not current/);
    expect(t).toMatch(/MOMENTUM WATCH \(old window\)/);
  });
});

describe('App wiring (revert guard)', () => {
  const app = fs.readFileSync(path.resolve(__dirname, '../app/App.js'), 'utf8');
  it('App builds the alarm from the whole ds via buildSwingFeedFromDs, and freshness from its currentRows', () => {
    expect(app).toMatch(/buildSwingFeedFromDs\(ds, \{[^}]*allowedLocs: aagAllowedLocs/);
    expect(app).toMatch(/swingFeedFreshness\(swingState\.currentRows\)/);
    // the single-array path that caused the bug must not come back
    expect(app).not.toMatch(/\bbuildSwingFeed\(/);
  });
  it('App passes the no-current-window state from the feed into SwingAlarm (and the catch fallback carries it)', () => {
    expect(app).toMatch(/h\(SwingAlarm, \{[^]*?noCurrentWindow: swingState\.noCurrentWindow/);
    expect(app).toMatch(/return \{ items: \[\], currentRows: \[\], suppressedStale: 0, noCurrentWindow: false \}/);
  });
  it('the memo re-runs when the LY shadow and the auto-first legs land (lazy fill must not leave a stale result)', () => {
    const memo = app.slice(app.indexOf('const swingState = React.useMemo'), app.indexOf('const swingItems = swingState.items'));
    for (const dep of ['qsrActSummaryRows', 'qsrActLyRows', 'salesLedgerRows', 'lifelenzDarDailyRows', 'laborRows', 'darManualDailyRows']) {
      expect(memo).toContain('ds?.' + dep);
    }
  });
});
