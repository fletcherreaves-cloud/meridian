// @ts-nocheck
// Time Off engine (owner request 2026-12-05, real build 2026-12-06) -- src/engine/time-off.js.
// Pure-logic tests only; Supabase I/O lives in src/lib/supabase.js and is untested here, same
// split as assignment-graph.js's own tests.
import { describe, it, expect } from 'vitest';
import {
  buildEligibleRoster, resolveApprovalChain, nextOverseerOf, availableDays, blackoutConflicts, daysRequested,
  planEscalations, stepActiveSince, isValidPartialDays,
} from '../engine/time-off.js';

describe('buildEligibleRoster', () => {
  it('a profile-only person (logged in, no staff_assignments row, no LifeLenz match) gets provenance "staff_assignment"', () => {
    const profiles = [{ id: 'u1', name: 'Alex R.', email: 'alex@x.com', role: 'gm', accessible_locs: ['0003708'], person: null }];
    const roster = buildEligibleRoster({ profiles });
    expect(roster).toHaveLength(1);
    expect(roster[0]).toMatchObject({ personId: 'u1', name: 'Alex R.', loc: '3708', provenance: 'staff_assignment' });
  });

  it('a LifeLenz-roster-only person (no profile, no staff_assignments) is listed with provenance "lifelenz"', () => {
    const lifelenzRoster = [{ loc: '0005183', personKey: 'geid-9', fullName: 'Casey T.', jobTitleCode: 'GM', status: 'active' }];
    const roster = buildEligibleRoster({ lifelenzRoster });
    expect(roster).toHaveLength(1);
    expect(roster[0]).toMatchObject({ personId: null, personKey: 'geid-9', name: 'Casey T.', loc: '5183', provenance: 'lifelenz' });
  });

  it('a person present in BOTH a profile (via person=geid) and the LifeLenz roster collapses to ONE row, provenance "both"', () => {
    const profiles = [{ id: 'u2', name: 'Dallas L.', email: 'dallas@x.com', role: 'sm_am_dm', accessible_locs: ['0003708'], person: 'geid-5' }];
    const lifelenzRoster = [{ loc: '0003708', personKey: 'geid-5', fullName: 'Dallas L.', jobTitleCode: 'SM', status: 'active' }];
    const roster = buildEligibleRoster({ profiles, lifelenzRoster });
    expect(roster).toHaveLength(1);
    expect(roster[0]).toMatchObject({ personId: 'u2', personKey: 'geid-5', provenance: 'both' });
  });

  it('a staff_assignments current holder with no profile yet is listed, loc taken from the store target', () => {
    const staffAssignments = [{ person: 'geid-7', role: 'gm', target_type: 'store', target: '0006972', start: '2026-01-01' }];
    const roster = buildEligibleRoster({ staffAssignments, asOfDate: '2026-06-01' });
    expect(roster).toHaveLength(1);
    expect(roster[0]).toMatchObject({ personKey: 'geid-7', loc: '6972', provenance: 'staff_assignment' });
  });

  it('a district/patch-tier holder (target_type person) is listed with loc=null, not crashed on', () => {
    const staffAssignments = [
      { person: 'geid-7', role: 'gm', target_type: 'store', target: '0006972', start: '2026-01-01' },
      { person: 'Ashley Podraza', role: 'om', target_type: 'person', target: 'geid-7', start: '2026-01-01' },
    ];
    const roster = buildEligibleRoster({ staffAssignments, asOfDate: '2026-06-01' });
    const om = roster.find(r => r.personKey === 'Ashley Podraza');
    expect(om).toMatchObject({ loc: null, provenance: 'staff_assignment' });
  });

  // Reversed 2026-12-19 (owner: admins still get Time Off grants, and their account should show in Users).
  it('admin is listed like any other employee (2026-12-19)', () => {
    const profiles = [{ id: 'u3', name: 'Sample Admin', email: 'f@x.com', role: 'admin', accessible_locs: null, person: null }];
    const roster = buildEligibleRoster({ profiles });
    expect(roster).toHaveLength(1);
    expect(roster[0]).toMatchObject({ role: 'admin', personId: 'u3' });
  });

  // 'owner' added 2026-12-12 (owner ask: "Let's keep me as admin/developer separate from me as
  // employee, even if it means i need 2 logins") -- 'owner' is now eligible, unlike 'admin', which
  // stays excluded (see ELIGIBLE_ROLES' own comment, src/engine/time-off.js). This is the exact
  // scenario this change was built for: a second, separate 'owner'-role login for a real business
  // owner/operator who wants their own vacation tracked, distinct from an 'admin' identity.
  it('owner (widened 2026-12-12) IS eligible -- distinct from admin, which stays excluded', () => {
    const profiles = [{ id: 'u3b', name: 'Fletcher (employee login)', email: 'f2@x.com', role: 'owner', accessible_locs: null, person: null }];
    const roster = buildEligibleRoster({ profiles });
    expect(roster).toHaveLength(1);
    expect(roster[0]).toMatchObject({ role: 'owner', loc: null });
  });

  it('office_staff (added 2026-12-06) IS eligible -- an ordinary employee, not a bypass-everything role', () => {
    const profiles = [{ id: 'u9', name: 'Pat Office', email: 'pat@x.com', role: 'office_staff', accessible_locs: null, person: null }];
    const roster = buildEligibleRoster({ profiles });
    expect(roster).toHaveLength(1);
    expect(roster[0]).toMatchObject({ personId: 'u9', role: 'office_staff' });
  });

  it('email/phone enrich from lifelenz_employee_contact by person_key, independent of the roster-RLS gate', () => {
    const profiles = [{ id: 'u4', name: 'Jennifer S.', email: null, role: 'sm_am_dm', accessible_locs: ['0005985'], person: 'geid-11' }];
    const lifelenzContact = [{ loc: '0005985', personKey: 'geid-11', email: 'jennifer@x.com', cellPhone: '555-0100' }];
    const roster = buildEligibleRoster({ profiles, lifelenzContact });
    expect(roster[0]).toMatchObject({ email: 'jennifer@x.com', phone: '555-0100' });
  });

  it('a cycle in the reports-to graph is skipped, not thrown, so the roster still builds', () => {
    const staffAssignments = [
      { person: 'A', role: 'om', target_type: 'person', target: 'B', start: '2026-01-01' },
      { person: 'B', role: 'om', target_type: 'person', target: 'A', start: '2026-01-01' },
    ];
    expect(() => buildEligibleRoster({ staffAssignments, asOfDate: '2026-06-01' })).not.toThrow();
  });

  // Crew-leak fix (owner report 2026-12-06): the LifeLenz-only branch (section 3) had no job-code
  // filter at all, so every unmatched active LifeLenz row -- the roster is mostly crew -- landed
  // in Users & Balances. Mirrors the NON_MANAGER_JOB_CODES exclusion detectSyncExceptions already
  // applied to its own list, now applied to the base roster those admin tables actually read.
  it('a LifeLenz-only row with a known NON_MANAGER_JOB_CODES code (crew) is excluded entirely', () => {
    const lifelenzRoster = [
      { loc: '0003708', personKey: 'geid-crew-1', fullName: 'Casey Crew', jobTitleCode: '00650', status: 'active' },
      { loc: '0003708', personKey: 'geid-crew-2', fullName: 'Jordan Crew', jobTitleCode: '00648', status: 'active' },
      { loc: '0003708', personKey: 'geid-crew-3', fullName: 'Morgan Crew', jobTitleCode: '00670', status: 'active' },
    ];
    expect(buildEligibleRoster({ lifelenzRoster })).toHaveLength(0);
  });

  it('a LifeLenz-only row with an unknown/unmapped job code is still listed -- "possibly eligible," never silently dropped', () => {
    const lifelenzRoster = [{ loc: '0003708', personKey: 'geid-99', fullName: 'Taylor Unknown', jobTitleCode: 'ZZ999', status: 'active' }];
    const roster = buildEligibleRoster({ lifelenzRoster });
    expect(roster).toHaveLength(1);
    expect(roster[0]).toMatchObject({ personKey: 'geid-99', provenance: 'lifelenz' });
  });

  // Terminated-leak fix (owner ask, 2026-12-12): a LifeLenz-only row with no profile and no
  // staff_assignments entry has no other reason to be in the base Time Off roster once LifeLenz
  // itself says they're gone.
  it('a LifeLenz-only row with status Terminated is excluded entirely', () => {
    const lifelenzRoster = [{ loc: '0003708', personKey: 'geid-term-1', fullName: 'Former Manager', jobTitleCode: '00641', status: 'Terminated' }];
    expect(buildEligibleRoster({ lifelenzRoster })).toHaveLength(0);
  });

  it('a LifeLenz-only row on a leave of absence (still employed) is NOT excluded', () => {
    const lifelenzRoster = [{ loc: '0003708', personKey: 'geid-loa-1', fullName: 'On Leave', jobTitleCode: '00641', status: 'LOA' }];
    const roster = buildEligibleRoster({ lifelenzRoster });
    expect(roster).toHaveLength(1);
    expect(roster[0]).toMatchObject({ personKey: 'geid-loa-1', provenance: 'lifelenz' });
  });

  it('a LifeLenz-only row with an unrecognized status string is NOT excluded -- never silently assumed inactive', () => {
    const lifelenzRoster = [{ loc: '0003708', personKey: 'geid-weird-1', fullName: 'Weird Status', jobTitleCode: '00641', status: 'Pending Review' }];
    const roster = buildEligibleRoster({ lifelenzRoster });
    expect(roster).toHaveLength(1);
  });

  it('a terminated LifeLenz status does NOT suppress a person already matched via profile/staff_assignment -- the app\'s own assignment graph wins when it disagrees with a stale/wrong LifeLenz record', () => {
    const profiles = [{ id: 'u6', name: 'Still Employed', email: 'still@x.com', role: 'gm', accessible_locs: ['0003708'], person: 'geid-66' }];
    const lifelenzRoster = [{ loc: '0003708', personKey: 'geid-66', fullName: 'Still Employed', jobTitleCode: '00641', status: 'Terminated' }];
    const roster = buildEligibleRoster({ profiles, lifelenzRoster });
    expect(roster).toHaveLength(1);
    expect(roster[0]).toMatchObject({ personId: 'u6', provenance: 'both', lifelenzStatus: 'Terminated' });
  });

  it('a crew job code does NOT suppress a person already matched via profile/staff_assignment (the filter only gates section 3)', () => {
    const profiles = [{ id: 'u5', name: 'Riley M.', email: 'riley@x.com', role: 'gm', accessible_locs: ['0003708'], person: 'geid-55' }];
    // Same person_key appears in the LifeLenz roster with a crew job code -- shouldn't happen in
    // practice (a GM profile implies a manager-tier job), but the filter must never remove a row
    // that already matched above, since section 3 only runs for KEYS NOT ALREADY IN byKey.
    const lifelenzRoster = [{ loc: '0003708', personKey: 'geid-55', fullName: 'Riley M.', jobTitleCode: '00650', status: 'active' }];
    const roster = buildEligibleRoster({ profiles, lifelenzRoster });
    expect(roster).toHaveLength(1);
    expect(roster[0]).toMatchObject({ personId: 'u5', provenance: 'both' });
  });
});

describe('resolveApprovalChain', () => {
  const routingRows = [
    { loc: null, personId: null, stepOrder: 1, approverPersonId: 'org-default-1', escalateAfterHours: 24 },
    { loc: '3708', personId: null, stepOrder: 1, approverPersonId: 'store-approver-1', escalateAfterHours: 24 },
    { loc: '3708', personId: null, stepOrder: 2, approverPersonId: 'store-backup-1', escalateAfterHours: null },
    { loc: null, personId: 'u1', stepOrder: 1, approverPersonId: 'personal-override-1', escalateAfterHours: 12 },
  ];

  it('a person-level override wins over a loc override and the org default', () => {
    const chain = resolveApprovalChain({ personId: 'u1', loc: '3708', routingRows });
    expect(chain).toEqual([{ stepOrder: 1, approverPersonId: 'personal-override-1', approverPersonKey: null, escalateAfterHours: 12 }]);
  });

  it('a loc override wins over the org default when no person override exists', () => {
    const chain = resolveApprovalChain({ personId: 'u2', loc: '3708', routingRows });
    expect(chain.map(s => s.approverPersonId)).toEqual(['store-approver-1', 'store-backup-1']);
  });

  it('falls back to the org-wide default when neither a person nor a loc override exists', () => {
    const chain = resolveApprovalChain({ personId: 'u2', loc: '9999', routingRows });
    expect(chain.map(s => s.approverPersonId)).toEqual(['org-default-1']);
  });

  it('returns [] rather than throwing when no routing exists at all', () => {
    expect(resolveApprovalChain({ personId: 'u9', loc: '9999', routingRows: [] })).toEqual([]);
  });

  it('steps within the chosen chain are sorted by stepOrder', () => {
    const unsorted = [
      { loc: '5183', personId: null, stepOrder: 2, approverPersonId: 'second', escalateAfterHours: null },
      { loc: '5183', personId: null, stepOrder: 1, approverPersonId: 'first', escalateAfterHours: 24 },
    ];
    const chain = resolveApprovalChain({ personId: 'u2', loc: '5183', routingRows: unsorted });
    expect(chain.map(s => s.approverPersonId)).toEqual(['first', 'second']);
  });

  it('a district/patch-tier requester (no single store) with no person override falls back to the reports-to graph, not the org default', () => {
    const staffAssignments = [{ person: 'Hugh Bonner', role: 'vp', target_type: 'person', target: 'Ashley Podraza', start: '2026-01-01' }];
    const chain = resolveApprovalChain({
      personId: 'u-ashley', loc: null, routingRows, personKey: 'Ashley Podraza', staffAssignments, asOfDate: '2026-06-01',
    });
    expect(chain).toEqual([{ stepOrder: 1, approverPersonId: null, approverPersonKey: 'Hugh Bonner', escalateAfterHours: null }]);
  });

  it('a district/patch-tier requester still prefers an explicit person override over the graph', () => {
    const chain = resolveApprovalChain({
      personId: 'u1', loc: null, routingRows, personKey: 'u1-key', staffAssignments: [], asOfDate: '2026-06-01',
    });
    expect(chain).toEqual([{ stepOrder: 1, approverPersonId: 'personal-override-1', approverPersonKey: null, escalateAfterHours: 12 }]);
  });

  it('a district/patch-tier requester with no graph overseer and no org default returns [] rather than throwing', () => {
    const chain = resolveApprovalChain({ personId: 'u-nobody', loc: null, routingRows: [], personKey: 'Ashley Podraza', staffAssignments: [] });
    expect(chain).toEqual([]);
  });

  it('a district/patch-tier requester with no graph overseer DOES fall through to the org default when one exists', () => {
    const chain = resolveApprovalChain({ personId: 'u-nobody', loc: null, routingRows, personKey: 'Ashley Podraza', staffAssignments: [] });
    expect(chain.map(s => s.approverPersonId)).toEqual(['org-default-1']);
  });

  it('a store-level requester (loc set) never consults the graph even if personKey is given', () => {
    // No person/loc override for u2 at store 9999 in `routingRows`, and no org default removed --
    // this must land on the org default, not attempt a graph resolution it has no business doing.
    const staffAssignments = [{ person: 'Hugh Bonner', role: 'vp', target_type: 'person', target: 'u2-key', start: '2026-01-01' }];
    const chain = resolveApprovalChain({ personId: 'u2', loc: '9999', routingRows, personKey: 'u2-key', staffAssignments });
    expect(chain.map(s => s.approverPersonId)).toEqual(['org-default-1']);
  });
});

describe('nextOverseerOf', () => {
  it('returns the current holder of a district/patch person target, as-of the given date', () => {
    const staffAssignments = [{ person: 'Hugh Bonner', role: 'vp', target_type: 'person', target: 'Ashley Podraza', start: '2026-01-01' }];
    expect(nextOverseerOf({ personKey: 'Ashley Podraza', asOfDate: '2026-06-01', staffAssignments })).toBe('Hugh Bonner');
  });

  it('returns null when nobody oversees that person (e.g. omGroups seeded empty -- a real, pre-existing gap)', () => {
    expect(nextOverseerOf({ personKey: 'Ashley Podraza', asOfDate: '2026-06-01', staffAssignments: [] })).toBeNull();
  });

  it('returns null for a falsy personKey without throwing', () => {
    expect(nextOverseerOf({ personKey: null, asOfDate: '2026-06-01', staffAssignments: [] })).toBeNull();
  });
});

describe('availableDays', () => {
  it('sums granted + carried-in + adjusted, minus used', () => {
    expect(availableDays({ grantedDays: 10, carriedInDays: 2, adjustedDays: 1, usedDays: 4 })).toBe(9);
  });
  it('returns null for a missing balance row rather than NaN', () => {
    expect(availableDays(null)).toBeNull();
  });
  it('defaults missing fields to 0', () => {
    expect(availableDays({})).toBe(0);
  });
});

describe('blackoutConflicts', () => {
  const blackoutRows = [
    { loc: null, startDate: '2026-12-22', endDate: '2026-12-25', reason: 'Christmas blackout' },
    { loc: '3708', startDate: '2026-07-01', endDate: '2026-07-07', reason: 'Store-specific' },
  ];
  it('an org-wide blackout (loc=null) applies regardless of the requester\'s store', () => {
    const hits = blackoutConflicts({ startDate: '2026-12-23', endDate: '2026-12-24', loc: '9999', blackoutRows });
    expect(hits).toHaveLength(1);
  });
  it('a store-specific blackout does NOT apply to a different store', () => {
    const hits = blackoutConflicts({ startDate: '2026-07-02', endDate: '2026-07-03', loc: '9999', blackoutRows });
    expect(hits).toHaveLength(0);
  });
  it('a store-specific blackout DOES apply to its own store', () => {
    const hits = blackoutConflicts({ startDate: '2026-07-02', endDate: '2026-07-03', loc: '3708', blackoutRows });
    expect(hits).toHaveLength(1);
  });
  it('no overlap when the requested range falls entirely outside every window', () => {
    expect(blackoutConflicts({ startDate: '2026-03-01', endDate: '2026-03-02', loc: '3708', blackoutRows })).toHaveLength(0);
  });
  it('returns [] for missing dates rather than throwing', () => {
    expect(blackoutConflicts({ startDate: null, endDate: null, loc: '3708', blackoutRows })).toEqual([]);
  });
});

describe('daysRequested', () => {
  it('a single day counts as 1', () => {
    expect(daysRequested('2026-12-22', '2026-12-22')).toBe(1);
  });
  it('inclusive range counts both endpoints', () => {
    expect(daysRequested('2026-12-22', '2026-12-26')).toBe(5);
  });
  it('an end date before the start date returns 0, not negative', () => {
    expect(daysRequested('2026-12-26', '2026-12-22')).toBe(0);
  });
  it('missing dates return 0', () => {
    expect(daysRequested(null, '2026-12-22')).toBe(0);
    expect(daysRequested('2026-12-22', null)).toBe(0);
  });
});

// isValidPartialDays -- the admin-only "Log Partial Day" entry's one validation gate (owner ask,
// 2026-12-08: "I am good with .25 increments"). self-service daysRequested() above is untouched.
describe('isValidPartialDays', () => {
  it('accepts whole numbers and clean quarter-day increments', () => {
    for (const v of [0.25, 0.5, 0.75, 1, 1.25, 2, 4.75]) expect(isValidPartialDays(v)).toBe(true);
  });
  it('rejects anything not on a quarter-day boundary', () => {
    for (const v of [0.1, 0.3, 0.33, 1.1, 1.333]) expect(isValidPartialDays(v)).toBe(false);
  });
  it('rejects zero and negative values', () => {
    expect(isValidPartialDays(0)).toBe(false);
    expect(isValidPartialDays(-0.5)).toBe(false);
  });
  it('rejects non-numeric input, never throws', () => {
    expect(isValidPartialDays(null)).toBe(false);
    expect(isValidPartialDays(undefined)).toBe(false);
    expect(isValidPartialDays('abc')).toBe(false);
    expect(isValidPartialDays(NaN)).toBe(false);
  });
  it('tolerates ordinary floating-point rounding noise (0.1+0.2-style error)', () => {
    expect(isValidPartialDays(0.1 + 0.4)).toBe(true); // 0.5 with float noise
  });
});

// Escalation timers -- planEscalations() is the decision half of scripts/time-off-escalate.mjs.
// `applyPlan` below mirrors exactly the writes that script makes for each action kind (step ->
// 'escalated' + escalated_at, request.current_step -> toStep), so a re-plan after applying tests
// the real idempotency contract: a second run on the resulting state must do nothing.
describe('planEscalations / stepActiveSince', () => {
  const T0 = '2026-12-01T12:00:00.000Z';
  const hoursAfter = (iso, h) => new Date(Date.parse(iso) + h * 3600000).toISOString();
  const req = (over = {}) => ({ id: 'r1', status: 'pending', currentStep: 1, createdAt: T0, ...over });
  const step = (stepOrder, over = {}) => ({
    id: 's' + stepOrder, requestId: 'r1', stepOrder, escalateAfterHours: 24,
    decision: 'pending', decidedAt: null, escalatedAt: null, ...over,
  });
  function applyPlan(state, plan, nowIso) {
    const requests = state.requests.map(r => ({ ...r }));
    const steps = state.steps.map(s => ({ ...s }));
    for (const a of plan) {
      if (a.kind === 'exhausted') continue;
      if (a.kind === 'escalate') {
        const s = steps.find(x => x.id === a.stepId && x.decision === 'pending');
        if (!s) continue;
        s.decision = 'escalated'; s.escalatedAt = nowIso;
      }
      const r = requests.find(x => x.id === a.requestId && x.currentStep === a.fromStep);
      if (r) r.currentStep = a.toStep;
    }
    return { requests, steps };
  }

  it('does nothing before the active step\'s window elapses', () => {
    const plan = planEscalations({ requests: [req()], steps: [step(1), step(2)], now: hoursAfter(T0, 23.9) });
    expect(plan).toEqual([]);
  });

  it('escalates the active step once its window elapses, advancing current_step 1 -> 2', () => {
    const plan = planEscalations({ requests: [req()], steps: [step(1), step(2)], now: hoursAfter(T0, 24) });
    expect(plan).toHaveLength(1);
    expect(plan[0]).toMatchObject({ kind: 'escalate', requestId: 'r1', stepId: 's1', fromStep: 1, toStep: 2, activeSince: T0, dueAt: hoursAfter(T0, 24) });
  });

  it('only the ACTIVE step\'s clock runs -- a later pending step with a shorter window is never escalated in parallel', () => {
    const steps = [step(1, { escalateAfterHours: 48 }), step(2, { escalateAfterHours: 1 }), step(3)];
    expect(planEscalations({ requests: [req()], steps, now: hoursAfter(T0, 10) })).toEqual([]);
  });

  it('running twice is idempotent: the applied state re-plans to nothing (no double escalate, no double log)', () => {
    const now = hoursAfter(T0, 30);
    const state = { requests: [req()], steps: [step(1), step(2)] };
    const first = planEscalations({ ...state, now });
    expect(first).toHaveLength(1);
    const after = applyPlan(state, first, now);
    expect(after.steps.find(s => s.id === 's1')).toMatchObject({ decision: 'escalated', escalatedAt: now });
    expect(after.requests[0].currentStep).toBe(2);
    expect(planEscalations({ ...after, now })).toEqual([]);
  });

  it('the next step\'s clock starts at the escalation that activated it, not at request creation (no cascade)', () => {
    // Step 1 escalated 30h after submit; step 2 (24h window) must not fire until 24h after THAT.
    const escalatedAt = hoursAfter(T0, 30);
    const steps = [step(1, { decision: 'escalated', escalatedAt }), step(2), step(3)];
    const r = req({ currentStep: 2 });
    expect(stepActiveSince(r, steps, 2)).toBe(Date.parse(escalatedAt));
    expect(planEscalations({ requests: [r], steps, now: hoursAfter(T0, 53) })).toEqual([]);
    expect(planEscalations({ requests: [r], steps, now: hoursAfter(T0, 54) })).toMatchObject([{ kind: 'escalate', stepId: 's2', fromStep: 2, toStep: 3 }]);
  });

  it('a long outage still escalates only ONE step per run, then the next run waits a fresh window', () => {
    const steps = [step(1), step(2), step(3)];
    const now = hoursAfter(T0, 24 * 10); // ten days late
    const plan = planEscalations({ requests: [req()], steps, now });
    expect(plan).toHaveLength(1);
    const after = applyPlan({ requests: [req()], steps }, plan, now);
    expect(planEscalations({ ...after, now })).toEqual([]);
  });

  it('advances to the next EXISTING step_order, tolerating gaps in the snapshotted chain (1 -> 3)', () => {
    const plan = planEscalations({ requests: [req()], steps: [step(1), step(3)], now: hoursAfter(T0, 25) });
    expect(plan[0]).toMatchObject({ kind: 'escalate', fromStep: 1, toStep: 3 });
  });

  it('the last step with an elapsed window is reported "exhausted", never marked escalated (nothing to move on to)', () => {
    const plan = planEscalations({ requests: [req()], steps: [step(1)], now: hoursAfter(T0, 48) });
    expect(plan).toEqual([expect.objectContaining({ kind: 'exhausted', stepId: 's1', toStep: null })]);
    const after = applyPlan({ requests: [req()], steps: [step(1)] }, plan, hoursAfter(T0, 48));
    expect(after.steps[0].decision).toBe('pending');
    expect(after.requests[0].currentStep).toBe(1);
  });

  it('a step with escalate_after_hours null (or 0) never escalates', () => {
    const now = hoursAfter(T0, 24 * 365);
    expect(planEscalations({ requests: [req()], steps: [step(1, { escalateAfterHours: null }), step(2)], now })).toEqual([]);
    expect(planEscalations({ requests: [req()], steps: [step(1, { escalateAfterHours: 0 }), step(2)], now })).toEqual([]);
  });

  it('numeric-as-string escalate_after_hours (PostgREST numeric) is honored', () => {
    const plan = planEscalations({ requests: [req()], steps: [step(1, { escalateAfterHours: '2.5' }), step(2)], now: hoursAfter(T0, 2.5) });
    expect(plan).toHaveLength(1);
  });

  it('non-pending requests (approved/denied/cancelled) are never touched', () => {
    const now = hoursAfter(T0, 100);
    for (const status of ['approved', 'denied', 'cancelled']) {
      expect(planEscalations({ requests: [req({ status })], steps: [step(1), step(2)], now })).toEqual([]);
    }
  });

  it('an active step a human already approved/denied is left alone', () => {
    const now = hoursAfter(T0, 100);
    expect(planEscalations({ requests: [req()], steps: [step(1, { decision: 'approved', decidedAt: T0 }), step(2)], now })).toEqual([]);
    expect(planEscalations({ requests: [req()], steps: [step(1, { decision: 'denied', decidedAt: T0 }), step(2)], now })).toEqual([]);
  });

  it('repair: an active step already "escalated" with current_step not yet advanced plans an advance-only action', () => {
    const steps = [step(1, { decision: 'escalated', escalatedAt: hoursAfter(T0, 24) }), step(2)];
    const plan = planEscalations({ requests: [req()], steps, now: hoursAfter(T0, 25) });
    expect(plan).toEqual([expect.objectContaining({ kind: 'advance', stepId: 's1', fromStep: 1, toStep: 2 })]);
    const after = applyPlan({ requests: [req()], steps }, plan, hoursAfter(T0, 25));
    expect(after.steps[0].escalatedAt).toBe(hoursAfter(T0, 24)); // not re-stamped
    expect(after.requests[0].currentStep).toBe(2);
  });

  it('a request with no snapshotted steps (no routing configured at submit) is skipped, not crashed on', () => {
    expect(planEscalations({ requests: [req()], steps: [], now: hoursAfter(T0, 100) })).toEqual([]);
  });

  it('a step advanced by a human approve starts the next clock at that decided_at', () => {
    const decidedAt = hoursAfter(T0, 5);
    const steps = [step(1, { decision: 'approved', decidedAt }), step(2, { escalateAfterHours: 4 }), step(3)];
    expect(stepActiveSince(req({ currentStep: 2 }), steps, 2)).toBe(Date.parse(decidedAt));
    expect(planEscalations({ requests: [req({ currentStep: 2 })], steps, now: hoursAfter(T0, 9) })).toMatchObject([{ kind: 'escalate', stepId: 's2' }]);
  });

  it('several requests are planned independently', () => {
    const now = hoursAfter(T0, 30);
    const requests = [req({ id: 'a' }), req({ id: 'b', createdAt: hoursAfter(T0, 20) })];
    const steps = [
      step(1, { id: 'a1', requestId: 'a' }), step(2, { id: 'a2', requestId: 'a' }),
      step(1, { id: 'b1', requestId: 'b' }), step(2, { id: 'b2', requestId: 'b' }),
    ];
    const plan = planEscalations({ requests, steps, now });
    expect(plan.map(p => p.stepId)).toEqual(['a1']);
  });
});
