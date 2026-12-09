// @vitest-environment happy-dom
// @ts-nocheck
// Time Off: admin-settable hours-vs-days display units (owner ask, 2026-12-07 -- "allow for it
// to be set by admin in settings", in lieu of deriving a conversion rate from a benefits/policy
// document, since none exists in this repo). Storage (time_off_requests.days_requested,
// time_off_balances' granted/carried/adjusted/used columns, and every admin grant/carryover
// input) stays in DAYS always -- this is a READ-side formatter only, controlled by a new
// `time_off_policies.display_unit`/`hours_per_day` pair. See engine/time-off.js's
// fmtDaysAmount/fmtDaysCount/displayUnitLabel/toDisplayAmount (the four formatters every
// personal balance/request-length display call site in views/time-off.js now routes through)
// and src/views/time-off.js's AdminGrantCarryoverTab (the new "Display units" Settings control).
import { describe, it, expect, vi } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import { fmtDaysAmount, fmtDaysCount, displayUnitLabel, toDisplayAmount } from '../engine/time-off.js';

describe('display-unit formatters (pure)', () => {
  it('default to days when policies is null/missing the new fields -- no regression for a caller that never loaded them', () => {
    expect(fmtDaysAmount(2.5, null)).toBe('2.5 days');
    expect(fmtDaysCount(1, null)).toBe('1 day');
    expect(fmtDaysCount(2, null)).toBe('2 days');
    expect(displayUnitLabel(null)).toBe('days');
    expect(toDisplayAmount(2.5, null)).toBe(2.5);
  });

  it('days mode (explicit) formats exactly as before', () => {
    const policies = { displayUnit: 'days', hoursPerDay: 8 };
    expect(fmtDaysAmount(10, policies)).toBe('10.0 days');
    expect(fmtDaysCount(1, policies)).toBe('1 day');
    expect(fmtDaysCount(3, policies)).toBe('3 days');
  });

  it('hours mode converts using the configured hoursPerDay, no singular/plural grammar', () => {
    const policies = { displayUnit: 'hours', hoursPerDay: 8 };
    expect(fmtDaysAmount(10, policies)).toBe('80.0 hrs');
    expect(fmtDaysCount(1, policies)).toBe('8.0 hrs');
    expect(fmtDaysCount(2, policies)).toBe('16.0 hrs');
    expect(displayUnitLabel(policies)).toBe('hrs');
    expect(toDisplayAmount(2.5, policies)).toBe(20);
  });

  it('hours mode respects a custom hoursPerDay (e.g. a 10-hour shift standard)', () => {
    const policies = { displayUnit: 'hours', hoursPerDay: 10 };
    expect(fmtDaysAmount(1, policies)).toBe('10.0 hrs');
  });

  it('a missing/zero/negative hoursPerDay falls back to 8, never divides by zero or inverts sign', () => {
    expect(fmtDaysAmount(1, { displayUnit: 'hours', hoursPerDay: 0 })).toBe('8.0 hrs');
    expect(fmtDaysAmount(1, { displayUnit: 'hours' })).toBe('8.0 hrs');
    expect(fmtDaysAmount(1, { displayUnit: 'hours', hoursPerDay: -5 })).toBe('8.0 hrs');
  });

  it('zero and fractional day counts format sensibly in both modes', () => {
    expect(fmtDaysCount(0, null)).toBe('0 days');
    expect(fmtDaysAmount(0, { displayUnit: 'hours', hoursPerDay: 8 })).toBe('0.0 hrs');
  });
});

describe('AdminGrantCarryoverTab -- display-units Settings control', () => {
  async function mount(policies) {
    vi.resetModules();
    const saveTimeOffPolicies = vi.fn().mockResolvedValue({ error: null });
    vi.doMock('../lib/supabase.js', () => ({ saveTimeOffPolicies }));
    const { AdminGrantCarryoverTab } = await import('../views/time-off.js');
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    await act(async () => {
      root.render(React.createElement(AdminGrantCarryoverTab, { policies, onChanged: () => {} }));
    });
    return { container, root, saveTimeOffPolicies };
  }

  // 2026-12-09: the single flat "Display units" control was widened to one independent block
  // per bucket (Vacation/PTO/Holiday) -- see dispatch-timeoff-per-bucket-display-units-2026-12-09
  // .test.js for the per-bucket coverage. These two tests are updated in place (not deleted) to
  // match the new three-block UI, since they're exercising the same screen.
  it('defaults every bucket block to "Days" selected and hides the hours-per-day input', async () => {
    const { container } = await mount({ vacationDaysPerYear: 10, ptoDaysPerYear: 5, displayUnit: 'days', hoursPerDay: 8 });
    expect(container.textContent).toContain('Display units');
    expect(container.textContent).toContain('Vacation display units');
    expect(container.textContent).toContain('PTO display units');
    expect(container.textContent).toContain('Holiday display units');
    expect(container.textContent).not.toContain('Hours per day');
  });

  it('switching PTO alone to Hours reveals ITS "Hours per day" input and Save persists only a PTO override, leaving Vacation/Holiday untouched', async () => {
    const { container, saveTimeOffPolicies } = await mount({ vacationDaysPerYear: 10, ptoDaysPerYear: 5, displayUnit: 'days', hoursPerDay: 8 });
    // querySelectorAll('div') is document (pre-)order, so the per-bucket BLOCK div (containing
    // the "PTO display units" heading as its first child, then its own Days/Hours pills) is
    // itself the first match whose textContent starts with that string -- not its parent (the
    // whole "Display units" section wrapper, which would also match and would wrongly scope the
    // lookup to all three blocks' buttons at once).
    const ptoBlock = [...container.querySelectorAll('div')].find(d => d.textContent.startsWith('PTO display units'));
    const hoursPill = [...ptoBlock.querySelectorAll('button')].find(b => b.textContent === 'Hours');
    expect(hoursPill).toBeTruthy();
    await act(async () => { hoursPill.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    expect(container.textContent).toContain('Hours per day');

    const saveBtn = [...container.querySelectorAll('button')].find(b => b.textContent === 'Save defaults');
    await act(async () => { saveBtn.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    expect(saveTimeOffPolicies).toHaveBeenCalledWith(expect.objectContaining({
      unitsByBucket: { pto: { displayUnit: 'hours', hoursPerDay: 8 } },
    }));
    // The flat org-wide fields are untouched by this -- only the per-bucket map changed.
    const savedArg = saveTimeOffPolicies.mock.calls[0][0];
    expect(savedArg.displayUnit).toBe('days');
    expect(savedArg.unitsByBucket.vacation).toBeUndefined();
    expect(savedArg.unitsByBucket.holiday).toBeUndefined();
  });

  it('a null policies prop (never loaded yet) still renders without crashing, defaulting to days', async () => {
    const { container } = await mount(null);
    expect(container.textContent).toContain('Display units');
  });
});
