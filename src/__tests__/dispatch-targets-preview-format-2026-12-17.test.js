// @vitest-environment happy-dom
// @ts-nocheck
// Card req-1797483600001: the targets upload preview formats values by field type (display only).
// Renders the real TargetsUploadPreview so removing the wiring fails the test. Synthetic numbers.
import { describe, it, expect, afterEach, vi } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
vi.mock('../lib/supabase.js', () => ({
  saveYearlyTargets: vi.fn(), saveMonthlyTargetsPlanned: vi.fn(),
  loadYearlyTargets: vi.fn(() => Promise.resolve({})),
  loadMonthlyTargetRowsRaw: vi.fn(() => Promise.resolve({})),
}));
const { TargetsUploadPreview } = await import('../views/targets-upload-preview.js');
const { buildYearlyPreview } = await import('../engine/targets-upload-preview.js');
const { fmtYearlyValue, fmtMonthlyValue } = await import('../engine/target-format.js');

let root, host;
afterEach(() => { if (root) act(() => root.unmount()); host?.remove(); root = host = null; });
async function mount(staged) {
  host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host);
  await act(async () => { root.render(React.createElement(TargetsUploadPreview, { staged, onCancel() {}, onDone() {} })); });
  await act(async () => { await Promise.resolve(); });
}

describe('targets upload preview formatting', () => {
  it('yearly: percent and total-day fields render formatted in the table and the will-be-written list; staged values untouched', async () => {
    const targets = { 3708: { tPark: 0.16, tBonusLabor: 0.2175, tOepeDay: 137.2124 } };
    const staged = buildYearlyPreview({ year: 2027, targets, detail: null, filename: 'x.xlsx' });
    await mount(staged);
    const table = document.body.querySelector('[data-testid="targets-preview-table"]').textContent;
    expect(table).toContain('16%');
    expect(table).toContain('21.75%');
    expect(table).toContain('137');
    expect(table).not.toContain('0.16');
    expect(table).not.toContain('0.2175');
    expect(table).not.toContain('137.2');
    const text = document.body.textContent;
    expect(text).toContain('DT Parked % (3 peaks): blank → 16%');
    expect(text).toContain('Bonus Labor: blank → 21.75%');
    expect(text).toContain('OEPE w/o Parked (total day): blank → 137');
    expect(targets[3708]).toEqual({ tPark: 0.16, tBonusLabor: 0.2175, tOepeDay: 137.2124 });
  });
  it('monthly fields: sales dollars, percent and TPPH', () => {
    expect(fmtMonthlyValue('sales_proj', 123456.7)).toBe('123,457');
    expect(fmtMonthlyValue('crew_labor_pct', 0.2175)).toBe('21.75%');
    expect(fmtMonthlyValue('tpph_target', 5.6)).toBe('5.6');
    expect(fmtYearlyValue('tOepeDay', 137.2124)).toBe('137');
  });
});
