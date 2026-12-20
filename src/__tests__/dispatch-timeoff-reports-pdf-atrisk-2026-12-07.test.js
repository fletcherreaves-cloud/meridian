// @vitest-environment happy-dom
// @ts-nocheck
// Time Off: Reports -> Utilization follow-up (owner bug report + ask, 2026-12-07, CSV screenshot
// showing mojibake store names and a raw UUID instead of "fletcher.reaves"). Covers the two
// AdminReportsTab-level fixes that accompanied the report-export.js BOM fix (its own coverage
// lives in report-export.test.js) and engine/time-off.js's nameOf fix:
//   1. "⬇ PDF" button -- new parity export reusing the SAME {headers, rows} the CSV button
//      already builds (timeOffReportCsvRows), with the ReportShell-style busy-state convention.
//   2. "At risk of forfeiture" -> "View people" drill-down -- report.atRisk was already computed
//      and exported to CSV but never rendered on screen; now a clickable list, each row resolving
//      a name through the SAME roster -> profilesById -> raw-id fallback chain nameOf's own fix
//      added (covers the exact owner-report case: a balance row belonging to an admin/owner
//      account, which buildEligibleRoster() deliberately excludes from `roster`).
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { afterEach as _afterEachRealTimers } from 'vitest';
_afterEachRealTimers(() => { vi.useRealTimers(); });
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';

vi.mock('../lib/supabase.js', () => ({
  // Task: location-selector rollout (2026-12-14) -- PanelControls.js's shared
  // useCustomLocationGroups() hook now reaches through here from any mounted panel
  // that uses LocationSelector's checklist variant.
  loadCustomLocationGroups: async () => [],
  supabase: { auth: { getUser: vi.fn().mockResolvedValue({ data: { user: null } }) }, from: vi.fn() },
  loadTimeOffApprovalRouting: vi.fn().mockResolvedValue([]),
  loadTimeOffEligibleProfiles: vi.fn().mockResolvedValue([]),
  loadLifelenzEmployeeRoster: vi.fn().mockResolvedValue([]),
  loadLifelenzEmployeeContact: vi.fn().mockResolvedValue([]),
  loadStaffAssignments: vi.fn().mockResolvedValue([]),
  decideTimeOffRequest: vi.fn().mockResolvedValue({ error: null }),
  writeTimeOffAuditLog: vi.fn().mockResolvedValue(undefined),
  notifyTimeOffEvent: vi.fn().mockResolvedValue({ saved: 1 }),
  loadUserSetting: vi.fn().mockResolvedValue(null),
  saveUserSetting: vi.fn().mockResolvedValue(undefined),
}));

const exportReportCSV = vi.fn();
let exportReportPDF = vi.fn().mockResolvedValue(undefined);
vi.mock('../utils/report-export.js', () => ({
  exportReportCSV: (...a) => exportReportCSV(...a),
  exportReportPDF: (...a) => exportReportPDF(...a),
}));

import { AdminReportsTab, setTimeOffEnabledStates } from '../views/time-off.js';
import { beforeEach as _beforeEachStates } from 'vitest';
import { timeOffCurrentYear } from '../engine/time-off.js'; // Time Off's first year is 2027 (2026 not used)
// These tests use Florida stores as sample data; Time Off is Oklahoma-only by default (2026-12-19).
_beforeEachStates(() => setTimeOffEnabledStates(['OK', 'FL']));

const h = React.createElement;

async function mount(el) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => { root.render(el); });
  return { container, root };
}

function click(el) {
  return act(async () => { el.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
}

beforeEach(() => {
  exportReportCSV.mockClear();
  exportReportPDF = vi.fn().mockResolvedValue(undefined);
});

const YEAR = timeOffCurrentYear();
// Two balances: p1 is a normal roster member; p2 (deliberately NOT in `roster`, mirroring
// buildEligibleRoster's real admin/owner exclusion) only resolves via `profilesById` -- the exact
// owner-reported bug (a raw UUID in place of "fletcher.reaves" in the at-risk list/CSV).
const balances = [
  { personId: 'p1', loc: '3708', bucket: 'vacation', year: YEAR, grantedDays: 10, carriedInDays: 0, adjustedDays: 0, usedDays: 2 },
  { personId: 'p2-owner-uuid', loc: null, bucket: 'vacation', year: YEAR, grantedDays: 5, carriedInDays: 0, adjustedDays: 0, usedDays: 0 },
];
const roster = [{ key: 'p1', personId: 'p1', name: 'Alex Rivera', role: 'gm', loc: '3708' }];
const profilesById = { 'p2-owner-uuid': { id: 'p2-owner-uuid', name: null, email: 'fletcher.reaves@mcreaves.com', role: 'admin' } };
const policies = { carryoverRule: 'use_it_or_lose_it' };

describe('AdminReportsTab -- PDF export (owner ask, 2026-12-07: "follow up on pdf reports please")', () => {
  it('calls exportReportPDF with the SAME {headers, rows} the CSV export uses, plus title/subtitle', async () => {
    const { container } = await mount(h(AdminReportsTab, { balances, policies, roster, profilesById }));
    const buttons = () => [...container.querySelectorAll('button')];
    const csvBtn = buttons().find(b => b.textContent.includes('Export CSV'));
    const pdfBtn = buttons().find(b => b.textContent === 'PDF' || b.textContent === 'Generating PDF…');
    expect(csvBtn && pdfBtn).toBeTruthy();

    await click(csvBtn);
    await click(pdfBtn);

    expect(exportReportCSV).toHaveBeenCalledTimes(1);
    expect(exportReportPDF).toHaveBeenCalledTimes(1);
    const csvCall = exportReportCSV.mock.calls[0][0];
    const pdfCall = exportReportPDF.mock.calls[0][0];

    // Each export builds its own "Generated: <now>" row independently via two separate
    // new Date() calls a few ms apart -- normalize that one cell before the full-row compare so
    // this can't flake on a real-wall-clock second boundary between the two clicks (observed in
    // CI: "Generated: 12/8/2026, 12:29:12 AM" vs "...:13 AM"). Everything else must still match
    // exactly -- only the live-timestamp cell itself is exempted.
    const stripGenerated = rows => rows.map(r => (typeof r[0] === 'string' && r[0].startsWith('Generated:')) ? ['Generated: <now>', ...r.slice(1)] : r);

    // Same underlying data -- the two exports can never silently disagree.
    expect(pdfCall.headers).toEqual(csvCall.headers);
    expect(stripGenerated(pdfCall.rows)).toEqual(stripGenerated(csvCall.rows));
    expect(pdfCall.filename).toBe(csvCall.filename);
    // PDF-specific fields the CSV export doesn't carry.
    expect(pdfCall.title).toBe('Time Off Utilization');
    expect(pdfCall.subtitle).toContain(String(YEAR));

    // And the data itself is the real at-risk-aware report shape, name-resolved correctly --
    // not just "some object was passed."
    expect(csvCall.rows.some(r => r[0] === 'fletcher.reaves@mcreaves.com')).toBe(true);
    expect(csvCall.rows.some(r => r[0] === 'p2-owner-uuid')).toBe(false);
  });

  it('shows the busy state ("Generating PDF…", disabled) while the export promise is pending, then reverts', async () => {
    let resolvePdf;
    exportReportPDF = vi.fn(() => new Promise(res => { resolvePdf = res; }));
    const { container } = await mount(h(AdminReportsTab, { balances, policies, roster, profilesById }));
    const pdfBtn = () => [...container.querySelectorAll('button')].find(b => b.textContent === 'PDF' || b.textContent === 'Generating PDF…');
    expect(pdfBtn().textContent).toBe('PDF');
    expect(pdfBtn().disabled).toBe(false);

    // Fire the click but don't await its full resolution yet -- act() flushes the synchronous
    // part of the click handler (setPdfStatus('busy')) before the awaited exportReportPDF settles.
    let clickDone;
    act(() => { pdfBtn().dispatchEvent(new MouseEvent('click', { bubbles: true })); clickDone = Promise.resolve(); });
    await act(async () => { await clickDone; });
    expect(pdfBtn().textContent).toBe('Generating PDF…');
    expect(pdfBtn().disabled).toBe(true);

    await act(async () => { resolvePdf(); await Promise.resolve(); });
    expect(pdfBtn().textContent).toBe('PDF');
    expect(pdfBtn().disabled).toBe(false);
  });
});

describe('AdminReportsTab -- at-risk "View people" drill-down (owner ask, 2026-12-07)', () => {
  it('is collapsed by default, and "View people →" reveals every at-risk person\'s resolved name', async () => {
    // Forfeiture warnings only show in the last quarter of the current year (2026-12-20); pin the
    // clock to November of the report year so this at-risk case is in that window.
    { const _y = timeOffCurrentYear(); vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date(_y, 10, 15, 12)); }
    const { container } = await mount(h(AdminReportsTab, { balances, policies, roster, profilesById }));
    expect(container.textContent).not.toContain('At risk of forfeiture -- who');

    const toggle = [...container.querySelectorAll('button')].find(b => b.textContent.includes('View people'));
    expect(toggle).toBeTruthy();
    await click(toggle);

    expect(container.textContent).toContain('At risk of forfeiture -- who');
    // p1 resolves via roster.
    expect(container.textContent).toContain('Alex Rivera');
    // p2-owner-uuid is NOT in roster (same exclusion as a real admin/owner balance row) -- must
    // resolve via profilesById's email fallback, never render the raw id.
    expect(container.textContent).toContain('fletcher.reaves@mcreaves.com');
    expect(container.textContent).not.toContain('p2-owner-uuid');

    // Toggling again hides it.
    await click([...container.querySelectorAll('button')].find(b => b.textContent.includes('Hide people')));
    expect(container.textContent).not.toContain('At risk of forfeiture -- who');
  });

  it('clicking a person in the drill-down calls onOpenPerson with their personId', async () => {
    const onOpenPerson = vi.fn();
    const { container } = await mount(h(AdminReportsTab, { balances, policies, roster, profilesById, onOpenPerson }));
    await click([...container.querySelectorAll('button')].find(b => b.textContent.includes('View people')));
    const row = [...container.querySelectorAll('button')].find(b => b.textContent.includes('Alex Rivera'));
    expect(row).toBeTruthy();
    await click(row);
    expect(onOpenPerson).toHaveBeenCalledWith('p1');
  });
});
