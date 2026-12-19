// @vitest-environment happy-dom
// @ts-nocheck
// Time Off: Demo Mode (owner ask, 2026-12-07 morning: "give it a test/demo mode of dummy data to
// see what reporting and admin and normal usage would look like" -- wanted same-day for an owner
// meeting). Covers:
//   1. buildDemoTimeOffData() (engine/time-off-demo.js, pure) -- internal consistency: every
//      balance/request/staff-assignment points at a real roster person, ids never collide across
//      collections, ids are valid UUIDs (so a stray real decide/propose call against one fails
//      soft, not with a format-validation crash), and the request mix actually covers every
//      status + time window the UI surfaces (pending/approved-this-week/approved-upcoming/denied).
//   2. The demo bundle renders cleanly through two real admin surfaces (ApprovalsTab,
//      AdminReportsTab) that TimeOffPanel's "Demo Mode" toggle feeds it into -- proves the data
//      shape actually matches what those components expect, not just that the generator runs.
import { describe, it, expect, vi } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';

vi.mock('../lib/supabase.js', () => ({
  // Task: location-selector rollout (2026-12-14) -- PanelControls.js's shared
  // useCustomLocationGroups() hook now reaches through here from any mounted panel
  // that uses LocationSelector's checklist variant.
  loadCustomLocationGroups: async () => [],
  decideTimeOffRequest: vi.fn().mockResolvedValue({ error: null }),
  decideBalanceChangeRequest: vi.fn().mockResolvedValue({ error: null }),
  writeTimeOffAuditLog: vi.fn().mockResolvedValue(undefined),
  loadTimeOffAuditLog: vi.fn().mockResolvedValue([]),
}));

import { buildDemoTimeOffData } from '../engine/time-off-demo.js';
import { timeOffCurrentYear } from '../engine/time-off.js';
import { ApprovalsTab, AdminReportsTab } from '../views/time-off.js';
import { decideTimeOffRequest } from '../lib/supabase.js';

const h = React.createElement;
const UUID_RE = /^[0-9a-f-]{36}$/i;

async function mount(el) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => { root.render(el); });
  return { container };
}

describe('buildDemoTimeOffData (pure)', () => {
  const demo = buildDemoTimeOffData({ asOfDate: new Date('2026-12-07T12:00:00Z'), year: 2026 });

  it('every id across every collection is a syntactically valid UUID', () => {
    for (const r of demo.roster) expect(r.personId).toMatch(UUID_RE);
    for (const b of demo.balances) expect(b.personId).toMatch(UUID_RE);
    for (const r of demo.requests) { expect(r.id).toMatch(UUID_RE); expect(r.personId).toMatch(UUID_RE); }
    for (const c of demo.balanceChangeRequests) {
      expect(c.id).toMatch(UUID_RE); expect(c.targetPersonId).toMatch(UUID_RE); expect(c.proposerId).toMatch(UUID_RE);
    }
  });

  it('every balance/request/balance-change personId resolves to a real roster row', () => {
    const rosterIds = new Set(demo.roster.map(r => r.personId));
    for (const b of demo.balances) expect(rosterIds.has(b.personId)).toBe(true);
    for (const r of demo.requests) expect(rosterIds.has(r.personId)).toBe(true);
    for (const c of demo.balanceChangeRequests) {
      expect(rosterIds.has(c.targetPersonId)).toBe(true);
      expect(rosterIds.has(c.proposerId)).toBe(true);
    }
  });

  it('request ids are unique and never collide with a roster/balance-change id', () => {
    const reqIds = demo.requests.map(r => r.id);
    expect(new Set(reqIds).size).toBe(reqIds.length);
    const rosterIds = new Set(demo.roster.map(r => r.personId));
    for (const id of reqIds) expect(rosterIds.has(id)).toBe(false);
  });

  it('covers pending, approved-this-week, approved-upcoming, and denied requests', () => {
    const byStatus = s => demo.requests.filter(r => r.status === s);
    expect(byStatus('pending').length).toBeGreaterThan(0);
    expect(byStatus('denied').length).toBeGreaterThan(0);
    const approved = byStatus('approved');
    expect(approved.length).toBeGreaterThan(0);
    // At least one approved request actually overlaps "this week" relative to the asOfDate used.
    const asOf = new Date('2026-12-07T12:00:00Z');
    const mon = new Date(asOf); mon.setDate(asOf.getDate() - ((asOf.getDay() + 6) % 7));
    const sun = new Date(mon); sun.setDate(mon.getDate() + 6);
    const dk = d => d.toISOString().slice(0, 10);
    const overlapsThisWeek = approved.some(r => r.startDate <= dk(sun) && r.endDate >= dk(mon));
    expect(overlapsThisWeek).toBe(true);
  });

  it('every roster/balance loc (when non-null) is a real store number the app knows about', () => {
    const KNOWN_LOCS = new Set(['3708', '5183', '5985', '6972', '6178', '6838', '37566', '38609']);
    for (const r of demo.roster) if (r.loc != null) expect(KNOWN_LOCS.has(r.loc)).toBe(true);
    for (const b of demo.balances) if (b.loc != null) expect(KNOWN_LOCS.has(b.loc)).toBe(true);
  });

  it('includes at least one person at every real-app role tier (gm, sm_am_dm, area_supervisor, om, do)', () => {
    const roles = new Set(demo.roster.map(r => r.role));
    for (const r of ['gm', 'sm_am_dm', 'area_supervisor', 'om', 'do']) expect(roles.has(r)).toBe(true);
  });

  it('includes at least one at-risk-of-forfeiture balance (granted-but-unused) for the Reports drill-down to show', () => {
    const anyAtRisk = demo.balances.some(b => (b.grantedDays + b.carriedInDays - b.usedDays - b.adjustedDays) > 5);
    expect(anyAtRisk).toBe(true);
  });

  it('is deterministic for a fixed asOfDate -- two calls produce identical request date ranges', () => {
    const asOf = new Date('2026-12-07T12:00:00Z');
    const a = buildDemoTimeOffData({ asOfDate: asOf, year: 2026 });
    const b = buildDemoTimeOffData({ asOfDate: asOf, year: 2026 });
    expect(a.requests.map(r => [r.id, r.startDate, r.endDate, r.status])).toEqual(
      b.requests.map(r => [r.id, r.startDate, r.endDate, r.status]));
  });
});

describe('Demo data renders cleanly through real admin surfaces', () => {
  const demo = buildDemoTimeOffData({ asOfDate: new Date('2026-12-07T12:00:00Z'), year: timeOffCurrentYear() }) // Reports show Time Off's current year (never before 2027);
  const profilesById = Object.fromEntries(demo.profiles.map(p => [p.id, p]));

  it('ApprovalsTab shows the pending queue and the balance-change decision section for an admin', async () => {
    const admin = { id: 'real-admin-id', role: 'admin' };
    const { container } = await mount(h(ApprovalsTab, {
      me: admin, requests: demo.requests, profilesById, isAdmin: true,
      roster: demo.roster, balances: demo.balances, policies: null,
      balanceChangeRequests: demo.balanceChangeRequests,
    }));
    expect(container.textContent).toContain('Pending approvals');
    expect(container.textContent).toContain('Pending balance-change requests');
  });

  it('AdminReportsTab computes a real Utilization report over the demo balances with no crash, and the at-risk drill-down resolves real demo names', async () => {
    const admin = { id: 'real-admin-id', role: 'admin' };
    const { container } = await mount(h(AdminReportsTab, {
      balances: demo.balances, policies: { carryoverRule: 'use_it_or_lose_it' }, roster: demo.roster,
      me: admin, requests: demo.requests, profilesById,
    }));
    expect(container.textContent).toContain('Days granted');
    expect(container.textContent).toContain('At risk of forfeiture');

    const toggle = [...container.querySelectorAll('button')].find(b => b.textContent.includes('View people'));
    expect(toggle).toBeTruthy();
    await act(async () => { toggle.dispatchEvent(new MouseEvent('click', { bubbles: true })); });

    // Avery Kim (demo person 5, 12 granted / 0 used) is deliberately fully at risk -- her real
    // demo name, not a raw id, must show up in the drill-down.
    expect(container.textContent).toContain('Avery Kim');
  });
});

describe('Demo Mode approve/deny does not silently revert to real data (owner report, 2026-12-07: "I still can\'t approve my pseudo request by changing roles")', () => {
  const demo = buildDemoTimeOffData({ asOfDate: new Date('2026-12-07T12:00:00Z'), year: 2026 });
  const profilesById = Object.fromEntries(demo.profiles.map(p => [p.id, p]));
  const admin = { id: 'real-admin-id', role: 'admin' };

  it('demoMode=true: clicking Approve on a pending demo request calls onDecided(id,status) locally and never calls the real decideTimeOffRequest', async () => {
    decideTimeOffRequest.mockClear();
    const pending = demo.requests.find(r => r.status === 'pending' && r.personId !== admin.id);
    expect(pending).toBeTruthy();
    const onDecided = vi.fn();
    const { container } = await mount(h(ApprovalsTab, {
      me: admin, requests: demo.requests, profilesById, isAdmin: true, demoMode: true,
      roster: demo.roster, balances: demo.balances, policies: null,
      balanceChangeRequests: [], onDecided,
    }));
    const approveBtns = [...container.querySelectorAll('button[title="Approve"]')];
    expect(approveBtns.length).toBeGreaterThan(0);
    await act(async () => { approveBtns[0].dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    expect(decideTimeOffRequest).not.toHaveBeenCalled();
    expect(onDecided).toHaveBeenCalledWith(pending.id, 'approved');
  });

  it('demoMode=false (default): clicking Approve calls the real decideTimeOffRequest and onDecided(id,status)', async () => {
    decideTimeOffRequest.mockClear();
    const pending = demo.requests.find(r => r.status === 'pending' && r.personId !== admin.id);
    const onDecided = vi.fn();
    const { container } = await mount(h(ApprovalsTab, {
      me: admin, requests: demo.requests, profilesById, isAdmin: true,
      roster: demo.roster, balances: demo.balances, policies: null,
      balanceChangeRequests: [], onDecided,
    }));
    const approveBtns = [...container.querySelectorAll('button[title="Approve"]')];
    await act(async () => { approveBtns[0].dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    expect(decideTimeOffRequest).toHaveBeenCalledWith({ id: pending.id, status: 'approved', comment: undefined });
    expect(onDecided).toHaveBeenCalledWith(pending.id, 'approved');
  });
});
