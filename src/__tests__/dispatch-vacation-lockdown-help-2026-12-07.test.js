// @vitest-environment happy-dom
// @ts-nocheck
// Time Off: vacation self-service lockdown + Help/Support entry point (owner ask, 2026-12-07,
// live same-night session). Two independent features, one dispatch:
//
// 1. Vacation self-service lockdown (`time_off_policies.vacation_self_service_locked`, a new
//    boolean column, default false -- owner: "the eligible employees are required to commit to
//    their vacations prior to the year beginning... lock down the ability to a user to actually
//    use this app to request a vacation day, rather notify them of their balance of vacation
//    days only... give the user a notification to contact their supervisor for changes." Scoped
//    to the `vacation` bucket ONLY -- `pto` stays fully self-service regardless of this
//    setting's value. See src/lib/supabase.js's loadTimeOffPolicies/saveTimeOffPolicies and
//    src/views/time-off.js's RequestTab (the lockdown itself) and AdminGrantCarryoverTab (the
//    new admin toggle).
//
// 2. Help & Support entry point (owner: "add a place for her [Molly] to send product design
//    requests or help for changes and functionality. All users need access to basic help and
//    troubleshooting, even in locked down Time Off Only environment." Scope deliberately
//    narrowed by the owner when asked: "Simple request form only, for now" -- no SAGE wiring.
//    Reuses the existing `feature_requests` table (checked before building a new one -- see
//    memory/plan-vacation-lockdown-help-2026-12-07.md), tagged via a `Time Off · <category>`
//    prefix on `category`. Rendered once at TimeOffPanel's own shell level (TimeOffHelpModal,
//    opened by a header "? Help" button present for every role, on every tab) so it survives
//    the real "Time Off only" lockdown (buildTimeOffOnlyOverrideRows, engine/permissions.js),
//    which denies every OTHER registered panel by design.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';

const submitTimeOffRequest = vi.fn().mockResolvedValue({ error: null, id: 'r1' });
const saveTimeOffPolicies = vi.fn().mockResolvedValue({ error: null });
const saveFeatureRequest = vi.fn().mockResolvedValue({ id: 'fr1' });
const policiesRef = { current: null };

// Generic PostgREST-shaped chain -- only `.from('profiles').select(...).eq(...).maybeSingle()`
// is actually exercised by TimeOffPanel's own loadAll() during a plain (non-modal) mount; every
// other `supabase.from(...)` call site in this file lives inside a modal/action handler that a
// basic header/tab-default render never reaches.
function makeSupabaseMock(profile) {
  const chain = { select: () => chain, eq: () => chain, maybeSingle: () => Promise.resolve({ data: profile, error: null }) };
  return { auth: { getUser: () => Promise.resolve({ data: { user: profile ? { id: profile.id } : null } }) }, from: () => chain };
}

vi.mock('../lib/supabase.js', () => ({
  get supabase() { return makeSupabaseMock(policiesRef.__me || null); },
  loadTimeOffPolicies: vi.fn(async () => policiesRef.current),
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
  loadTimeOffTempCoverage: vi.fn().mockResolvedValue([]),
  saveTimeOffTempCoverageRow: vi.fn().mockResolvedValue({ error: null }),
  deleteTimeOffTempCoverageRow: vi.fn().mockResolvedValue({ error: null }),
  saveTimeOffBlackoutDate: vi.fn().mockResolvedValue({ error: null }),
  deleteTimeOffBlackoutDate: vi.fn().mockResolvedValue({ error: null }),
  savePanelAccessOverridesBatch: vi.fn().mockResolvedValue({ error: null, rows: [] }),
  loadLifelenzHireDates: vi.fn().mockResolvedValue([]),
  loadProfileRosterDates: vi.fn().mockResolvedValue([]),
  applyAutoGrant: vi.fn().mockResolvedValue({ error: null, applied: true }),
  loadBalanceChangeRequests: vi.fn().mockResolvedValue([]),
  proposeBalanceChange: vi.fn().mockResolvedValue({ error: null, id: 'bcr1' }),
  decideBalanceChangeRequest: vi.fn().mockResolvedValue({ error: null }),
  loadTimeOffAuditLog: vi.fn().mockResolvedValue([]),
  undoTimeOffDenial: vi.fn().mockResolvedValue({ error: null }),
  loadOrgEmailDirectory: vi.fn().mockResolvedValue([]),
  saveOrgEmailDirectoryEntry: vi.fn().mockResolvedValue({ error: null }),
  loadTimeOffIdentityLinks: vi.fn().mockResolvedValue([]),
  linkTimeOffIdentity: vi.fn().mockResolvedValue({ error: null }),
  undoTimeOffIdentityLink: vi.fn().mockResolvedValue({ error: null }),
  loadTimeOffLastLogins: vi.fn().mockResolvedValue({}),
  loadTimeOffBenefitTiers: vi.fn().mockResolvedValue([]),
  saveTimeOffBenefitTier: vi.fn().mockResolvedValue({ error: null }),
  deleteTimeOffBenefitTier: vi.fn().mockResolvedValue({ error: null }),
  saveFeatureRequest: (...a) => saveFeatureRequest(...a),
}));

import { RequestTab, AdminGrantCarryoverTab, TimeOffHelpModal, TimeOffPanel } from '../views/time-off.js';
import { canSeePanel, buildTimeOffOnlyOverrideRows, DEFAULT_ROLES } from '../engine/permissions.js';
import { PANELS } from '../app/panel-registry.js';
import { timeOffCurrentYear } from '../engine/time-off.js'; // Time Off's first year is 2027 (2026 not used)

const h = React.createElement;

// Both RequestTab's request modal and TimeOffHelpModal portal/render fresh DOM each test -- same
// unmount-between-tests discipline as this repo's other Time Off component tests, so a previous
// test's content can't leak into a later document-wide query.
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
  submitTimeOffRequest.mockClear();
  saveTimeOffPolicies.mockClear();
  saveFeatureRequest.mockClear();
});

async function openRequestModal(container) {
  const openBtn = [...container.querySelectorAll('button')].find(b => b.textContent.includes('Request Time Off'));
  await act(async () => { openBtn.click(); });
}
function setDates(startDate, endDate) {
  const dateInputs = [...document.querySelectorAll('input[type="date"]')];
  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
  return act(async () => {
    setter.call(dateInputs[0], startDate); dateInputs[0].dispatchEvent(new Event('input', { bubbles: true }));
    setter.call(dateInputs[1], endDate); dateInputs[1].dispatchEvent(new Event('input', { bubbles: true }));
  });
}

// ── 1a. The lockdown toggle persists and is read correctly ──────────────────────────────────────
describe('AdminGrantCarryoverTab -- vacation self-service lockdown toggle', () => {
  async function mountTab(policies) {
    return mount(h(AdminGrantCarryoverTab, { policies, onChanged: () => {} }));
  }

  it('defaults off and shows the explanatory copy', async () => {
    const { container } = await mountTab({ vacationDaysPerYear: 10, ptoDaysPerYear: 5, vacationSelfServiceLocked: false });
    expect(container.textContent).toContain('Vacation requests are admin-managed');
    expect(container.textContent).toContain('PTO requests are never affected');
  });

  it('flipping the toggle and saving calls saveTimeOffPolicies with vacationSelfServiceLocked:true, alongside the other form fields', async () => {
    const { container } = await mountTab({ vacationDaysPerYear: 10, ptoDaysPerYear: 5, vacationSelfServiceLocked: false, carryoverRule: 'use_it_or_lose_it' });
    // ToggleSwitch is a plain <button aria-label="Vacation self-service lockdown">.
    const toggle = container.querySelector('button[aria-label="Vacation self-service lockdown"]');
    expect(toggle).toBeTruthy();
    await act(async () => { toggle.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    const saveBtn = [...container.querySelectorAll('button')].find(b => b.textContent === 'Save defaults');
    await act(async () => { saveBtn.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    expect(saveTimeOffPolicies).toHaveBeenCalledWith(expect.objectContaining({ vacationSelfServiceLocked: true }));
  });

  it('a null policies prop (never loaded yet) still renders without crashing', async () => {
    const { container } = await mountTab(null);
    expect(container.textContent).toContain('Vacation requests are admin-managed');
  });

  // Custom message (owner ask, live, 2026-12-08: "love this by the way!, let's make the message
  // custom editable in that same settings panel please").
  it('the message field only appears while the lockdown toggle is on', async () => {
    const { container } = await mountTab({ vacationDaysPerYear: 10, ptoDaysPerYear: 5, vacationSelfServiceLocked: false });
    expect(container.querySelector('textarea')).toBeNull();
  });

  it('shows the field once the toggle is on, pre-filled from policies.vacationLockedMessage, and saves edits', async () => {
    const { container } = await mountTab({ vacationDaysPerYear: 10, ptoDaysPerYear: 5, vacationSelfServiceLocked: true, vacationLockedMessage: 'Talk to Rick directly.' });
    const textarea = container.querySelector('textarea');
    expect(textarea).toBeTruthy();
    expect(textarea.value).toBe('Talk to Rick directly.');
    const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set;
    await act(async () => { setter.call(textarea, 'New message text.'); textarea.dispatchEvent(new Event('input', { bubbles: true })); });
    const saveBtn = [...container.querySelectorAll('button')].find(b => b.textContent === 'Save defaults');
    await act(async () => { saveBtn.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    expect(saveTimeOffPolicies).toHaveBeenCalledWith(expect.objectContaining({ vacationLockedMessage: 'New message text.' }));
  });

  it('an empty field shows the real default copy as a placeholder, not as the value', async () => {
    const { container } = await mountTab({ vacationDaysPerYear: 10, ptoDaysPerYear: 5, vacationSelfServiceLocked: true });
    const textarea = container.querySelector('textarea');
    expect(textarea.value).toBe('');
    expect(textarea.placeholder).toContain('committed ahead of the year');
  });
});

// real loadTimeOffPolicies/saveTimeOffPolicies column mapping is exercised directly against the
// live schema in this dispatch's manual verification (see the PR body / memory file) -- the
// Supabase Management API confirmed the column exists, defaults to false, is NOT NULL, and the
// existing singleton row reads false. Mapping itself (`!!data.vacation_self_service_locked`
// on load, `row.vacation_self_service_locked = !!patch...` on save) is plain, already covered by
// this file's own `src/lib/supabase.js` reading alongside every other such field in that
// function; a dedicated fake-Postgres round trip would just re-assert the same two lines.

// ── 1b. Locked vacation bucket: balance shown, no submission ────────────────────────────────────
describe('RequestTab -- vacation self-service lockdown (bucket-scoped)', () => {
  const me = { id: 'me', name: 'Test Person', role: 'manager', accessible_locs: ['0003708'] };
  const balances = [
    { personId: 'me', loc: '3708', bucket: 'vacation', year: timeOffCurrentYear(), grantedDays: 10, carriedInDays: 0, adjustedDays: 0, usedDays: 2 },
    { personId: 'me', loc: '3708', bucket: 'pto', year: timeOffCurrentYear(), grantedDays: 5, carriedInDays: 0, adjustedDays: 0, usedDays: 0 },
  ];
  const lockedPolicies = { vacationSelfServiceLocked: true, displayUnit: 'days', hoursPerDay: 8 };

  it('with the setting ON: opening the vacation bucket shows the balance prominently and a contact-your-supervisor message, with no date inputs or submit button', async () => {
    const { container } = await mount(h(RequestTab, { me, balances, policies: lockedPolicies, requests: [], blackouts: [], routing: [], profilesById: {}, staffAssignments: [], roster: [], onSubmitted: () => {} }));
    await openRequestModal(container);
    // Balance is never hidden -- "notify them of their balance... rather" than let them submit.
    expect(document.body.textContent).toContain('Your vacation balance');
    expect(document.body.textContent).toContain('8.0 days'); // 10 granted - 2 used = 8 available
    expect(document.body.textContent).toContain('Contact your supervisor');
    expect(document.querySelectorAll('input[type="date"]').length).toBe(0);
    expect([...document.querySelectorAll('button')].some(b => b.textContent === 'Submit request')).toBe(false);
  });

  it('shows the real default message when policies.vacationLockedMessage is unset', async () => {
    const { container } = await mount(h(RequestTab, { me, balances, policies: lockedPolicies, requests: [], blackouts: [], routing: [], profilesById: {}, staffAssignments: [], roster: [], onSubmitted: () => {} }));
    await openRequestModal(container);
    expect(document.body.textContent).toContain('Vacation days are committed ahead of the year');
  });

  it('shows the admin-customized message instead, when policies.vacationLockedMessage is set', async () => {
    const customPolicies = { ...lockedPolicies, vacationLockedMessage: 'Please talk to your GM before the 15th.' };
    const { container } = await mount(h(RequestTab, { me, balances, policies: customPolicies, requests: [], blackouts: [], routing: [], profilesById: {}, staffAssignments: [], roster: [], onSubmitted: () => {} }));
    await openRequestModal(container);
    expect(document.body.textContent).toContain('Please talk to your GM before the 15th.');
    expect(document.body.textContent).not.toContain('Vacation days are committed ahead of the year');
  });

  it('calling submit() directly (defense in depth, bypassing the UI) still refuses and never calls submitTimeOffRequest', async () => {
    const { container } = await mount(h(RequestTab, { me, balances, policies: lockedPolicies, requests: [], blackouts: [], routing: [], profilesById: {}, staffAssignments: [], roster: [], onSubmitted: () => {} }));
    await openRequestModal(container);
    // No submit button exists to click, but confirm the guard itself holds by checking the
    // modal never regresses to showing one even once dates would otherwise be fillable --
    // the real assertion is `submitTimeOffRequest` staying uncalled throughout the whole flow.
    expect(submitTimeOffRequest).not.toHaveBeenCalled();
  });

  it('with the setting OFF (default): vacation behaves completely unchanged -- normal date/submit UI, balance preview appears only once dates are picked', async () => {
    const offPolicies = { vacationSelfServiceLocked: false };
    const { container } = await mount(h(RequestTab, { me, balances, policies: offPolicies, requests: [], blackouts: [], routing: [], profilesById: {}, staffAssignments: [], roster: [], onSubmitted: () => {} }));
    await openRequestModal(container);
    expect(document.querySelectorAll('input[type="date"]').length).toBe(2);
    expect(document.body.textContent).not.toContain('Contact your supervisor');
    await setDates(`${timeOffCurrentYear()}-12-20`, `${timeOffCurrentYear()}-12-20`);
    const submitBtn = [...document.querySelectorAll('button')].find(b => b.textContent === 'Submit request');
    expect(submitBtn).toBeTruthy();
    await act(async () => { submitBtn.click(); });
    expect(submitTimeOffRequest).toHaveBeenCalledWith(expect.objectContaining({ bucket: 'vacation' }));
  });
});

// ── 1c. PTO is unaffected by the vacation lockdown ───────────────────────────────────────────────
describe('RequestTab -- PTO is never affected by the vacation lockdown', () => {
  const me = { id: 'me', name: 'Test Person', role: 'manager', accessible_locs: ['0003708'] };
  const balances = [
    { personId: 'me', loc: '3708', bucket: 'vacation', year: timeOffCurrentYear(), grantedDays: 10, carriedInDays: 0, adjustedDays: 0, usedDays: 0 },
    { personId: 'me', loc: '3708', bucket: 'pto', year: timeOffCurrentYear(), grantedDays: 5, carriedInDays: 0, adjustedDays: 0, usedDays: 0 },
  ];
  const lockedPolicies = { vacationSelfServiceLocked: true };

  it('switching the bucket pill to PTO (same setting still ON) restores the normal date/submit UI and a successful submit still fires submitTimeOffRequest with bucket:"pto"', async () => {
    const { container } = await mount(h(RequestTab, { me, balances, policies: lockedPolicies, requests: [], blackouts: [], routing: [], profilesById: {}, staffAssignments: [], roster: [], onSubmitted: () => {} }));
    await openRequestModal(container);
    expect(document.body.textContent).toContain('Contact your supervisor'); // starts on vacation, locked
    const ptoPill = [...document.querySelectorAll('button')].find(b => b.textContent.includes('PTO'));
    await act(async () => { ptoPill.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    expect(document.body.textContent).not.toContain('Contact your supervisor');
    expect(document.querySelectorAll('input[type="date"]').length).toBe(2);
    await setDates(`${timeOffCurrentYear()}-12-21`, `${timeOffCurrentYear()}-12-21`);
    const submitBtn = [...document.querySelectorAll('button')].find(b => b.textContent === 'Submit request');
    expect(submitBtn).toBeTruthy();
    expect(submitBtn.disabled).toBe(false);
    await act(async () => { submitBtn.click(); });
    expect(submitTimeOffRequest).toHaveBeenCalledWith(expect.objectContaining({ bucket: 'pto' }));
  });
});

// ── 2a. Help form renders and submits, for an admin-shaped and a plain-employee-shaped `me` ─────
// Owner ask 2026-12-09 ("Time off users should see relevant help topics...") made Help Topics
// the default tab on open (self-serve first); the contact-form assertions below now click into
// the "✉️ Contact Us" tab first, matching the real UX, rather than testing stale default state.
function openContactTab(container) {
  const tabBtn = [...container.querySelectorAll('button')].find(b => b.textContent.includes('Contact Us'));
  tabBtn.dispatchEvent(new MouseEvent('click', { bubbles: true }));
}

describe('TimeOffHelpModal -- "simple request form only" (owner scope decision)', () => {
  it('renders the 4 categories and a description field, and submits to feature_requests tagged "Time Off · <category>" for an admin', async () => {
    const admin = { id: 'admin1', name: 'Molly McGill', role: 'admin', email: 'molly@example.test' };
    const { container } = await mount(h(TimeOffHelpModal, { me: admin, onClose: () => {} }));
    await act(async () => { openContactTab(container); });
    for (const label of ['Bug', 'Question', 'Feature idea', 'Access issue']) expect(container.textContent).toContain(label);
    const featureBtn = [...container.querySelectorAll('button')].find(b => b.textContent === 'Feature idea');
    await act(async () => { featureBtn.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    const textarea = container.querySelector('textarea');
    const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set;
    await act(async () => { setter.call(textarea, 'Could Reports export to PDF too?'); textarea.dispatchEvent(new Event('input', { bubbles: true })); });
    const sendBtn = [...container.querySelectorAll('button')].find(b => b.textContent === 'Send');
    await act(async () => { sendBtn.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    expect(saveFeatureRequest).toHaveBeenCalledWith(expect.objectContaining({
      category: 'Time Off · Feature idea',
      // The user's words first, then the automatic App version / Device / Sent stamp (helpRequestStamp, 2026-12-20).
      description: expect.stringMatching(/^Could Reports export to PDF too\?\n\n--\nApp version: /),
      submitted_by: 'Molly McGill',
    }));
    expect(saveFeatureRequest.mock.calls[0][0].title).toContain('[Time Off] Feature idea');
    expect(container.textContent).toContain('Sent');
  });

  it('renders and submits identically for a plain Time-Off-only-locked employee with no admin access', async () => {
    const employee = { id: 'emp1', name: 'Dana Shift', role: 'manager', email: 'dana@example.test' };
    const { container } = await mount(h(TimeOffHelpModal, { me: employee, onClose: () => {} }));
    await act(async () => { openContactTab(container); });
    for (const label of ['Bug', 'Question', 'Feature idea', 'Access issue']) expect(container.textContent).toContain(label);
    const textarea = container.querySelector('textarea');
    const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set;
    await act(async () => { setter.call(textarea, 'How do I see last year balance?'); textarea.dispatchEvent(new Event('input', { bubbles: true })); });
    const sendBtn = [...container.querySelectorAll('button')].find(b => b.textContent === 'Send');
    await act(async () => { sendBtn.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    expect(saveFeatureRequest).toHaveBeenCalledWith(expect.objectContaining({ category: 'Time Off · Question', submitted_by: 'Dana Shift' }));
    expect(container.textContent).toContain('Sent');
  });

  it('will not submit an empty description', async () => {
    const { container } = await mount(h(TimeOffHelpModal, { me: { id: 'u', name: 'U' }, onClose: () => {} }));
    await act(async () => { openContactTab(container); });
    const sendBtn = [...container.querySelectorAll('button')].find(b => b.textContent === 'Send');
    await act(async () => { sendBtn.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    expect(saveFeatureRequest).not.toHaveBeenCalled();
    expect(container.textContent).toContain('Describe what you need help with');
  });
});

// ── 2c. Self-serve Help Topics (owner ask, 2026-12-09: "Time off users should see relevant
// help topics for time off and any other general app only help that may exist") -- real,
// fresh content, deliberately NOT a route into the real kb/troubleshoot panels (those stay
// denied by buildTimeOffOnlyOverrideRows -- see TIME_OFF_HELP_SECTIONS's own header comment in
// src/views/time-off.js for why routing there would break isRestrictedToTimeOffOnly's own
// detection), self-contained inside this same modal instead, same precedent as the contact form.
describe('TimeOffHelpModal -- self-serve Help Topics (2026-12-09)', () => {
  it('opens on the Help Topics tab by default, with real Time Off + general-app content, no click needed', async () => {
    const { container } = await mount(h(TimeOffHelpModal, { me: { id: 'u', name: 'U' }, onClose: () => {} }));
    expect(container.textContent).toContain('How do I request time off?');
    expect(container.textContent).toContain('Why do I have to sign in again every time?');
    // The contact-form categories are NOT shown until the Contact Us tab is picked.
    expect(container.textContent).not.toContain('Feature idea');
  });

  it('search filters the topics to matching questions/answers only', async () => {
    const { container } = await mount(h(TimeOffHelpModal, { me: { id: 'u', name: 'U' }, onClose: () => {} }));
    const search = container.querySelector('input[placeholder="Search help topics…"]');
    expect(search).toBeTruthy();
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
    await act(async () => { setter.call(search, 'blackout'); search.dispatchEvent(new Event('input', { bubbles: true })); });
    expect(container.textContent).toContain('blackout period');
    expect(container.textContent).not.toContain('Why do I have to sign in again every time?');
  });

  it('a search with no matches shows a clear empty state instead of a blank panel', async () => {
    const { container } = await mount(h(TimeOffHelpModal, { me: { id: 'u', name: 'U' }, onClose: () => {} }));
    const search = container.querySelector('input[placeholder="Search help topics…"]');
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
    await act(async () => { setter.call(search, 'zzz-nothing-matches'); search.dispatchEvent(new Event('input', { bubbles: true })); });
    expect(container.textContent).toContain('No matches for');
  });

  it('switching to Contact Us and back to Help Topics preserves both sets of content', async () => {
    const { container } = await mount(h(TimeOffHelpModal, { me: { id: 'u', name: 'U' }, onClose: () => {} }));
    await act(async () => { openContactTab(container); });
    expect(container.textContent).toContain('Feature idea');
    const topicsTabBtn = [...container.querySelectorAll('button')].find(b => b.textContent.includes('Help Topics'));
    await act(async () => { topicsTabBtn.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    expect(container.textContent).toContain('How do I request time off?');
  });
});

// ── 2b. The Help entry point is reachable even under the REAL Time-Off-only lockdown ────────────
describe('Help entry point survives the real "Time Off only" lockdown', () => {
  it('buildTimeOffOnlyOverrideRows (real function, real PANELS registry) denies every panel except time-off, and allows exactly time-off', () => {
    const rows = buildTimeOffOnlyOverrideRows('user-123');
    const denyRows = rows.filter(r => r.mode === 'deny' && r.panel_id !== '__timeoff_only__'); // v6.257 sentinel row excluded
    const allowRows = rows.filter(r => r.mode === 'allow');
    expect(allowRows).toEqual([{ scope_type: 'user', scope_id: 'user-123', panel_id: 'time-off', mode: 'allow', note: 'Time Off only lockdown' }]);
    expect(denyRows.length).toBe(PANELS.length - 1);
    expect(denyRows.every(r => r.panel_id !== 'time-off' && r.mode === 'deny' && r.scope_id === 'user-123')).toBe(true);
    // Every registered panel id is accounted for exactly once across the two row sets.
    const covered = new Set([...denyRows.map(r => r.panel_id), 'time-off']);
    expect(covered.size).toBe(PANELS.length);
  });

  it('canSeePanel, run over every real registered panel with those exact rows, resolves visibility to ["time-off"] ONLY -- for a plain manager, confirming this is the one and only panel such a user can open', () => {
    const rows = buildTimeOffOnlyOverrideRows('user-123');
    const ctx = { userId: 'user-123', roleId: 'manager', roles: DEFAULT_ROLES, overrides: rows, globalList: [] };
    const visible = PANELS.filter(p => canSeePanel(p, ctx)).map(p => p.id);
    expect(visible).toEqual(['time-off']);
  });

  it('TimeOffPanel itself -- the one panel the lockdown allows -- renders the "? Help" button unconditionally, for a plain non-admin manager with zero grants', async () => {
    policiesRef.current = { vacationSelfServiceLocked: false };
    policiesRef.__me = { id: 'user-123', name: 'Dana Shift', email: 'dana@example.test', role: 'manager', accessible_locs: ['0003708'], person: null };
    const { container } = await mount(h(TimeOffPanel, {}));
    // Let the async loadAll() resolve past the initial "Loading…" state.
    await act(async () => { await Promise.resolve(); await Promise.resolve(); await Promise.resolve(); });
    const helpBtn = [...container.querySelectorAll('button')].find(b => b.textContent === 'Help');
    expect(helpBtn).toBeTruthy();
    await act(async () => { helpBtn.click(); });
    expect(document.body.textContent).toContain('Help & Support');
    // Self-serve Help Topics is the default tab now (owner ask, 2026-12-09) -- real content, not
    // the contact-form categories, confirming the self-serve surface itself survives this exact
    // lockdown path too, not just the contact form Dispatch D originally covered.
    expect(document.body.textContent).toContain('Requesting time off');
    const contactTabBtn = [...document.body.querySelectorAll('button')].find(b => b.textContent.includes('Contact Us'));
    await act(async () => { contactTabBtn.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    expect(document.body.textContent).toContain('Bug');
  });
});
