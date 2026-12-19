// @vitest-environment happy-dom
// @ts-nocheck
// Time Off Users & Balances -- tier grouping, contact line, main-table invite, direct reports and
// the approval-routing SUGGESTION (owner ask, 2026-12-06). Design notes:
// memory/finding-timeoff-tiers-direct-reports-2026-12-06.md.
import { describe, it, expect, vi, beforeEach } from 'vitest';
vi.mock('../lib/invite-send.js', async () => await import('./helpers/invite-send-passthrough.js'));
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';

const signInWithOtp = vi.fn().mockResolvedValue({ error: null });
const dismissTimeOffException = vi.fn().mockResolvedValue({ error: null });
const saveTimeOffApprovalRoutingRow = vi.fn().mockResolvedValue({ error: null });

vi.mock('../lib/supabase.js', () => {
  const ok = () => vi.fn().mockResolvedValue({ error: null });
  return {
    // Task: location-selector rollout (2026-12-14) -- PanelControls.js's shared
    // useCustomLocationGroups() hook now reaches through here from any mounted
    // panel that uses LocationSelector's checklist variant.
    loadCustomLocationGroups: async () => [],
    supabase: { auth: { signInWithOtp: (...a) => signInWithOtp(...a) }, from: vi.fn() },
    stagePendingInvite: ok(),
    dismissTimeOffException: (...a) => dismissTimeOffException(...a),
    saveTimeOffApprovalRoutingRow: (...a) => saveTimeOffApprovalRoutingRow(...a),
    deleteTimeOffApprovalRoutingRow: ok(), saveTimeOffBalance: ok(), grantTimeOffAdmin: ok(), revokeTimeOffAdmin: ok(),
    loadTimeOffPolicies: vi.fn(), saveTimeOffPolicies: ok(), loadTimeOffAdmins: vi.fn(), loadTimeOffBalances: vi.fn(),
    loadTimeOffRequests: vi.fn(), submitTimeOffRequest: ok(), decideTimeOffRequest: ok(), cancelTimeOffRequest: ok(),
    awardTimeOff: ok(), getTimeOffOverlapCount: vi.fn(), loadTimeOffApprovalRouting: vi.fn(), loadTimeOffBlackoutDates: vi.fn(),
    loadTimeOffRequestDraft: vi.fn(), saveTimeOffRequestDraft: ok(), clearTimeOffRequestDraft: ok(), loadTimeOffAccountStatus: vi.fn(),
    setTimeOffAccountStatus: ok(), loadTimeOffExceptionDismissals: vi.fn(), undoTimeOffExceptionDismissal: ok(),
    loadTimeOffEligibleProfiles: vi.fn(), loadLifelenzEmployeeRoster: vi.fn(), loadLifelenzEmployeeContact: vi.fn(),
    loadStaffAssignments: vi.fn(), loadLifelenzRosterStatusChanges: vi.fn(), saveTimeOffApprovalSteps: ok(),
    writeTimeOffAuditLog: ok(), saveTimeOffBlackoutDate: ok(), deleteTimeOffBlackoutDate: ok(),
    savePanelAccessOverridesBatch: ok(), notifyTimeOffEvent: ok(),
  };
});

import { tierForJobCode, JOB_TIER } from '../engine/lifelenz-shift-jobs.js';
import {
  rosterTierOf, groupRosterByTier, ROSTER_TIER_ORDER, buildDirectReports, suggestApprovalRouting, buildEligibleRoster,
} from '../engine/time-off.js';
import { AdminUsersTab, AdminRoutingTab, defaultEligibilityYear } from '../views/time-off.js';

const h = React.createElement;
async function mount(el) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => { root.render(el); });
  return { container, root };
}
const click = async el => { await act(async () => { el.dispatchEvent(new MouseEvent('click', { bubbles: true })); }); };
const buttonByText = (c, t) => [...c.querySelectorAll('button')].find(b => b.textContent.includes(t));

beforeEach(() => { signInWithOtp.mockClear(); dismissTimeOffException.mockClear(); saveTimeOffApprovalRoutingRow.mockClear(); });

// ============================================================================
describe('tierForJobCode -- confirmed codes only, everything else Unclassified', () => {
  it('maps the GM/SM/DM codes whose own name unambiguously says so', () => {
    expect(tierForJobCode('00641')).toBe('General Manager');
    expect(tierForJobCode('00045')).toBe('General Manager');
    expect(tierForJobCode('00541')).toBe('General Manager');
    expect(tierForJobCode('00647')).toBe('Shift Manager');
    expect(tierForJobCode('00739')).toBe('Shift Manager');
    expect(tierForJobCode('00845')).toBe('Department Manager');
    expect(tierForJobCode('00846')).toBe('Department Manager');
    expect(tierForJobCode('00847')).toBe('Department Manager');
    expect(tierForJobCode('10001')).toBe('Department Manager');
    expect(tierForJobCode('10002')).toBe('Department Manager');
    expect(tierForJobCode('20107')).toBe('Department Manager');
    expect(tierForJobCode(' 00641 ')).toBe('General Manager');
  });
  it('maintenance codes, crew codes, and names that read "manager-ish" without a clear GM/SM/DM rung stay Unclassified -- never guessed', () => {
    // '00670'/'00671' are real, now-named maintenance codes (owner confirmed 2026-12-12) --
    // included in the roster report's MAINTENANCE_JOB_CODES, but never tiered as GM/SM/DM.
    // '00644'/'00646'/'00653'/'00681' are real, now-named codes the owner included in the
    // roster report's MANAGEMENT_JOB_CODES, but their names alone ("Store Mgr Trainee-F",
    // "Floor Supervisor", "Manager OJE", "Administrative Assistant") don't say which of
    // GM/SM/DM they are, so they stay Unclassified here -- a different, lower-stakes decision
    // (who's in a roster report) than this app's Time Off approval-hierarchy tier.
    for (const c of ['00670', '00671', '00644', '00646', '00653', '00681', '00650', '00648', 'ZZ999', null, undefined, '']) {
      expect(tierForJobCode(c)).toBe(JOB_TIER.UNCLASSIFIED);
    }
  });
});

describe('rosterTierOf -- role for AS/OM/DO, job code for store level, role fallback', () => {
  it('AS/OM/DO/VP come from Meridian role and beat any job code', () => {
    expect(rosterTierOf({ role: 'area_supervisor', jobTitleCode: '00641' })).toBe('Supervisor');
    expect(rosterTierOf({ role: 'om' })).toBe('OM');
    expect(rosterTierOf({ role: 'do' })).toBe('DO');
    expect(rosterTierOf({ role: 'vp' })).toBe('VP');
  });
  it('a mapped job code wins over a store-level role', () => {
    expect(rosterTierOf({ role: 'gm', jobTitleCode: '00647' })).toBe('Shift Manager');
    expect(rosterTierOf({ role: null, jobTitleCode: '10001' })).toBe('Department Manager');
  });
  it('profile-only people (no job code) fall back to role: gm -> General Manager', () => {
    expect(rosterTierOf({ role: 'gm', jobTitleCode: null })).toBe('General Manager');
  });
  it('an unmapped (maintenance) code with a known gm role still uses the role; with no role it is Unclassified', () => {
    expect(rosterTierOf({ role: 'gm', jobTitleCode: '00671' })).toBe('General Manager');
    expect(rosterTierOf({ role: null, jobTitleCode: '00671' })).toBe('Unclassified');
  });
  it('10002 is now a confirmed DM-tier code (owner confirmed 2026-12-12) -- it wins over no role', () => {
    expect(rosterTierOf({ role: null, jobTitleCode: '10002' })).toBe('Department Manager');
  });
  it('sm_am_dm and manager have no single tier -- Unclassified rather than guessed', () => {
    expect(rosterTierOf({ role: 'sm_am_dm' })).toBe('Unclassified');
    expect(rosterTierOf({ role: 'manager' })).toBe('Unclassified');
  });
});

describe('groupRosterByTier -- display order, name-sorted within, empty groups omitted', () => {
  it('orders groups per ROSTER_TIER_ORDER and sorts names inside each', () => {
    const rows = [
      { key: 'a', name: 'Zed', role: 'do' }, { key: 'b', name: 'Yan', jobTitleCode: '00647' },
      { key: 'c', name: 'Abe', jobTitleCode: '00739' }, { key: 'd', name: 'Mo', role: 'gm' },
      { key: 'e', name: 'Lu', jobTitleCode: '00671' }, { key: 'f', name: 'Kai', role: 'area_supervisor' },
    ];
    const g = groupRosterByTier(rows);
    expect(g.map(x => x.tier)).toEqual(['General Manager', 'Shift Manager', 'Supervisor', 'DO', 'Unclassified']);
    expect(g[1].rows.map(r => r.name)).toEqual(['Abe', 'Yan']);
    expect(ROSTER_TIER_ORDER.indexOf('OM')).toBeLessThan(ROSTER_TIER_ORDER.indexOf('DO'));
  });
});

describe('missing-from-LifeLenz fallback still lists people, tiered by Meridian role', () => {
  it('a profile-only GM and a staff_assignment-only GM both appear and group as General Manager', () => {
    const profiles = [{ id: 'u1', name: 'Pat Profile', email: 'pat@x.com', role: 'gm', accessible_locs: ['0003708'], person: null }];
    const staffAssignments = [{ person: 'geid-77', role: 'gm', target_type: 'store', target: '0005183', start: '2026-01-01' }];
    const roster = buildEligibleRoster({ profiles, staffAssignments, asOfDate: '2026-06-01' });
    expect(roster).toHaveLength(2);
    expect(roster.every(r => !r.jobTitleCode)).toBe(true);
    expect(roster.map(r => r.provenance).sort()).toEqual(['staff_assignment', 'staff_assignment']);
    expect(roster.map(rosterTierOf)).toEqual(['General Manager', 'General Manager']);
    expect(groupRosterByTier(roster)).toHaveLength(1);
  });
});

// ============================================================================
const STORE_ROSTER = [
  { key: 'gm', personId: 'pGM', personKey: 'geid-gm', name: 'Gina GM', role: 'gm', loc: '3708', jobTitleCode: '00641' },
  { key: 'sm', personId: 'pSM', personKey: 'geid-sm', name: 'Sam Swing', role: 'sm_am_dm', loc: '3708', jobTitleCode: '00647' },
  { key: 'dm', personId: null, personKey: 'geid-dm', name: 'Dee Dept', role: null, loc: '0003708', jobTitleCode: '10001' },
  { key: 'other', personId: 'pO', personKey: 'geid-o', name: 'Otto Other', role: 'gm', loc: '5183', jobTitleCode: '00641' },
  { key: 'as', personId: 'pAS', personKey: 'Alice AS', name: 'Alice AS', role: 'area_supervisor', loc: null },
  { key: 'om', personId: 'pOM', personKey: 'Oscar OM', name: 'Oscar OM', role: 'om', loc: null },
];
const ASSIGN = [
  { person: 'Alice AS', role: 'area_supervisor', target_type: 'store', target: '0005183', start: '2026-01-01' },
  { person: 'Oscar OM', role: 'om', target_type: 'person', target: 'Alice AS', start: '2026-01-01' },
];

describe('buildDirectReports -- same-store grouping for GMs, existing graph for AS/OM/DO', () => {
  const m = buildDirectReports(STORE_ROSTER, { staffAssignments: ASSIGN, asOfDate: '2026-06-01' });
  it('a GM\'s reports are the other non-GM people at the same loc (padded/unpadded match)', () => {
    expect(m.get('gm').map(r => r.key)).toEqual(['dm', 'sm']);
  });
  it('a GM with nobody else at the store gets an empty list, not a missing entry', () => {
    expect(m.get('other')).toEqual([]);
  });
  it('an AS\'s store target contributes that store\'s GM lead; an OM\'s person target is the AS', () => {
    expect(m.get('as').map(r => r.key)).toEqual(['other']);
    expect(m.get('om').map(r => r.key)).toEqual(['as']);
  });
  it('non-lead store-level people have no direct-reports entry', () => {
    expect(m.has('sm')).toBe(false);
    expect(m.has('dm')).toBe(false);
  });
});

describe('suggestApprovalRouting -- proposes, never overwrites', () => {
  const opts = { roster: STORE_ROSTER, staffAssignments: ASSIGN, asOfDate: '2026-06-01' };
  const sm = STORE_ROSTER.find(r => r.key === 'sm');

  it('suggests the store\'s GM for a shift manager with no explicit row', () => {
    const s = suggestApprovalRouting(sm, { ...opts, routingRows: [] });
    expect(s).toMatchObject({ personId: 'pSM', approverPersonId: 'pGM', basis: 'same_store_gm', currentSource: 'none' });
  });
  it('returns null when ANY explicit person-level routing row already exists for them', () => {
    const routingRows = [{ id: 'r1', personId: 'pSM', loc: null, stepOrder: 1, approverPersonId: 'pO' }];
    expect(suggestApprovalRouting(sm, { ...opts, routingRows })).toBeNull();
  });
  it('returns null when they already route to the suggested person (no diff)', () => {
    const routingRows = [{ id: 'r2', personId: null, loc: '3708', stepOrder: 1, approverPersonId: 'pGM' }];
    expect(suggestApprovalRouting(sm, { ...opts, routingRows })).toBeNull();
  });
  it('reports the current source when the suggestion differs from a store override', () => {
    const routingRows = [{ id: 'r3', personId: null, loc: '0003708', stepOrder: 1, approverPersonId: 'pO' }];
    expect(suggestApprovalRouting(sm, { ...opts, routingRows })).toMatchObject({ approverPersonId: 'pGM', currentSource: 'store_override', currentApproverPersonId: 'pO' });
  });
  it('a GM is routed up the reports-to graph (whoOversees) to their AS', () => {
    const other = STORE_ROSTER.find(r => r.key === 'other');
    // Store 5183's winning holder is the AS (only row on that target), so whoOversees -> [AS, OM].
    expect(suggestApprovalRouting(other, { ...opts, routingRows: [] })).toMatchObject({ approverPersonId: 'pAS', basis: 'reports_to_graph' });
  });
  it('an AS already routes to their overseer through resolveApprovalChain\'s own graph fallback -- no diff, no suggestion', () => {
    const as = STORE_ROSTER.find(r => r.key === 'as');
    expect(suggestApprovalRouting(as, { ...opts, routingRows: [] })).toBeNull();
  });
  it('no suggestion for someone without a login, or when the approver has no login', () => {
    expect(suggestApprovalRouting(STORE_ROSTER.find(r => r.key === 'dm'), { ...opts, routingRows: [] })).toBeNull();
    const noLoginGM = STORE_ROSTER.map(r => r.key === 'gm' ? { ...r, personId: null } : r);
    expect(suggestApprovalRouting(sm, { ...opts, roster: noLoginGM, routingRows: [] })).toBeNull();
  });
});

// ============================================================================
const baseProps = { balances: [], admins: [], onChanged: () => {}, onGoToSync: () => {}, statusChanges: null, accountStatus: [], dismissals: [], onOpenPerson: () => {} };

describe('AdminUsersTab -- group control, contact line, invite, direct reports', () => {
  const roster = STORE_ROSTER.map(r => r.key === 'sm' ? { ...r, email: 'sam@x.com', phone: '555-0101', provenance: 'both' }
    : r.key === 'dm' ? { ...r, email: 'dee@x.com', provenance: 'lifelenz' } : { ...r, provenance: 'both' });

  // 2026-12-19: the Users list is accounts plus staged invites. Dee (LifeLenz-only in `roster`) is listed
  // through her staged invite, which carries her job code so she still groups as a Department Manager.
  const pendingInvites = [{ email: 'dee@x.com', role: 'sm_am_dm', stagedName: 'Dee Dept', stagedLoc: '3708', stagedJobCode: '10001',
    stagedGrantYear: 2027, stagedVacationDays: 7, stagedPtoDays: 3, stagedHolidayDays: 0, consumedAt: null }];

  it('"Group by tier" renders tier headers in display order', async () => {
    const { container } = await mount(h(AdminUsersTab, { ...baseProps, roster, pendingInvites, staffAssignments: ASSIGN }));
    expect(container.querySelectorAll('[data-tier-group]').length).toBe(0);
    await click(buttonByText(container, 'Group by tier'));
    const headers = [...container.querySelectorAll('[data-tier-group]')].map(e => e.getAttribute('data-tier-group'));
    expect(headers).toEqual(['General Manager', 'Shift Manager', 'Department Manager', 'Supervisor', 'OM']);
  });

  it('shows email and phone on the row, and an honest placeholder when neither is on file', async () => {
    const { container } = await mount(h(AdminUsersTab, { ...baseProps, roster, staffAssignments: ASSIGN }));
    expect(container.querySelector('[data-roster-row="sm"] [data-contact]').textContent).toBe('sam@x.com · 555-0101');
    expect(container.querySelector('[data-roster-row="gm"] [data-contact]').textContent).toBe('No email or phone on file');
  });

  it('a LifeLenz-only person is not listed; their staged invite is, with no Invite button (invites go out from Bulk Import)', async () => {
    const { container } = await mount(h(AdminUsersTab, { ...baseProps, roster, pendingInvites, staffAssignments: ASSIGN }));
    expect(container.querySelector('[data-roster-row="dm"]')).toBeNull();
    const staged = container.querySelector('[data-roster-row="invite:dee@x.com"]');
    expect(staged.textContent).toContain('Dee Dept');
    expect(buttonByText(staged, 'Invite')).toBeFalsy();
    expect(buttonByText(container.querySelector('[data-roster-row="gm"]'), 'Invite')).toBeFalsy();
    expect(signInWithOtp).not.toHaveBeenCalled();
  });

  it('a GM card expands to list direct reports and offers a routing suggestion that does NOT save', async () => {
    const onSuggestRouting = vi.fn();
    const { container } = await mount(h(AdminUsersTab, { ...baseProps, roster, staffAssignments: ASSIGN, routing: [], onSuggestRouting }));
    // The 5183 GM (Otto) has no reports but is routed up the graph to the AS.
    await click(buttonByText(container.querySelector('[data-roster-row="gm"]'), 'Direct reports (2)'));
    const panel = container.querySelector('[data-direct-reports="gm"]');
    expect(panel.textContent).toContain('Sam Swing');
    expect(panel.textContent).toContain('Dee Dept');
    await click(buttonByText(container.querySelector('[data-roster-row="other"]'), 'Direct reports (0)'));
    const sug = container.querySelector('[data-routing-suggestion="other"]');
    expect(sug.textContent).toContain('Alice AS');
    await click(buttonByText(sug, 'Review in Routing'));
    expect(onSuggestRouting).toHaveBeenCalledWith(expect.objectContaining({ personId: 'pO', approverPersonId: 'pAS' }));
    expect(saveTimeOffApprovalRoutingRow).not.toHaveBeenCalled();
  });

  // Column-header sort (owner ask, 2026-12-07) -- a row with no value for the clicked column
  // always sorts LAST regardless of direction, so one click clusters every row that actually HAS
  // a balance together at the top, which is the whole point ("get them all together that way").
  it('clicking a column header sorts rows by that column, with no-value rows always last', async () => {
    const year = defaultEligibilityYear();
    const balances = [
      { personId: 'pSM', loc: '3708', bucket: 'vacation', year, grantedDays: 10, usedDays: 0 },
      { personId: 'pO', loc: '5183', bucket: 'vacation', year, grantedDays: 5, usedDays: 0 },
    ];
    const { container } = await mount(h(AdminUsersTab, { ...baseProps, balances, roster, pendingInvites, staffAssignments: ASSIGN }));
    const rowOrder = () => [...container.querySelectorAll('[data-roster-row]')].map(r => r.getAttribute('data-roster-row'));
    // Before any sort -- accounts in roster order, then staged invites (Dee's staged vacation is 7).
    expect(rowOrder()).toEqual(['gm', 'sm', 'other', 'as', 'om', 'invite:dee@x.com']);

    // First click on Vacation defaults to descending -- the populated rows (10, Dee's staged 7, then 5) come
    // first in that order, everyone else (no balance on file) follows, in their original order.
    await click(buttonByText(container, 'Vacation'));
    expect(rowOrder()).toEqual(['sm', 'invite:dee@x.com', 'other', 'gm', 'as', 'om']);

    // Second click on the SAME column reverses direction (ascending) -- the two populated rows
    // swap, but the no-value rows still sort last either way.
    await click(buttonByText(container, 'Vacation'));
    expect(rowOrder()).toEqual(['other', 'invite:dee@x.com', 'sm', 'gm', 'as', 'om']);
  });
});

describe('AdminRoutingTab -- suggestion pre-fills, only "Add step" writes', () => {
  it('Pre-fill fills the individual-override form without saving; Add step then saves exactly that', async () => {
    const { container } = await mount(h(AdminRoutingTab, { routing: [], roster: STORE_ROSTER, onChanged: () => {}, staffAssignments: ASSIGN }));
    const card = container.querySelector('[data-routing-suggestions]');
    expect(card.textContent).toContain('Sam Swing');
    const samLine = [...card.querySelectorAll('div')].find(d => d.textContent.startsWith('Sam Swing') && buttonByText(d, 'Pre-fill'));
    await click(buttonByText(samLine, 'Pre-fill'));
    expect(saveTimeOffApprovalRoutingRow).not.toHaveBeenCalled();
    expect(container.textContent).toContain('nothing is saved until you click');
    await click(buttonByText(container, 'Add step'));
    expect(saveTimeOffApprovalRoutingRow).toHaveBeenCalledWith(expect.objectContaining({ personId: 'pSM', approverPersonId: 'pGM', loc: null, stepOrder: 1 }));
  });

  it('a person with an existing explicit override is never listed as a suggestion', async () => {
    const routing = [{ id: 'r1', personId: 'pSM', loc: null, stepOrder: 1, approverPersonId: 'pO', escalateAfterHours: null }];
    const { container } = await mount(h(AdminRoutingTab, { routing, roster: STORE_ROSTER, onChanged: () => {}, staffAssignments: ASSIGN }));
    const card = container.querySelector('[data-routing-suggestions]');
    expect(card ? card.textContent : '').not.toContain('Sam Swing');
  });
});
