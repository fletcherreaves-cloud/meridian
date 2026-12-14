// @vitest-environment happy-dom
// @ts-nocheck
// PM onboarding dispatch (owner ask, 2026-12-13): the cheap "Overlapping Absences" coverage-risk
// report -- flags a (store, day) where 2+ people are APPROVED off at once, using only
// time_off_requests the app already loads. See overlappingAbsencesReport()'s own header comment
// in engine/time-off.js for why this is the cheap half of the two options presented, and why it's
// named "Overlapping Absences" rather than "Coverage Gaps" (an unrelated, pre-existing
// approval-routing concept of the same near-name).
import { describe, it, expect, vi, beforeEach } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import { overlappingAbsencesReport, overlappingAbsencesReportCsvRows } from '../engine/time-off.js';

// ── Pure engine tests ─────────────────────────────────────────────────────────────────────────

describe('overlappingAbsencesReport', () => {
  const now = new Date('2026-12-13T12:00:00Z');

  it('flags a day with 2+ approved people off at the same store', () => {
    const requests = [
      { personId: 'p1', loc: '0003708', status: 'approved', startDate: '2026-12-15', endDate: '2026-12-16' },
      { personId: 'p2', loc: '0003708', status: 'approved', startDate: '2026-12-16', endDate: '2026-12-17' },
    ];
    const report = overlappingAbsencesReport({ requests, now });
    expect(report.count).toBe(1);
    expect(report.flaggedDays[0]).toMatchObject({ loc: '3708', date: '2026-12-16' });
    expect(report.flaggedDays[0].personIds.sort()).toEqual(['p1', 'p2']);
  });

  it('does not flag a single person off, or two people off on different days', () => {
    const requests = [
      { personId: 'p1', loc: '0003708', status: 'approved', startDate: '2026-12-15', endDate: '2026-12-15' },
      { personId: 'p2', loc: '0003708', status: 'approved', startDate: '2026-12-20', endDate: '2026-12-20' },
    ];
    const report = overlappingAbsencesReport({ requests, now });
    expect(report.count).toBe(0);
  });

  it('does not flag overlap across different stores on the same day', () => {
    const requests = [
      { personId: 'p1', loc: '0003708', status: 'approved', startDate: '2026-12-15', endDate: '2026-12-15' },
      { personId: 'p2', loc: '0005183', status: 'approved', startDate: '2026-12-15', endDate: '2026-12-15' },
    ];
    const report = overlappingAbsencesReport({ requests, now });
    expect(report.count).toBe(0);
  });

  it('ignores pending requests -- only confirmed (approved) absences count', () => {
    const requests = [
      { personId: 'p1', loc: '0003708', status: 'approved', startDate: '2026-12-15', endDate: '2026-12-15' },
      { personId: 'p2', loc: '0003708', status: 'pending', startDate: '2026-12-15', endDate: '2026-12-15' },
    ];
    const report = overlappingAbsencesReport({ requests, now });
    expect(report.count).toBe(0);
  });

  it('ignores denied and cancelled requests', () => {
    const requests = [
      { personId: 'p1', loc: '0003708', status: 'approved', startDate: '2026-12-15', endDate: '2026-12-15' },
      { personId: 'p2', loc: '0003708', status: 'denied', startDate: '2026-12-15', endDate: '2026-12-15' },
      { personId: 'p3', loc: '0003708', status: 'cancelled', startDate: '2026-12-15', endDate: '2026-12-15' },
    ];
    const report = overlappingAbsencesReport({ requests, now });
    expect(report.count).toBe(0);
  });

  it('defaults the window to today..+90 days', () => {
    const report = overlappingAbsencesReport({ requests: [], now });
    expect(report.dateFrom).toBe('2026-12-13');
    expect(report.dateTo).toBe('2027-03-13');
  });

  it('an explicit dateFrom/dateTo overrides the default window', () => {
    const requests = [
      { personId: 'p1', loc: '0003708', status: 'approved', startDate: '2026-12-01', endDate: '2026-12-01' },
      { personId: 'p2', loc: '0003708', status: 'approved', startDate: '2026-12-01', endDate: '2026-12-01' },
    ];
    // Default window starts today (12-13); without an override this past overlap is invisible.
    expect(overlappingAbsencesReport({ requests, now }).count).toBe(0);
    const report = overlappingAbsencesReport({ requests, now, dateFrom: '2026-11-01', dateTo: '2026-12-31' });
    expect(report.count).toBe(1);
  });

  it('clamps a multi-day request to the window -- every day inside it is flagged once overlap starts', () => {
    const requests = [
      { personId: 'p1', loc: '0003708', status: 'approved', startDate: '2026-12-10', endDate: '2026-12-20' },
      { personId: 'p2', loc: '0003708', status: 'approved', startDate: '2026-12-14', endDate: '2026-12-18' },
    ];
    const report = overlappingAbsencesReport({ requests, now, dateFrom: '2026-12-10', dateTo: '2026-12-20' });
    const dates = report.flaggedDays.map(d => d.date);
    expect(dates).toEqual(['2026-12-14', '2026-12-15', '2026-12-16', '2026-12-17', '2026-12-18']);
  });

  it('a 3-way overlap counts once, with all three people listed, not three separate pairs', () => {
    const requests = [
      { personId: 'p1', loc: '0003708', status: 'approved', startDate: '2026-12-15', endDate: '2026-12-15' },
      { personId: 'p2', loc: '0003708', status: 'approved', startDate: '2026-12-15', endDate: '2026-12-15' },
      { personId: 'p3', loc: '0003708', status: 'approved', startDate: '2026-12-15', endDate: '2026-12-15' },
    ];
    const report = overlappingAbsencesReport({ requests, now });
    expect(report.count).toBe(1);
    expect(report.flaggedDays[0].personIds.length).toBe(3);
  });

  it('a custom minOverlap changes the flag threshold', () => {
    const requests = [
      { personId: 'p1', loc: '0003708', status: 'approved', startDate: '2026-12-15', endDate: '2026-12-15' },
      { personId: 'p2', loc: '0003708', status: 'approved', startDate: '2026-12-15', endDate: '2026-12-15' },
    ];
    expect(overlappingAbsencesReport({ requests, now, minOverlap: 2 }).count).toBe(1);
    expect(overlappingAbsencesReport({ requests, now, minOverlap: 3 }).count).toBe(0);
  });

  it('scopeLocs restricts which stores can be flagged', () => {
    const requests = [
      { personId: 'p1', loc: '0003708', status: 'approved', startDate: '2026-12-15', endDate: '2026-12-15' },
      { personId: 'p2', loc: '0003708', status: 'approved', startDate: '2026-12-15', endDate: '2026-12-15' },
      { personId: 'p3', loc: '0005183', status: 'approved', startDate: '2026-12-15', endDate: '2026-12-15' },
      { personId: 'p4', loc: '0005183', status: 'approved', startDate: '2026-12-15', endDate: '2026-12-15' },
    ];
    const report = overlappingAbsencesReport({ requests, now, scopeLocs: ['3708'] });
    expect(report.count).toBe(1);
    expect(report.flaggedDays[0].loc).toBe('3708');
  });

  it('scopePersonId returns an empty report -- one person cannot overlap with only themselves', () => {
    const requests = [
      { personId: 'p1', loc: '0003708', status: 'approved', startDate: '2026-12-15', endDate: '2026-12-15' },
      { personId: 'p2', loc: '0003708', status: 'approved', startDate: '2026-12-15', endDate: '2026-12-15' },
    ];
    const report = overlappingAbsencesReport({ requests, now, scopePersonId: 'p1' });
    expect(report.count).toBe(0);
    expect(report.flaggedDays).toEqual([]);
  });

  it('byStore summarizes flaggedDayCount and maxOverlap per store, sorted by severity', () => {
    const requests = [
      { personId: 'p1', loc: '0003708', status: 'approved', startDate: '2026-12-15', endDate: '2026-12-15' },
      { personId: 'p2', loc: '0003708', status: 'approved', startDate: '2026-12-15', endDate: '2026-12-15' },
      { personId: 'p3', loc: '0005183', status: 'approved', startDate: '2026-12-16', endDate: '2026-12-17' },
      { personId: 'p4', loc: '0005183', status: 'approved', startDate: '2026-12-16', endDate: '2026-12-17' },
      { personId: 'p5', loc: '0005183', status: 'approved', startDate: '2026-12-16', endDate: '2026-12-16' },
    ];
    const report = overlappingAbsencesReport({ requests, now });
    expect(report.byStore[0]).toMatchObject({ loc: '5183', maxOverlap: 3, flaggedDayCount: 2 });
    expect(report.byStore[1]).toMatchObject({ loc: '3708', maxOverlap: 2, flaggedDayCount: 1 });
  });
});

describe('overlappingAbsencesReportCsvRows', () => {
  it('one row per flagged day with joined names, plus a trailing generated-at row', () => {
    const report = {
      flaggedDays: [{ loc: '3708', date: '2026-12-15', personIds: ['p1', 'p2'] }],
    };
    const nameOf = id => ({ p1: 'Alice', p2: 'Bob' })[id] || id;
    const storeLabelOf = loc => `Store ${loc}`;
    const { headers, rows } = overlappingAbsencesReportCsvRows(report, { nameOf, storeLabelOf, generatedAt: 'NOW' });
    expect(headers).toEqual(['Store', 'Date', 'People off', 'Names']);
    expect(rows[0]).toEqual(['Store 3708', '2026-12-15', 2, 'Alice, Bob']);
    expect(rows.at(-1)[0]).toBe('Generated: NOW');
  });
});

// ── Rendered integration: AdminReportsTab actually wires the Overlapping Absences tab in ───────
vi.mock('../lib/supabase.js', () => ({
  // Task: location-selector rollout (2026-12-14) -- PanelControls.js's shared
  // useCustomLocationGroups() hook now reaches through here from any mounted panel
  // that uses LocationSelector's checklist variant.
  loadCustomLocationGroups: async () => [],
  loadTimeOffAuditLog: vi.fn().mockResolvedValue([]),
  decideTimeOffRequest: vi.fn().mockResolvedValue({ error: null }),
  decideBalanceChangeRequest: vi.fn().mockResolvedValue({ error: null }),
  writeTimeOffAuditLog: vi.fn().mockResolvedValue(undefined),
  undoTimeOffDenial: vi.fn().mockResolvedValue({ error: null }),
  loadQsrPayPeriods: vi.fn().mockResolvedValue([]),
}));

const exportReportCSV = vi.fn();
vi.mock('../utils/report-export.js', () => ({
  exportReportCSV: (...a) => exportReportCSV(...a),
  exportReportPDF: vi.fn().mockResolvedValue(undefined),
  printReportHTML: vi.fn(),
}));

describe('AdminReportsTab -- Overlapping Absences tab (rendered)', () => {
  async function mount(el) {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    await act(async () => { root.render(el); });
    return { container };
  }
  function clickTab(container, label) {
    const b = [...container.querySelectorAll('button')].find(x => x.textContent.trim().startsWith(label));
    expect(b, `no tab button found for "${label}"`).toBeTruthy();
    return act(async () => { b.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
  }

  beforeEach(() => { exportReportCSV.mockClear(); });

  it('renders flagged overlaps for the organization scope and exports them', async () => {
    const { AdminReportsTab } = await import('../views/time-off.js');
    const h = React.createElement;
    const today = new Date();
    const dk = d => d.toISOString().slice(0, 10);
    const soon = new Date(today.getTime() + 5 * 86400000);
    const requests = [
      { id: 'r1', personId: 'p1', loc: '0003708', bucket: 'vacation', startDate: dk(soon), endDate: dk(soon), daysRequested: 1, status: 'approved' },
      { id: 'r2', personId: 'p2', loc: '0003708', bucket: 'vacation', startDate: dk(soon), endDate: dk(soon), daysRequested: 1, status: 'approved' },
    ];
    const roster = [{ personId: 'p1', name: 'Alice', loc: '0003708' }, { personId: 'p2', name: 'Bob', loc: '0003708' }];
    const { container } = await mount(h(AdminReportsTab, {
      balances: [], policies: {}, roster, me: { id: 'admin1', role: 'admin' }, requests,
    }));
    await clickTab(container, 'Overlapping Absences');
    expect(container.textContent).toContain('Alice');
    expect(container.textContent).toContain('Bob');

    const csvBtn = [...container.querySelectorAll('button')].find(x => x.textContent.includes('Export CSV'));
    expect(csvBtn).toBeTruthy();
    await act(async () => { csvBtn.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    expect(exportReportCSV).toHaveBeenCalledTimes(1);
    expect(exportReportCSV.mock.calls[0][0].filename).toContain('time-off-overlapping-absences');
  });

  it('shows an explanatory message, not an empty table, when Individual tier is selected', async () => {
    const { AdminReportsTab } = await import('../views/time-off.js');
    const h = React.createElement;
    const roster = [{ personId: 'p1', name: 'Alice', loc: '0003708' }];
    const { container } = await mount(h(AdminReportsTab, {
      balances: [], policies: {}, roster, me: { id: 'admin1', role: 'admin' }, requests: [],
    }));
    await clickTab(container, 'Overlapping Absences');
    const individualTab = [...container.querySelectorAll('button,[role=button]')].find(x => x.textContent.trim() === 'Individual');
    expect(individualTab).toBeTruthy();
    await act(async () => { individualTab.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    expect(container.textContent).toContain("needs a store, patch, or district scope");
  });
});
