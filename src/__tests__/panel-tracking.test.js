// @vitest-environment happy-dom
// @ts-nocheck
// Owner request, live 2026-12-10: "what panels are viewed and how much time spent on them and
// if possible how much active time vs idle time." These tests exercise src/lib/panel-tracking.js
// -- the pure accumulator (createPanelSessionTracker/isBounceSnapshot/snapshotToRow) with plain
// millisecond timestamps (no fake DOM timers needed), then the React hook
// (usePanelViewSession) with real fake timers to prove the mount/unmount/periodic-flush wiring
// and the markAction() action_taken semantics.
import { describe, it, expect, afterEach, vi } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

import {
  createPanelSessionTracker, isBounceSnapshot, snapshotToRow,
  usePanelViewSession, IDLE_THRESHOLD_MS, BOUNCE_THRESHOLD_MS, FLUSH_INTERVAL_MS,
} from '../lib/panel-tracking.js';

describe('createPanelSessionTracker (pure, no timers)', () => {
  it('classifies a quiet gap under the idle threshold as active', () => {
    const t = createPanelSessionTracker({ now: 0 });
    t.recordActivity(0);
    const snap = t.snapshot(30_000); // 30s < IDLE_THRESHOLD_MS, no further input
    expect(snap.activeMs).toBe(30_000);
    expect(snap.idleMs).toBe(0);
    expect(snap.hiddenMs).toBe(0);
    expect(snap.totalMs).toBe(30_000);
  });

  it('classifies a quiet gap PAST the idle threshold as idle', () => {
    const t = createPanelSessionTracker({ now: 0, idleThresholdMs: IDLE_THRESHOLD_MS });
    t.recordActivity(0);
    const snap = t.snapshot(IDLE_THRESHOLD_MS + 5_000);
    expect(snap.idleMs).toBeGreaterThan(0);
    expect(snap.activeMs + snap.idleMs).toBe(snap.totalMs);
  });

  it('a real activity event resets the idle clock', () => {
    const t = createPanelSessionTracker({ now: 0 });
    t.recordActivity(0);
    t.tick(70_000);            // past idle threshold -> idle accruing
    t.recordActivity(70_000);  // fresh input -> resets
    const snap = t.snapshot(70_000 + 10_000); // 10s after fresh input, still "active"
    expect(snap.activeMs).toBeGreaterThanOrEqual(10_000);
  });

  it('hidden time is tracked separately, never folded into active or idle', () => {
    const t = createPanelSessionTracker({ now: 0 });
    t.recordActivity(0);
    t.setHidden(true, 5_000);
    const snap = t.snapshot(5_000 + 120_000); // 2 minutes backgrounded
    expect(snap.hiddenMs).toBe(120_000);
    expect(snap.activeMs).toBe(5_000); // only the pre-hidden active stretch
    expect(snap.idleMs).toBe(0);
    expect(snap.activeMs + snap.idleMs + snap.hiddenMs).toBe(snap.totalMs);
  });

  it('coming back from hidden counts as fresh activity', () => {
    const t = createPanelSessionTracker({ now: 0 });
    t.setHidden(true, 0);
    t.setHidden(false, 60_000); // tab restored
    const snap = t.snapshot(60_000 + 5_000);
    expect(snap.activeMs).toBe(5_000);
  });

  it('snapshot is idempotent/cumulative -- safe to call repeatedly without resetting totals', () => {
    const t = createPanelSessionTracker({ now: 0 });
    t.recordActivity(0);
    const s1 = t.snapshot(10_000);
    const s2 = t.snapshot(20_000);
    expect(s2.activeMs).toBeGreaterThan(s1.activeMs);
    expect(s2.startedAt).toBe(s1.startedAt);
  });

  it('never goes backwards on an out-of-order timestamp', () => {
    const t = createPanelSessionTracker({ now: 1000 });
    t.recordActivity(1000);
    const snap = t.snapshot(500); // earlier than "now" -- must not produce negative time
    expect(snap.totalMs).toBe(0);
  });
});

describe('isBounceSnapshot / BOUNCE_THRESHOLD_MS', () => {
  it('flags a sub-5s visit as a bounce', () => {
    expect(isBounceSnapshot({ totalMs: BOUNCE_THRESHOLD_MS - 1 })).toBe(true);
  });
  it('does not flag a visit at or over the threshold', () => {
    expect(isBounceSnapshot({ totalMs: BOUNCE_THRESHOLD_MS })).toBe(false);
    expect(isBounceSnapshot({ totalMs: BOUNCE_THRESHOLD_MS + 1000 })).toBe(false);
  });
  it('null snapshot is never a bounce', () => {
    expect(isBounceSnapshot(null)).toBe(false);
  });
});

describe('snapshotToRow', () => {
  it('rounds to integer seconds and defaults action_taken to null, not false', () => {
    const row = snapshotToRow({
      id: 'abc', panelId: 'security',
      snapshot: { startedAt: 0, endedAt: 90_500, activeMs: 61_400, idleMs: 29_100, hiddenMs: 0 },
    });
    expect(row).toMatchObject({
      id: 'abc', panel_id: 'security',
      active_seconds: 61, idle_seconds: 29, hidden_seconds: 0,
      action_taken: null,
    });
    expect(row.started_at).toBe(new Date(0).toISOString());
    expect(row.ended_at).toBe(new Date(90_500).toISOString());
  });

  it('carries a real actionTaken value through untouched', () => {
    const row = snapshotToRow({
      id: 'abc', panelId: 'admin-panel',
      snapshot: { startedAt: 0, endedAt: 1000, activeMs: 1000, idleMs: 0, hiddenMs: 0 },
      actionTaken: true,
    });
    expect(row.action_taken).toBe(true);
  });
});

// ── React hook ────────────────────────────────────────────────────────────────────────────────
function mountHook(initialPanelId, writeFn) {
  let hookResult;
  function Harness({ panelId }) {
    hookResult = usePanelViewSession(panelId, { writeFn });
    return null;
  }
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => { root.render(React.createElement(Harness, { panelId: initialPanelId })); });
  return {
    getMarkAction: () => hookResult,
    rerender: (panelId) => act(() => { root.render(React.createElement(Harness, { panelId })); }),
    unmount: () => act(() => { root.unmount(); container.remove(); }),
  };
}

describe('usePanelViewSession', () => {
  afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

  it('does nothing while panelId is falsy', () => {
    vi.useFakeTimers();
    const writeFn = vi.fn().mockResolvedValue({ error: null });
    const h = mountHook(null, writeFn);
    vi.advanceTimersByTime(FLUSH_INTERVAL_MS * 2);
    h.unmount();
    expect(writeFn).not.toHaveBeenCalled();
  });

  it('writes a final row on unmount with the real panel id', () => {
    vi.useFakeTimers();
    const writeFn = vi.fn().mockResolvedValue({ error: null });
    const h = mountHook('security', writeFn);
    vi.advanceTimersByTime(10_000);
    h.unmount();
    expect(writeFn).toHaveBeenCalledTimes(1);
    const row = writeFn.mock.calls[0][0];
    expect(row.panel_id).toBe('security');
    expect(row.active_seconds + row.idle_seconds).toBeGreaterThanOrEqual(9); // ~10s elapsed
    expect(row.action_taken).toBeNull();
  });

  it('flushes periodically while mounted, reusing the same session id (upsert-shaped)', () => {
    vi.useFakeTimers();
    const writeFn = vi.fn().mockResolvedValue({ error: null });
    const h = mountHook('pay-rate-history', writeFn);
    vi.advanceTimersByTime(FLUSH_INTERVAL_MS * 2 + 1000);
    expect(writeFn.mock.calls.length).toBeGreaterThanOrEqual(2);
    const ids = writeFn.mock.calls.map(c => c[0].id);
    expect(new Set(ids).size).toBe(1); // same id every flush -- an upsert, not a new row each time
    h.unmount();
  });

  it('switching panelId flushes the old panel and starts a fresh session for the new one', () => {
    vi.useFakeTimers();
    const writeFn = vi.fn().mockResolvedValue({ error: null });
    const h = mountHook('settings', writeFn);
    vi.advanceTimersByTime(5000);
    h.rerender('admin-panel');
    expect(writeFn).toHaveBeenCalledTimes(1);
    expect(writeFn.mock.calls[0][0].panel_id).toBe('settings');
    vi.advanceTimersByTime(5000);
    h.unmount();
    expect(writeFn).toHaveBeenCalledTimes(2);
    expect(writeFn.mock.calls[1][0].panel_id).toBe('admin-panel');
    expect(writeFn.mock.calls[1][0].id).not.toBe(writeFn.mock.calls[0][0].id);
  });

  it('markAction() flips action_taken from null to true on the flushed row', () => {
    vi.useFakeTimers();
    const writeFn = vi.fn().mockResolvedValue({ error: null });
    const h = mountHook('admin-panel', writeFn);
    act(() => { h.getMarkAction()(); });
    h.unmount();
    expect(writeFn.mock.calls[0][0].action_taken).toBe(true);
  });

  it('never calling markAction() leaves action_taken null, not false', () => {
    vi.useFakeTimers();
    const writeFn = vi.fn().mockResolvedValue({ error: null });
    const h = mountHook('settings', writeFn);
    h.unmount();
    expect(writeFn.mock.calls[0][0].action_taken).toBeNull();
  });

  it('a write failure is swallowed -- never throws into the panel', () => {
    vi.useFakeTimers();
    const writeFn = vi.fn().mockRejectedValue(new Error('boom'));
    const h = mountHook('security', writeFn);
    expect(() => h.unmount()).not.toThrow();
  });
});
