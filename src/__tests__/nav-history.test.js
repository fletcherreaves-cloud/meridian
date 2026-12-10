// @ts-nocheck
// Owner ask 2026-12-10: "when clicking the back arrow in app can we wire it to always go right
// back to the previous panel the user was on rather than straight to home." These tests cover
// the framework-free stack mechanism itself (src/app/nav-history.js) -- push/pop, the
// consecutive-duplicate dedupe, the cap, and the empty-stack fallback to goHome(). App.js's own
// wiring (goRoute/goStore/StoreDash's onBack/the sidebar Home+District nav items) is exercised
// separately in app-nav-history-flow.test.js through real App.js-level components, per CLAUDE.md's
// "would this verification still pass if the change were reverted?" rule -- a test that only
// unit-tests this helper in isolation can't tell "wired up" from "wired up but never called".
import { describe, it, expect, vi } from 'vitest';
import { createNavHistory, MAX_NAV_HISTORY } from '../app/nav-history.js';

describe('createNavHistory — push/goBack', () => {
  it('push() with no capture() set is a safe no-op', () => {
    const nh = createNavHistory();
    expect(() => nh.push()).not.toThrow();
    expect(nh.size()).toBe(0);
  });

  it('push() calls capture() and stores whatever it returns', () => {
    let n = 0;
    const nh = createNavHistory({ capture: () => ({ view: 'v' + n, routePanel: null, selStore: null, n: n++ }) });
    nh.push();
    expect(nh.size()).toBe(1);
    nh.push({}); // args ignored -- push() always reads this.capture(), never an argument
    expect(nh.size()).toBe(2);
  });

  it('goBack() on a non-empty stack pops the LAST pushed destination and restores it (LIFO), without calling goHome()', () => {
    const destos = [
      { view: 'command', routePanel: null, selStore: null, tag: 'A' },
      { view: 'district', routePanel: null, selStore: null, tag: 'B' },
      { view: 'command', routePanel: 'signals', selStore: null, tag: 'C' },
    ];
    let i = 0;
    const restore = vi.fn();
    const goHome = vi.fn();
    const nh = createNavHistory({ capture: () => destos[i++], restore, goHome });
    nh.push(); nh.push(); nh.push();
    expect(nh.size()).toBe(3);

    nh.goBack();
    expect(restore).toHaveBeenLastCalledWith(destos[2]);
    expect(nh.size()).toBe(2);

    nh.goBack();
    expect(restore).toHaveBeenLastCalledWith(destos[1]);
    expect(nh.size()).toBe(1);

    nh.goBack();
    expect(restore).toHaveBeenLastCalledWith(destos[0]);
    expect(nh.size()).toBe(0);
    expect(goHome).not.toHaveBeenCalled();
  });

  it('goBack() on an EMPTY stack falls back to goHome(), never throws, never calls restore()', () => {
    const restore = vi.fn();
    const goHome = vi.fn();
    const nh = createNavHistory({ capture: () => ({ view: 'command', routePanel: null, selStore: null }), restore, goHome });
    expect(nh.size()).toBe(0);
    expect(() => nh.goBack()).not.toThrow();
    expect(goHome).toHaveBeenCalledTimes(1);
    expect(restore).not.toHaveBeenCalled();
  });

  it('goBack() repeated past empty keeps falling back to goHome() every time, never crashes', () => {
    const goHome = vi.fn();
    const nh = createNavHistory({ capture: () => ({ view: 'x', routePanel: null, selStore: null }), restore: vi.fn(), goHome });
    nh.push();
    nh.goBack(); // real pop
    nh.goBack(); // empty -> goHome
    nh.goBack(); // still empty -> goHome again
    expect(goHome).toHaveBeenCalledTimes(2);
  });

  it('goHome() missing on an empty stack is a safe no-op, not a crash', () => {
    const nh = createNavHistory({ capture: () => ({ view: 'x', routePanel: null, selStore: null }) });
    expect(() => nh.goBack()).not.toThrow();
  });

  it('clear() empties the stack so the next goBack() falls back to goHome()', () => {
    const goHome = vi.fn();
    let n = 0;
    const nh = createNavHistory({ capture: () => ({ view: 'v' + (n++), routePanel: null, selStore: null }), goHome });
    nh.push(); nh.push();
    expect(nh.size()).toBe(2);
    nh.clear();
    expect(nh.size()).toBe(0);
    nh.goBack();
    expect(goHome).toHaveBeenCalledTimes(1);
  });
});

describe('createNavHistory — consecutive-duplicate dedupe', () => {
  it('does not push a destination identical (view+routePanel+selStore) to the current top', () => {
    const dest = { view: 'command', routePanel: null, selStore: null };
    const nh = createNavHistory({ capture: () => dest });
    nh.push();
    nh.push(); // same view/routePanel/selStore as the top -- should be skipped
    nh.push();
    expect(nh.size()).toBe(1);
  });

  it('pushes again once the destination genuinely differs, even by one field', () => {
    let routePanel = null;
    const nh = createNavHistory({ capture: () => ({ view: 'command', routePanel, selStore: null }) });
    nh.push();
    routePanel = 'signals';
    nh.push();
    expect(nh.size()).toBe(2);
  });

  it('dedupe only looks at the TOP of the stack, not the whole history (A,B,A is 3 real entries)', () => {
    const seq = [
      { view: 'command', routePanel: null, selStore: null },
      { view: 'command', routePanel: 'signals', selStore: null },
      { view: 'command', routePanel: null, selStore: null },
    ];
    let i = 0;
    const nh = createNavHistory({ capture: () => seq[i++] });
    nh.push(); nh.push(); nh.push();
    expect(nh.size()).toBe(3);
  });
});

describe('createNavHistory — cap', () => {
  it('never grows past MAX_NAV_HISTORY, dropping the OLDEST entry first', () => {
    let i = 0;
    const nh = createNavHistory({ capture: () => ({ view: 'v' + (i++), routePanel: null, selStore: null }) });
    for (let k = 0; k < MAX_NAV_HISTORY + 10; k++) nh.push();
    expect(nh.size()).toBe(MAX_NAV_HISTORY);
    // The oldest entries (v0..v9) should have been shifted out -- the entry now at the bottom of
    // the stack is restored LAST, after MAX_NAV_HISTORY-1 other goBack() calls.
    const restore = vi.fn();
    nh.restore = restore;
    for (let k = 0; k < MAX_NAV_HISTORY; k++) nh.goBack();
    const restoredViews = restore.mock.calls.map(c => c[0].view);
    expect(restoredViews).not.toContain('v0');
    expect(restoredViews).not.toContain('v9');
    expect(restoredViews[restoredViews.length - 1]).toBe('v10');
  });
});

describe('createNavHistory — latest-closure contract (capture/restore/goHome reassigned after construction)', () => {
  it('push()/goBack() always use the CURRENT capture/restore/goHome, not whatever was passed at construction', () => {
    const nh = createNavHistory({ capture: () => ({ view: 'stale', routePanel: null, selStore: null }) });
    // App.js reassigns these as plain properties every render -- simulate a later render doing
    // the same, and confirm push()/goBack() pick up the NEW ones, not the constructor-time ones.
    nh.capture = () => ({ view: 'fresh', routePanel: null, selStore: null });
    const restore = vi.fn();
    nh.restore = restore;
    nh.push();
    nh.goBack();
    expect(restore).toHaveBeenCalledWith({ view: 'fresh', routePanel: null, selStore: null });
  });
});
