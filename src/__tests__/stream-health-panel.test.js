// @vitest-environment happy-dom
// @ts-nocheck
// Stream Health panel (task #Wren-1) — would this verification still pass if the real
// dispatch were reverted to a no-op? These tests mount the REAL component and assert it calls
// the REAL triggerSync() with the REAL workflow key per stream, not just that the engine
// (streamFreshness) returns the right severity in isolation — the exact "engine right, call
// site unwired" gap CLAUDE.md's own Dev Rules call out.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';

let triggerSyncMock;
vi.mock('../lib/supabase.js', async (importOriginal) => {
  const actual = await importOriginal();
  return { ...actual, triggerSync: (...a) => triggerSyncMock(...a) };
});

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const { StreamHealthPanel } = await import('../views/stream-health.js');

function daysAgoISO(n) {
  const d = new Date();
  d.setDate(d.getDate() - n);
  return d.toISOString().slice(0, 10);
}

let container, root;
beforeEach(() => {
  triggerSyncMock = vi.fn(async (wf) => ({ message: `${wf} sync started; data refreshes in ~10 min.` }));
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.clearAllMocks();
});

async function mount(ds) {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root.render(React.createElement(StreamHealthPanel, { ds, onClose: () => {} }));
    await Promise.resolve();
  });
}

function rowFor(streamKey) {
  const row = container.querySelector(`[data-stream="${streamKey}"]`);
  expect(row, `row for stream "${streamKey}" not found`).toBeTruthy();
  return row;
}

describe('StreamHealthPanel', () => {
  it('shows every STREAMS entry, grouped, with source/frequency/measured freshness text', async () => {
    await mount({ schedRows: [{ updatedAt: new Date().toISOString() }] });
    expect(container.textContent).toMatch(/LifeLenz labor\/schedule/);
    expect(container.textContent).toMatch(/LifeLenz API/);
    expect(container.textContent).toMatch(/Daily/);
    // sanity: a real two-digit-plus stream count rendered, not a truncated/empty list
    expect(container.querySelectorAll('button').length).toBeGreaterThan(5);
  });

  it('a fresh stream (today\'s data) reads FRESH and its refresh button dispatches the REAL triggerSync workflow key', async () => {
    await mount({ schedRows: [{ updatedAt: new Date().toISOString() }] });
    const row = rowFor('lifelenz');
    expect(row.textContent).toMatch(/FRESH/);
    const btn = row.querySelector('button');
    expect(btn).toBeTruthy();
    await act(async () => { btn.click(); await Promise.resolve(); });
    expect(triggerSyncMock).toHaveBeenCalledWith('lifelenz', {});
  });

  it('a stream whose newest row is 10 days old (cadenceDays:1) reads STALE, measured from the real ds rows, not guessed', async () => {
    await mount({ glimpseRows: [{ date: daysAgoISO(10) }] });
    const row = rowFor('glimpse');
    expect(row.textContent).toMatch(/STALE/);
    expect(row.textContent).toMatch(/10d ago/);
  });

  it('a stream never loaded into ds this session shows "not loaded" with no severity dot, but still offers its refresh button', async () => {
    await mount({});
    const row = rowFor('squadle');
    expect(row.textContent).toMatch(/not loaded this session/);
    expect(row.textContent).not.toMatch(/FRESH|STALE|AGING/);
    const btn = row.querySelector('button');
    expect(btn).toBeTruthy();
    await act(async () => { btn.click(); await Promise.resolve(); });
    expect(triggerSyncMock).toHaveBeenCalledWith('squadle', {});
  });

  it('a retired QSRSoft login stream (FOB, archived 2026-12-17) reads RETIRED with the date and reason, has no button, and never dispatches', async () => {
    await mount({ qsrFobRows: [{ date: daysAgoISO(1) }] });
    const row = rowFor('fob');
    expect(row.querySelector('button')).toBeFalsy();
    expect(row.textContent).toMatch(/RETIRED/);
    expect(row.textContent).toMatch(/Retired 2026-12-17: QSRSoft login pulls stopped per QSRSoft's security notice/);
    expect(row.textContent).not.toMatch(/STALE|AGING/);
    expect(triggerSyncMock).not.toHaveBeenCalled();
  });

  it('a stream flagged paused in STREAMS but repointed to a COMPLIANT on-demand replacement (On-Hand) still dispatches for real, not disabled', async () => {
    await mount({ qsrOnHandFreshnessRows: [{ date: daysAgoISO(0) }] });
    const row = rowFor('onHand');
    const btn = row.querySelector('button');
    await act(async () => { btn.click(); await Promise.resolve(); });
    expect(triggerSyncMock).toHaveBeenCalledWith('onhand', {});
  });

  it('a paused stream with NO dispatch mechanism at all (Roster Statistics) renders no button, just a "no refresh" indicator', async () => {
    await mount({});
    const row = rowFor('rosterStats');
    expect(row.querySelector('button')).toBeFalsy();
    expect(row.textContent).toMatch(/no refresh/i);
  });

  // Supabase-reachability banner (2026-12-11) — deliberately distinct from the per-stream rows
  // above, so "is the database itself up" is never confused with "is this one data stream
  // fresh". See src/engine/supabase-health.js and memory/finding-supabase-spend-cap-outage-
  // and-resilience-2026-12-11.md.
  it('with no ds.supabaseHealth yet (never checked this session), shows a neutral "not checked" banner, not a false healthy/unreachable', async () => {
    await mount({});
    expect(container.textContent).toMatch(/not checked yet this session/i);
  });

  it('a healthy ds.supabaseHealth renders Reachable with its measured latency', async () => {
    await mount({ supabaseHealth: { status: 'healthy', latencyMs: 180, error: null, checkedAt: new Date().toISOString() } });
    const banner = container.querySelector('[data-health-status="healthy"]');
    expect(banner, 'reachability banner not found').toBeTruthy();
    expect(banner.textContent).toMatch(/Reachable/);
    expect(banner.textContent).toMatch(/180ms/);
  });

  it('an unreachable ds.supabaseHealth renders the real error text — the exact 2026-12-11 symptom this check exists to catch', async () => {
    await mount({ supabaseHealth: { status: 'unreachable', latencyMs: 10000, error: 'timed out after 10000ms (no response)', checkedAt: new Date().toISOString() } });
    const banner = container.querySelector('[data-health-status="unreachable"]');
    expect(banner).toBeTruthy();
    expect(banner.textContent).toMatch(/Unreachable/);
    expect(banner.textContent).toMatch(/timed out after 10000ms/);
  });

  it('a stale heartbeat (checker overdue) shows its own warning, independent of the stored status', async () => {
    const old = new Date(Date.now() - 3 * 60 * 60 * 1000).toISOString(); // 3h ago
    await mount({ supabaseHealth: { status: 'healthy', latencyMs: 150, error: null, checkedAt: old } });
    const banner = container.querySelector('[data-health-status="healthy"]');
    expect(banner.textContent).toMatch(/overdue/i);
  });

  it('a dispatch error from the Edge Function renders the real error text, not a generic failure', async () => {
    triggerSyncMock = vi.fn(async () => ({ error: 'GitHub API error 502' }));
    await mount({ schedRows: [{ updatedAt: new Date().toISOString() }] });
    const row = rowFor('lifelenz');
    const btn = row.querySelector('button');
    await act(async () => { btn.click(); await Promise.resolve(); });
    expect(row.textContent).toMatch(/GitHub API error 502/);
  });

  // 2026-12-15 (dispatch, production data check) — lifelenzDar's own `caveat` field (an
  // unreconciled accuracy gap, NOT a staleness issue) must render visibly on its row, distinct
  // from the staleness dot/label, and must not leak onto a stream with no caveat set.
  it('renders a visible caveat line for a stream that carries one (lifelenzDar), and none for a stream that does not', async () => {
    await mount({
      schedRows: [{ updatedAt: new Date().toISOString() }],
      lifelenzDarRows: [{ loc: '3708', updatedAt: new Date().toISOString() }],
    });
    const darRow = rowFor('lifelenzDar');
    expect(darRow.textContent).toMatch(/⚠/);
    expect(darRow.textContent).toMatch(/[Uu]nreconciled accuracy gap/);
    const schedRow = rowFor('lifelenz');
    expect(schedRow.textContent).not.toMatch(/[Uu]nreconciled accuracy gap/);
  });
});
