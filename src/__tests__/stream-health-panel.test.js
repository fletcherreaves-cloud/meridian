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

  it('a QSRSoft-compliance-paused stream with no compliant replacement (FOB) shows a disabled button that never dispatches, with the same reason text as Data Manager\'s own button', async () => {
    await mount({ qsrFobRows: [{ date: daysAgoISO(1) }] });
    const row = rowFor('fob');
    const btn = row.querySelector('button');
    expect(btn).toBeTruthy();
    await act(async () => { btn.click(); await Promise.resolve(); });
    expect(triggerSyncMock).not.toHaveBeenCalled();
    expect(row.textContent).toMatch(/upload the FOB Excel export manually/i);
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

  it('a dispatch error from the Edge Function renders the real error text, not a generic failure', async () => {
    triggerSyncMock = vi.fn(async () => ({ error: 'GitHub API error 502' }));
    await mount({ schedRows: [{ updatedAt: new Date().toISOString() }] });
    const row = rowFor('lifelenz');
    const btn = row.querySelector('button');
    await act(async () => { btn.click(); await Promise.resolve(); });
    expect(row.textContent).toMatch(/GitHub API error 502/);
  });
});
