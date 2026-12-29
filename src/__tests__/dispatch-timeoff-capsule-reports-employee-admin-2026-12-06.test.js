// @vitest-environment happy-dom
// @ts-nocheck
// Time Off: follow-on dispatch (2026-12-06) covering --
//   1. CapsuleToggle -- new shared component (PersonBadge.js), the mockup's exact Desktop/Mobile
//      and Employee/Admin top-nav toggle shape.
//   2. App-access toggle wiring -- see dispatch-time-off-admin-ia-reports-2026-12-06.test.js for
//      the AddUserManuallyModal/savePanelAccessOverride coverage; this file does not duplicate it.
//   3. Reports scope selector -- viewerOwnLocationScope()/reportsTierScope() (pure) and
//      AdminReportsTab's capsule-toggle tier row (default-to-own-scope, the "change" picker).
//   4. Employee/Admin preview toggle -- visibleTimeOffTabs' viewingAsEmployee semantics via
//      effectiveAdmin, and the admin landing section (adminLandingSignals) appearing/disappearing
//      with it.
//   5. TimeOffBrandMark + TimeOffProfileScreen (new, exported for the shell dispatch to reuse).
//   6. Manager-and-above-only roster invite filter (isManagerCandidate) at the pure-engine level
//      (view-level RosterInviteModal coverage lives in dispatch-time-off-admin-ia-reports...).
import { describe, it, expect, vi, beforeEach } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';

const signOut = vi.fn().mockResolvedValue({ error: null });
const getUser = vi.fn().mockResolvedValue({ data: { user: { id: 'me' } } });
const updateUser = vi.fn().mockResolvedValue({ data: {}, error: null });
const fromMock = vi.fn(() => ({ select: () => ({ eq: () => ({ maybeSingle: () => Promise.resolve({ data: null, error: null }) }) }) }));
const loadUserSetting = vi.fn().mockResolvedValue(null);
const saveUserSetting = vi.fn().mockResolvedValue(undefined);

vi.mock('../lib/supabase.js', () => ({
  // Task: location-selector rollout (2026-12-14) -- PanelControls.js's shared
  // useCustomLocationGroups() hook now reaches through here from any mounted panel
  // that uses LocationSelector's checklist variant.
  loadCustomLocationGroups: async () => [],
  supabase: { auth: { signOut: (...a) => signOut(...a), getUser: (...a) => getUser(...a), updateUser: (...a) => updateUser(...a) }, from: (...a) => fromMock(...a) },
  loadTimeOffApprovalRouting: vi.fn().mockResolvedValue([]),
  // Teams build (2026-12-07) -- TimeOffProfileScreen's load effect now also fetches temp
  // coverage rows alongside routing; an unmocked call here would throw and surface as the
  // generic "Could not load your approval chain right now" loadError path instead of the
  // honest no-approver message this test actually checks for.
  loadTimeOffTempCoverage: vi.fn().mockResolvedValue([]),
  loadTimeOffEligibleProfiles: vi.fn().mockResolvedValue([]),
  loadLifelenzEmployeeRoster: vi.fn().mockResolvedValue([]),
  loadLifelenzEmployeeContact: vi.fn().mockResolvedValue([]),
  loadStaffAssignments: vi.fn().mockResolvedValue([]),
  decideTimeOffRequest: vi.fn().mockResolvedValue({ error: null }),
  writeTimeOffAuditLog: vi.fn().mockResolvedValue(undefined),
  notifyTimeOffEvent: vi.fn().mockResolvedValue({ saved: 1 }),
  // Backs src/lib/blob-sync.js's pushBlob/hydrateBlob -- NOT mocked itself here, so the real
  // cross-device merge logic runs, exactly as it does in production.
  loadUserSetting: (...a) => loadUserSetting(...a),
  saveUserSetting: (...a) => saveUserSetting(...a),
}));

import { CapsuleToggle } from '../components/PersonBadge.js';
import { buildLocationHierarchy } from '../components/PanelControls.js';
import {
  viewerOwnLocationScope, reportsTierScope, AdminReportsTab, visibleTimeOffTabs,
  adminLandingSignals, ApprovalsTab, TimeOffProfileScreen, TimeOffBrandMark, setTimeOffEnabledStates } from '../views/time-off.js';
import { beforeEach as _beforeEachStates } from 'vitest';
// These tests use Florida stores as sample data; Time Off is Oklahoma-only by default (2026-12-19).
_beforeEachStates(() => setTimeOffEnabledStates(['OK', 'FL']));
import { isManagerCandidate, MANAGER_JOB_CODES } from '../engine/time-off.js';

const h = React.createElement;

async function mount(el) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => { root.render(el); });
  return { container, root };
}

beforeEach(() => {
  signOut.mockClear(); getUser.mockClear(); updateUser.mockClear();
  loadUserSetting.mockClear(); saveUserSetting.mockClear();
  loadUserSetting.mockResolvedValue(null);
  updateUser.mockResolvedValue({ data: {}, error: null });
  try { localStorage.clear(); } catch {}
});

// ============================================================================
describe('CapsuleToggle render + click', () => {
  it('renders every option and marks exactly the active one filled', async () => {
    const onChange = vi.fn();
    const { container } = await mount(h(CapsuleToggle, { options: [{ id: 'a', label: 'A' }, { id: 'b', label: 'B' }], value: 'a', onChange }));
    const buttons = [...container.querySelectorAll('button')];
    expect(buttons.map(b => b.textContent)).toEqual(['A', 'B']);
    expect(buttons[0].style.background).not.toBe('');
    expect(buttons[1].style.background === '' || buttons[1].style.background === 'transparent').toBe(true);
  });

  it('clicking an inactive option calls onChange with its id', async () => {
    const onChange = vi.fn();
    const { container } = await mount(h(CapsuleToggle, { options: [{ id: 'employee', label: 'Employee' }, { id: 'admin', label: 'Admin' }], value: 'admin', onChange }));
    const employeeBtn = [...container.querySelectorAll('button')].find(b => b.textContent === 'Employee');
    await act(async () => { employeeBtn.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    expect(onChange).toHaveBeenCalledWith('employee');
  });
});

describe('TimeOffBrandMark', () => {
  it('renders the all-caps TIME OFF wordmark', async () => {
    const { container } = await mount(h(TimeOffBrandMark));
    expect(container.textContent.toUpperCase()).toContain('TIME OFF');
    expect(container.querySelector('svg')).toBeTruthy();
  });
});

// ============================================================================
describe('viewerOwnLocationScope (pure)', () => {
  // Store/patch keys are UNPADDED here, matching real usage -- STORE_NAMES/INV_ORG_COORDS (and
  // every real LocationSelector/buildLocationHierarchy caller in this app) key by the short loc
  // id ('3708'), never the zero-padded DB form. `accessible_locs` (below, in each test) stays
  // zero-padded, matching the real `profiles.accessible_locs` shape -- viewerOwnLocationScope's
  // own job is bridging that mismatch via unpadLoc(), which is exactly what's under test.
  const stores = [
    { loc: '3708' }, { loc: '5183' }, { loc: '37566' },
  ];
  const invOrgCoords = {
    '3708': { state: 'OK', sup: 'DaveM' },
    '5183': { state: 'OK', sup: 'DaveM' },
    '37566': { state: 'FL', sup: 'JoeF' },
  };
  const tree = buildLocationHierarchy(stores, invOrgCoords, {});

  // Patch assignment is resolved live (supervisorOf -> whoRan -> this app's real, globally-seeded
  // org-assignment timeline, same as every other patch-scoped feature in this app) rather than
  // from the `sup` fallback this fixture passes -- so these assertions check the result is
  // CONSISTENT with what the tree itself says for that store, not a hardcoded supervisor name
  // the live timeline may or may not agree with.
  it('a single-store profile resolves store+state from that one loc, and a real patch from the tree', () => {
    const scope = viewerOwnLocationScope({ accessible_locs: ['0003708'] }, tree);
    expect(scope.store).toBe('3708');
    expect(scope.state).toBe('OK');
    expect(scope.patch).toBe(tree.patches.find(p => p.locs.includes('3708'))?.id || null);
  });

  it('a multi-loc (patch-tier) profile resolves patch by best overlap, no single store', () => {
    const scope = viewerOwnLocationScope({ accessible_locs: ['0003708', '0005183'] }, tree);
    expect(scope.store).toBeNull();
    expect(scope.state).toBe('OK');
    // Best-overlap patch -- either 3708's own patch or 5183's (whichever the real, live
    // supervisor timeline assigns each to); a tie between two single-store overlaps is
    // legitimately ambiguous, so this checks membership in that real candidate set rather than
    // a specific hardcoded name.
    const candidates = [tree.patches.find(p => p.locs.includes('3708'))?.id, tree.patches.find(p => p.locs.includes('5183'))?.id].filter(Boolean);
    expect(candidates).toContain(scope.patch);
  });

  it('a null/empty accessible_locs (org-wide owner/admin/vp) resolves nothing', () => {
    // operator/do/om added 2026-12-06 (Reports org-tier fix) -- same "resolves nothing, callers
    // fall back to the tier's first entry" contract extended to the three new tiers.
    const empty = { state: null, patch: null, store: null, operator: null, do: null, om: null };
    expect(viewerOwnLocationScope({ accessible_locs: null }, tree)).toEqual(empty);
    expect(viewerOwnLocationScope(null, tree)).toEqual(empty);
  });

  // 2026-12-06 (Reports org-tier fix): "Operator" now resolves to the REAL operatorGroups()
  // franchise owner/operator (Ryan Thorley et al.), not the state/org tier -- see constants.js's
  // own header comment on operatorGroups() for why. DO/OM resolve from doGroups()/omGroups() the
  // same way, via best-overlap against the viewer's own accessible_locs.
  it('resolves operator/do/om by best overlap against the real live-or-seed group maps', () => {
    // 3708 (Ardmore-Broadway, OK) is Ryan Thorley's operator territory, Hugh Bonner's DO
    // territory, and Ashley Podraza's OM territory in the real DEF_SETTINGS seed (constants.js,
    // omGroups seeded 2026-12-08 from the owner's updated org structure file) -- no live
    // override set in this test.
    const scope = viewerOwnLocationScope({ accessible_locs: ['0003708'] }, tree);
    expect(scope.operator).toBe('Ryan Thorley');
    expect(scope.do).toBe('Hugh Bonner');
    expect(scope.om).toBe('Ashley Podraza');
  });
});

describe('reportsTierScope (pure)', () => {
  const stores = [{ loc: '3708' }, { loc: '37566' }];
  const invOrgCoords = { '3708': { state: 'OK', sup: 'DaveM' }, '37566': { state: 'FL', sup: 'JoeF' } };
  const tree = buildLocationHierarchy(stores, invOrgCoords, {});
  const roster = [{ personId: 'me', name: 'Me' }, { personId: 'other', name: 'Other' }];

  it('"organization" always resolves to {level:all}, no individual', () => {
    expect(reportsTierScope('organization', { me: { id: 'me', accessible_locs: ['0003708'] }, tree, roster }))
      .toEqual({ scopeValue: { level: 'all', id: null }, individualPersonId: '' });
  });

  it('"location" defaults to the viewer\'s own store when they have exactly one', () => {
    const r = reportsTierScope('location', { me: { id: 'me', accessible_locs: ['0003708'] }, tree, roster });
    expect(r.scopeValue).toEqual({ level: 'store', id: '3708' });
  });

  it('"location" falls back to the tier\'s first entry when the viewer has no single store', () => {
    const r = reportsTierScope('location', { me: { id: 'me', accessible_locs: null }, tree, roster });
    expect(r.scopeValue).toEqual({ level: 'store', id: tree.locs[0] });
  });

  it('"individual" defaults to the viewer\'s OWN person id when they have a real roster row', () => {
    const r = reportsTierScope('individual', { me: { id: 'me', accessible_locs: ['0003708'] }, tree, roster });
    expect(r.individualPersonId).toBe('me');
  });

  it('"individual" falls back to the first roster entry when the viewer has no row of their own', () => {
    const r = reportsTierScope('individual', { me: { id: 'nobody', accessible_locs: null }, tree, roster });
    expect(r.individualPersonId).toBe('me'); // first entry in the fixture roster
  });
});

describe('AdminReportsTab -- capsule tier row', () => {
  const roster = [
    { personId: 'me', name: 'Me GM', loc: '0003708' },
    { personId: 'other', name: 'Other Person', loc: '0003708' },
  ];
  const balances = [
    { personId: 'me', loc: '0003708', bucket: 'vacation', year: new Date().getFullYear(), grantedDays: 10, carriedInDays: 0, adjustedDays: 0, usedDays: 2 },
  ];
  const policies = { carryoverRule: 'use_it_or_lose_it' };
  const me = { id: 'me', accessible_locs: ['0003708'] };

  it('defaults to Organization (combined) scope, and clicking Location jumps straight to the viewer\'s own store (zero extra clicks)', async () => {
    const { container } = await mount(h(AdminReportsTab, { balances, policies, roster, me }));
    expect(container.textContent).toContain('Organization (all stores)');
    const locationBtn = [...container.querySelectorAll('button')].find(b => b.textContent === 'Location');
    await act(async () => { locationBtn.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    // Store number now shown alongside the name (sName, not bare sNameC) -- see memory/finding-store-number-alongside-name-2026-12-07.md
    expect(container.textContent).toContain('Location: 3708 — Ardmore-Broadway'); // the viewer's OWN store, zero extra clicks
  });

  // 2026-12-06 (Reports org-tier fix, owner ask: "Organization should be McDok or emerald
  // Arches... still need to see both combined") -- Organization now ALSO offers a real "change →"
  // picker: an explicit "All (combined)" choice plus the two real organizations, not just an
  // implicit always-everything default.
  it('Organization now has its own "change →" picker offering All (combined) / MCDOK / Emerald Arches', async () => {
    const { container } = await mount(h(AdminReportsTab, { balances, policies, roster, me }));
    const changeLink = [...container.querySelectorAll('button')].find(b => b.textContent === 'change');
    expect(changeLink).toBeTruthy();
    await act(async () => { changeLink.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    const select = container.querySelector('select:not([data-report-year])');
    const optionLabels = [...select.querySelectorAll('option')].map(o => o.textContent);
    expect(optionLabels).toContain('All (combined)');
    expect(optionLabels.some(l => l.includes('MCDOK'))).toBe(true);
    expect(optionLabels.some(l => l.includes('Emerald Arches'))).toBe(true);
  });

  it('a "change →" link appears on a non-Organization tier and reveals a picker for a DIFFERENT instance', async () => {
    const { container } = await mount(h(AdminReportsTab, { balances, policies, roster, me }));
    const operatorBtn = [...container.querySelectorAll('button')].find(b => b.textContent === 'Operator');
    await act(async () => { operatorBtn.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    const changeLink = [...container.querySelectorAll('button')].find(b => b.textContent === 'change');
    expect(changeLink).toBeTruthy();
    await act(async () => { changeLink.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    expect(container.querySelector('select:not([data-report-year])')).toBeTruthy();
  });

  // 2026-12-06 (Reports org-tier fix, owner ask: "operator should map to the operators, not
  // states") -- clicking Operator now defaults to the viewer's REAL operator (constants.js's
  // operatorGroups(), via best-overlap against their own store), not an OK/FL state pill.
  it('clicking Operator defaults to the viewer\'s own real operator (operatorGroups), not a state', async () => {
    const { container } = await mount(h(AdminReportsTab, { balances, policies, roster, me }));
    const operatorBtn = [...container.querySelectorAll('button')].find(b => b.textContent === 'Operator');
    await act(async () => { operatorBtn.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    // Ardmore-Broadway (3708, the fixture's `me` store) is Ryan Thorley's real operator territory.
    expect(container.textContent).toContain('Operator: Ryan Thorley');
  });

  // New tiers (owner ask, 2026-12-06: "need to resolve for OM and DO as well... this will
  // account for Ashley, Brad and Hugh overseeing supervisors"). Hugh Bonner is 3708's real DO.
  it('clicking DO defaults to the viewer\'s own real DO (doGroups)', async () => {
    const { container } = await mount(h(AdminReportsTab, { balances, policies, roster, me }));
    const doBtn = [...container.querySelectorAll('button')].find(b => b.textContent === 'DO');
    await act(async () => { doBtn.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    expect(container.textContent).toContain('DO: Hugh Bonner');
  });

  // omGroups() was an empty scaffold when this test was written -- seeded with real OM data
  // 2026-12-08 from the owner's updated org structure file. 3708 (the fixture's `me` store) is
  // Ashley Podraza's real OM territory in that seed.
  it('clicking OM defaults to the viewer\'s own real OM (omGroups)', async () => {
    const { container } = await mount(h(AdminReportsTab, { balances, policies, roster, me }));
    const omBtn = [...container.querySelectorAll('button')].find(b => b.textContent === 'OM');
    await act(async () => { omBtn.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    expect(container.textContent).toContain('OM: Ashley Podraza');
  });

  // Scope structure card (owner ask, 2026-12-06: "can we list out the structure once one is
  // selected... if operator is chosen, show their locations and reports, if supervisor is
  // selected, show their locations and direct reports and note they have approval authority on
  // those below their reports as well"). Builds from the SAME roster the rest of this tab
  // already has in memory -- grouped by tier, same convention as Users & Balances' own "Group
  // by tier" view (groupRosterByTier), not a second org-chart implementation.
  it('selecting Location shows a structure card listing that store and who\'s on the roster there, tier-grouped', async () => {
    const structureRoster = [
      { key: 'gm1', personId: 'gm1', name: 'Pat GM', role: 'gm', loc: '0003708' },
      { key: 'sm1', personId: 'sm1', name: 'Sam Shift', role: 'sm_am_dm', loc: '0003708', jobTitleCode: '00647' },
      { key: 'other', personId: 'other', name: 'Elsewhere Person', role: 'gm', loc: '0005183' },
    ];
    const { container } = await mount(h(AdminReportsTab, { balances, policies, roster: structureRoster, me }));
    const locationBtn = [...container.querySelectorAll('button')].find(b => b.textContent === 'Location');
    await act(async () => { locationBtn.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    // The Structure card starts collapsed (2026-12-19); open it to read the names.
    await act(async () => { container.querySelector('[data-structure-toggle]')?.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    expect(container.textContent).toContain('Structure · 1 location');
    expect(container.textContent).toContain('Ardmore-Broadway');
    expect(container.textContent).toContain('Pat GM');
    expect(container.textContent).toContain('Sam Shift');
    expect(container.textContent).not.toContain('Elsewhere Person'); // a different store -- out of scope
  });

  it('DO/OM/patch tiers add a cascading-approval-authority note; Operator and Location do not', async () => {
    const structureRoster = [{ key: 'gm1', personId: 'gm1', name: 'Pat GM', role: 'gm', loc: '0003708' }];
    const note = 'Approval authority here reaches everyone at these locations';
    const { container } = await mount(h(AdminReportsTab, { balances, policies, roster: structureRoster, me }));

    const doBtn = [...container.querySelectorAll('button')].find(b => b.textContent === 'DO');
    await act(async () => { doBtn.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    // The Structure card starts collapsed (2026-12-19); open it to read the names.
    await act(async () => { container.querySelector('[data-structure-toggle]')?.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    expect(container.textContent).toContain(note);

    const locationBtn = [...container.querySelectorAll('button')].find(b => b.textContent === 'Location');
    await act(async () => { locationBtn.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    expect(container.textContent).not.toContain(note);
  });

  it('switching to Individual hides the structure card (a single person has nothing to list)', async () => {
    const structureRoster = [{ key: 'gm1', personId: 'gm1', name: 'Pat GM', role: 'gm', loc: '0003708' }];
    const { container } = await mount(h(AdminReportsTab, { balances, policies, roster: structureRoster, me }));
    const individualBtn = [...container.querySelectorAll('button')].find(b => b.textContent === 'Individual');
    await act(async () => { individualBtn.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    expect(container.textContent).not.toContain('Structure ·');
  });

  // Search box (owner ask, 2026-12-06: "consider a search option in those areas to narrow down
  // lists faster") -- only appears once a tier's instance list is actually long enough to need
  // it (Location: every real store, well past the 6-entry threshold).
  it('the "change →" picker gets a search box once its list is long (Location), and filters the <select>', async () => {
    const { container } = await mount(h(AdminReportsTab, { balances, policies, roster, me }));
    const locationBtn = [...container.querySelectorAll('button')].find(b => b.textContent === 'Location');
    await act(async () => { locationBtn.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    const changeLink = [...container.querySelectorAll('button')].find(b => b.textContent === 'change');
    await act(async () => { changeLink.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    const searchInput = container.querySelector('input[type="text"]');
    expect(searchInput).toBeTruthy();
    const before = container.querySelector('select:not([data-report-year])').querySelectorAll('option').length;
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
      setter.call(searchInput, 'zzzznomatch');
      searchInput.dispatchEvent(new Event('input', { bubbles: true }));
    });
    const after = container.querySelector('select:not([data-report-year])').querySelectorAll('option').length;
    expect(after).toBeLessThan(before);
    expect(container.textContent).toContain('No matches.');
  });

  it('the "change →" picker does NOT show a search box for a short list (Organization: All/MCDOK/Emerald)', async () => {
    const { container } = await mount(h(AdminReportsTab, { balances, policies, roster, me }));
    const changeLink = [...container.querySelectorAll('button')].find(b => b.textContent === 'change');
    await act(async () => { changeLink.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    expect(container.querySelector('input[type="text"]')).toBeFalsy();
  });

  it('the Individual tier defaults to the viewer\'s own report', async () => {
    const { container } = await mount(h(AdminReportsTab, { balances, policies, roster, me }));
    const individualBtn = [...container.querySelectorAll('button')].find(b => b.textContent === 'Individual');
    await act(async () => { individualBtn.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    expect(container.textContent).toContain('Individual: Me GM');
  });
});

// ============================================================================
describe('Employee/Admin preview toggle -- visibleTimeOffTabs effective-admin semantics', () => {
  it('viewingAsEmployee is modeled by passing isAdmin:false -- admin-only tabs disappear, My Time Off stays', () => {
    const asAdmin = visibleTimeOffTabs({ isAdmin: true, iOversee: false });
    const asEmployeePreview = visibleTimeOffTabs({ isAdmin: false, iOversee: false });
    expect(asAdmin.map(t => t.id)).toContain('users');
    expect(asAdmin.map(t => t.id)).toContain('reports');
    expect(asEmployeePreview.map(t => t.id)).not.toContain('users');
    expect(asEmployeePreview.map(t => t.id)).not.toContain('reports');
    expect(asEmployeePreview.map(t => t.id)).toEqual(['request']);
  });
});

describe('adminLandingSignals (pure) + ApprovalsTab admin-landing section gating', () => {
  const requests = [
    { id: 'r1', personId: 'p1', status: 'pending', loc: '3708', bucket: 'vacation', startDate: '2026-12-01', endDate: '2026-12-02', daysRequested: 2, createdAt: '2026-11-20T00:00:00Z' },
    { id: 'r2', personId: 'p2', status: 'pending', loc: '3708', bucket: 'pto', startDate: '2026-12-03', endDate: '2026-12-03', daysRequested: 1, createdAt: '2026-11-25T00:00:00Z' },
  ];
  const profilesById = { p1: { name: 'Alex Rivera', role: 'gm' }, p2: { name: 'Jordan Casey', role: 'sm_am_dm' } };
  const balances = [{ personId: 'p1', bucket: 'vacation', year: new Date().getFullYear(), grantedDays: 5, carriedInDays: 0, adjustedDays: 0, usedDays: 5 }];
  const policies = { carryoverRule: 'use_it_or_lose_it' };

  it('oldest pending request sorts first, by createdAt', () => {
    const pending = requests.filter(r => r.status === 'pending');
    const signals = adminLandingSignals({ pending, requests, me: { id: 'me' }, roster: [], balances, policies, now: new Date('2026-11-26') });
    expect(signals.oldestPending[0].id).toBe('r1'); // created 2026-11-20, before r2's 2026-11-25
  });

  it('upcoming includes only requests within the next 14 days, excluding the viewer\'s own', () => {
    const pending = requests.filter(r => r.status === 'pending');
    const signals = adminLandingSignals({ pending, requests, me: { id: 'p1' }, roster: [], balances, policies, now: new Date('2026-11-26') });
    expect(signals.upcoming.some(r => r.id === 'r1')).toBe(false); // p1 is "me" here
    expect(signals.upcoming.some(r => r.id === 'r2')).toBe(true);
  });

  it('ApprovalsTab renders the admin landing section only when isAdmin is true', async () => {
    const pendingAdmin = await mount(h(ApprovalsTab, {
      me: { id: 'me' }, requests, profilesById, onDecided: () => {}, isAdmin: true, roster: [], balances, policies,
    }));
    expect(pendingAdmin.container.textContent).toContain('Needs action now');
    expect(pendingAdmin.container.textContent).toContain('Coming up');

    const pendingEmployee = await mount(h(ApprovalsTab, {
      me: { id: 'me' }, requests, profilesById, onDecided: () => {}, isAdmin: false,
    }));
    expect(pendingEmployee.container.textContent).not.toContain('Needs action now');
    expect(pendingEmployee.container.textContent).not.toContain('Coming up');
  });
});

// ============================================================================
describe('TimeOffProfileScreen', () => {
  const me = { id: 'me-1', person: 'geid-me', name: 'Alex Rivera', email: 'alex.r@mcreaves.com', role: 'gm', accessible_locs: ['0003708'] };

  it('renders identity, an honest no-approver message when routing is empty, notifications, account, and Sign Out', async () => {
    const onBack = vi.fn();
    const { container } = await mount(h(TimeOffProfileScreen, { me, onBack }));
    await act(async () => {}); // flush the data-load effect
    expect(container.textContent).toContain('Alex Rivera');
    expect(container.textContent).toContain('alex.r@mcreaves.com');
    expect(container.textContent).toContain('Your request goes to your Time Off admins for approval');
    expect(container.textContent).toContain('Push notifications on this device');
    expect(container.textContent).toContain('Weekly');
    const signOutBtn = [...container.querySelectorAll('button')].find(b => b.textContent === 'Sign Out');
    expect(signOutBtn).toBeTruthy();
    await act(async () => { signOutBtn.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    expect(signOut).toHaveBeenCalledTimes(1);
    const backBtn = [...container.querySelectorAll('button')].find(b => b.textContent.includes('Back'));
    await act(async () => { backBtn.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    expect(onBack).toHaveBeenCalledTimes(1);
  });

  it('notification prefs are REAL now -- flipping one persists to localStorage AND pushes to user_settings (2026-12-06 follow-on)', async () => {
    const { container } = await mount(h(TimeOffProfileScreen, { me }));
    await act(async () => {});
    // The weekly coverage email switch (2026-12-22) replaced the never-built "who's off" digest toggle; it is ON by
    // default, so the first click turns it off (scripts/timeoff-coverage-digest.mjs reads coverageEmail:false as opt-out).
    const digestToggle = [...container.querySelectorAll('button[aria-label="Weekly coverage email"]')][0];
    expect(digestToggle).toBeTruthy();
    await act(async () => { digestToggle.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    const saved = JSON.parse(localStorage.getItem('mf_timeoff_notif_prefs_v1'));
    expect(saved.coverageEmail).toBe(false);
    expect(saved.savedAt).toBeTypeOf('number'); // pushBlob's merge-key stamp
    expect(saveUserSetting).toHaveBeenCalledWith('timeoff_notif_prefs', expect.objectContaining({ coverageEmail: false, push: true, email: true }));
  });

  it('the weekly coverage switch shows only for roles that get the email', async () => {
    const crew = await mount(h(TimeOffProfileScreen, { me: { ...me, id: 'crew-9', role: 'manager' } }));
    await act(async () => {});
    expect(crew.container.querySelector('button[aria-label="Weekly coverage email"]')).toBeNull();
    expect(crew.container.textContent).not.toMatch(/digest/i);
  });

  it('a newer cloud pref value hydrates over the stale localStorage default', async () => {
    loadUserSetting.mockResolvedValue({ push: false, email: false, digest: true, savedAt: Date.now() });
    const { container } = await mount(h(TimeOffProfileScreen, { me }));
    await act(async () => {}); await act(async () => {}); // flush the hydrateBlob().then()
    const pushToggle = [...container.querySelectorAll('button[aria-label*="Push notifications" i]')][0];
    // ToggleSwitch renders its filled dot at left:21 when on -- off (cloud value) means left:3.
    expect(pushToggle.querySelector('span').style.left).toBe('3px');
  });

  it('"Change sign-in email" calls the real supabase.auth.updateUser() and shows the confirm-by-email state on success', async () => {
    const { container } = await mount(h(TimeOffProfileScreen, { me }));
    await act(async () => {});
    const changeLink = [...container.querySelectorAll('button')].find(b => b.textContent.includes('Change email'));
    await act(async () => { changeLink.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    const input = container.querySelector('input[type=email]');
    expect(input).toBeTruthy();
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
    await act(async () => { setter.call(input, 'new.address@mcreaves.com'); input.dispatchEvent(new Event('input', { bubbles: true })); });
    const sendBtn = [...container.querySelectorAll('button')].find(b => b.textContent.includes('Send Confirmation'));
    await act(async () => { sendBtn.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    expect(updateUser).toHaveBeenCalledWith({ email: 'new.address@mcreaves.com' });
    expect(container.textContent).toContain('We emailed a link to new.address@mcreaves.com');
    expect(container.textContent).toContain('Until then, keep signing in with your old email');
  });

  it('rejects an invalid email client-side without ever calling supabase.auth.updateUser()', async () => {
    const { container } = await mount(h(TimeOffProfileScreen, { me }));
    await act(async () => {});
    const changeLink = [...container.querySelectorAll('button')].find(b => b.textContent.includes('Change email'));
    await act(async () => { changeLink.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    const input = container.querySelector('input[type=email]');
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
    await act(async () => { setter.call(input, 'not-an-email'); input.dispatchEvent(new Event('input', { bubbles: true })); });
    const sendBtn = [...container.querySelectorAll('button')].find(b => b.textContent.includes('Send Confirmation'));
    await act(async () => { sendBtn.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    expect(updateUser).not.toHaveBeenCalled();
    expect(container.textContent).toContain('valid email address');
  });

  it('surfaces a real Supabase error (e.g. address already in use) via the shared friendlyAuthError mapping', async () => {
    updateUser.mockResolvedValue({ data: null, error: { message: 'A user with this email address has already been registered' } });
    const { container } = await mount(h(TimeOffProfileScreen, { me }));
    await act(async () => {});
    const changeLink = [...container.querySelectorAll('button')].find(b => b.textContent.includes('Change email'));
    await act(async () => { changeLink.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    const input = container.querySelector('input[type=email]');
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
    await act(async () => { setter.call(input, 'taken@mcreaves.com'); input.dispatchEvent(new Event('input', { bubbles: true })); });
    const sendBtn = [...container.querySelectorAll('button')].find(b => b.textContent.includes('Send Confirmation'));
    await act(async () => { sendBtn.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    expect(container.textContent).toContain('already in use by another account');
    expect(container.textContent).not.toContain('confirmation link'); // never claims success on a real error
  });

  it('omitting onBack renders with no back link, rather than crashing', async () => {
    const { container } = await mount(h(TimeOffProfileScreen, { me }));
    await act(async () => {});
    expect([...container.querySelectorAll('button')].some(b => b.textContent.includes('Back'))).toBe(false);
  });
});

// ============================================================================
describe('isManagerCandidate (pure, engine/time-off.js)', () => {
  it('a confirmed management job code qualifies', () => {
    for (const code of MANAGER_JOB_CODES) expect(isManagerCandidate({ provenance: 'lifelenz', jobTitleCode: code })).toBe(true);
  });
  it('a confirmed non-manager job code (Crew Person) does not qualify', () => {
    expect(isManagerCandidate({ provenance: 'lifelenz', jobTitleCode: '00650' })).toBe(false);
  });
  it('an unconfirmed/unmapped job code is excluded, not guessed in', () => {
    expect(isManagerCandidate({ provenance: 'lifelenz', jobTitleCode: '00671' })).toBe(false);
    expect(isManagerCandidate({ provenance: 'lifelenz', jobTitleCode: null })).toBe(false);
  });
  it('an org-assigned (staff_assignments) row qualifies even with no LifeLenz job code', () => {
    expect(isManagerCandidate({ provenance: 'staff_assignment', jobTitleCode: null })).toBe(true);
    expect(isManagerCandidate({ provenance: 'both', jobTitleCode: null })).toBe(true);
  });
});
