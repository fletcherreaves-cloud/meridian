// @vitest-environment happy-dom
// @ts-nocheck
// Wren's finding #1 (CRITICAL), memory/finding-dar-pause-ripple-audit-2026-12-12.md: the Swing
// Alarm reads ds.qsrActSummaryRows directly (App.js's `swingItems` memo -> swing-feed.js's
// buildSwingFeed/weeklyBuckets) with zero fallback and zero recency check against today.
// qsr_daily_activity_rollup has been paused since 2026-11-17 (stream-freshness.js's STREAMS
// 'dar' entry, QSR_COMPLIANCE_PAUSE) -- since then weeklyBuckets() has returned the exact same
// "most recent complete week" on every render, with nothing in the UI distinguishing a frozen
// alarm from a live one.
//
// This is a pure observability fix: swingFeedFreshness() (swing-feed.js) measures how stale the
// SAME rows the alarm already reads are, and SwingAlarm (components/SwingAlarm.js) renders a
// visible banner when they are. No source/fallback change.
//
// Per "would this verification still pass if the change were reverted?" (CLAUDE.md Dev Rules),
// this exercises both halves: the engine function's own threshold math AND the real SwingAlarm
// component actually rendering the banner it's given -- not just that the engine computes a
// number nobody reads.
import { describe, it, expect, afterEach } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import { swingFeedFreshness } from '../engine/swing-feed.js';
import { SwingAlarm } from '../components/SwingAlarm.js';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const row = (loc, date) => ({ loc, date, sales: 10000, lySales: 10000, gc: 800, lyGc: 800 });

describe('swingFeedFreshness (engine)', () => {
  it('returns null when no rows are loaded this session (no verdict, not an incident)', () => {
    expect(swingFeedFreshness([])).toBeNull();
    expect(swingFeedFreshness()).toBeNull();
  });

  it('reads "ok" for data current as of yesterday\'s closed business day', () => {
    const now = new Date('2026-12-12T12:00:00');          // business date 2026-12-12 (past 4am)
    const rows = [row('A', new Date('2026-12-11'))];        // yesterday's closed day -- staleDays 0
    const f = swingFeedFreshness(rows, { now });
    expect(f.severity).toBe('ok');
    expect(f.staleDays).toBe(0);
  });

  it('flags "crit" when the feed has been frozen for weeks -- the exact Nov 17 pause scenario', () => {
    const now = new Date('2026-12-12T12:00:00');
    const rows = [
      row('A', new Date('2026-11-10')),
      row('A', new Date('2026-11-17')),                     // the real DAR pause date
    ];
    const f = swingFeedFreshness(rows, { now });
    expect(f.severity).toBe('crit');
    expect(f.latestDate.toISOString().slice(0, 10)).toBe('2026-11-17');
    expect(f.staleDays).toBeGreaterThan(20);
  });

  it('flags "warn" just past the daily grace window, not "crit" too early', () => {
    const now = new Date('2026-12-12T12:00:00');          // closed business day 2026-12-11
    const rows = [row('A', new Date('2026-12-08'))];         // 3 days stale: warnAt=2, critAt=4
    const f = swingFeedFreshness(rows, { now });
    expect(f.severity).toBe('warn');
  });
});

let container, root;
afterEach(() => {
  if (root) act(() => root.unmount());
  if (container) container.remove();
  container = root = undefined;
});

function mount(props) {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => root.render(React.createElement(SwingAlarm, props)));
}

describe('SwingAlarm -- freshness banner (Wren finding #1, 2026-12-12)', () => {
  it('renders a visible "frozen since" banner for a crit-stale feed, even with no pending items', () => {
    mount({ items: [], acks: {}, onAck: () => {},
      freshness: { latestDate: new Date('2026-11-17'), staleDays: 25, severity: 'crit' } });
    expect(container.textContent).toMatch(/frozen since/i);
    expect(container.textContent).toMatch(/Nov 17, 2026/);
  });

  it('renders a visible "last updated" banner for a warn-stale feed', () => {
    mount({ items: [], acks: {}, onAck: () => {},
      freshness: { latestDate: new Date('2026-12-08'), staleDays: 3, severity: 'warn' } });
    expect(container.textContent).toMatch(/last updated/i);
    expect(container.textContent).toMatch(/may be missing events since then/i);
  });

  it('renders nothing when the feed is fresh ("ok")', () => {
    mount({ items: [], acks: {}, onAck: () => {},
      freshness: { latestDate: new Date('2026-12-11'), staleDays: 0, severity: 'ok' } });
    expect(container.textContent).not.toMatch(/frozen|last updated/i);
  });

  it('renders nothing when no freshness prop is supplied at all (back-compat)', () => {
    mount({ items: [], acks: {}, onAck: () => {} });
    expect(container.textContent).toBe('');
  });

  it('still shows the staleness banner ALONGSIDE the blocking critical-swing modal', () => {
    const CRIT_ITEM = {
      loc: '10422', title: 'Atoka — sales down 14.2%', icon: '📉', requiresAck: true,
      swing: { direction: 'down', pct: -14.2, guestPct: -12.1, dollars: 4200, run: 2,
               from: '2026-07-30', to: '2026-08-06', kind: 'traffic' },
    };
    mount({ items: [CRIT_ITEM], acks: {}, onAck: () => {}, contextFor: () => [],
      freshness: { latestDate: new Date('2026-11-17'), staleDays: 25, severity: 'crit' } });
    expect(container.textContent).toMatch(/frozen since/i);
    expect(container.textContent).toMatch(/Atoka/);               // the modal itself still renders
  });
});

// 2026-12-15 (dispatch, production data check, owner report: "the Momentum Watch banner still
// headlines a 4-week-old alert ... with contradictory wording"). buildSwingFeed has no staleness
// awareness of its own -- once ds.qsrActSummaryRows freezes (same Nov 17 pause as above), the
// SAME swing item keeps getting re-detected and re-rendered with the SAME full warn-tone visual
// weight, with nothing distinguishing it from a brand-new finding. The 📉 MOMENTUM WATCH bar
// itself (not just the separate freshness banner above it) now greys out once freshness is
// 'crit', and says so in both the label and the title.
describe('SwingAlarm -- the 📉 MOMENTUM WATCH bar itself greys out once the feed is frozen (dispatch 2026-12-15)', () => {
  const WATCH_ITEM = {
    loc: '31357', title: 'Store 31357 — sales down 12.0% vs LY (week of Nov 16)', icon: '📉',
    requiresAck: false, detail: '2026-11-09 → 2026-11-16 · $3,100 vs LY',
    swing: { direction: 'down', pct: -12, guestPct: -10, dollars: 3100, run: 1,
             from: '2026-11-09', to: '2026-11-16', kind: 'traffic' },
  };

  it('stays full warn-tone (not greyed) when the feed is fresh', () => {
    mount({ items: [WATCH_ITEM], acks: {}, onAck: () => {},
      freshness: { latestDate: new Date('2026-12-14'), staleDays: 0, severity: 'ok' } });
    expect(container.textContent).toMatch(/MOMENTUM WATCH/);
    expect(container.textContent).not.toMatch(/frozen data/i);
  });

  it('greys out and labels itself "(frozen data)" once the underlying feed is crit-stale', () => {
    mount({ items: [WATCH_ITEM], acks: {}, onAck: () => {},
      freshness: { latestDate: new Date('2026-11-17'), staleDays: 28, severity: 'crit', explainedByPause: true, pausedReason: 'QSRSoft compliance pause' } });
    expect(container.textContent).toMatch(/MOMENTUM WATCH \(frozen data\)/);
    // The title (tooltip) also says plainly that this isn't a new finding.
    const bar = [...container.querySelectorAll('div')].find(el => (el.title || '').includes("hasn't advanced"));
    expect(bar).toBeTruthy();
  });

  it('does not grey out for a merely "warn" (not yet crit) stale feed', () => {
    mount({ items: [WATCH_ITEM], acks: {}, onAck: () => {},
      freshness: { latestDate: new Date('2026-12-10'), staleDays: 3, severity: 'warn' } });
    expect(container.textContent).toContain('📉 MOMENTUM WATCH');
    expect(container.textContent).not.toMatch(/frozen data/i);
  });
});
