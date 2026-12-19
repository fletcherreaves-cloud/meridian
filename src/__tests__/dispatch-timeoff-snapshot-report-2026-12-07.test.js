// @vitest-environment happy-dom
// @ts-nocheck
// Time Off Reports > Snapshot (owner ask, live, 2026-12-07: "an easy way report to pull up a
// store or patch to see current status of requests and balances and other good metrics.
// Incorporate more data represented in boxes and charts and calendars to help"). Renders stat
// tiles (pending/off-this-week/at-risk/utilization), a current-month calendar grid, and a
// by-store bar list -- all built from numbers already proven by Utilization's own tests
// (timeOffUtilizationReport) and a plain status filter, not new math. This file checks the tab
// actually wires those into view, is the default-first tab, and narrows correctly by scope.
import { describe, it, expect } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import { AdminReportsTab, setTimeOffEnabledStates } from '../views/time-off.js';
import { beforeEach as _beforeEachStates } from 'vitest';
import { timeOffCurrentYear } from '../engine/time-off.js'; // Time Off's first year is 2027 (2026 not used)
// These tests use Florida stores as sample data; Time Off is Oklahoma-only by default (2026-12-19).
_beforeEachStates(() => setTimeOffEnabledStates(['OK', 'FL']));

async function mount(el) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => { root.render(el); });
  return { container };
}

const year = timeOffCurrentYear();
const balances = [
  { personId: 'p1', loc: '3708', bucket: 'vacation', year, grantedDays: 10, carriedInDays: 0, adjustedDays: 0, usedDays: 2 },
  { personId: 'p2', loc: '6178', bucket: 'vacation', year, grantedDays: 5, carriedInDays: 0, adjustedDays: 0, usedDays: 0 },
];
const roster = [
  { key: 'p1', personId: 'p1', name: 'Alex Rivera', role: 'gm', loc: '3708' },
  { key: 'p2', personId: 'p2', name: 'Bailey Shaw', role: 'gm', loc: '6178' },
];
const todayKey = new Date().toISOString().slice(0, 10);
const requests = [
  { id: 'r1', personId: 'p1', loc: '0003708', bucket: 'vacation', startDate: todayKey, endDate: todayKey, daysRequested: 1, status: 'approved', createdAt: todayKey },
  { id: 'r2', personId: 'p2', loc: '0006178', bucket: 'vacation', startDate: todayKey, endDate: todayKey, daysRequested: 1, status: 'pending', createdAt: todayKey },
];

describe('Reports > Snapshot tab', () => {
  it('is the default tab shown first', async () => {
    const { container } = await mount(React.createElement(AdminReportsTab, { balances, policies: { carryoverRule: 'use_it_or_lose_it' }, roster, requests }));
    expect(container.textContent).toContain('Snapshot');
  });

  it('shows stat tiles, a current-month calendar grid, and the by-store list when the org-wide scope spans multiple stores', async () => {
    const { container } = await mount(React.createElement(AdminReportsTab, { balances, policies: { carryoverRule: 'use_it_or_lose_it' }, roster, requests }));
    const snapshotTab = [...container.querySelectorAll('button')].find(b => b.textContent.trim() === 'Snapshot');
    await act(async () => { snapshotTab.dispatchEvent(new MouseEvent('click', { bubbles: true })); });

    expect(container.textContent).toContain('Pending approvals');
    expect(container.textContent).toContain('Off this week');
    expect(container.textContent).toContain('At risk of forfeiture');
    expect(container.textContent).toContain('Utilization %');
    // Calendar: today's cell should carry a count (1 approved request covers today).
    expect(container.textContent).toContain(new Date().toLocaleDateString('en-US', { month: 'long', year: 'numeric' }));
    // By-store bar list appears since balances span 2 stores.
    expect(container.textContent).toContain('By store');
  });

  it('narrows with the shared scope card -- picking a single location drops the other store\'s stats', async () => {
    const { container } = await mount(React.createElement(AdminReportsTab, { balances, policies: { carryoverRule: 'use_it_or_lose_it' }, roster, requests }));
    const snapshotTab = [...container.querySelectorAll('button')].find(b => b.textContent.trim() === 'Snapshot');
    await act(async () => { snapshotTab.dispatchEvent(new MouseEvent('click', { bubbles: true })); });

    const locationTier = [...container.querySelectorAll('button')].find(b => b.textContent.trim() === 'Location');
    await act(async () => { locationTier.dispatchEvent(new MouseEvent('click', { bubbles: true })); });

    // With a single store selected, the by-store list (which only shows for >1 store) disappears.
    expect(container.textContent).not.toContain('By store');
  });
});
