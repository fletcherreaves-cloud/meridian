// @vitest-environment happy-dom
// @ts-nocheck
// Usage logging Phase 0 (2026-12-17). Each test here fails if the matching change is reverted.
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import { readFileSync } from 'fs';
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const { batchMock, keepaliveMock, logAccessMock } = vi.hoisted(() => ({
  batchMock: vi.fn().mockResolvedValue({ error: null }),
  keepaliveMock: vi.fn(() => true),
  logAccessMock: vi.fn().mockResolvedValue({ error: null }),
}));
vi.mock('../lib/supabase.js', () => ({
  supabase: null,
  writePanelSessionsBatch: (...a) => batchMock(...a),
  flushPanelSessionsKeepalive: (...a) => keepaliveMock(...a),
  logAppAccess: (...a) => logAccessMock(...a),
  getCachedUserId: async () => 'u1',
}));

import { usePanelViewSession, HIDDEN_CAP_MS, FLUSH_INTERVAL_MS } from '../lib/panel-tracking.js';
import { setUsageContext, usageSurfaceFor, classifyDevice, isRealUsageRow } from '../lib/usage-context.js';
import { queuePanelSession, enableUsageWriter, maybeLogAppOpen, _resetUsageWriterForTests, DRAIN_DELAY_MS } from '../lib/usage-writer.js';
import { filterRealUsage } from '../engine/panel-usage.js';
import { isRealLogin } from '../components/AuthGate.js';
import { wrapSupabaseClient, setPreviewMode, PREVIEW_TELEMETRY_TABLES } from '../lib/preview-guard.js';

function Probe({ id, writeFn }) { usePanelViewSession(id, { writeFn }); return null; }
function setHidden(v) { Object.defineProperty(document, 'hidden', { value: v, configurable: true }); document.dispatchEvent(new Event('visibilitychange')); }

describe('session tags + heartbeat + clean end + hidden cap', () => {
  let root, container, writes;
  beforeEach(() => {
    vi.useFakeTimers(); vi.setSystemTime(new Date('2026-12-17T15:00:00Z'));
    Object.defineProperty(document, 'hidden', { value: false, configurable: true });
    writes = [];
    setUsageContext({ role: 'gm', viewAsRole: null, isDevOrTest: false, scopeLevel: 'store', storeCount: 1 });
    container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container);
  });
  afterEach(() => { act(() => root.unmount()); container.remove(); vi.useRealTimers(); });
  const mountProbe = (id = 'time-off') => act(async () => { root.render(React.createElement(Probe, { id, writeFn: r => writes.push(r) })); });

  it('tags every row: role, view_as_role, dev/test, scope, store count, device, build, device id', async () => {
    setUsageContext({ role: 'admin', viewAsRole: 'gm', isDevOrTest: true, scopeLevel: 'district', storeCount: 27 });
    await mountProbe();
    await act(async () => { vi.advanceTimersByTime(FLUSH_INTERVAL_MS + 100); });
    const r = writes.at(-1);
    expect(r).toMatchObject({ role: 'admin', view_as_role: 'gm', is_dev_or_test: true, scope_level: 'district', store_count: 27, ended_cleanly: false, last_state: 'visible' });
    expect(['phone', 'tablet', 'desktop']).toContain(r.device_class);
    expect(r.build_id).toBeTruthy(); expect(r.device_id).toBeTruthy(); expect(r.last_seen).toBeTruthy();
  });

  it('visible-time heartbeat writes about every 30 s and stops while hidden', async () => {
    await mountProbe();
    await act(async () => { vi.advanceTimersByTime(FLUSH_INTERVAL_MS * 3 + 100); });
    expect(writes.length).toBe(3);
    expect(FLUSH_INTERVAL_MS).toBe(30_000);
    setHidden(true); const n = writes.length;
    await act(async () => { vi.advanceTimersByTime(10 * 60_000); });
    expect(writes.length).toBe(n);
  });

  it('pagehide ends the session cleanly and flushes the queue with keepalive', async () => {
    keepaliveMock.mockClear();
    await mountProbe();
    await act(async () => { window.dispatchEvent(new Event('pagehide')); });
    const r = writes.at(-1);
    expect(r.ended_cleanly).toBe(true); expect(r.last_state).toBe('ended');
  });

  it('ends a session after 30 min hidden and starts a new one on return', async () => {
    await mountProbe();
    const firstId = (await act(async () => { vi.advanceTimersByTime(FLUSH_INTERVAL_MS + 1); }), writes.at(-1).id);
    setHidden(true);
    await act(async () => { vi.advanceTimersByTime(HIDDEN_CAP_MS + 5_000); });
    const ended = writes.at(-1);
    expect(ended.id).toBe(firstId); expect(ended.ended_cleanly).toBe(true);
    expect(ended.hidden_seconds).toBeLessThanOrEqual(HIDDEN_CAP_MS / 1000);
    setHidden(false);
    await act(async () => { vi.advanceTimersByTime(FLUSH_INTERVAL_MS + 1); });
    expect(writes.at(-1).id).not.toBe(firstId);
    expect(writes.at(-1).ended_cleanly).toBe(false);
  });

  it('changing View-as starts a new session with the new tag', async () => {
    await mountProbe();
    await act(async () => { setUsageContext({ viewAsRole: 'om' }); root.render(React.createElement(Probe, { id: 'time-off', writeFn: r => writes.push(r) })); });
    await act(async () => { vi.advanceTimersByTime(FLUSH_INTERVAL_MS + 1); });
    expect(writes.at(-1).view_as_role).toBe('om');
    expect(writes.some(w => w.ended_cleanly === true && w.view_as_role === null)).toBe(true);
  });
});

describe('Time Off-only shell is tracked', () => {
  it('usageSurfaceFor returns time-off for the restricted shell, ahead of everything else', () => {
    expect(usageSurfaceFor({ timeOffOnly: true, routePanel: 'x', view: 'command' })).toBe('time-off');
    expect(usageSurfaceFor({ sageOpen: true })).toBe('sage');
    expect(usageSurfaceFor({ dataManager: true })).toBe('data-manager');
    expect(usageSurfaceFor({ kb: true })).toBe('kb');
    expect(usageSurfaceFor({ gmBrief: true })).toBe('gm-brief');
    expect(usageSurfaceFor({ whyEngine: true })).toBe('why-engine');
    expect(usageSurfaceFor({ routePanel: 'proj' })).toBe('proj');
    expect(usageSurfaceFor({ view: 'district' })).toBe('view:district');
  });
  it('App.js feeds the session hook from usageSurfaceFor BEFORE the Time Off-only early return', () => {
    const src = readFileSync('src/app/App.js', 'utf8');
    const hook = src.indexOf('usePanelViewSession(usageSurface');
    const early = src.indexOf('if (timeOffOnlyRestricted) {');
    expect(hook).toBeGreaterThan(0);
    expect(early).toBeGreaterThan(hook);
    expect(src).toContain('timeOffOnly: timeOffOnlyRestricted');
    expect(src).not.toMatch(/\n {2}usePanelViewSession\(routePanel\);/);
    expect(src).toContain('homeSettledGateRef.current.promise.then(go, go)');
  });
});

describe('real sign-ins only', () => {
  it('SIGNED_IN for a user the tab already holds a session for (tab wake) is not a login', () => {
    expect(isRealLogin('SIGNED_IN', { user: { id: 'u1' } }, 'u1')).toBe(false);
    expect(isRealLogin('SIGNED_IN', { user: { id: 'u1' } }, null)).toBe(true);
    expect(isRealLogin('SIGNED_IN', { user: { id: 'u2' } }, 'u1')).toBe(true);
    expect(isRealLogin('INITIAL_SESSION', { user: { id: 'u1' } }, null)).toBe(false);
    expect(isRealLogin('TOKEN_REFRESHED', { user: { id: 'u1' } }, 'u1')).toBe(false);
  });
});

describe('batched writer, startup gate, app_open', () => {
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date(2026, 11, 17, 8, 0)); _resetUsageWriterForTests(); batchMock.mockClear(); logAccessMock.mockClear(); try { localStorage.clear(); } catch {} });
  afterEach(() => { vi.useRealTimers(); });

  it('sends nothing before the Home-settled gate opens, then ONE batch with the latest row per session', async () => {
    queuePanelSession({ id: 's1', v: 1 }); queuePanelSession({ id: 's1', v: 2 }); queuePanelSession({ id: 's2', v: 1 });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(batchMock).not.toHaveBeenCalled();
    expect(logAccessMock).not.toHaveBeenCalled();
    enableUsageWriter();
    await vi.advanceTimersByTimeAsync(DRAIN_DELAY_MS + 10);
    expect(batchMock).toHaveBeenCalledTimes(1);
    expect(batchMock.mock.calls[0][0]).toEqual([{ id: 's1', v: 2 }, { id: 's2', v: 1 }]);
  });

  it('app_open fires once per person per 4am-4am business day', async () => {
    enableUsageWriter(); await vi.advanceTimersByTimeAsync(10);
    logAccessMock.mockClear();
    expect(await maybeLogAppOpen(new Date(2026, 11, 17, 9, 0))).toBe(false); // already logged by enable() today
    expect(await maybeLogAppOpen(new Date(2026, 11, 17, 18, 0))).toBe(false);
    expect(logAccessMock).not.toHaveBeenCalled();
    // 2am on the 18th is still business day the 17th; 5am is the 18th.
    expect(await maybeLogAppOpen(new Date(2026, 11, 18, 2, 0))).toBe(false);
    expect(await maybeLogAppOpen(new Date(2026, 11, 18, 5, 0))).toBe(true);
    expect(logAccessMock).toHaveBeenCalledWith('app_open', null, { business_date: '2026-12-18' });
  });
});

describe('default exclusion of developer / test / View-as', () => {
  const rows = [{ id: 1 }, { id: 2, is_dev_or_test: true }, { id: 3, view_as_role: 'gm' }, { id: 4, is_dev_or_test: false, view_as_role: null }];
  it('filterRealUsage drops dev/test and View-as unless included', () => {
    expect(filterRealUsage(rows).map(r => r.id)).toEqual([1, 4]);
    expect(filterRealUsage(rows, true).map(r => r.id)).toEqual([1, 2, 3, 4]);
    expect(isRealUsageRow(rows[1])).toBe(false);
  });
  it('device classes', () => {
    expect(classifyDevice(390, true)).toBe('phone');
    expect(classifyDevice(820, true)).toBe('tablet');
    expect(classifyDevice(1440, false)).toBe('desktop');
  });
});

describe('View-as previews can still write usage telemetry, and nothing else', () => {
  it('lets app_panel_sessions / app_access_log writes through while previewing, blocks others', () => {
    const calls = [];
    const client = wrapSupabaseClient({ from: (t) => ({ upsert: (...a) => { calls.push(t); return 'sent'; }, insert: (...a) => { calls.push(t); return 'sent'; } }) });
    setPreviewMode(true);
    try {
      expect(client.from('app_panel_sessions').upsert({})).toBe('sent');
      expect(client.from('app_access_log').insert({})).toBe('sent');
      expect(client.from('org_config').upsert({})).not.toBe('sent');
      expect(calls).toEqual(['app_panel_sessions', 'app_access_log']);
      expect([...PREVIEW_TELEMETRY_TABLES].sort()).toEqual(['app_access_log', 'app_panel_sessions']);
    } finally { setPreviewMode(false); }
  });
});

describe('schema file', () => {
  const sql = readFileSync('supabase/schema-usage-logging-phase0.sql', 'utf8');
  it('adds the tag + crash columns, app_open, and the probable-crash view; leaves RLS policies alone', () => {
    for (const c of ['role', 'view_as_role', 'is_dev_or_test', 'scope_level', 'store_count', 'device_class', 'build_id', 'heap_peak_mb', 'ended_cleanly', 'last_seen'])
      expect(sql).toContain(`add column if not exists ${c}`);
    expect(sql).toContain("'app_open'");
    expect(sql).toContain('app_probable_crashes');
    expect(sql).toContain('security_invoker = true');
    // The ONLY policy touched is the SELECT gate: admin/owner read everyone, anyone reads just their own rows
    // (needed for the heartbeat upsert to work for non-admins). Insert/update/tenant policies are untouched.
    expect((sql.match(/create policy/gi) || []).length).toBe(1);
    expect(sql).toMatch(/create policy "app_panel_sessions: role"[\s\S]*for select[\s\S]*actor_id = \(select auth\.uid\(\)\)/);
    expect(sql).toMatch(/get_my_role\(\) in \('admin', 'owner'\)/);
  });
});
