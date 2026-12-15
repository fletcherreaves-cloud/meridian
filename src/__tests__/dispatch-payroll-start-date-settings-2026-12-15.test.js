// @vitest-environment happy-dom
// @ts-nocheck
// Payroll start-date anchor -- Time Off Settings field (owner ask, 2026-12-14/15: "Need to add
// to Time Off Settings a payroll start date... continue to allow the custom start and end entry
// as well."). Covers the new `policies.payrollStartDate` field in AdminGrantCarryoverTab: the
// editable admin view (renders, edits, and saves it through the SAME form/save() round trip as
// every other field on this tab), and the read-only approver summary view (renders it without an
// input, same convention every other field there already follows).
import { describe, it, expect, vi } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';

async function mount(el) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => { root.render(el); });
  return { container };
}

describe('AdminGrantCarryoverTab -- payroll start date (editable)', () => {
  async function mountTab(policies) {
    vi.resetModules();
    const saveTimeOffPolicies = vi.fn().mockResolvedValue({ error: null });
    vi.doMock('../lib/supabase.js', () => ({ saveTimeOffPolicies }));
    const { AdminGrantCarryoverTab } = await import('../views/time-off.js');
    const el = React.createElement(AdminGrantCarryoverTab, { policies, onChanged: () => {} });
    const { container } = await mount(el);
    return { container, saveTimeOffPolicies };
  }

  it('renders a labeled "Payroll" section with a date input, with a hint explaining what it is for', async () => {
    const { container } = await mountTab({ vacationDaysPerYear: 10, ptoDaysPerYear: 5 });
    expect(container.textContent).toContain('Payroll');
    expect(container.textContent).toContain('Enter the start date of any one complete, known pay period');
    const dateInputs = [...container.querySelectorAll('input[type="date"]')];
    // At least one date input exists for the payroll anchor (other date inputs in this tab, if
    // any, don't collide with this requirement).
    expect(dateInputs.length).toBeGreaterThan(0);
  });

  it('starts blank when no payrollStartDate is on file yet', async () => {
    const { container } = await mountTab({ vacationDaysPerYear: 10, ptoDaysPerYear: 5 });
    const dateInputs = [...container.querySelectorAll('input[type="date"]')];
    const anchorInput = dateInputs.find(i => i.value === '' || i.value == null);
    expect(anchorInput).toBeTruthy();
  });

  it('pre-fills the real stored payrollStartDate when one is already set', async () => {
    const { container } = await mountTab({ vacationDaysPerYear: 10, ptoDaysPerYear: 5, payrollStartDate: '2026-12-01' });
    const dateInputs = [...container.querySelectorAll('input[type="date"]')];
    expect(dateInputs.some(i => i.value === '2026-12-01')).toBe(true);
  });

  it('editing the field and clicking "Save defaults" persists payrollStartDate through saveTimeOffPolicies, alongside the existing fields', async () => {
    const { container, saveTimeOffPolicies } = await mountTab({ vacationDaysPerYear: 10, ptoDaysPerYear: 5, carryoverRule: 'use_it_or_lose_it' });
    const dateInputs = [...container.querySelectorAll('input[type="date"]')];
    const anchorInput = dateInputs.find(i => i.value === '');
    expect(anchorInput).toBeTruthy();
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
      setter.call(anchorInput, '2026-11-17');
      anchorInput.dispatchEvent(new Event('input', { bubbles: true }));
      anchorInput.dispatchEvent(new Event('change', { bubbles: true }));
    });
    const saveBtn = [...container.querySelectorAll('button')].find(b => b.textContent.includes('Save defaults'));
    expect(saveBtn).toBeTruthy();
    await act(async () => { saveBtn.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    expect(saveTimeOffPolicies).toHaveBeenCalledTimes(1);
    const saved = saveTimeOffPolicies.mock.calls[0][0];
    expect(saved.payrollStartDate).toBe('2026-11-17');
    expect(saved.vacationDaysPerYear).toBe(10); // every pre-existing field still round-trips too
  });
});

describe('AdminGrantCarryoverTab -- payroll start date (read-only approver view)', () => {
  async function mountReadOnly(policies) {
    vi.resetModules();
    vi.doMock('../lib/supabase.js', () => ({}));
    const { AdminGrantCarryoverTab } = await import('../views/time-off.js');
    const el = React.createElement(AdminGrantCarryoverTab, { policies, onChanged: () => {}, readOnly: true });
    return mount(el);
  }

  it('shows the real stored payroll start date, formatted, with no input element', async () => {
    const { container } = await mountReadOnly({ carryoverRule: 'use_it_or_lose_it', payrollStartDate: '2026-12-01' });
    expect(container.textContent).toContain('Payroll start date (anchor)');
    expect(container.textContent).toContain('Dec 1, 2026');
    expect(container.querySelector('input')).toBeNull();
  });

  it('shows a plain placeholder ("—") when none is set', async () => {
    const { container } = await mountReadOnly({ carryoverRule: 'use_it_or_lose_it' });
    expect(container.textContent).toContain('Payroll start date (anchor)');
    expect(container.textContent).toContain('—');
  });
});
