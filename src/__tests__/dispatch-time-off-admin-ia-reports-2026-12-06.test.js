// @vitest-environment happy-dom
// @ts-nocheck
// Time Off: mockup parity pass (2026-12-06 dispatch) -- owner feedback comparing the live app to
// the mockup, tonight: (1) Admin > Users & Balances needs an "All Stores" location filter, an
// "Invite from LifeLenz Roster" button and a "+ Add User Manually" form; (2) the top-level tab
// structure should be the mockup's flat, peer-level underline tabs, not a nested "Admin" wrapper
// with its own sub-tab row; (3) a real Reports tab (utilization & balance reporting), which did
// not exist before this dispatch.
//
// Covers:
//   1. visibleTimeOffTabs() -- the pure rule behind the flat tab restructure, including the
//      documented Approvals judgment call (always shown to an admin, same as before for a
//      non-admin overseer).
//   2. UnderlineTabs -- the new shared peer-tab component (PersonBadge.js): bold+bordered active,
//      muted+borderless inactive, onChange wiring.
//   3. timeOffUtilizationReport() / timeOffReportCsvRows() -- the pure Reports derivation (engine/
//      time-off.js): bucket aggregation (unpaid excluded), scope filtering (locs/person), the
//      three carryover-rule at-risk-of-forfeiture formulas, district/patch (loc===null) handling,
//      and the by-store breakdown.
//   4. AdminReportsTab render -- KPI row, scope selector, at-risk banner, Export CSV wiring.
//   5. AdminUsersTab render -- the "All Stores" LocationSelector dropdown actually filters the
//      roster list, and the two new buttons open their modals.
//   6. RosterInviteModal / AddUserManuallyModal -- the real invite mechanisms (signInWithOtp),
//      the honest no-email fallback, and the honest "Time Off only" deferred-toggle note.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { afterEach as _afterEachRealTimers } from 'vitest';
_afterEachRealTimers(() => { vi.useRealTimers(); });
vi.mock('../lib/invite-send.js', async () => await import('./helpers/invite-send-passthrough.js'));
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';

const signInWithOtp = vi.fn().mockResolvedValue({ error: null });
const fromMock = vi.fn();
const dismissTimeOffException = vi.fn().mockResolvedValue({ error: null });
// pending_invites staging (2026-12-08 follow-on) -- role/accessible_locs/position_tag are now
// staged BEFORE signInWithOtp, applied atomically by handle_new_user()'s trigger; see
// stagePendingInvite's own header comment in supabase.js for the full why.
const stagePendingInvite = vi.fn().mockResolvedValue({ ok: true });
// savePanelAccessOverridesBatch replaced the single-row savePanelAccessOverride call here
// (follow-on dispatch, 2026-12-06 -- "Time Off only" now writes a real DENY-every-other-panel
// lockdown, not just one ALLOW row for time-off; see engine/permissions.js's
// buildTimeOffOnlyOverrideRows and this file's own updated header comment above).
const savePanelAccessOverridesBatch = vi.fn().mockResolvedValue({ error: null, rows: [] });
// Auto grant-calculation + balance-change requests (2026-12-06 follow-on dispatch) -- spied the
// same way as the mocks above, so individual tests can assert call args / override resolution.
// Bulk Apply "practice mode" preview (2026-12-11 follow-on) -- "Apply Auto Grants" now opens a
// dry-run preview first (dryRun:true, nothing written) before the modal's own confirm button
// fires the real apply (dryRun:false/undefined). The mock has to honor that flag the same way
// the real applyAutoGrant does (wouldApply:true on a dry run, applied:true on a real write) or
// the preview modal -- which reads `wouldApply` to decide what to show -- would see nothing.
const applyAutoGrant = vi.fn().mockImplementation(({ dryRun } = {}) =>
  Promise.resolve(dryRun ? { error: null, applied: false, wouldApply: true } : { error: null, applied: true }));
const proposeBalanceChange = vi.fn().mockResolvedValue({ error: null, id: 'bcr1' });
const decideBalanceChangeRequest = vi.fn().mockResolvedValue({ error: null });
const grantTimeOffAdmin = vi.fn().mockResolvedValue({ error: null });
// "prompt new users for them when in the invite process" (2026-12-06) -- the manually-supplied
// email, persisted so this candidate's email is remembered next time.
const saveOrgEmailDirectoryEntry = vi.fn().mockResolvedValue({ error: null });

vi.mock('../lib/supabase.js', () => ({
  // Task: location-selector rollout (2026-12-14) -- PanelControls.js's shared
  // useCustomLocationGroups() hook now reaches through here from any mounted panel
  // that uses LocationSelector's checklist variant.
  loadCustomLocationGroups: async () => [],
  supabase: { auth: { signInWithOtp: (...a) => signInWithOtp(...a) }, from: (...a) => fromMock(...a) },
  stagePendingInvite: (...a) => stagePendingInvite(...a),
  savePanelAccessOverridesBatch: (...a) => savePanelAccessOverridesBatch(...a),
  loadTimeOffPolicies: vi.fn().mockResolvedValue(null),
  saveTimeOffPolicies: vi.fn().mockResolvedValue({ error: null }),
  loadTimeOffAdmins: vi.fn().mockResolvedValue([]),
  grantTimeOffAdmin: (...a) => grantTimeOffAdmin(...a),
  revokeTimeOffAdmin: vi.fn().mockResolvedValue({ error: null }),
  loadTimeOffBalances: vi.fn().mockResolvedValue([]),
  saveTimeOffBalance: vi.fn().mockResolvedValue({ error: null }),
  loadTimeOffRequests: vi.fn().mockResolvedValue([]),
  submitTimeOffRequest: vi.fn().mockResolvedValue({ error: null, id: 'r1' }),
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
  dismissTimeOffException: (...a) => dismissTimeOffException(...a),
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
  // Auto grant-calculation + balance-change requests (2026-12-06 follow-on dispatch).
  loadLifelenzHireDates: vi.fn().mockResolvedValue([]),
  applyAutoGrant: (...a) => applyAutoGrant(...a),
  loadBalanceChangeRequests: vi.fn().mockResolvedValue([]),
  proposeBalanceChange: (...a) => proposeBalanceChange(...a),
  decideBalanceChangeRequest: (...a) => decideBalanceChangeRequest(...a),
  // Work-domain email directory (2026-12-06, owner ask) -- loadOrgEmailDirectory stays empty by
  // default here (these fixtures build `email`/`preferredEmail` directly, no roster-build pass
  // through buildEligibleRoster needed for these component-level tests).
  loadOrgEmailDirectory: vi.fn().mockResolvedValue([]),
  saveOrgEmailDirectory: vi.fn().mockResolvedValue({ saved: true, count: 0 }),
  saveOrgEmailDirectoryEntry: (...a) => saveOrgEmailDirectoryEntry(...a),
}));

import { timeOffUtilizationReport, timeOffReportCsvRows } from '../engine/time-off.js';
import { buildTimeOffOnlyOverrideRows, DEFAULT_ROLES } from '../engine/permissions.js';
import { PANELS } from '../app/panel-registry.js';
import {
  visibleTimeOffTabs, AdminUsersTab, AdminReportsTab, RosterInviteModal, AddUserManuallyModal,
  defaultEligibilityYear,
} from '../views/time-off.js';
import { UnderlineTabs } from '../components/PersonBadge.js';
import { timeOffCurrentYear } from '../engine/time-off.js'; // Time Off's first year is 2027 (2026 not used)

const h = React.createElement;

// Setting el.value directly doesn't notify React's own value tracking in jsdom/happy-dom --
// same native-setter workaround this codebase's own tests already use (command-palette.test.js,
// crew-schedule-panel.test.js, et al.) for a controlled text input.
function setNativeValue(el, value) {
  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
  setter.call(el, value);
  el.dispatchEvent(new Event('input', { bubbles: true }));
}

async function mount(el) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => { root.render(el); });
  return { container, root };
}

// v6.166: every invite surface first asks whether the email ALREADY has an account (then role/stores apply to it directly instead of
// staging an invite nobody would read). These tests model a BRAND-NEW person, so that first lookup finds nothing; the profile appears
// afterwards (the post-send poll the tests are about).
let _profileLookups = 0;
const firstLookupNull = (row) => Promise.resolve({ data: (_profileLookups++ === 0) ? null : row, error: null });
beforeEach(() => {
  _profileLookups = 0;
  signInWithOtp.mockClear();
  stagePendingInvite.mockClear();
  stagePendingInvite.mockResolvedValue({ ok: true });
  dismissTimeOffException.mockClear();
  saveOrgEmailDirectoryEntry.mockClear();
  savePanelAccessOverridesBatch.mockClear();
  savePanelAccessOverridesBatch.mockResolvedValue({ error: null, rows: [] });
  applyAutoGrant.mockClear();
  applyAutoGrant.mockImplementation(({ dryRun } = {}) =>
    Promise.resolve(dryRun ? { error: null, applied: false, wouldApply: true } : { error: null, applied: true }));
  proposeBalanceChange.mockClear();
  decideBalanceChangeRequest.mockClear();
  grantTimeOffAdmin.mockClear();
  grantTimeOffAdmin.mockResolvedValue({ error: null });
  fromMock.mockReset();
});

// ============================================================================
describe('visibleTimeOffTabs (pure)', () => {
  it('a plain non-admin, non-overseer viewer only sees My Time Off + Team Calendar', () => {
    const tabs = visibleTimeOffTabs({ isAdmin: false, iOversee: false });
    expect(tabs.map(t => t.id)).toEqual(['request', 'calendar']);
  });

  // Changed 2026-12-08 (approver settings-visibility dispatch, see
  // memory/finding-approver-settings-visibility-2026-12-08.md): a non-admin overseer now also
  // gets a Settings tab -- AdminSettingsTab renders it read-only and restricted to Grant &
  // Carryover / Blackout Dates for this viewer (see dispatch-approver-settings-visibility-
  // 2026-12-08.test.js). Still nothing from Users/Reports, which stay isAdmin-only.
  it('a non-admin who oversees a pending request sees Approvals and a (read-only) Settings, nothing else admin-only', () => {
    const tabs = visibleTimeOffTabs({ isAdmin: false, iOversee: true });
    expect(tabs.map(t => t.id)).toEqual(['request', 'calendar', 'approvals', 'settings']);
  });

  it('an admin sees every flat peer tab, Approvals included, even with nothing pending (the documented judgment call)', () => {
    const tabs = visibleTimeOffTabs({ isAdmin: true, iOversee: false });
    // Consolidated 2026-12-06 (same-night follow-up): 'sync' moved under 'reports' as a
    // sub-section, 'routing' + 'policies' merged into 'settings' -- six flat peer tabs, not eight.
    // 'announcements' added 2026-12-12 (Time Off Announcements dispatch) -- same isAdmin-only tier as users/reports.
    expect(tabs.map(t => t.id)).toEqual(['request', 'calendar', 'approvals', 'users', 'reports', 'announcements', 'settings']);
  });

  it('never produces a nested "admin" wrapper tab id', () => {
    const tabs = visibleTimeOffTabs({ isAdmin: true, iOversee: true });
    expect(tabs.find(t => t.id === 'admin')).toBeUndefined();
  });
});

// ============================================================================
describe('UnderlineTabs render', () => {
  it('renders bold text + accent bottom border on the active tab, muted/transparent border on the rest', async () => {
    const tabs = [{ id: 'a', label: 'Alpha' }, { id: 'b', label: 'Bravo' }];
    const { container } = await mount(h(UnderlineTabs, { tabs, value: 'b', onChange: () => {} }));
    const buttons = [...container.querySelectorAll('button')];
    const alpha = buttons.find(b => b.textContent === 'Alpha');
    const bravo = buttons.find(b => b.textContent === 'Bravo');
    expect(alpha.style.fontWeight).toBe('600');
    expect(alpha.style.borderBottom).toContain('transparent');
    expect(bravo.style.fontWeight).toBe('800');
    expect(bravo.style.borderBottom).not.toContain('transparent');
  });

  it('calls onChange with the clicked tab id', async () => {
    const onChange = vi.fn();
    const tabs = [{ id: 'a', label: 'Alpha' }, { id: 'b', label: 'Bravo' }];
    const { container } = await mount(h(UnderlineTabs, { tabs, value: 'a', onChange }));
    const bravo = [...container.querySelectorAll('button')].find(b => b.textContent === 'Bravo');
    await act(async () => { bravo.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    expect(onChange).toHaveBeenCalledWith('b');
  });
});

// ============================================================================
describe('timeOffUtilizationReport (pure)', () => {
  const YEAR = 2026;
  const balances = [
    // Store 3708: p1 granted 10, used 2 -- 80% utilized.
    { personId: 'p1', loc: '3708', bucket: 'vacation', year: YEAR, grantedDays: 10, carriedInDays: 0, adjustedDays: 0, usedDays: 2 },
    { personId: 'p1', loc: '3708', bucket: 'pto', year: YEAR, grantedDays: 5, carriedInDays: 0, adjustedDays: 0, usedDays: 1 },
    // Store 5183: p2 granted 10, used 0 -- 0% utilized.
    { personId: 'p2', loc: '5183', bucket: 'vacation', year: YEAR, grantedDays: 10, carriedInDays: 0, adjustedDays: 0, usedDays: 0 },
    // District/patch person (loc null): p3.
    { personId: 'p3', loc: null, bucket: 'vacation', year: YEAR, grantedDays: 10, carriedInDays: 0, adjustedDays: 0, usedDays: 10 },
    // unpaid bucket -- never balance-backed, must be excluded entirely.
    { personId: 'p1', loc: '3708', bucket: 'unpaid', year: YEAR, grantedDays: 999, carriedInDays: 0, adjustedDays: 0, usedDays: 999 },
    // A different year -- must be excluded.
    { personId: 'p4', loc: '3708', bucket: 'vacation', year: YEAR - 1, grantedDays: 10, carriedInDays: 0, adjustedDays: 0, usedDays: 10 },
  ];

  it('aggregates granted/used across buckets per person, excludes unpaid and off-year rows', () => {
    const r = timeOffUtilizationReport({ balances, policies: null, year: YEAR });
    expect(r.peopleCount).toBe(3); // p1, p2, p3 -- not p4 (wrong year)
    expect(r.totalGrantedDays).toBeCloseTo(10 + 5 + 10 + 10, 5); // p1(vac+pto) + p2 + p3, no unpaid
    expect(r.totalUsedDays).toBeCloseTo(2 + 1 + 0 + 10, 5);
  });

  it('scopeLocs narrows to only the given stores, dropping district/patch (loc null) people', () => {
    const r = timeOffUtilizationReport({ balances, policies: null, year: YEAR, scopeLocs: ['3708'] });
    expect(r.peopleCount).toBe(1); // p1 only
    expect(r.totalGrantedDays).toBeCloseTo(15, 5);
  });

  it('scopePersonId narrows to exactly one person, overriding scopeLocs', () => {
    const r = timeOffUtilizationReport({ balances, policies: null, year: YEAR, scopeLocs: ['5183'], scopePersonId: 'p1' });
    expect(r.peopleCount).toBe(1);
    expect(r.totalGrantedDays).toBeCloseTo(15, 5);
  });

  it('groups "Utilization by store" per loc, with district/patch people under a loc:null group', () => {
    const r = timeOffUtilizationReport({ balances, policies: null, year: YEAR });
    const byLoc = Object.fromEntries(r.byStore.map(g => [g.loc, g]));
    expect(byLoc['3708'].peopleCount).toBe(1);
    expect(byLoc['3708'].utilizationPct).toBeCloseTo(3 / 15, 5);
    expect(byLoc['5183'].utilizationPct).toBeCloseTo(0, 5);
    expect(byLoc[null].peopleCount).toBe(1); // p3, district/patch
    expect(byLoc[null].utilizationPct).toBeCloseTo(1, 5);
  });

  it('use_it_or_lose_it (the default): everyone with any unused balance is at risk, for their full unused amount', () => {
    const r = timeOffUtilizationReport({ balances, policies: { carryoverRule: 'use_it_or_lose_it' }, year: YEAR });
    const byId = Object.fromEntries(r.atRisk.map(p => [p.personId, p]));
    expect(byId.p1.atRiskDays).toBeCloseTo(12, 5); // 15 granted - 3 used
    expect(byId.p2.atRiskDays).toBeCloseTo(10, 5);
    expect(byId.p3).toBeUndefined(); // fully used -- nothing at risk
    expect(r.atRiskCount).toBe(2);
  });

  it('capped_carryover: only the amount OVER the cap is at risk', () => {
    const r = timeOffUtilizationReport({ balances, policies: { carryoverRule: 'capped_carryover', carryoverCapDays: 5 }, year: YEAR });
    const byId = Object.fromEntries(r.atRisk.map(p => [p.personId, p]));
    expect(byId.p1.atRiskDays).toBeCloseTo(7, 5); // 12 available - 5 cap
    expect(byId.p2.atRiskDays).toBeCloseTo(5, 5); // 10 available - 5 cap
    expect(r.atRiskCount).toBe(2);
  });

  it('unlimited_carryover: nobody is ever at risk', () => {
    const r = timeOffUtilizationReport({ balances, policies: { carryoverRule: 'unlimited_carryover' }, year: YEAR });
    expect(r.atRiskCount).toBe(0);
    expect(r.atRisk).toEqual([]);
  });

  it('defaults to use_it_or_lose_it when no policy is loaded yet', () => {
    const withPolicy = timeOffUtilizationReport({ balances, policies: { carryoverRule: 'use_it_or_lose_it' }, year: YEAR });
    const withNull = timeOffUtilizationReport({ balances, policies: null, year: YEAR });
    expect(withNull.atRiskCount).toBe(withPolicy.atRiskCount);
  });
});

describe('timeOffReportCsvRows (pure)', () => {
  it('produces a flat {headers, rows} shape matching report-export.js\'s exportReportCSV contract', () => {
    const report = timeOffUtilizationReport({
      balances: [{ personId: 'p1', loc: '3708', bucket: 'vacation', year: 2026, grantedDays: 10, carriedInDays: 0, adjustedDays: 0, usedDays: 2 }],
      policies: { carryoverRule: 'use_it_or_lose_it' }, year: 2026,
    });
    const { headers, rows } = timeOffReportCsvRows(report, { nameOf: id => `Name-${id}`, storeLabelOf: loc => `Store-${loc}` });
    expect(Array.isArray(headers)).toBe(true);
    expect(headers).toContain('Utilization %');
    expect(rows.every(r => Array.isArray(r))).toBe(true);
    // TOTAL row present.
    expect(rows.some(r => r[0] === 'TOTAL')).toBe(true);
    // At-risk section present, with the name lookup actually applied.
    expect(rows.some(r => r[0] === 'Name-p1')).toBe(true);
  });
});

// ============================================================================
describe('AdminReportsTab render', () => {
  const balances = [
    { personId: 'p1', loc: '3708', bucket: 'vacation', year: timeOffCurrentYear(), grantedDays: 10, carriedInDays: 0, adjustedDays: 0, usedDays: 2 },
  ];
  const roster = [{ key: 'p1', personId: 'p1', name: 'Alex Rivera', role: 'gm', loc: '3708' }];

  it('shows the KPI row, the scope selector, and the Export CSV button', async () => {
    const { container } = await mount(h(AdminReportsTab, { balances, policies: { carryoverRule: 'use_it_or_lose_it' }, roster }));
    expect(container.textContent).toContain('Reports');
    expect(container.textContent).toContain('Days granted');
    expect(container.textContent).toContain('Days used');
    expect(container.textContent).toContain('Utilization %');
    expect(container.textContent).toContain('At risk of forfeiture');
    expect(container.textContent).toContain('Viewing:');
    expect([...container.querySelectorAll('button')].some(b => b.textContent.includes('Export CSV'))).toBe(true);
  });

  it('shows the at-risk banner with the carryover-rule note when someone is at risk', async () => {
    // Forfeiture warnings only show in the last quarter of the current year (2026-12-20); pin the
    // clock to November of the report year so this at-risk case is in that window.
    { const _y = timeOffCurrentYear(); vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date(_y, 10, 15, 12)); }
    const { container } = await mount(h(AdminReportsTab, { balances, policies: { carryoverRule: 'use_it_or_lose_it' }, roster }));
    expect(container.textContent).toContain('at risk of losing unused vacation/PTO days');
    expect(container.textContent).toContain('use-it-or-lose-it');
  });

  it('"Custom" tier (owner ask, 2026-12-07: pick multiple locations even across patches) shows a multi-select picker and narrows the viewed scope', async () => {
    const twoStoreBalances = [
      { personId: 'p1', loc: '3708', bucket: 'vacation', year: timeOffCurrentYear(), grantedDays: 10, carriedInDays: 0, adjustedDays: 0, usedDays: 2 },
      { personId: 'p2', loc: '6178', bucket: 'vacation', year: timeOffCurrentYear(), grantedDays: 8, carriedInDays: 0, adjustedDays: 0, usedDays: 1 },
    ];
    const { container } = await mount(h(AdminReportsTab, { balances: twoStoreBalances, policies: { carryoverRule: 'use_it_or_lose_it' }, roster }));
    const customTab = [...container.querySelectorAll('button')].find(b => b.textContent.trim() === 'Custom');
    expect(customTab).toBeTruthy();
    await act(async () => { customTab.dispatchEvent(new MouseEvent('click', { bubbles: true })); });

    expect(container.textContent).toContain('no locations selected');
    // 2026-12-14 (location-selector rollout) -- converted from variant:'dropdown' (native
    // <select multiple>) to variant:'checklist' (circle rows); pick via the store row instead.
    const row3708 = [...container.querySelectorAll('[role="checkbox"][data-kind="store"]')]
      .find(r => r.textContent.includes('3708'));
    expect(row3708).toBeTruthy();
    await act(async () => { row3708.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    expect(container.textContent).toContain('Custom: 1 location');
    // Only 3708's balance (10 granted) is in scope now, not 6178's (8 granted) -- proves
    // scopeLocs actually narrowed the report, not just the label text.
    expect(container.textContent).toContain('10.0');
    expect(container.textContent).not.toContain('18.0');
  });
});

// ============================================================================
describe('AdminUsersTab render -- location filter + new buttons', () => {
  const roster = [
    { key: 'p1', personId: 'p1', name: 'Alex Rivera', role: 'gm', loc: '3708', provenance: 'both' },
    { key: 'p2', personId: 'p2', name: 'Jordan Casey', role: 'gm', loc: '5183', provenance: 'both' },
  ];

  it('the "All Stores" LocationSelector dropdown narrows the roster list to the chosen store', async () => {
    const { container } = await mount(h(AdminUsersTab, {
      roster, balances: [], admins: [], onChanged: () => {}, onGoToSync: () => {},
      statusChanges: null, accountStatus: [], dismissals: [], onOpenPerson: () => {},
    }));
    expect(container.textContent).toContain('Alex Rivera');
    expect(container.textContent).toContain('Jordan Casey');
    // LocationSelector is variant:'checklist', multi:true (converted from variant:'dropdown'
    // under the 2026-12-14 location-selector rollout, itself a conversion of the single-pick
    // `store:`-prefixed dropdown this test used before the 2026-12-07 multi-select sweep) -- a
    // circle row per store, not a native `<select multiple>`.
    // 2026-12-16: the Users toolbar picker is collapsed:true (owner: "fix this location picker"), so the store rows only exist after the trigger is pressed.
    await act(async () => { document.querySelector('[data-location-trigger]').click(); await Promise.resolve(); });
    const row3708 = [...document.querySelector('[data-location-popover]').querySelectorAll('[role="checkbox"][data-kind="store"]')]  // scoped to the popover: this file's mount() never unmounts, so earlier tests' inline checklists are still in document.body
      .find(r => r.textContent.includes('3708'));
    expect(row3708).toBeTruthy();
    await act(async () => { row3708.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    expect(container.textContent).toContain('Alex Rivera');
    expect(container.textContent).not.toContain('Jordan Casey');
  });

  // Renamed 2026-12-06 (owner ask) from "Invite from LifeLenz Roster" -- the picker always drew
  // from three sources (LifeLenz + staff_assignments + the org-structure email directory), not
  // just LifeLenz, so the old name was never accurate.
  it('renders "Invite from Employee Roster" and "+ Add User Manually" buttons that open their modals', async () => {
    const { container } = await mount(h(AdminUsersTab, {
      roster, balances: [], admins: [], onChanged: () => {}, onGoToSync: () => {},
      statusChanges: null, accountStatus: [], dismissals: [], onOpenPerson: () => {},
    }));
    const inviteBtn = [...container.querySelectorAll('button')].find(b => b.textContent.includes('Invite from Employee Roster'));
    const addBtn = [...container.querySelectorAll('button')].find(b => b.textContent.includes('+ Add User Manually'));
    expect(inviteBtn).toBeTruthy();
    expect(addBtn).toBeTruthy();

    await act(async () => { addBtn.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    expect(container.textContent).toContain('Add a user manually');

    // Close it, then open the roster-invite modal.
    const cancelBtn = [...container.querySelectorAll('button')].find(b => b.textContent === 'Cancel');
    await act(async () => { cancelBtn.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    await act(async () => { inviteBtn.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    expect(container.textContent).toContain('Invite from Employee Roster');
  });

  // ── Auto grant-calculation (2026-12-06 follow-on dispatch) ──────────────────────────────────
  const year = defaultEligibilityYear();
  const autoRoster = [
    { key: 'p1', personId: 'p1', personKey: 'p1', name: 'Alex Rivera', role: 'gm', loc: '3708', provenance: 'both', jobTitleCode: '00647' },
  ];

  it('shows a data-grant-source-badge for both auto and manual balances, with the right label', async () => {
    const balances = [
      { personId: 'p1', loc: '3708', bucket: 'vacation', year, grantedDays: 5, carriedInDays: 0, adjustedDays: 0, usedDays: 0, grantSource: 'auto' },
      { personId: 'p1', loc: '3708', bucket: 'pto', year, grantedDays: 2, carriedInDays: 0, adjustedDays: 0, usedDays: 0, grantSource: 'manual' },
    ];
    const { container } = await mount(h(AdminUsersTab, {
      roster: autoRoster, balances, admins: [], onChanged: () => {}, onGoToSync: () => {},
      statusChanges: null, accountStatus: [], dismissals: [], onOpenPerson: () => {},
    }));
    expect(container.querySelector('[data-grant-source-badge="auto"]')?.textContent).toBe('Auto');
    expect(container.querySelector('[data-grant-source-badge="manual"]')?.textContent).toBe('Manual');
  });

  it('a balance with no grant_source at all (pre-migration row) renders no badge -- never a guessed label', async () => {
    const balances = [
      { personId: 'p1', loc: '3708', bucket: 'vacation', year, grantedDays: 5, carriedInDays: 0, adjustedDays: 0, usedDays: 0 },
    ];
    const { container } = await mount(h(AdminUsersTab, {
      roster: autoRoster, balances, admins: [], onChanged: () => {}, onGoToSync: () => {},
      statusChanges: null, accountStatus: [], dismissals: [], onOpenPerson: () => {},
    }));
    expect(container.querySelector('[data-grant-source-badge]')).toBe(null);
  });

  // "Apply Auto Grants" now opens a dry-run preview first (practice-mode rehearsal, 2026-12-11
  // follow-on) -- nothing is written until the modal's own "Apply N Grants" confirm button fires
  // the real bulk apply.
  it('"Apply Auto Grants" previews first (dry run, no write), then the confirm button applies for real -- per bucket, never for someone with no personId', async () => {
    const roster2 = [
      ...autoRoster,
      { key: 'p2', personId: null, name: 'No Login Yet', role: null, loc: '3708', provenance: 'lifelenz', jobTitleCode: '00647' },
    ];
    const hireDates = [{ personKey: 'p1', hireDate: `${year - 2}-01-01` }]; // eligible, 2 years of service
    const onChanged = vi.fn();
    const { container } = await mount(h(AdminUsersTab, {
      roster: roster2, balances: [], admins: [], onChanged, onGoToSync: () => {},
      statusChanges: null, accountStatus: [], dismissals: [], onOpenPerson: () => {}, hireDates,
    }));
    const applyBtn = [...container.querySelectorAll('button')].find(b => b.textContent.includes('Apply Auto Grants'));
    expect(applyBtn).toBeTruthy();
    await act(async () => { applyBtn.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    // Preview computed via dry run only -- only p1 (personId, matched job code, has a hire date)
    // produces a bucket, never p2 (no personId at all); nothing written yet.
    expect(applyAutoGrant).toHaveBeenCalledTimes(2);
    expect(applyAutoGrant.mock.calls.every(c => c[0].personId === 'p1' && c[0].dryRun === true)).toBe(true);
    expect(applyAutoGrant.mock.calls.some(c => c[0].bucket === 'vacation')).toBe(true);
    expect(applyAutoGrant.mock.calls.some(c => c[0].bucket === 'pto')).toBe(true);
    expect(onChanged).not.toHaveBeenCalled();
    expect(container.textContent).toContain('Review Auto Grants');
    expect(container.textContent).toContain('Alex Rivera');

    // Confirm from the preview modal -- the real, writing bulk apply fires now.
    applyAutoGrant.mockClear();
    const confirmBtn = [...container.querySelectorAll('button')].find(b => /^Apply \d+ Grants?$/.test(b.textContent));
    expect(confirmBtn).toBeTruthy();
    await act(async () => { confirmBtn.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    expect(applyAutoGrant).toHaveBeenCalledTimes(2);
    expect(applyAutoGrant.mock.calls.every(c => c[0].personId === 'p1' && !c[0].dryRun)).toBe(true);
    expect(onChanged).toHaveBeenCalled();
    expect(container.textContent).toContain('Applied');
  });

  it('a row with an unmapped job code or no hire date previews as "nothing to apply" -- no write even if confirmed', async () => {
    const roster2 = [{ key: 'p3', personId: 'p3', name: 'Unmapped Person', role: 'manager', loc: '3708', provenance: 'both', jobTitleCode: '00650' }];
    const { container } = await mount(h(AdminUsersTab, {
      roster: roster2, balances: [], admins: [], onChanged: () => {}, onGoToSync: () => {},
      statusChanges: null, accountStatus: [], dismissals: [], onOpenPerson: () => {}, hireDates: [],
    }));
    const applyBtn = [...container.querySelectorAll('button')].find(b => b.textContent.includes('Apply Auto Grants'));
    await act(async () => { applyBtn.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    expect(applyAutoGrant).not.toHaveBeenCalled(); // ineligible row never even reaches the dry-run read
    expect(container.textContent).toContain('Nothing to apply');
    const confirmBtn = [...container.querySelectorAll('button')].find(b => /^Apply \d+ Grants?$/.test(b.textContent));
    expect(confirmBtn.disabled).toBe(true);
  });
});

// ============================================================================
describe('RosterInviteModal -- real invite mechanism', () => {
  // Manager-level+ only (owner ask, 2026-12-06) -- every candidate fixture here carries a
  // confirmed-management jobTitleCode (per engine/time-off.js's MANAGER_JOB_CODES) so these
  // pre-existing invite-mechanism tests keep exercising the real send/dismiss flow; the dedicated
  // crew-exclusion behavior gets its own test below.
  const roster = [
    { key: 'geid-1', personId: null, name: 'Casey T.', role: null, loc: '3708', email: 'casey@example.com', personKey: 'geid-1', provenance: 'lifelenz', jobTitleCode: '00641' },
    { key: 'geid-2', personId: null, name: 'No Email Person', role: null, loc: '3708', email: null, personKey: 'geid-2', provenance: 'lifelenz', jobTitleCode: '00647' },
    { key: 'p1', personId: 'p1', name: 'Already Has Account', role: 'gm', loc: '3708', provenance: 'lifelenz', jobTitleCode: '00641' },
    { key: 'geid-3', personId: null, name: 'Crew Person', role: null, loc: '3708', email: 'crew@example.com', personKey: 'geid-3', provenance: 'lifelenz', jobTitleCode: '00650' }, // filtered out (hourly crew)
  ];

  // Owner-reported 2026-12-06 ("not seeing GMs listed... should show them regardless, with the
  // Invite button greyed out or changed") -- a `!r.personId` filter used to drop anyone who
  // already had an account, which silently hid most real GMs (they're typically early sign-ups).
  // Manager-level+ now ALWAYS shows, with account status driving the control, not list membership.
  it('lists every manager-level+ roster row regardless of account status; hourly crew still excluded by job code', async () => {
    const { container } = await mount(h(RosterInviteModal, { roster, onChanged: () => {}, onClose: () => {} }));
    expect(container.textContent).toContain('Casey T.');
    expect(container.textContent).toContain('No Email Person');
    expect(container.textContent).toContain('Already Has Account'); // shown now, not hidden
    expect(container.textContent).not.toContain('Crew Person'); // hourly crew -- excluded by job code
  });

  it('a candidate who already has an account gets a disabled status pill instead of an active Invite button', async () => {
    const { container } = await mount(h(RosterInviteModal, { roster, onChanged: () => {}, onClose: () => {} }));
    const rows = [...container.querySelectorAll('div')].filter(d => d.textContent.includes('Already Has Account') && d.querySelector('button, [class]'));
    expect(container.textContent).toContain('Already has an account');
    // No active "Invite" control for this specific person -- only 1 real Invite button (Casey
    // T., who has an email on file). "No Email Person" gets an "Add email…" prompt instead of
    // a doomed-to-fail Invite click (owner ask, 2026-12-06: "prompt new users for them") -- see
    // the dedicated "no email on file" test below for that flow.
    expect([...container.querySelectorAll('button')].filter(b => b.textContent === 'Invite' || b.textContent === 'Sending…').length).toBe(1);
    expect([...container.querySelectorAll('button')].some(b => b.textContent === 'Add email…')).toBe(true);
  });

  it('an org-assigned candidate with no confirmed LifeLenz job code still qualifies (staff_assignments targets are never hourly crew)', async () => {
    const r2 = [
      { key: 'p2', personId: null, name: 'Assigned Supervisor', role: 'area_supervisor', loc: null, email: 'sup@example.com', personKey: 'p2', provenance: 'staff_assignment', jobTitleCode: null },
    ];
    const { container } = await mount(h(RosterInviteModal, { roster: r2, onChanged: () => {}, onClose: () => {} }));
    expect(container.textContent).toContain('Assigned Supervisor');
  });

  it('a LifeLenz-only candidate with no job code at all is excluded (unconfirmed, not guessed in)', async () => {
    const r2 = [
      { key: 'p3', personId: null, name: 'No Code Person', role: null, loc: '3708', email: 'nc@example.com', personKey: 'p3', provenance: 'lifelenz', jobTitleCode: null },
    ];
    const { container } = await mount(h(RosterInviteModal, { roster: r2, onChanged: () => {}, onClose: () => {} }));
    expect(container.textContent).not.toContain('No Code Person');
  });

  // 2026-12-19: invites sent from Time Off are always Time Off only, so every send takes the lockdown path (a
  // 1.5s wait, then a profile lookup). Fake timers let the test reach the end of that path.
  it('sends a real signInWithOtp invite (same mechanism as admin.js) and marks the sync exception invited', async () => {
    vi.useFakeTimers();
    try {
      fromMock.mockImplementation((table) => {
        if (table === 'profiles') return { select: () => ({ eq: () => ({ maybeSingle: () => Promise.resolve({ data: null, error: null }) }) }) };
        throw new Error('unexpected table ' + table);
      });
    const onChanged = vi.fn();
    const { container } = await mount(h(RosterInviteModal, { roster, onChanged, onClose: () => {} }));
    // The modal sorts candidates alphabetically by name -- 'Casey T.' < 'No Email Person' -- so
    // the Invite buttons come back in that same deterministic order.
    const inviteBtn = [...container.querySelectorAll('button')].filter(b => b.textContent === 'Invite')[0];
    await act(async () => { inviteBtn.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    await act(async () => { await vi.advanceTimersByTimeAsync(2000); });
    expect(signInWithOtp).toHaveBeenCalledTimes(1);
    expect(signInWithOtp.mock.calls[0][0].email).toBe('casey@example.com');
    expect(signInWithOtp.mock.calls[0][0].options.data).toEqual({ name: 'Casey T.' });
    expect(dismissTimeOffException).toHaveBeenCalledWith({ loc: '3708', candidateKey: 'geid-1', reason: 'invited' });
    expect(onChanged).toHaveBeenCalled();
    expect(container.textContent).toContain('Sign-in link sent to casey@example.com');
    } finally { vi.useRealTimers(); }
  });

  // Owner ask, 2026-12-06: "prompt new users for them when in the invite process and tie their
  // login to them once supplied" -- a candidate with no email no longer gets a doomed-to-fail
  // "Invite" button; it gets an inline "Add email…" prompt, and typing one in both sends the
  // real invite AND persists it (saveOrgEmailDirectoryEntry) so it's remembered next time.
  it('a candidate with no email on file gets an inline prompt; supplying one sends the invite and persists the email', async () => {
    vi.useFakeTimers();
    try {
      fromMock.mockImplementation((table) => {
        if (table === 'profiles') return { select: () => ({ eq: () => ({ maybeSingle: () => Promise.resolve({ data: null, error: null }) }) }) };
        throw new Error('unexpected table ' + table);
      });
    const { container } = await mount(h(RosterInviteModal, { roster, onChanged: () => {}, onClose: () => {} }));
    const addEmailBtn = [...container.querySelectorAll('button')].find(b => b.textContent === 'Add email…');
    expect(addEmailBtn).toBeTruthy();
    await act(async () => { addEmailBtn.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    const emailInput = container.querySelector('input[type="email"]');
    expect(emailInput).toBeTruthy();
    await act(async () => { setNativeValue(emailInput, 'u01@meridian.test'); });
    const saveInviteBtn = [...container.querySelectorAll('button')].find(b => b.textContent === 'Save & Invite');
    expect(saveInviteBtn).toBeTruthy();
    await act(async () => { saveInviteBtn.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    await act(async () => { await vi.advanceTimersByTimeAsync(2000); });
    expect(saveOrgEmailDirectoryEntry).toHaveBeenCalledWith({ name: 'No Email Person', email: 'u01@meridian.test' });
    expect(signInWithOtp).toHaveBeenCalledTimes(1);
    expect(signInWithOtp.mock.calls[0][0].email).toBe('u01@meridian.test');
    expect(container.textContent).toContain('Sign-in link sent to u01@meridian.test');
    } finally { vi.useRealTimers(); }
  });
});

// ============================================================================
describe('AddUserManuallyModal -- roster-match hint (owner ask, 2026-12-07: auto-match manual entry to the full roster)', () => {
  const roster = [
    { key: 'lz1', personId: null, name: 'Jordan Rivera', loc: '3708' },
    { key: 'lz2', personId: 'u-existing', name: 'Already Invited', loc: '6178' },
  ];

  it('typing a name that matches an unlinked roster candidate shows a hint, case/whitespace-insensitively', async () => {
    const { container } = await mount(h(AddUserManuallyModal, { onChanged: () => {}, onClose: () => {}, roster }));
    const nameInput = container.querySelector('input[type="text"]');
    await act(async () => { setNativeValue(nameInput, 'jordan   rivera'); });
    expect(container.textContent).toContain('Possible match already on the roster');
    expect(container.textContent).toContain('Jordan Rivera');
    expect(container.textContent).toContain('Invite from Employee Roster');
  });

  it('a candidate who already has an account (personId set) is never flagged -- not a duplicate risk', async () => {
    const { container } = await mount(h(AddUserManuallyModal, { onChanged: () => {}, onClose: () => {}, roster }));
    const nameInput = container.querySelector('input[type="text"]');
    await act(async () => { setNativeValue(nameInput, 'Already Invited'); });
    expect(container.textContent).not.toContain('Possible match already on the roster');
  });

  it('a short/no name shows no hint, and an unmatched name shows no hint either', async () => {
    const { container } = await mount(h(AddUserManuallyModal, { onChanged: () => {}, onClose: () => {}, roster }));
    const nameInput = container.querySelector('input[type="text"]');
    await act(async () => { setNativeValue(nameInput, 'Jo'); });
    expect(container.textContent).not.toContain('Possible match already on the roster');
    await act(async () => { setNativeValue(nameInput, 'Nobody Like This'); });
    expect(container.textContent).not.toContain('Possible match already on the roster');
  });

  it('omitting roster entirely (the old call shape) never throws and shows no hint', async () => {
    const { container } = await mount(h(AddUserManuallyModal, { onChanged: () => {}, onClose: () => {} }));
    const nameInput = container.querySelector('input[type="text"]');
    await act(async () => { setNativeValue(nameInput, 'Jordan Rivera'); });
    expect(container.textContent).not.toContain('Possible match already on the roster');
  });
});

describe('AddUserManuallyModal -- real invite + the real "Time Off only" wiring', () => {
  // 2026-12-08 follow-on: role/accessible_locs/position_tag are now staged via
  // stagePendingInvite() BEFORE signInWithOtp, applied atomically by handle_new_user()'s trigger
  // -- no more poll-then-UPDATE for these fields, so a plain "Full Meridian access" invite (no
  // Time Off lockdown, no admin grant) never looks the new profile up at all anymore. The
  // deferred profiles lookup is now reserved for the lockdown/admin-grant apply steps only (see
  // the next test).
  // 2026-12-19: Time Off invites are always Time Off only, so the staged invite carries accessType 'timeoff_only'.
  it('sends signInWithOtp with the name as user metadata and stages role/store as Time Off only first', async () => {
    vi.useFakeTimers();
    try {
      fromMock.mockImplementation((table) => {
        if (table === 'profiles') return { select: () => ({ eq: () => ({ maybeSingle: () => Promise.resolve({ data: null, error: null }) }) }) };
        throw new Error('unexpected table ' + table);
      });
      const onChanged = vi.fn();
      const { container } = await mount(h(AddUserManuallyModal, { onChanged, onClose: () => {}, createdBy: 'me-1' }));
      await act(async () => { setNativeValue(container.querySelector('input[type="text"]'), 'New Manager'); });
      await act(async () => { setNativeValue(container.querySelector('input[type="email"]'), 'newmgr@example.com'); });
      const sendBtn = [...container.querySelectorAll('button')].find(b => b.textContent.includes('Send Invite'));
      await act(async () => { sendBtn.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
      await act(async () => { await vi.advanceTimersByTimeAsync(2000); });
      expect(stagePendingInvite).toHaveBeenCalledTimes(1);
      expect(stagePendingInvite.mock.calls[0][0]).toMatchObject({
        email: 'newmgr@example.com', role: 'manager', accessibleLocs: null, positionTag: null,
        accessType: 'timeoff_only', grantAdmin: false, superAdmin: false, createdBy: 'me-1',
      });
      expect(signInWithOtp).toHaveBeenCalledTimes(1);
      expect(signInWithOtp.mock.calls[0][0].email).toBe('newmgr@example.com');
      expect(signInWithOtp.mock.calls[0][0].options.data).toEqual({ name: 'New Manager' });
      expect(container.textContent).toContain('Invite sent to newmgr@example.com');
      expect(onChanged).toHaveBeenCalled();
    } finally { vi.useRealTimers(); }
  });

  it('does NOT send the invite when staging role/store fails, so nobody lands unrestricted', async () => {
    stagePendingInvite.mockResolvedValueOnce({ error: 'db unreachable' });
    const onChanged = vi.fn();
    const { container } = await mount(h(AddUserManuallyModal, { onChanged, onClose: () => {} }));
    const nameInput = container.querySelector('input[type="text"]');
    const emailInput = container.querySelector('input[type="email"]');
    await act(async () => { setNativeValue(nameInput, 'New Manager'); });
    await act(async () => { setNativeValue(emailInput, 'newmgr@example.com'); });
    const sendBtn = [...container.querySelectorAll('button')].find(b => b.textContent.includes('Send Invite'));
    await act(async () => { sendBtn.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    expect(signInWithOtp).not.toHaveBeenCalled();
    expect(container.textContent).toContain('invite NOT sent');
    expect(onChanged).not.toHaveBeenCalled();
  });

  it('requires both name and email before sending', async () => {
    const { container } = await mount(h(AddUserManuallyModal, { onChanged: () => {}, onClose: () => {} }));
    const sendBtn = [...container.querySelectorAll('button')].find(b => b.textContent.includes('Send Invite'));
    await act(async () => { sendBtn.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    expect(signInWithOtp).not.toHaveBeenCalled();
    expect(container.textContent).toContain('required');
  });

  it('the Role picker now offers admin, owner and office_staff (owner ask, 2026-12-06 -- previously admin/owner were excluded and office_staff did not exist)', async () => {
    const { container } = await mount(h(AddUserManuallyModal, { onChanged: () => {}, onClose: () => {} }));
    const roleSelect = container.querySelector('select');
    const values = [...roleSelect.querySelectorAll('option')].map(o => o.value);
    expect(values).toContain('admin');
    expect(values).toContain('owner');
    expect(values).toContain('office_staff');
    // Every real DEFAULT_ROLES id is offered now -- no filter at all.
    expect(values).toHaveLength(DEFAULT_ROLES.length);
  });

  it('picking "Time Off only" shows the real-lockdown note (explicit Deny for every other panel, holds below admin/owner) -- Role stays freely pickable', async () => {
    // 2026-12-19: Time Off only is the only option inside Time Off, selected from the start.
    const { container } = await mount(h(AddUserManuallyModal, { onChanged: () => {}, onClose: () => {} }));
    expect(container.textContent).not.toContain('Full Meridian access');
    // The real mechanism, stated honestly -- a genuine DENY-every-other-panel lockdown now,
    // not the old role-template approximation (which this test used to assert the honest
    // LIMITATION of). The one remaining, flagged gap is staleness against panels added later.
    expect(container.textContent).toContain('explicit Deny for every other panel');
    // ⚠️ CORRECTED 2026-12-10 (dec-panel-override-admin-bypass-2026-12-05) -- this used to assert
    // 'independent of whatever role they end up with' (i.e. holds even through a promotion to
    // admin/owner). canSeePanel's precedence was flipped so admin/owner are now the one
    // exception -- see the dedicated admin/owner-role case right below.
    expect(container.textContent).toContain('holds through any later role change');
    expect(container.textContent).toContain('🧩 Panel Access');
    // Role is NOT force-reset or disabled (owner correction, 2026-12-07: "Molly > Admin (locked
    // to Time Off for now)" -- a role of 'admin' plus "Time Off only" is still pickable, NOT
    // blocked -- but it no longer actually locks the person down, per the correction above, so
    // the UI now warns about it instead of silently letting it look like it works).
    const roleSelect = container.querySelector('select');
    expect(roleSelect.disabled).toBe(false);
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(window.HTMLSelectElement.prototype, 'value').set;
      setter.call(roleSelect, 'admin');
      roleSelect.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(roleSelect.value).toBe('admin');
    expect(container.textContent).toContain('will NOT actually confine this person');
  });

  it('"Time Off only" + a found profile calls savePanelAccessOverridesBatch with the real DENY-every-other-panel lockdown (not just an ALLOW for time-off), and reports success', async () => {
    vi.useFakeTimers();
    try {
      fromMock.mockImplementation((table) => {
        if (table === 'profiles') {
          return {
            select: () => ({ eq: () => ({ maybeSingle: () => firstLookupNull({ id: 'new-profile-id' }) }) }),
            update: () => ({ eq: () => ({ select: () => Promise.resolve({ data: [{ id: 'x' }], error: null }) }) }),
          };
        }
        throw new Error('unexpected table ' + table);
      });
      const { container } = await mount(h(AddUserManuallyModal, { onChanged: () => {}, onClose: () => {} }));
      await act(async () => { setNativeValue(container.querySelector('input[type="text"]'), 'Scoped Person'); });
      await act(async () => { setNativeValue(container.querySelector('input[type="email"]'), 'scoped@example.com'); });
      const toggleBtn = [...container.querySelectorAll('button')].find(b => b.textContent.includes('Time Off only'));
      await act(async () => { toggleBtn.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
      const sendBtn = [...container.querySelectorAll('button')].find(b => b.textContent.includes('Send Invite'));
      await act(async () => { sendBtn.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
      await act(async () => { await vi.advanceTimersByTimeAsync(2000); });
      expect(savePanelAccessOverridesBatch).toHaveBeenCalledTimes(1);
      const [sb, rows] = savePanelAccessOverridesBatch.mock.calls[0];
      expect(sb).toBeTruthy();
      // Byte-for-byte the same rows the real builder produces for this profile -- not a
      // hand-written approximation that could drift from what buildTimeOffOnlyOverrideRows
      // actually computes.
      expect(rows).toEqual(buildTimeOffOnlyOverrideRows('new-profile-id', {
        note: 'Added via Time Off > Users, Time Off only',
      }));
      // The load-bearing shape check: one DENY per every OTHER real panel, plus exactly one
      // ALLOW for time-off -- this is what distinguishes the real lockdown from the old
      // single-ALLOW-row mechanism this test used to assert.
      expect(rows.filter(r => r.mode === 'deny' && r.panel_id !== '__timeoff_only__').length).toBe(PANELS.length - 1); // + the v6.257 sentinel row
      expect(rows.filter(r => r.mode === 'allow')).toEqual([
        expect.objectContaining({ panel_id: 'time-off', scope_id: 'new-profile-id' }),
      ]);
      expect(container.textContent).toContain('Time Off only lockdown applied');
      expect(container.textContent).toContain(`${rows.length} panel rules`);
    } finally {
      vi.useRealTimers();
    }
  });

  // 2026-12-19 (owner: "In Time Off, only allow Time Off Access as options everywhere"): there is no full-access
  // choice in any Time Off invite screen.
  it('offers no "Full Meridian access" choice in Add User Manually or Invite from Employee Roster', async () => {
    const a = await mount(h(AddUserManuallyModal, { onChanged: () => {}, onClose: () => {} }));
    expect(a.container.textContent).not.toContain('Full Meridian access');
    expect(a.container.textContent).toContain('Time Off only');
    const b = await mount(h(RosterInviteModal, { roster: [], onChanged: () => {}, onClose: () => {} }));
    expect(b.container.textContent).not.toContain('Full Meridian access');
  });

  it('a savePanelAccessOverridesBatch failure surfaces honestly, same pattern the role/store-apply failure already uses -- never silently swallowed', async () => {
    vi.useFakeTimers();
    try {
      savePanelAccessOverridesBatch.mockResolvedValueOnce({ error: 'permission denied', rows: [] });
      fromMock.mockImplementation((table) => {
        if (table === 'profiles') {
          return {
            select: () => ({ eq: () => ({ maybeSingle: () => firstLookupNull({ id: 'new-profile-id' }) }) }),
            update: () => ({ eq: () => ({ select: () => Promise.resolve({ data: [{ id: 'x' }], error: null }) }) }),
          };
        }
        throw new Error('unexpected table ' + table);
      });
      const { container } = await mount(h(AddUserManuallyModal, { onChanged: () => {}, onClose: () => {} }));
      await act(async () => { setNativeValue(container.querySelector('input[type="text"]'), 'Scoped Person'); });
      await act(async () => { setNativeValue(container.querySelector('input[type="email"]'), 'scoped2@example.com'); });
      const toggleBtn = [...container.querySelectorAll('button')].find(b => b.textContent.includes('Time Off only'));
      await act(async () => { toggleBtn.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
      const sendBtn = [...container.querySelectorAll('button')].find(b => b.textContent.includes('Send Invite'));
      await act(async () => { sendBtn.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
      await act(async () => { await vi.advanceTimersByTimeAsync(2000); });
      expect(container.textContent).toContain('Time Off only lockdown could not be saved');
      expect(container.textContent).toContain('permission denied');
    } finally {
      vi.useRealTimers();
    }
  });

  // Owner ask, 2026-12-06: "two different meanings of owner need to stay distinct" -- at the
  // time, this modal was the ONE place relabeling 'owner' to "Owner / Operator" (a one-dropdown
  // override in MANUAL_ROLE_OPTIONS, since the global label still read "Owner / Developer"
  // everywhere else). ⚠️ UPDATED 2026-12-09: the owner later approved the SAME relabel globally
  // (permissions.js's DEFAULT_ROLES itself), so this modal's one-off override was folded away --
  // MANUAL_ROLE_OPTIONS is now just DEFAULT_ROLES. This assertion still holds, now for the
  // simpler reason that the real global label already is "Owner / Operator."
  it('labels the owner role option "Owner / Operator", not "Owner / Developer", while keeping its value "owner"', async () => {
    const { container } = await mount(h(AddUserManuallyModal, { onChanged: () => {}, onClose: () => {} }));
    const roleSelect = container.querySelector('select');
    const ownerOpt = [...roleSelect.querySelectorAll('option')].find(o => o.value === 'owner');
    expect(ownerOpt.textContent).toBe('Owner / Operator');
    expect(container.textContent).not.toContain('Owner / Developer');
  });

  // Owner ask, 2026-12-06: "need a way to assign store/scope to multiple locations that may not
  // fit into current patches and groupings" -- same multi:true arbitrary-combination picker
  // visit-readiness.js already ships, not the single hierarchical pick.
  it('Store / scope uses the multi-select picker, so an arbitrary combination of stores can be chosen', async () => {
    const { container } = await mount(h(AddUserManuallyModal, { onChanged: () => {}, onClose: () => {} }));
    expect(container.textContent).toContain('+ Add group…');
    expect([...container.querySelectorAll('button')].some(b => b.textContent === 'Clear')).toBe(true);
  });

  // "App access" renamed "Account Access Type" (owner ask, 2026-12-06) -- label only, the real
  // panel-lockdown mechanism underneath (tested above) is unchanged.
  it('labels the lockdown toggle "Account Access Type", not "App access"', async () => {
    const { container } = await mount(h(AddUserManuallyModal, { onChanged: () => {}, onClose: () => {} }));
    expect(container.textContent).toContain('Account Access Type');
    expect(container.textContent).not.toContain('App access');
  });

  // Time Off Admin grant (owner's own question, 2026-12-06: "would Time Off Admin be judged
  // based on role selection? ... if i wanted someone to have access to only admin functions in
  // the time off section"). Answer was no -- time_off_admins is a separate authority tier,
  // completely independent of Role and of Account Access Type (the panel-lockdown toggle tested
  // above). This closes the real gap: granting it used to require a separate step on the
  // person's Users & Balances row after their account already existed.
  it('picking "Time Off Admin" grants it for real once the new profile is found, alongside the Time Off only lockdown', async () => {
    vi.useFakeTimers();
    try {
      fromMock.mockImplementation((table) => {
        if (table === 'profiles') {
          return {
            select: () => ({ eq: () => ({ maybeSingle: () => firstLookupNull({ id: 'new-admin-id' }) }) }),
            update: () => ({ eq: () => ({ select: () => Promise.resolve({ data: [{ id: 'x' }], error: null }) }) }),
          };
        }
        throw new Error('unexpected table ' + table);
      });
      const { container } = await mount(h(AddUserManuallyModal, { onChanged: () => {}, onClose: () => {} }));
      await act(async () => { setNativeValue(container.querySelector('input[type="text"]'), 'New Owner-Operator'); });
      await act(async () => { setNativeValue(container.querySelector('input[type="email"]'), 'operator@example.com'); });
      const adminBtn = [...container.querySelectorAll('button')].find(b => b.textContent === 'Time Off Admin');
      await act(async () => { adminBtn.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
      const sendBtn = [...container.querySelectorAll('button')].find(b => b.textContent.includes('Send Invite'));
      await act(async () => { sendBtn.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
      await act(async () => { await vi.advanceTimersByTimeAsync(2000); });
      expect(grantTimeOffAdmin).toHaveBeenCalledWith({ personId: 'new-admin-id', superAdmin: false });
      expect(container.textContent).toContain('Time Off Admin granted.');
      // 2026-12-19: Time Off only is the only access type here, so the lockdown is applied alongside the grant.
      expect(savePanelAccessOverridesBatch).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('leaving it at "Regular user" (the default) never calls grantTimeOffAdmin', async () => {
    vi.useFakeTimers();
    try {
      fromMock.mockImplementation((table) => {
        if (table === 'profiles') {
          return {
            select: () => ({ eq: () => ({ maybeSingle: () => firstLookupNull({ id: 'new-user-id' }) }) }),
            update: () => ({ eq: () => ({ select: () => Promise.resolve({ data: [{ id: 'x' }], error: null }) }) }),
          };
        }
        throw new Error('unexpected table ' + table);
      });
      const { container } = await mount(h(AddUserManuallyModal, { onChanged: () => {}, onClose: () => {} }));
      await act(async () => { setNativeValue(container.querySelector('input[type="text"]'), 'New Manager'); });
      await act(async () => { setNativeValue(container.querySelector('input[type="email"]'), 'mgr3@example.com'); });
      const sendBtn = [...container.querySelectorAll('button')].find(b => b.textContent.includes('Send Invite'));
      await act(async () => { sendBtn.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
      await act(async () => { await vi.advanceTimersByTimeAsync(2000); });
      expect(grantTimeOffAdmin).not.toHaveBeenCalled();
      expect(container.textContent).not.toContain('Time Off Admin granted.');
    } finally {
      vi.useRealTimers();
    }
  });

  it('a grantTimeOffAdmin failure surfaces honestly, same pattern every other apply-step failure in this modal uses', async () => {
    vi.useFakeTimers();
    try {
      grantTimeOffAdmin.mockResolvedValueOnce({ error: 'permission denied' });
      fromMock.mockImplementation((table) => {
        if (table === 'profiles') {
          return {
            select: () => ({ eq: () => ({ maybeSingle: () => firstLookupNull({ id: 'new-admin-id2' }) }) }),
            update: () => ({ eq: () => ({ select: () => Promise.resolve({ data: [{ id: 'x' }], error: null }) }) }),
          };
        }
        throw new Error('unexpected table ' + table);
      });
      const { container } = await mount(h(AddUserManuallyModal, { onChanged: () => {}, onClose: () => {} }));
      await act(async () => { setNativeValue(container.querySelector('input[type="text"]'), 'Another Operator'); });
      await act(async () => { setNativeValue(container.querySelector('input[type="email"]'), 'operator2@example.com'); });
      const adminBtn = [...container.querySelectorAll('button')].find(b => b.textContent === 'Time Off Admin');
      await act(async () => { adminBtn.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
      const sendBtn = [...container.querySelectorAll('button')].find(b => b.textContent.includes('Send Invite'));
      await act(async () => { sendBtn.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
      await act(async () => { await vi.advanceTimersByTimeAsync(2000); });
      expect(container.textContent).toContain('Time Off Admin could not be granted automatically');
      expect(container.textContent).toContain('permission denied');
    } finally {
      vi.useRealTimers();
    }
  });
});
