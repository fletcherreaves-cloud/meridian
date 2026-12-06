// @ts-nocheck
// Time Off engine (owner request 2026-12-05, real build 2026-12-06) -- src/engine/time-off.js.
// Pure-logic tests only; Supabase I/O lives in src/lib/supabase.js and is untested here, same
// split as assignment-graph.js's own tests.
import { describe, it, expect } from 'vitest';
import {
  buildEligibleRoster, resolveApprovalChain, nextOverseerOf, availableDays, blackoutConflicts, daysRequested,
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
      { person: 'Ashley Podroza', role: 'om', target_type: 'person', target: 'geid-7', start: '2026-01-01' },
    ];
    const roster = buildEligibleRoster({ staffAssignments, asOfDate: '2026-06-01' });
    const om = roster.find(r => r.personKey === 'Ashley Podroza');
    expect(om).toMatchObject({ loc: null, provenance: 'staff_assignment' });
  });

  it('ineligible roles (admin/owner) in profiles are excluded -- they bypass Time Off entirely', () => {
    const profiles = [{ id: 'u3', name: 'Fletcher', email: 'f@x.com', role: 'owner', accessible_locs: null, person: null }];
    expect(buildEligibleRoster({ profiles })).toHaveLength(0);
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
    const staffAssignments = [{ person: 'Hugh Bonner', role: 'vp', target_type: 'person', target: 'Ashley Podroza', start: '2026-01-01' }];
    const chain = resolveApprovalChain({
      personId: 'u-ashley', loc: null, routingRows, personKey: 'Ashley Podroza', staffAssignments, asOfDate: '2026-06-01',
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
    const chain = resolveApprovalChain({ personId: 'u-nobody', loc: null, routingRows: [], personKey: 'Ashley Podroza', staffAssignments: [] });
    expect(chain).toEqual([]);
  });

  it('a district/patch-tier requester with no graph overseer DOES fall through to the org default when one exists', () => {
    const chain = resolveApprovalChain({ personId: 'u-nobody', loc: null, routingRows, personKey: 'Ashley Podroza', staffAssignments: [] });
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
    const staffAssignments = [{ person: 'Hugh Bonner', role: 'vp', target_type: 'person', target: 'Ashley Podroza', start: '2026-01-01' }];
    expect(nextOverseerOf({ personKey: 'Ashley Podroza', asOfDate: '2026-06-01', staffAssignments })).toBe('Hugh Bonner');
  });

  it('returns null when nobody oversees that person (e.g. omGroups seeded empty -- a real, pre-existing gap)', () => {
    expect(nextOverseerOf({ personKey: 'Ashley Podroza', asOfDate: '2026-06-01', staffAssignments: [] })).toBeNull();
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
