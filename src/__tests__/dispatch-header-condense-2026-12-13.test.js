// @vitest-environment happy-dom
// @ts-nocheck
// Header-condensing pass (2026-12-13) — owner, live, looking at the stacked DAR-paused badge row
// sitting directly above the Swing Watch banner, on top of the 44px breadcrumb bar: "let's
// condense the title bar area and buy back some real estate. A lot of wasted space in prime
// location." Two changes exercised here:
//
//   1. SwingAlarm.js — a pause-explained staleness badge no longer gets its own stacked row when
//      a pending (non-critical) swing banner is also showing: it merges into THAT banner's own
//      row as an extra pill, dropping one full-width row. An UNEXPLAINED staleness (a real new
//      problem, not the standing QSRSoft pause) still gets its own full loud banner, stacked
//      above the swing banner — proving the merge is reserved for the quiet/FYI case only.
//   2. The same banner's on-screen label was renamed "Swing Watch" -> "Momentum Watch" (separate
//      owner ask, folded into this pass) — "Swing Alarm" (the component/engine name, the
//      staleness-banner headlines, the critical-swing modal copy) is a DIFFERENT label for a
//      different state and is deliberately left untouched.
//
// Per "would this verification still pass if reverted?" (CLAUDE.md Dev Rules): these mount the
// REAL SwingAlarm component and assert on its rendered text/row structure, not just that a prop
// shape exists.
import { describe, it, expect, afterEach } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import { SwingAlarm } from '../components/SwingAlarm.js';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const REST_ITEM = {
  loc: '10422', title: 'Atoka — sales down 14.2% vs LY', icon: '📉', requiresAck: false,
  detail: 'sales down 14.2%, 2 consecutive weeks',
  swing: { direction: 'down', pct: -14.2, guestPct: -12.1, dollars: 4200, run: 2, from: '2026-11-23', to: '2026-11-30', kind: 'traffic' },
};
const PAUSE_EXPLAINED_FRESHNESS = {
  latestDate: new Date('2026-11-17'), staleDays: 26, severity: 'crit',
  explainedByPause: true, pausedReason: 'QSRSoft compliance pause',
};
const UNEXPLAINED_FRESHNESS = {
  latestDate: new Date('2026-11-17'), staleDays: 26, severity: 'crit',
  explainedByPause: false, pausedReason: null,
};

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

// A "row" here is a direct DOM child of the alarm's rendered fragment — React.Fragment has no
// wrapper element, so the real top-level rows land as direct children of `container`.
function topLevelRowCount() {
  return container.children.length;
}

describe('SwingAlarm — on-screen label renamed "Swing Watch" -> "Momentum Watch"', () => {
  it('renders "MOMENTUM WATCH", never "SWING WATCH", for a pending non-critical swing', () => {
    mount({ items: [REST_ITEM], acks: {}, onAck: () => {}, onOpenPanel: () => {} });
    expect(container.textContent).toMatch(/MOMENTUM WATCH/);
    expect(container.textContent).not.toMatch(/SWING WATCH/);
  });

  it('leaves the DISTINCT "Swing Alarm" staleness-banner headline untouched (different label, not renamed)', () => {
    mount({ items: [], acks: {}, onAck: () => {}, freshness: UNEXPLAINED_FRESHNESS });
    expect(container.textContent).toMatch(/Swing Alarm data frozen/i);
  });
});

describe('SwingAlarm — merges the pause-explained freshness badge into the Momentum Watch row', () => {
  it('renders ONE row (banner + badge together), not two stacked rows, when staleness is pause-explained', () => {
    mount({ items: [REST_ITEM], acks: {}, onAck: () => {}, onOpenPanel: () => {}, freshness: PAUSE_EXPLAINED_FRESHNESS });
    // Both pieces of information are still visible...
    expect(container.textContent).toMatch(/MOMENTUM WATCH/);
    expect(container.textContent).toMatch(/DAR paused/i);
    // ...but as ONE top-level row, not a separate staleness row stacked above the banner.
    expect(topLevelRowCount()).toBe(1);
    // The badge pill is a DESCENDANT of the same banner element the "view →" affordance is in,
    // not a sibling row above it.
    const banner = container.children[0];
    expect(banner.textContent).toMatch(/MOMENTUM WATCH/);
    expect(banner.textContent).toMatch(/DAR paused/i);
  });

  it('still renders TWO rows (loud staleness banner stacked above) when staleness is NOT pause-explained', () => {
    mount({ items: [REST_ITEM], acks: {}, onAck: () => {}, onOpenPanel: () => {}, freshness: UNEXPLAINED_FRESHNESS });
    expect(container.textContent).toMatch(/MOMENTUM WATCH/);
    expect(container.textContent).toMatch(/frozen since/i);
    expect(topLevelRowCount()).toBe(2);
    // The loud banner must NOT be swallowed into the Momentum Watch row — it's a genuinely
    // different, unexplained problem and still gets its own full-width attention.
    const [first, second] = [...container.children];
    expect(first.textContent).toMatch(/frozen since/i);
    expect(second.textContent).toMatch(/MOMENTUM WATCH/);
  });

  it('renders no badge at all (one row, banner only) when there is no freshness verdict', () => {
    mount({ items: [REST_ITEM], acks: {}, onAck: () => {}, onOpenPanel: () => {} });
    expect(container.textContent).not.toMatch(/DAR paused/i);
    expect(topLevelRowCount()).toBe(1);
  });

  it('still shows just the quiet badge alone (no Momentum Watch banner) when there are no pending swing items', () => {
    mount({ items: [], acks: {}, onAck: () => {}, freshness: PAUSE_EXPLAINED_FRESHNESS });
    expect(container.textContent).toMatch(/DAR paused/i);
    expect(container.textContent).not.toMatch(/MOMENTUM WATCH/);
  });

  it('a hand-built freshness object with no explainedByPause field (back-compat) still gets the loud stacked banner, not a silent merge', () => {
    mount({ items: [REST_ITEM], acks: {}, onAck: () => {}, onOpenPanel: () => {},
      freshness: { latestDate: new Date('2026-11-17'), staleDays: 26, severity: 'crit' } });
    expect(container.textContent).toMatch(/frozen since/i);
    expect(topLevelRowCount()).toBe(2);
  });
});
