// @vitest-environment happy-dom
// @ts-nocheck
// Item 2, UI/UX review 2026-12-15: Momentum Watch headlined Pauls Valley sales +22.1% and
// guests +16% (both GAINS) with the sentence "guest count fell faster than sales" and a
// falling (📉) icon. Two independent bugs, both fixed here:
//
//   1. swing-detect.js's KIND_LABEL is direction-agnostic ("fell faster"/"eroding" wording)
//      but `kind` itself carries no sign — reused verbatim on an `up` swing it produces a
//      self-contradicting sentence. `kindLabel(kind, direction)` fixes the wording; `detail`
//      strings built by `swingItem` now go through it.
//   2. SwingAlarm.js's MOMENTUM WATCH banner hardcoded a '📉' prefix regardless of the worst
//      pending item's real direction. It now reuses that item's own (already-correct) icon.
//
// Also added: the banner now states the swing's date range, so it reads as "this happened
// Nov 10-17," not as live/today data (same review finding).
import { describe, it, expect, afterEach } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import { SwingAlarm } from '../components/SwingAlarm.js';
import { classify, kindLabel, swingItem, detectSwing } from '../engine/swing-detect.js';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

describe('kindLabel — direction-aware wording', () => {
  it('down direction keeps the original "fell faster" framing', () => {
    expect(kindLabel('traffic-loss-check-holding', 'down'))
      .toMatch(/fell faster/);
  });

  it('up direction never says "fell" for a gain', () => {
    const label = kindLabel('traffic-loss-check-holding', 'up');
    expect(label).not.toMatch(/fell/i);
    expect(label).toMatch(/grew faster|rising/i);
  });

  it('check-erosion is also direction-correct both ways', () => {
    expect(kindLabel('check-erosion', 'down')).toMatch(/fell faster/);
    expect(kindLabel('check-erosion', 'up')).not.toMatch(/fell/i);
  });

  it('direction-neutral kinds (traffic, check-mix, unknown) are unchanged either way', () => {
    expect(kindLabel('traffic', 'up')).toBe(kindLabel('traffic', 'down'));
    expect(kindLabel('check-mix', 'up')).toBe(kindLabel('check-mix', 'down'));
  });
});

describe('swingItem — detail text matches the real sign of an UP swing (Pauls Valley case)', () => {
  // Mirrors the reported numbers: sales +22.1%, guests +16% — sales outpacing guests on a
  // GAIN, i.e. classify() returns 'traffic-loss-check-holding' same as a decline would, but
  // the swing is UP.
  const swing = {
    rule: 'sustained-up', severity: 'warn', direction: 'up', run: 2,
    pct: 22.1, latestPct: 22.1, dollars: 18000, guestPct: 16,
    from: '2026-11-10', to: '2026-11-17',
    kind: classify(22.1, 16),
  };

  it('classify agrees this is the same "kind" a decline would produce', () => {
    expect(swing.kind).toBe('traffic-loss-check-holding');
  });

  it('detail text says the sales/guest relationship grew, never "fell"', () => {
    const item = swingItem('35183', swing, () => 'Pauls Valley');
    expect(item.detail).not.toMatch(/fell/i);
    expect(item.title).toMatch(/\+22\.1%/);
    expect(item.icon).toBe('📈');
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

describe('SwingAlarm — Momentum Watch icon matches the worst item\'s real direction', () => {
  const UP_ITEM = {
    loc: '35183', title: 'Pauls Valley — sales up 22.1% vs LY (2 weeks running)', icon: '📈',
    requiresAck: false, severity: 'warn', dollars: 18000,
    detail: 'Nov 10 → Nov 17 · $18,000 vs LY · guests +16.0%. Sales grew faster than guest count — average check is rising as volume grows.',
    swing: { direction: 'up', pct: 22.1, guestPct: 16, dollars: 18000, run: 2, from: '2026-11-10', to: '2026-11-17', kind: 'traffic-loss-check-holding' },
  };
  const DOWN_ITEM = {
    loc: '10422', title: 'Atoka — sales down 14.2% vs LY', icon: '📉', requiresAck: false,
    detail: 'sales down 14.2%, 2 consecutive weeks',
    swing: { direction: 'down', pct: -14.2, guestPct: -12.1, dollars: 4200, run: 2, from: '2026-11-23', to: '2026-11-30', kind: 'traffic' },
  };

  it('renders a rising icon, never a falling one, when the worst pending item is a gain', () => {
    mount({ items: [UP_ITEM], acks: {}, onAck: () => {}, onOpenPanel: () => {} });
    expect(container.textContent).toContain('📈 MOMENTUM WATCH');
    expect(container.textContent).not.toContain('📉 MOMENTUM WATCH');
  });

  it('still renders a falling icon for an actual decline', () => {
    mount({ items: [DOWN_ITEM], acks: {}, onAck: () => {}, onOpenPanel: () => {} });
    expect(container.textContent).toContain('📉 MOMENTUM WATCH');
  });

  it('shows the swing\'s date range in the banner row', () => {
    mount({ items: [UP_ITEM], acks: {}, onAck: () => {}, onOpenPanel: () => {} });
    expect(container.textContent).toMatch(/Nov 10.*Nov 17/);
  });
});
