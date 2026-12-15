// @vitest-environment happy-dom
// @ts-nocheck
// Payroll start-date anchor + JTC/Job Title columns (owner ask, 2026-12-14/15) -- rendered
// checks that AdminPayrollEntryTab (mounted through AdminReportsTab, the same way every other
// Payroll Entry List render test in this repo already does -- AdminPayrollEntryTab itself is not
// exported) actually wires recentPayPeriodsFromAnchor() into its "Jump to a recent pay period"
// dropdown as a real fallback tier -- not just that the pure engine function works in isolation
// (this repo's own "would this verification still pass if the wiring were deleted?" standing
// rule) -- and that the new JTC/Job Title columns render real resolved values.
import { describe, it, expect, vi } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';

vi.mock('../lib/supabase.js', () => ({
  loadCustomLocationGroups: async () => [],
  loadTimeOffAuditLog: vi.fn().mockResolvedValue([]),
  decideTimeOffRequest: vi.fn().mockResolvedValue({ error: null }),
  decideBalanceChangeRequest: vi.fn().mockResolvedValue({ error: null }),
  writeTimeOffAuditLog: vi.fn().mockResolvedValue(undefined),
  undoTimeOffDenial: vi.fn().mockResolvedValue({ error: null }),
  loadQsrPayPeriods: vi.fn(),
  loadQsrGeidLinks: vi.fn().mockResolvedValue([]),
  loadQsrPayPeriodHistoryForGeids: vi.fn().mockResolvedValue([]),
}));

async function mount(el) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => { root.render(el); });
  return { container };
}
function clickTab(container, label) {
  const b = [...container.querySelectorAll('button')].find(x => x.textContent.trim().startsWith(label));
  expect(b).toBeTruthy();
  return act(async () => { b.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
}
async function flush() { await act(async () => { await Promise.resolve(); await Promise.resolve(); }); }

const requests = [
  { id: 'r1', personId: 'hourly-1', loc: '0003708', bucket: 'vacation', startDate: '2026-12-05', endDate: '2026-12-06', daysRequested: 2, status: 'approved', createdAt: '2026-11-20T10:00:00Z' },
];
const admin = { id: 'admin1', role: 'admin' };

describe('AdminReportsTab > Payroll Entry List -- payroll start-date anchor dropdown (owner ask, 2026-12-14/15)', () => {
  it('populates the dropdown with anchor-computed periods when the real QSRSoft periods resolve empty AND policies.payrollStartDate is set', async () => {
    const { loadQsrPayPeriods } = await import('../lib/supabase.js');
    loadQsrPayPeriods.mockResolvedValue([]); // no real pay-period data visible
    const { AdminReportsTab } = await import('../views/time-off.js');
    const h = React.createElement;
    const roster = [{ personId: 'hourly-1', name: 'Alice', role: 'gm' }];
    const policies = { carryoverRule: 'use_it_or_lose_it', payrollStartDate: '2026-12-01', unitsByBucket: { vacation: { displayUnit: 'days' } } };
    const { container } = await mount(h(AdminReportsTab, {
      balances: [], policies, roster, me: admin, requests, profilesById: {}, profiles: [],
    }));
    await clickTab(container, 'Payroll Entry List');
    await flush();
    // The anchor-computed message names the Settings location, not the "no real data" one.
    expect(container.textContent).toContain('payroll start date anchor');
    expect(container.textContent).not.toContain('no payroll start date anchor is set yet');
    const select = container.querySelector('select');
    expect(select).toBeTruthy();
    expect(select.querySelectorAll('option').length).toBeGreaterThan(1);
    // The anchor period containing the request's own dates (2026-12-01 - 2026-12-14) is on
    // offer among the dropdown's options, even though "today"'s own current anchor period
    // (2026-12-15 onward) is what's initially selected.
    expect(container.textContent).toContain('Dec 1, 2026');
  });

  it('stays hidden-with-manual-only (no dropdown at all) when NEITHER the real data NOR an anchor is available', async () => {
    const { loadQsrPayPeriods } = await import('../lib/supabase.js');
    loadQsrPayPeriods.mockResolvedValue([]);
    const { AdminReportsTab } = await import('../views/time-off.js');
    const h = React.createElement;
    const roster = [{ personId: 'hourly-1', name: 'Alice', role: 'gm' }];
    const policies = { carryoverRule: 'use_it_or_lose_it', unitsByBucket: { vacation: { displayUnit: 'days' } } }; // no payrollStartDate
    const { container } = await mount(h(AdminReportsTab, {
      balances: [], policies, roster, me: admin, requests, profilesById: {}, profiles: [],
    }));
    await clickTab(container, 'Payroll Entry List');
    await flush();
    expect(container.querySelector('select')).toBeNull();
    expect(container.textContent).toContain('no payroll start date anchor is set yet');
    const dateInputs = [...container.querySelectorAll('input[type="date"]')];
    expect(dateInputs.length).toBe(2); // the manual Start/End inputs are always there
  });

  it('the REAL QSRSoft-sourced periods always win over the anchor, even when payrollStartDate is also set', async () => {
    const { loadQsrPayPeriods } = await import('../lib/supabase.js');
    loadQsrPayPeriods.mockResolvedValue([{ start: '2026-12-01', end: '2026-12-14' }]);
    const { AdminReportsTab } = await import('../views/time-off.js');
    const h = React.createElement;
    const roster = [{ personId: 'hourly-1', name: 'Alice', role: 'gm' }];
    const policies = { carryoverRule: 'use_it_or_lose_it', payrollStartDate: '2020-01-01', unitsByBucket: { vacation: { displayUnit: 'days' } } };
    const { container } = await mount(h(AdminReportsTab, {
      balances: [], policies, roster, me: admin, requests, profilesById: {}, profiles: [],
    }));
    await clickTab(container, 'Payroll Entry List');
    await flush();
    expect(container.textContent).not.toContain('payroll start date anchor');
    expect(container.textContent).not.toContain('No real pay-period data visible');
    expect(container.querySelector('select')).toBeTruthy();
    expect(container.textContent).toContain('Dec 1, 2026');
    expect(container.textContent).not.toContain('2020');
  });
});

describe('AdminReportsTab > Payroll Entry List -- JTC + Job Title columns (owner ask, 2026-12-14/15)', () => {
  it('shows a known JTC + its mapped Job Title for an hourly employee', async () => {
    const { loadQsrPayPeriods } = await import('../lib/supabase.js');
    loadQsrPayPeriods.mockResolvedValue([{ start: '2026-12-01', end: '2026-12-14' }]);
    const { AdminReportsTab } = await import('../views/time-off.js');
    const h = React.createElement;
    const roster = [{ personId: 'hourly-1', name: 'Alice', role: 'gm' }];
    const policies = { carryoverRule: 'use_it_or_lose_it', unitsByBucket: { vacation: { displayUnit: 'days' } } };
    const profileRosterDates = [{ personId: 'hourly-1', jobTitleCode: '00647' }];
    const { container } = await mount(h(AdminReportsTab, {
      balances: [], policies, roster, me: admin, requests, profilesById: {}, profiles: [], profileRosterDates,
    }));
    await clickTab(container, 'Payroll Entry List');
    await flush();
    expect(container.textContent).toContain('00647');
    expect(container.textContent).toContain('Certified Shift Manager');
  });

  it("falls back to the role's own display label for a supervisor-and-above role with no JTC mapping", async () => {
    const { loadQsrPayPeriods } = await import('../lib/supabase.js');
    loadQsrPayPeriods.mockResolvedValue([{ start: '2026-12-01', end: '2026-12-14' }]);
    const { AdminReportsTab } = await import('../views/time-off.js');
    const h = React.createElement;
    const roster = [{ personId: 'hourly-1', name: 'Alice', role: 'area_supervisor' }];
    const policies = { carryoverRule: 'use_it_or_lose_it', unitsByBucket: { vacation: { displayUnit: 'days' } } };
    const { container } = await mount(h(AdminReportsTab, {
      balances: [], policies, roster, me: admin, requests, profilesById: {}, profiles: [],
    }));
    await clickTab(container, 'Payroll Entry List');
    await flush();
    expect(container.textContent).toContain('AS (Area Supervisor)');
  });

  it('leaves Job Title blank (em-dash placeholder) for an ordinary employee with no JTC mapping and no supervisor role', async () => {
    const { loadQsrPayPeriods } = await import('../lib/supabase.js');
    loadQsrPayPeriods.mockResolvedValue([{ start: '2026-12-01', end: '2026-12-14' }]);
    const { AdminReportsTab } = await import('../views/time-off.js');
    const h = React.createElement;
    const roster = [{ personId: 'hourly-1', name: 'Alice', role: 'manager' }];
    const policies = { carryoverRule: 'use_it_or_lose_it', unitsByBucket: { vacation: { displayUnit: 'days' } } };
    const { container } = await mount(h(AdminReportsTab, {
      balances: [], policies, roster, me: admin, requests, profilesById: {}, profiles: [],
    }));
    await clickTab(container, 'Payroll Entry List');
    await flush();
    expect(container.textContent).toContain('Job Title'); // the column header renders
    expect(container.textContent).not.toContain('Certified Shift Manager');
    expect(container.textContent).not.toContain('AS (Area Supervisor)');
  });
});
