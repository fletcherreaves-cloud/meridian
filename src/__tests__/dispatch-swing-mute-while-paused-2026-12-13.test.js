// @vitest-environment happy-dom
// @ts-nocheck
// Dispatch (2026-12-13) — mute the Swing Alarm's staleness banner while the underlying cause is
// an already-known, owner-acknowledged standing condition (the dar stream's QSR_COMPLIANCE_PAUSE,
// stream-freshness.js's STREAMS array), instead of shouting a full-width banner on every page
// load forever. Owner, live, looking at the real banner: "we need to account for the fact that
// will remain that way until and if i can resolve auto pulls from qsrsoft. until then, no need to
// show that constantly."
//
// Two things are tested, per CLAUDE.md's "would this verification still pass if the change were
// reverted?" rule — the ENGINE's own explainedByPause computation (swing-feed.js) AND the real
// SwingAlarm component's rendering choice off that flag, not just one or the other:
//   1. swingFeedFreshness() — explainedByPause true when the dar stream it tracks is flagged
//      paused in STREAMS, false when it isn't (mocked both ways, since STREAMS is a static import
//      and the real 'dar' entry is paused:true today — a test that only exercised the real,
//      currently-paused state couldn't tell "reads the flag" from "always returns true").
//   2. SwingAlarm — a paused-explained crit/warn staleness renders the quiet badge (no "frozen
//      since"/"last updated" banner text), and an UNEXPLAINED crit/warn staleness (explainedByPause
//      false, even at the same severity) still renders the original loud banner — proving the
//      loud treatment is reserved for a genuinely new problem, not just removed outright.
import { describe, it, expect, afterEach, vi } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import { SwingAlarm } from '../components/SwingAlarm.js';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const row = (loc, date) => ({ loc, date, sales: 10000, lySales: 10000, gc: 800, lyGc: 800 });

describe('swingFeedFreshness — explainedByPause (engine)', () => {
  afterEach(() => { vi.doUnmock('../engine/stream-freshness.js'); vi.resetModules(); });

  it('is true when the dar stream it tracks is flagged paused in STREAMS', async () => {
    vi.doMock('../engine/stream-freshness.js', async () => {
      const real = await vi.importActual('../engine/stream-freshness.js');
      return {
        ...real,
        STREAMS: real.STREAMS.map(s => s.key === 'dar' ? { ...s, paused: true, pausedReason: 'TEST_PAUSE_REASON' } : s),
      };
    });
    vi.resetModules();
    const { swingFeedFreshness } = await import('../engine/swing-feed.js');
    const now = new Date('2026-12-12T12:00:00');
    const rows = [row('A', new Date('2026-11-17'))];
    const f = swingFeedFreshness(rows, { now });
    expect(f.severity).toBe('crit'); // sanity — this is the same stale scenario either way
    expect(f.explainedByPause).toBe(true);
    expect(f.pausedReason).toBe('TEST_PAUSE_REASON');
  });

  it('is false when the dar stream is NOT flagged paused — same staleness, different cause', async () => {
    vi.doMock('../engine/stream-freshness.js', async () => {
      const real = await vi.importActual('../engine/stream-freshness.js');
      return {
        ...real,
        STREAMS: real.STREAMS.map(s => s.key === 'dar' ? { ...s, paused: false, pausedReason: null } : s),
      };
    });
    vi.resetModules();
    const { swingFeedFreshness } = await import('../engine/swing-feed.js');
    const now = new Date('2026-12-12T12:00:00');
    const rows = [row('A', new Date('2026-11-17'))];
    const f = swingFeedFreshness(rows, { now });
    expect(f.severity).toBe('crit');
    expect(f.explainedByPause).toBe(false);
    expect(f.pausedReason).toBeNull();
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

describe('SwingAlarm — downshifts a pause-explained staleness to a quiet badge', () => {
  it('renders the quiet badge, not the loud banner, when staleness IS explained by a flagged pause', () => {
    mount({ items: [], acks: {}, onAck: () => {},
      freshness: { latestDate: new Date('2026-11-17'), staleDays: 25, severity: 'crit',
        explainedByPause: true, pausedReason: 'QSRSoft compliance pause' } });
    expect(container.textContent).not.toMatch(/frozen since/i);
    expect(container.textContent).not.toMatch(/last updated/i);
    expect(container.textContent).toMatch(/DAR paused/i);
  });

  it('still renders nothing visually loud for a warn-level pause-explained staleness either', () => {
    mount({ items: [], acks: {}, onAck: () => {},
      freshness: { latestDate: new Date('2026-12-08'), staleDays: 3, severity: 'warn',
        explainedByPause: true, pausedReason: 'QSRSoft compliance pause' } });
    expect(container.textContent).not.toMatch(/frozen since|last updated/i);
    expect(container.textContent).toMatch(/DAR paused/i);
  });

  it('still renders the full LOUD banner for crit staleness when NOT explained by a pause (a real new problem)', () => {
    mount({ items: [], acks: {}, onAck: () => {},
      freshness: { latestDate: new Date('2026-11-17'), staleDays: 25, severity: 'crit',
        explainedByPause: false, pausedReason: null } });
    expect(container.textContent).toMatch(/frozen since/i);
    expect(container.textContent).toMatch(/Nov 17, 2026/);
  });

  it('still renders the loud "last updated" banner for warn staleness when NOT explained by a pause', () => {
    mount({ items: [], acks: {}, onAck: () => {},
      freshness: { latestDate: new Date('2026-12-08'), staleDays: 3, severity: 'warn',
        explainedByPause: false, pausedReason: null } });
    expect(container.textContent).toMatch(/last updated/i);
  });

  it('a hand-built freshness object with no explainedByPause field at all (back-compat / old shape) still goes loud', () => {
    // Guards against silently defaulting to the quiet treatment if a future caller forgets the
    // field — undefined must read the same as "not explained," not "explained."
    mount({ items: [], acks: {}, onAck: () => {},
      freshness: { latestDate: new Date('2026-11-17'), staleDays: 25, severity: 'crit' } });
    expect(container.textContent).toMatch(/frozen since/i);
  });

  it('the quiet badge still shows ALONGSIDE a blocking critical-swing modal (same as the loud banner used to)', () => {
    const CRIT_ITEM = {
      loc: '10422', title: 'Atoka — sales down 14.2%', icon: '📉', requiresAck: true,
      swing: { direction: 'down', pct: -14.2, guestPct: -12.1, dollars: 4200, run: 2,
               from: '2026-07-30', to: '2026-08-06', kind: 'traffic' },
    };
    mount({ items: [CRIT_ITEM], acks: {}, onAck: () => {}, contextFor: () => [],
      freshness: { latestDate: new Date('2026-11-17'), staleDays: 25, severity: 'crit',
        explainedByPause: true, pausedReason: 'QSRSoft compliance pause' } });
    expect(container.textContent).toMatch(/DAR paused/i);
    expect(container.textContent).not.toMatch(/frozen since/i);
    expect(container.textContent).toMatch(/Atoka/); // the modal itself still renders
  });
});
