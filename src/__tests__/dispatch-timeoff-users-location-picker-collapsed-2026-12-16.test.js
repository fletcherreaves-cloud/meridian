// @ts-nocheck
// Owner, live, 2026-12-16, screenshot of Time Off > Users: the location picker rendered fully expanded (Patch row, Operator
// row, a checkbox per store, 27 stores) and pushed the search box to one side. He had already ruled on this 2026-12-15 for
// Performance Trends: "the location picker should definitely not be fully visible. needs to be a dropdown." The collapsed
// option exists (PanelControls.js, tested in dispatch-trend-report-one-location-dropdown-2026-12-15.test.js); the Users tab
// just never passed it. This pins the CALL SITES, so a revert of the one-word fix fails here.
import { describe, it, expect } from 'vitest';
import fs from 'fs';

const src = fs.readFileSync('src/views/time-off.js', 'utf8');
const lines = src.split('\n');
const pickerLines = lines.map((l, i) => ({ l, n: i + 1 })).filter(x => x.l.includes('h(LocationSelector,'));
const after = (marker) => {
  const i = lines.findIndex(l => l.includes(marker));
  return lines.slice(i, i + 4).find(l => l.includes('h(LocationSelector,'));
};

describe('Time Off toolbar location pickers are collapsed', () => {
  it('the Users tab picker (next to "Search by name…") is collapsed:true', () => {
    // The Users toolbar is the one search box whose very next picker is a multi checklist.
    const usersToolbar = lines.findIndex((l, i) => l.includes("placeholder: 'Search by name…'") && lines.slice(i, i + 3).some(x => x.includes('h(LocationSelector,') && x.includes("variant: 'checklist'")));
    expect(usersToolbar).toBeGreaterThan(-1);
    const picker = lines.slice(usersToolbar, usersToolbar + 3).find(x => x.includes('h(LocationSelector,'));
    expect(picker).toMatch(/collapsed: true/);
  });

  it('the report filter picker ("Store(s) -- leave on All Stores") is collapsed:true', () => {
    expect(after('Store(s) -- leave on "All Stores" to match every store')).toMatch(/collapsed: true/);
  });

  it('form-field pickers inside modals are left expanded on purpose (owner chose the checklist there, 2026-12-08)', () => {
    const expanded = pickerLines.filter(x => !x.l.includes('collapsed'));
    expect(expanded.length).toBeGreaterThanOrEqual(4);
  });
});
