// @vitest-environment happy-dom
// @ts-nocheck
// Time Off: PER-BUCKET display units (owner ask, 2026-12-09, verbatim): "For Display units in
// Time Off settings, make it for each time off type (vacation, PTO and holiday) I will probably
// change PTO to hourly. But want flexibility to do so on any."
//
// Widens the single flat `time_off_policies.display_unit`/`hours_per_day` pair (shipped
// 2026-12-07, see dispatch-timeoff-display-units-2026-12-07.test.js) to an independent choice
// per real accrual bucket (vacation/pto/holiday -- `unpaid` excluded, it is never balance-backed,
// schema-time-off.sql's own documented design). Data shape: `policies.unitsByBucket = { [bucket]:
// { displayUnit, hoursPerDay } }`, a NEW JSONB column (`units_by_bucket`) on the EXISTING
// `time_off_policies` table -- see supabase/schema-time-off-units-by-bucket-2026-12-09.sql
// (NOT yet run against the live DB; flagged in this dispatch's PR/report, not applied here).
//
// Four things this file checks, matching this dispatch's own "what done looks like":
//   (a) the new per-bucket formatter behavior (engine/time-off.js's `_unitsFor`, exercised via
//       its four exported formatters with the new optional 3rd `bucket` argument)
//   (b) fallback-to-old-flat-setting for an org that hasn't touched the new per-bucket config
//       yet (a bucket absent from `unitsByBucket`, or `unitsByBucket` absent/null entirely)
//   (c) the Settings UI (AdminGrantCarryoverTab) renders and saves three independent blocks
//   (d) a spot-check of real view-layer call sites (RequestTab's balance pills/cards), per this
//       repo's own CLAUDE.md "would this verification still pass if the change were reverted?"
//       rule -- rendering through the real call site, not just the engine function in isolation.
import { describe, it, expect, vi, afterEach } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import { fmtDaysAmount, fmtDaysCount, displayUnitLabel, toDisplayAmount } from '../engine/time-off.js';

// ============================================================================
// (a) + (b) -- pure formatter behavior
// ============================================================================
describe('per-bucket formatters (pure) -- engine/time-off.js', () => {
  it('a bucket with its own override uses it, independent of the flat org-wide setting', () => {
    const policies = { displayUnit: 'days', hoursPerDay: 8, unitsByBucket: { pto: { displayUnit: 'hours', hoursPerDay: 8 } } };
    expect(fmtDaysAmount(5, policies, 'pto')).toBe('40.0 hrs');
    expect(displayUnitLabel(policies, 'pto')).toBe('hrs');
    expect(toDisplayAmount(5, policies, 'pto')).toBe(40);
    // Vacation/holiday have no override in this policies row -- they fall back to the flat
    // setting ('days'), NOT to PTO's override. Overrides never leak across buckets.
    expect(fmtDaysAmount(5, policies, 'vacation')).toBe('5.0 days');
    expect(fmtDaysAmount(5, policies, 'holiday')).toBe('5.0 days');
  });

  it('each of the 3 real buckets can independently be hours or days at the same time', () => {
    const policies = {
      displayUnit: 'days', hoursPerDay: 8,
      unitsByBucket: {
        vacation: { displayUnit: 'days' },
        pto: { displayUnit: 'hours', hoursPerDay: 8 },
        holiday: { displayUnit: 'hours', hoursPerDay: 10 },
      },
    };
    expect(fmtDaysAmount(2, policies, 'vacation')).toBe('2.0 days');
    expect(fmtDaysAmount(2, policies, 'pto')).toBe('16.0 hrs');
    expect(fmtDaysAmount(2, policies, 'holiday')).toBe('20.0 hrs');
    // Each bucket's own hoursPerDay is used for ITS conversion, not the org-wide flat one.
    expect(toDisplayAmount(1, policies, 'pto')).toBe(8);
    expect(toDisplayAmount(1, policies, 'holiday')).toBe(10);
  });

  it('(b) a bucket missing from unitsByBucket falls back to the pre-existing flat displayUnit/hoursPerDay -- no silent reset to days', () => {
    const policies = { displayUnit: 'hours', hoursPerDay: 8, unitsByBucket: { pto: { displayUnit: 'hours', hoursPerDay: 10 } } };
    // vacation has no override -> inherits the FLAT setting, which is 'hours' here (an org that
    // set the old single global toggle to hours before this dispatch shipped must keep seeing
    // hours everywhere it hasn't since explicitly overridden back to days).
    expect(fmtDaysAmount(1, policies, 'vacation')).toBe('8.0 hrs');
    // pto's own override (10/day) wins over the flat 8/day.
    expect(fmtDaysAmount(1, policies, 'pto')).toBe('10.0 hrs');
  });

  it('(b) unitsByBucket entirely absent/null (an org that never touched the new config, or the migration not yet run) behaves exactly like the pre-2026-12-09 flat-only shape', () => {
    const flatOnly = { displayUnit: 'days', hoursPerDay: 8 };
    expect(fmtDaysAmount(10, flatOnly, 'vacation')).toBe('10.0 days');
    expect(fmtDaysAmount(10, { ...flatOnly, unitsByBucket: null }, 'pto')).toBe('10.0 days');
    expect(fmtDaysAmount(10, { ...flatOnly, unitsByBucket: {} }, 'holiday')).toBe('10.0 days');
  });

  it('omitting bucket entirely (a combined/aggregate figure spanning more than one bucket) skips straight to the flat setting, same as before this dispatch', () => {
    const policies = { displayUnit: 'hours', hoursPerDay: 8, unitsByBucket: { pto: { displayUnit: 'days' } } };
    expect(fmtDaysAmount(1, policies)).toBe('8.0 hrs');
    expect(fmtDaysCount(1, policies)).toBe('8.0 hrs');
  });

  it('an override with a garbage/partial displayUnit value is treated as "no override" for that field, not as hours', () => {
    const policies = { displayUnit: 'days', unitsByBucket: { vacation: { displayUnit: 'weeks' } } };
    expect(displayUnitLabel(policies, 'vacation')).toBe('days');
  });

  it('a missing/zero/negative per-bucket hoursPerDay falls back to the bucket-level _hpd chain (flat hoursPerDay, else 8), never divides by zero', () => {
    expect(fmtDaysAmount(1, { displayUnit: 'days', unitsByBucket: { pto: { displayUnit: 'hours', hoursPerDay: 0 } } }, 'pto')).toBe('8.0 hrs');
    expect(fmtDaysAmount(1, { displayUnit: 'days', hoursPerDay: 10, unitsByBucket: { pto: { displayUnit: 'hours' } } }, 'pto')).toBe('10.0 hrs');
  });
});

// ============================================================================
// (c) + (d) -- Settings UI (3 independent blocks) and real view-layer call sites
// ============================================================================
const submitTimeOffRequest = vi.fn().mockResolvedValue({ error: null, id: 'r1' });
const saveTimeOffPolicies = vi.fn().mockResolvedValue({ error: null });

vi.mock('../lib/supabase.js', () => ({
  supabase: null,
  loadTimeOffPolicies: vi.fn().mockResolvedValue(null),
  saveTimeOffPolicies: (...a) => saveTimeOffPolicies(...a),
  loadTimeOffAdmins: vi.fn().mockResolvedValue([]),
  grantTimeOffAdmin: vi.fn().mockResolvedValue({ error: null }),
  revokeTimeOffAdmin: vi.fn().mockResolvedValue({ error: null }),
  loadTimeOffBalances: vi.fn().mockResolvedValue([]),
  saveTimeOffBalance: vi.fn().mockResolvedValue({ error: null }),
  loadTimeOffRequests: vi.fn().mockResolvedValue([]),
  submitTimeOffRequest: (...a) => submitTimeOffRequest(...a),
  decideTimeOffRequest: vi.fn().mockResolvedValue({ error: null }),
  notifyTimeOffEvent: vi.fn().mockResolvedValue({ saved: 1 }),
  cancelTimeOffRequest: vi.fn().mockResolvedValue({ error: null }),
  awardTimeOff: vi.fn().mockResolvedValue({ error: null }),
  getTimeOffOverlapCount: vi.fn().mockResolvedValue(0),
  loadTimeOffApprovalRouting: vi.fn().mockResolvedValue([]),
  loadTimeOffBlackoutDates: vi.fn().mockResolvedValue([]),
  loadTimeOffRequestDraft: vi.fn().mockResolvedValue(null),
  saveTimeOffRequestDraft: vi.fn().mockResolvedValue({ error: null }),
  clearTimeOffRequestDraft: vi.fn().mockResolvedValue({ error: null }),
  loadTimeOffAccountStatus: vi.fn().mockResolvedValue([]),
  setTimeOffAccountStatus: vi.fn().mockResolvedValue({ error: null }),
  loadTimeOffExceptionDismissals: vi.fn().mockResolvedValue([]),
  dismissTimeOffException: vi.fn().mockResolvedValue({ error: null }),
  undoTimeOffExceptionDismissal: vi.fn().mockResolvedValue({ error: null }),
  loadTimeOffEligibleProfiles: vi.fn().mockResolvedValue([]),
  loadLifelenzEmployeeRoster: vi.fn().mockResolvedValue([]),
  loadLifelenzEmployeeContact: vi.fn().mockResolvedValue([]),
  loadStaffAssignments: vi.fn().mockResolvedValue([]),
  loadLifelenzRosterStatusChanges: vi.fn().mockResolvedValue(null),
  saveTimeOffApprovalSteps: vi.fn().mockResolvedValue({ error: null }),
  writeTimeOffAuditLog: vi.fn().mockResolvedValue(undefined),
  saveTimeOffApprovalRoutingRow: vi.fn().mockResolvedValue({ error: null }),
  deleteTimeOffApprovalRoutingRow: vi.fn().mockResolvedValue({ error: null }),
  saveTimeOffBlackoutDate: vi.fn().mockResolvedValue({ error: null }),
  deleteTimeOffBlackoutDate: vi.fn().mockResolvedValue({ error: null }),
}));

import { AdminGrantCarryoverTab, RequestTab } from '../views/time-off.js';
import { timeOffCurrentYear } from '../engine/time-off.js'; // Time Off's first year is 2027 (2026 not used)

const h = React.createElement;
let roots = [];
async function mount(el) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => { root.render(el); });
  roots.push({ root, container });
  return { container, root };
}
afterEach(async () => {
  for (const { root, container } of roots) { await act(async () => { root.unmount(); }); container.remove(); }
  roots = [];
  saveTimeOffPolicies.mockClear();
});

// querySelectorAll('div') is document (pre-)order, so the per-bucket BLOCK div (containing the
// "<Label> display units" heading as its own first child, then that bucket's own Days/Hours
// pills) is itself the first match whose textContent STARTS WITH that heading string -- not its
// parent (the whole "Display units" section wrapper, which would also match and would wrongly
// scope a lookup to all three blocks' controls at once).
function bucketBlock(container, label) {
  return [...container.querySelectorAll('div')].find(d => d.textContent.startsWith(`${label} display units`));
}

describe('(c) AdminGrantCarryoverTab -- three independent per-bucket Settings blocks', () => {
  it('renders one labeled block per real bucket (Vacation/PTO/Holiday), each defaulting to Days', async () => {
    const policies = { vacationDaysPerYear: 10, ptoDaysPerYear: 5, displayUnit: 'days', hoursPerDay: 8 };
    const { container } = await mount(h(AdminGrantCarryoverTab, { policies, onChanged: () => {} }));
    for (const label of ['Vacation', 'PTO', 'Holiday']) {
      const block = bucketBlock(container, label);
      expect(block, `${label} block should render`).toBeTruthy();
      expect([...block.querySelectorAll('button')].map(b => b.textContent)).toEqual(expect.arrayContaining(['Days', 'Hours']));
    }
    expect(container.textContent).not.toContain('Hours per day');
  });

  it('switching one bucket to Hours only reveals and saves THAT bucket\'s own hours-per-day, leaving the other two as Days', async () => {
    const policies = { vacationDaysPerYear: 10, ptoDaysPerYear: 5, displayUnit: 'days', hoursPerDay: 8 };
    const { container } = await mount(h(AdminGrantCarryoverTab, { policies, onChanged: () => {} }));
    const ptoBlock = bucketBlock(container, 'PTO');
    const ptoHoursPill = [...ptoBlock.querySelectorAll('button')].find(b => b.textContent === 'Hours');
    await act(async () => { ptoHoursPill.dispatchEvent(new MouseEvent('click', { bubbles: true })); });

    // Vacation/Holiday blocks are unaffected -- each still shows its own Days/Hours pair with no
    // "Hours per day" input, while PTO's now does.
    expect(bucketBlock(container, 'Vacation').textContent).not.toContain('Hours per day');
    expect(bucketBlock(container, 'Holiday').textContent).not.toContain('Hours per day');
    expect(bucketBlock(container, 'PTO').textContent).toContain('Hours per day');

    const ptoHoursInput = [...bucketBlock(container, 'PTO').querySelectorAll('input[type="number"]')][0];
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
    await act(async () => { setter.call(ptoHoursInput, '10'); ptoHoursInput.dispatchEvent(new Event('input', { bubbles: true })); });

    const saveBtn = [...container.querySelectorAll('button')].find(b => b.textContent === 'Save defaults');
    await act(async () => { saveBtn.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    expect(saveTimeOffPolicies).toHaveBeenCalledWith(expect.objectContaining({
      unitsByBucket: { pto: { displayUnit: 'hours', hoursPerDay: 10 } },
    }));
  });

  it('a policies row that already carries a per-bucket override (round-tripped from a previous save) pre-selects the right pill for each block', async () => {
    const policies = {
      vacationDaysPerYear: 10, ptoDaysPerYear: 5, displayUnit: 'days', hoursPerDay: 8,
      unitsByBucket: { pto: { displayUnit: 'hours', hoursPerDay: 8 } },
    };
    const { container } = await mount(h(AdminGrantCarryoverTab, { policies, onChanged: () => {} }));
    expect(bucketBlock(container, 'PTO').textContent).toContain('Hours per day');
    expect(bucketBlock(container, 'Vacation').textContent).not.toContain('Hours per day');
    expect(bucketBlock(container, 'Holiday').textContent).not.toContain('Hours per day');
  });

  it('a null policies prop (never loaded yet) still renders all three blocks without crashing, defaulting to days', async () => {
    const { container } = await mount(h(AdminGrantCarryoverTab, { policies: null, onChanged: () => {} }));
    for (const label of ['Vacation', 'PTO', 'Holiday']) expect(bucketBlock(container, label)).toBeTruthy();
  });
});

describe('(d) spot-check: RequestTab\'s real balance pills/cards actually use the right bucket\'s unit', () => {
  const me = { id: 'me', name: 'Test Person', role: 'manager', accessible_locs: ['0003708'] };
  const year = timeOffCurrentYear();
  const balances = [
    { personId: 'me', loc: '3708', bucket: 'vacation', year, grantedDays: 10, carriedInDays: 0, adjustedDays: 0, usedDays: 0 },
    { personId: 'me', loc: '3708', bucket: 'pto', year, grantedDays: 5, carriedInDays: 0, adjustedDays: 0, usedDays: 0 },
  ];
  // PTO overridden to hours (8/day); vacation has no override, so it must keep reading in days --
  // this is the exact scenario the owner described ("I will probably change PTO to hourly...
  // vacation/holiday stay days"). If the fix were reverted (bucket argument dropped from any one
  // of these call sites), this test would start failing the moment a reverted call site's output
  // stopped matching its bucket's real unit -- it does not just re-test the engine in isolation.
  const policies = { displayUnit: 'days', hoursPerDay: 8, unitsByBucket: { pto: { displayUnit: 'hours', hoursPerDay: 8 } } };

  it('the balance CARDS (My Time Off home) show PTO in hours and Vacation in days side by side', async () => {
    const { container } = await mount(h(RequestTab, {
      me, balances, policies, requests: [], blackouts: [], routing: [], profilesById: {}, staffAssignments: [], roster: [], onSubmitted: () => {},
    }));
    // Vacation: 10 granted days, all available -> "10.0" + "days left".
    // PTO: 5 granted days * 8 hrs/day = "40.0" + "hrs left".
    expect(container.textContent).toContain('10.0');
    expect(container.textContent).toContain('40.0');
    expect(container.textContent).toContain('days left');
    expect(container.textContent).toContain('hrs left');
  });

  it('the "+ Request Time Off" bucket picker shows PTO\'s available balance in hours and Vacation\'s in days', async () => {
    const { container } = await mount(h(RequestTab, {
      me, balances, policies, requests: [], blackouts: [], routing: [], profilesById: {}, staffAssignments: [], roster: [], onSubmitted: () => {},
    }));
    const openBtn = [...container.querySelectorAll('button')].find(b => b.textContent.includes('Request Time Off'));
    await act(async () => { openBtn.click(); });
    expect(document.body.textContent).toContain('10.0 days available');
    expect(document.body.textContent).toContain('40.0 hrs available');
  });
});
