// @vitest-environment happy-dom
// @ts-nocheck
// PM onboarding dispatch (owner's verbatim ask, 2026-12-14): "supervisors will need scope access
// to reporting as it pertains to what they need to do their job with managing time off and
// request nothing more." Extended to OM/DO -- same mechanism, their own wider scope (see
// scopedReportsLock()'s own header comment in src/views/time-off.js for the full rationale and
// why gm/sm_am_dm/manager/vp/admin/owner/office_staff are NOT in this tier).
//
// Three layers, same "would this verification still pass if the wiring were deleted?" standing
// rule as every other dispatch here:
//   1. scopedReportsLock() -- pure, which roles get a locked scope and what it resolves to.
//   2. visibleTimeOffTabs() -- the 'reports' tab id reaches a scoped AS/OM/DO, and ONLY that id;
//      users/announcements/settings-write stay exactly as gated as before.
//   3. AdminReportsTab rendered with scopeLock set -- exactly 3 report sections, no tier picker/
//      "change →", and the report data itself is actually filtered to the locked scope (not just
//      defaulted there and then silently widenable).
import { describe, it, expect, vi, beforeEach } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import { scopedReportsLock, SCOPED_REPORT_SECTION_IDS, visibleTimeOffTabs } from '../views/time-off.js';

// ── Pure: scopedReportsLock ──────────────────────────────────────────────────────────────────

describe('scopedReportsLock', () => {
  it('returns null for every role outside area_supervisor/om/do', () => {
    for (const role of ['admin', 'owner', 'vp', 'gm', 'sm_am_dm', 'manager', 'office_staff', null, undefined]) {
      expect(scopedReportsLock({ role, accessible_locs: ['3708'] })).toBeNull();
    }
  });

  it('area_supervisor locks to their own patch (best-overlap over the real supervisorGroups seed)', () => {
    // 'ZüKarr Eaves' patch = ['3708','24471','43380'] (constants.js DEF_SETTINGS.supervisorGroups).
    const lock = scopedReportsLock({ role: 'area_supervisor', accessible_locs: ['3708', '24471', '43380'] });
    expect(lock).toEqual({ tier: 'patch', scopeValue: { level: 'patch', id: 'ZüKarr Eaves' } });
  });

  it('om locks to their own OM district (real omGroups seed)', () => {
    // 'Hugh Bonner' OM group includes 5183/10915/11657 among others.
    const lock = scopedReportsLock({ role: 'om', accessible_locs: ['5183', '10915', '11657'] });
    expect(lock).toEqual({ tier: 'om', scopeValue: { level: 'om', id: 'Hugh Bonner' } });
  });

  it('do locks to their own DO district (real doGroups seed)', () => {
    // 'Brad Denley' DO group (Emerald Arches/FL) includes 6178/6838/10034 among others.
    const lock = scopedReportsLock({ role: 'do', accessible_locs: ['6178', '6838', '10034'] });
    expect(lock).toEqual({ tier: 'do', scopeValue: { level: 'do', id: 'Brad Denley' } });
  });

  it('resolves id:null (not a crash, not a silent fallback to "all") when no group matches yet', () => {
    expect(scopedReportsLock({ role: 'area_supervisor', accessible_locs: [] })).toEqual({ tier: 'patch', scopeValue: { level: 'patch', id: null } });
    expect(scopedReportsLock({ role: 'om', accessible_locs: ['99999'] })).toEqual({ tier: 'om', scopeValue: { level: 'om', id: null } });
  });

  it('SCOPED_REPORT_SECTION_IDS is exactly Balances Report / Detail / Overlapping Absences', () => {
    expect([...SCOPED_REPORT_SECTION_IDS].sort()).toEqual(['coverage', 'detail', 'utilization']);
  });
});

// ── Pure: visibleTimeOffTabs ──────────────────────────────────────────────────────────────────

describe('visibleTimeOffTabs -- scopedReports', () => {
  it('a non-admin with scopedReports:true gets Reports, and ONLY Reports -- no Users/Announcements/Settings', () => {
    const tabs = visibleTimeOffTabs({ isAdmin: false, iOversee: false, scopedReports: true }).map(t => t.id);
    expect(tabs).toContain('reports');
    expect(tabs).not.toContain('users');
    expect(tabs).not.toContain('announcements');
    expect(tabs).not.toContain('settings');
  });

  it('a non-admin with scopedReports:false (the default) does not get Reports', () => {
    const tabs = visibleTimeOffTabs({ isAdmin: false, iOversee: false }).map(t => t.id);
    expect(tabs).not.toContain('reports');
  });

  it('scopedReports never widens what a real admin already gets (no duplicate/second reports id)', () => {
    const tabs = visibleTimeOffTabs({ isAdmin: true, iOversee: false, scopedReports: true }).map(t => t.id);
    expect(tabs.filter(id => id === 'reports')).toHaveLength(1);
  });

  it('scopedReports composes normally with iOversee (Settings still gated by iOversee, not by scopedReports)', () => {
    const tabs = visibleTimeOffTabs({ isAdmin: false, iOversee: true, scopedReports: true }).map(t => t.id);
    expect(tabs).toContain('reports');
    expect(tabs).toContain('settings'); // from iOversee, not from scopedReports
    expect(tabs).not.toContain('users');
  });
});

// ── Rendered: AdminReportsTab with scopeLock ─────────────────────────────────────────────────

vi.mock('../lib/supabase.js', () => ({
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

describe('AdminReportsTab -- scopeLock (rendered)', () => {
  async function mount(el) {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    await act(async () => { root.render(el); });
    return { container };
  }

  beforeEach(() => { exportReportCSV.mockClear(); });

  it('shows exactly the 3 scoped sections as tab buttons, nothing admin-only', async () => {
    const { AdminReportsTab } = await import('../views/time-off.js');
    const h = React.createElement;
    const scopeLock = { tier: 'patch', scopeValue: { level: 'patch', id: 'ZüKarr Eaves' } };
    const supervisor = { id: 'as1', role: 'area_supervisor', accessible_locs: ['3708', '24471', '43380'] };
    const { container } = await mount(h(AdminReportsTab, {
      balances: [], policies: {}, roster: [], me: supervisor, requests: [], scopeLock,
    }));
    const tabLabels = [...container.querySelectorAll('button')].map(b => b.textContent.trim());
    for (const shouldShow of ['Balances Report', 'Detail', 'Overlapping Absences']) {
      expect(tabLabels.some(l => l.startsWith(shouldShow))).toBe(true);
    }
    for (const shouldHide of [
      'Snapshot', 'Eligibility', 'PTO Summary', 'At Risk of Forfeiture', 'Manager Response Time',
      'Denied Requests', 'Sync Exceptions', 'Invite Status', 'Payroll Entry List', 'Audit Log', 'Admin Actions',
    ]) {
      expect(tabLabels.some(l => l.startsWith(shouldHide)), `unexpectedly found tab "${shouldHide}"`).toBe(false);
    }
  });

  it('hides the tier picker/"change →" affordance -- a scoped viewer cannot widen their own scope', async () => {
    const { AdminReportsTab } = await import('../views/time-off.js');
    const h = React.createElement;
    const scopeLock = { tier: 'patch', scopeValue: { level: 'patch', id: 'ZüKarr Eaves' } };
    const supervisor = { id: 'as1', role: 'area_supervisor', accessible_locs: ['3708', '24471', '43380'] };
    const { container } = await mount(h(AdminReportsTab, {
      balances: [], policies: {}, roster: [], me: supervisor, requests: [], scopeLock,
    }));
    expect([...container.querySelectorAll('button')].some(b => b.textContent === 'change')).toBe(false);
    // None of the full-picker's own tier-capsule labels should appear as buttons either.
    const buttonText = [...container.querySelectorAll('button')].map(b => b.textContent.trim());
    for (const tierLabel of ['Organization', 'Operator', 'Location', 'Individual', 'Custom']) {
      expect(buttonText).not.toContain(tierLabel);
    }
    expect(container.textContent).toContain('Reports are scoped to your own group');
  });

  it('the report data is actually filtered to the locked scope -- not just defaulted there', async () => {
    const { AdminReportsTab } = await import('../views/time-off.js');
    const h = React.createElement;
    const YEAR = new Date().getFullYear();
    const scopeLock = { tier: 'patch', scopeValue: { level: 'patch', id: 'ZüKarr Eaves' } };
    const supervisor = { id: 'as1', role: 'area_supervisor', accessible_locs: ['3708', '24471', '43380'] };
    // Alex is in-scope (loc 3708, a real ZüKarr Eaves store); Jordan is in a DIFFERENT patch
    // (loc 5183, 'Krystiana Langford') and must never appear.
    const balances = [
      { personId: 'p1', loc: '3708', bucket: 'vacation', year: YEAR, grantedDays: 10, carriedInDays: 0, adjustedDays: 0, usedDays: 2 },
      { personId: 'p2', loc: '5183', bucket: 'vacation', year: YEAR, grantedDays: 10, carriedInDays: 0, adjustedDays: 0, usedDays: 2 },
    ];
    const roster = [
      { personId: 'p1', name: 'Alex In-Scope', loc: '3708' },
      { personId: 'p2', name: 'Jordan Out-Of-Scope', loc: '5183' },
    ];
    const { container } = await mount(h(AdminReportsTab, {
      balances, policies: { carryoverRule: 'use_it_or_lose_it' }, roster, me: supervisor, requests: [], scopeLock,
    }));
    // The Structure card starts collapsed (2026-12-19); open it to read the names.
    await act(async () => { container.querySelector('[data-structure-toggle]')?.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    expect(container.textContent).toContain('Alex In-Scope');
    expect(container.textContent).not.toContain('Jordan Out-Of-Scope');
  });

  it('a scoped viewer with no group assigned yet (id:null) shows the "not assigned" message, not an admin-shaped report', async () => {
    const { AdminReportsTab } = await import('../views/time-off.js');
    const h = React.createElement;
    const scopeLock = { tier: 'patch', scopeValue: { level: 'patch', id: null } };
    const supervisor = { id: 'as1', role: 'area_supervisor', accessible_locs: [] };
    const { container } = await mount(h(AdminReportsTab, {
      balances: [], policies: {}, roster: [], me: supervisor, requests: [], scopeLock,
    }));
    expect(container.textContent).toContain('haven’t been assigned to a group yet');
  });

  it('a real admin (scopeLock: null) is completely unaffected -- full tier picker and every section still there', async () => {
    const { AdminReportsTab } = await import('../views/time-off.js');
    const h = React.createElement;
    const admin = { id: 'admin1', role: 'admin' };
    const { container } = await mount(h(AdminReportsTab, {
      balances: [], policies: {}, roster: [], me: admin, requests: [], scopeLock: null,
    }));
    const tabLabels = [...container.querySelectorAll('button')].map(b => b.textContent.trim());
    expect(tabLabels.some(l => l.startsWith('Payroll Entry List'))).toBe(true);
    expect(tabLabels.some(l => l.startsWith('Audit Log'))).toBe(true);
    expect([...container.querySelectorAll('button')].some(b => b.textContent === 'change')).toBe(true);
  });
});
