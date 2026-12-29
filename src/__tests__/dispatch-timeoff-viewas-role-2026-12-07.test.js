// @vitest-environment happy-dom
// @ts-nocheck
// Time Off: wire App.js's existing View As Role sandbox into TimeOffPanel (owner ask, 2026-12-07:
// "fix the me mimicking as role to work in this time off section... it would help me to simulate
// approving time off and other factors"). TimeOffPanel never received viewAsRole/viewAsScope at
// all before this -- it always used the real signed-in admin's own identity/role for every
// authority check, even while every OTHER panel (Curated Home, Security, At A Glance) was already
// honoring the sandbox.
//
// Covers:
//   1. viewAsSimState()/inSimScope() (engine/time-off.js, pure) -- the scoping derivation itself.
//   2. The sharp consequence this was missing: ApprovalsTab's existing `myLevel = roleLevel(me?.
//      role)` authority check (canDecideBalanceChanges) now correctly reflects the SIMULATED
//      role's level, not the real admin's -- "View as GM" can no longer see the OM/DO-only
//      balance-change decision section, and "View as OM" (unscoped) correctly CAN, with zero
//      changes needed inside ApprovalsTab itself (meView/`role` override only, `id` untouched).
import { describe, it, expect, vi } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';

vi.mock('../lib/supabase.js', () => ({
  decideTimeOffRequest: vi.fn().mockResolvedValue({ error: null }),
  decideBalanceChangeRequest: vi.fn().mockResolvedValue({ error: null }),
  writeTimeOffAuditLog: vi.fn().mockResolvedValue(undefined),
}));

import { viewAsSimState, inSimScope } from '../engine/time-off.js';
import { ApprovalsTab } from '../views/time-off.js';

const h = React.createElement;
async function mount(el) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => { root.render(el); });
  return { container, root };
}

describe('viewAsSimState (pure)', () => {
  const realAdmin = { id: 'admin1', role: 'admin' };

  it('is never simulating for a non-admin viewer, whatever viewAsRole is set', () => {
    expect(viewAsSimState({ isAdmin: false, viewAsRole: 'gm', viewAsScope: '3708' }).simulating).toBe(false);
  });

  it('is never simulating with no viewAsRole', () => {
    expect(viewAsSimState({ isAdmin: true, viewAsRole: null }).simulating).toBe(false);
  });

  it('"View as Owner"/"View as Admin" from an admin account never counts as simulating (same top tier)', () => {
    expect(viewAsSimState({ isAdmin: true, viewAsRole: 'owner' }).simulating).toBe(false);
    expect(viewAsSimState({ isAdmin: true, viewAsRole: 'admin' }).simulating).toBe(false);
  });

  it('a real admin simulating a store-tier role with a store scope resolves exactly that one store', () => {
    const s = viewAsSimState({ isAdmin: true, viewAsRole: 'gm', viewAsScope: '3708', staffAssignments: [] });
    expect(s.simulating).toBe(true);
    expect(s.simAltitude).toBe('store');
    expect([...s.simAllowedLocs]).toEqual(['3708']);
  });

  it('a patch-tier role with NO scope picked yet resolves to "no restriction" (null), not an empty set', () => {
    const s = viewAsSimState({ isAdmin: true, viewAsRole: 'do', viewAsScope: null, staffAssignments: [] });
    expect(s.simulating).toBe(true);
    expect(s.simAltitude).toBe('patch');
    expect(s.simAllowedLocs).toBeNull();
  });

  it('a patch-tier role WITH a scope resolves through the real staff_assignments graph (same viewAsAllowedLocs() every other consumer uses)', () => {
    const rows = [
      { person: 'Dana OM', role: 'area_supervisor', target_type: 'store', target: '5985', start: '2026-01-01' },
      { person: 'Dana OM', role: 'area_supervisor', target_type: 'store', target: '10422', start: '2026-01-01' },
    ];
    const s = viewAsSimState({ isAdmin: true, viewAsRole: 'om', viewAsScope: 'Dana OM', staffAssignments: rows });
    expect([...s.simAllowedLocs].sort()).toEqual(['10422', '5985']);
  });
});

describe('inSimScope (pure)', () => {
  it('always true when not simulating, regardless of loc', () => {
    const s = { simulating: false, simAllowedLocs: null };
    expect(inSimScope('3708', s)).toBe(true);
    expect(inSimScope(null, s)).toBe(true);
  });

  it('always true when simulating but no restriction has been resolved yet', () => {
    const s = { simulating: true, simAllowedLocs: null };
    expect(inSimScope('3708', s)).toBe(true);
    expect(inSimScope(null, s)).toBe(true);
  });

  it('a scoped simulation includes only a row whose own loc is in the resolved set', () => {
    const s = { simulating: true, simAllowedLocs: new Set(['3708']) };
    expect(inSimScope('3708', s)).toBe(true);
    expect(inSimScope('0003708', s)).toBe(true); // padded form normalizes the same
    expect(inSimScope('5183', s)).toBe(false);
  });

  it('a district/patch-tier row (loc === null) is OUT of scope once a simulation has narrowed things down', () => {
    const s = { simulating: true, simAllowedLocs: new Set(['3708']) };
    expect(inSimScope(null, s)).toBe(false);
  });
});

describe('ApprovalsTab under a simulated role (the real consequence this dispatch fixes)', () => {
  const requests = [
    { id: 'r1', personId: 'p-gm-store', loc: '3708', bucket: 'vacation', status: 'pending', startDate: '2026-12-15', endDate: '2026-12-16', createdAt: '2026-12-01' },
    { id: 'r2', personId: 'p-other-store', loc: '5183', bucket: 'vacation', status: 'pending', startDate: '2026-12-20', endDate: '2026-12-21', createdAt: '2026-12-01' },
  ];
  const balanceChangeRequests = [
    { id: 'bcr1', status: 'pending', targetPersonId: 'p-gm-store', proposerId: 'someone', bucket: 'vacation', year: 2026, proposedGrantedDays: 12 },
  ];
  const profilesById = {
    'p-gm-store': { id: 'p-gm-store', name: 'Store Person' },
    'p-other-store': { id: 'p-other-store', name: 'Other Store Person' },
  };

  it('"View as GM" (scoped to one store, isAdmin forced false) sees only that store\'s request, and the balance-change decision section is GONE', async () => {
    // Exactly what TimeOffPanel now builds: meView.role overridden, requests/balances scoped,
    // isAdmin:effectiveAdmin (false while simulating) -- see this component's own myLevel/
    // canDecideBalanceChanges, both read straight off these props with no changes of their own.
    const meView = { id: 'admin1', role: 'gm' };
    const scopedRequests = requests.filter(r => r.loc === '3708');
    const { container } = await mount(h(ApprovalsTab, {
      me: meView, requests: scopedRequests, profilesById, isAdmin: false, balanceChangeRequests,
    }));
    expect(container.textContent).toContain('Store Person');
    expect(container.textContent).not.toContain('Other Store Person');
    expect(container.textContent).not.toContain('Pending balance-change requests');
  });

  it('"View as OM" (unscoped, isAdmin forced false) sees every pending request but no balance-change section (Time Off admins only since 2026-12-28)', async () => {
    const meView = { id: 'admin1', role: 'om' };
    const { container } = await mount(h(ApprovalsTab, {
      me: meView, requests, profilesById, isAdmin: false, balanceChangeRequests,
    }));
    expect(container.textContent).toContain('Store Person');
    expect(container.textContent).toContain('Other Store Person');
    expect(container.textContent).not.toContain('Pending balance-change requests');
  });

  it('sanity check: simulating the REAL admin role unchanged (no override) behaves as a real admin always has', async () => {
    const { container } = await mount(h(ApprovalsTab, {
      me: { id: 'admin1', role: 'admin' }, requests, profilesById, isAdmin: true, balanceChangeRequests,
    }));
    expect(container.textContent).toContain('Pending balance-change requests');
  });
});
