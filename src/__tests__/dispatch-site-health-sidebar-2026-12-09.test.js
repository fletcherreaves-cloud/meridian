// @vitest-environment happy-dom
// @ts-nocheck
// Owner ask, 2026-12-09 morning review: "On 1, red/yellow/green, extend to all users" — the
// Developer Strip's "Startup load" tile (admin/owner-only, opt-in ?trace=1) had real red/yellow/
// green thresholds; every other user's sidebar footer dot only ever showed a binary green/gray
// "Data loaded"/"No data". This extends the SAME measurement (load-trace.js now always installs
// the fetch tracer, not just behind ?trace=1) and the SAME classifyLoadHealth() thresholds onto
// that footer dot for every role, so the two surfaces can never silently disagree on what counts
// as slow. Mounts the real exported AppSidebar (same harness pattern as
// dispatch-topbar-audit-2026-12-08.test.js), not a hand-rolled markup check.
import { describe, it, expect, afterEach, vi } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';

const mockState = { summary: null };
vi.mock('../utils/load-trace.js', async (importOriginal) => {
  const real = await importOriginal();
  return {
    ...real,
    getQuietSummary: () => mockState.summary,
    onQuietTrace: () => () => {},
  };
});

const { AppSidebar } = await import('../app/shell.js');

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
global.performance = global.performance || { now: () => 0 };

let container, root;
afterEach(() => {
  if (root) act(() => root.unmount());
  if (container) container.remove();
  container = root = undefined;
  mockState.summary = null;
  vi.restoreAllMocks();
});

function mountSidebar(overrides = {}) {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    root.render(React.createElement(AppSidebar, {
      view: 'command', setView: () => {}, selStore: 'X', stores: [], ds: {},
      settings: { districtName: 'Test' }, onOpenModal: () => {}, onLoadFiles: () => {},
      onSaveSession: () => {}, onRestoreSession: () => {}, loadMsg: '', perm: () => true,
      betaMode: false, panelVis: {}, initialCollapsed: false,
      // Card 10 (2026-12-15): the red/yellow/green startup read + "Slow load" labels are now
      // admin/developer-only, so this file (which tests THAT read) mounts as one. What a non-admin
      // sees instead is asserted in dispatch-third-check-card10-dev-detail-2026-12-15.test.js.
      canSeeDevDetail: true,
      ...overrides,
    }));
  });
}

function footerDot() {
  // The footer row is the last child of AppSidebar's root element; the dot is its first child.
  const root = container.querySelector('div');
  const footer = root.lastElementChild;
  return footer.firstElementChild;
}

describe('Sidebar footer health dot — red/yellow/green (2026-12-09; admin/developer-only since 2026-12-15, card 10)', () => {
  it('shows green and "Data loaded" when no measurement has settled yet but data IS loaded', () => {
    mockState.summary = null;
    mountSidebar({ ds: { loaded: true } });
    expect(container.textContent).toContain('Data loaded');
    expect(footerDot().style.background).toBe('#34d399');
  });

  it('shows green and "Data loaded" for a fast measured startup (<=5s)', () => {
    mockState.summary = { n: 3, wall: 2200, sum: 2200, busy: 2200, idle: 0, ratio: 1 };
    mountSidebar({ ds: { loaded: true } });
    expect(container.textContent).toContain('Data loaded');
    expect(footerDot().style.background).toBe('#34d399');
  });

  it('shows yellow and "Slow load" for a startup between 5s and 15s', () => {
    mockState.summary = { n: 10, wall: 9000, sum: 9000, busy: 9000, idle: 0, ratio: 1 };
    mountSidebar({ ds: { loaded: true } });
    expect(container.textContent).toContain('Slow load');
    expect(container.textContent).not.toContain('Very slow');
  });

  it('shows red and "Very slow load" for a startup over 15s', () => {
    mockState.summary = { n: 20, wall: 22000, sum: 22000, busy: 22000, idle: 0, ratio: 1 };
    mountSidebar({ ds: { loaded: true } });
    expect(container.textContent).toContain('Very slow load');
    expect(footerDot().style.background).toBe('#f87171');
  });

  it('shows gray and "No data" when nothing has loaded, regardless of any trace measurement', () => {
    mockState.summary = { n: 20, wall: 22000, sum: 22000, busy: 22000, idle: 0, ratio: 1 };
    mountSidebar({ ds: {} });
    expect(container.textContent).toContain('No data');
    expect(container.textContent).not.toContain('Very slow');
    expect(footerDot().style.background).toBe('#64748b');
  });
});
