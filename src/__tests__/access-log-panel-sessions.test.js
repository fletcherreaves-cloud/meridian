// @vitest-environment happy-dom
// @ts-nocheck
// Owner request, live 2026-12-10: panel-view duration + active/idle, plus the same-day
// scope addition (never-opened list, bounces, cadence, role breakdown). This exercises the REAL
// AccessLogPanel's new tabs against real-shaped app_panel_sessions rows, not panel-usage.js's
// pure functions in isolation -- per this repo's "would this verification still pass if
// reverted?" standing rule, a test that only imports the engine can't tell "built" from "built
// but never wired into the panel".
import { describe, it, expect, afterEach, vi } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let _sessionRows = [];
let _profiles = [];
const fromMock = vi.fn((table) => {
  if (table !== 'profiles') throw new Error(`unexpected table: ${table}`);
  return { select: () => Promise.resolve({ data: _profiles, error: null }) };
});

vi.mock('../lib/supabase.js', () => ({
  supabase: { from: (...args) => fromMock(...args) },
  loadAppAccessLog: vi.fn(async () => []),
  loadAppPanelSessions: vi.fn(async () => _sessionRows),
}));

import { AccessLogPanel } from '../views/access-log.js';

async function mount() {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => { root.render(React.createElement(AccessLogPanel, { onClose: () => {} })); });
  await act(async () => { await Promise.resolve(); });
  return { container, root };
}

function clickTab(container, label) {
  const tabBtn = [...container.querySelectorAll('button')].find(b => b.textContent === label);
  expect(tabBtn).toBeTruthy();
  return act(async () => { tabBtn.click(); });
}

function row(overrides) {
  return {
    id: 'r-' + Math.random(), actor_id: 'u1', panel_id: 'security',
    started_at: new Date().toISOString(), ended_at: new Date().toISOString(),
    active_seconds: 50, idle_seconds: 10, hidden_seconds: 0, action_taken: null,
    ...overrides,
  };
}

describe('AccessLogPanel -- Panels/Bounces/Cadence/Roles tabs', () => {
  let container, root;
  afterEach(() => { act(() => root?.unmount()); container?.remove(); _sessionRows = []; _profiles = []; });

  it('Panels tab shows a real panel with real aggregated duration', async () => {
    _sessionRows = [row({ panel_id: 'security', active_seconds: 120, idle_seconds: 30, hidden_seconds: 0 })];
    ({ container, root } = await mount());
    await clickTab(container, 'Panels');
    expect(container.textContent).toContain('Security');
    expect(container.textContent).toMatch(/2m 30s|150s/); // total 150s
  });

  it('Panels tab "never opened in 30 days" filter narrows to only stale/zero panels', async () => {
    _sessionRows = [row({ panel_id: 'security', started_at: new Date().toISOString() })]; // viewed just now
    ({ container, root } = await mount());
    await clickTab(container, 'Panels');
    const rowsBefore = container.querySelectorAll('tbody tr').length;
    const checkbox = container.querySelector('input[type=checkbox]');
    expect(checkbox).toBeTruthy();
    await act(async () => { checkbox.click(); });
    const rowsAfter = container.querySelectorAll('tbody tr').length;
    // security was just viewed, so filtering to "never opened recently" must exclude it and
    // shrink the row count (every OTHER registry panel has zero sessions -> still "never").
    expect(rowsAfter).toBeLessThan(rowsBefore);
    expect(container.textContent).not.toMatch(/Security/);
  });

  it('Bounces tab surfaces a sub-5s visit distinctly from real/longer visits', async () => {
    _sessionRows = [
      row({ panel_id: 'aiscan', active_seconds: 1, idle_seconds: 0, hidden_seconds: 0 }),
      row({ panel_id: 'security', active_seconds: 60, idle_seconds: 0, hidden_seconds: 0 }),
    ];
    ({ container, root } = await mount());
    await clickTab(container, 'Bounces');
    expect(container.textContent).toMatch(/Anomaly Scan|aiscan/);
    expect(container.textContent).not.toContain('Security'); // not a bounce, excluded
  });

  it('Cadence tab reports distinct-day repeat visits for a (user, panel) pair', async () => {
    const today = new Date();
    const yesterday = new Date(Date.now() - 86400000);
    _sessionRows = [
      row({ actor_id: 'u1', panel_id: 'security', started_at: today.toISOString() }),
      row({ actor_id: 'u1', panel_id: 'security', started_at: yesterday.toISOString() }),
    ];
    _profiles = [{ id: 'u1', name: 'G Manager', email: 'g@example.com', role: 'gm' }];
    ({ container, root } = await mount());
    await clickTab(container, 'Cadence');
    expect(container.textContent).toContain('G Manager');
    expect(container.textContent).toContain('2 / 28');
  });

  it('Roles tab breaks a panel\'s views out by the viewer\'s role', async () => {
    _sessionRows = [
      row({ actor_id: 'u1', panel_id: 'security' }),
      row({ actor_id: 'u2', panel_id: 'security' }),
    ];
    _profiles = [
      { id: 'u1', name: 'A', email: 'a@x.com', role: 'gm' },
      { id: 'u2', name: 'B', email: 'b@x.com', role: 'do' },
    ];
    ({ container, root } = await mount());
    await clickTab(container, 'Roles');
    expect(container.textContent).toMatch(/GM.*: 1/);
    expect(container.textContent).toMatch(/DO.*: 1/);
  });

  it('Panels tab shows the action-taken count only for a panel that was actually tracked', async () => {
    _sessionRows = [
      row({ panel_id: 'admin-panel', action_taken: true }),
      row({ panel_id: 'admin-panel', action_taken: false }),
      row({ panel_id: 'security', action_taken: null }),
    ];
    ({ container, root } = await mount());
    await clickTab(container, 'Panels');
    expect(container.textContent).toContain('1 / 2 taken');
  });

  it('Effectiveness tab reads "not enough data" for every panel when there are zero sessions — the real measured production state', async () => {
    _sessionRows = [];
    ({ container, root } = await mount());
    await clickTab(container, 'Effectiveness');
    expect(container.textContent).toContain('All');
    expect(container.textContent).toContain('zero real rows');
    // every data row in the table reads the insufficient-data label, never a fabricated score
    expect(container.textContent).not.toMatch(/✅ Healthy|🔴 Dead weight/);
    expect(container.querySelectorAll('tbody tr').length).toBeGreaterThan(0);
  });

  it('Effectiveness tab classifies a real, well-used panel as healthy once it clears the minimum session floor', async () => {
    _sessionRows = Array.from({ length: 10 }, () => row({
      panel_id: 'security', started_at: new Date().toISOString(),
      active_seconds: 90, idle_seconds: 10, hidden_seconds: 0,
    }));
    ({ container, root } = await mount());
    await clickTab(container, 'Effectiveness');
    expect(container.textContent).toContain('healthy');
    expect(container.textContent).toContain('Security');
    expect(container.textContent).toContain('✅ Healthy');
  });
});
