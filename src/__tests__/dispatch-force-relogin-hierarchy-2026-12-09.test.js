// @ts-nocheck
// Force-relogin hierarchy widening (owner ask, live, 2026-12-08/09) -- "add a button on users
// for approvers to be able to reset user logins... whether they are primary approver or not. If
// the team is under their hierarchy, then they should be able to reset."
//
// Client side only: engine/time-off.js's callerOverseesForTarget() (pure, exported) is what
// AdminUsersTab's "Force fresh login" button gates on (alongside the pre-existing mySuperAdmin
// escape hatch) via its local iOverseeRow(row) wrapper. The real security boundary is server-
// side -- admin_force_relogin()/person_oversees_target() in
// supabase/schema-force-relogin-hierarchy-2026-12-09.sql, which mirrors this SAME staff_
// assignments walk in SQL (person_oversees_loc()-style loop, generalized to start from either a
// 'store' or a 'person' target) -- that migration has NOT been run against the live Supabase
// project by this (unattended) dispatch; it ships in this PR for the owner, or a later live
// session, to run. This file cannot exercise that SQL directly (no live DB in the test suite),
// so it tests only the JS mirror; see that .sql file's own header for the full parity argument.
import { describe, it, expect } from 'vitest';
import { callerOverseesForTarget, rosterUnderHierarchy } from '../engine/time-off.js';
import { whoOversees, whoOverseesPerson } from '../engine/assignment-graph.js';

// Same "mixed levels" fixture assignment-graph.test.js already proves resolveScope()/
// whoOversees() against, reused here rather than invented fresh.
function mixedLevelGraph() {
  return [
    { person: 'AS1', role: 'area_supervisor', target_type: 'store', target: '101', start: '' },
    { person: 'AS1', role: 'area_supervisor', target_type: 'store', target: '102', start: '' },
    { person: 'AS1', role: 'area_supervisor', target_type: 'store', target: '103', start: '' },
    { person: 'AS2', role: 'area_supervisor', target_type: 'store', target: '104', start: '' },
    { person: 'AS2', role: 'area_supervisor', target_type: 'store', target: '105', start: '' },
    { person: 'OM1', role: 'om', target_type: 'person', target: 'AS1', start: '' },
    { person: 'OM1', role: 'om', target_type: 'person', target: 'AS2', start: '' },
    { person: 'AS3', role: 'area_supervisor', target_type: 'store', target: '106', start: '' },
    { person: 'AS3', role: 'area_supervisor', target_type: 'store', target: '107', start: '' },
    { person: 'DO1', role: 'do', target_type: 'person', target: 'OM1', start: '' },
    { person: 'DO1', role: 'do', target_type: 'person', target: 'AS3', start: '' },
  ];
}

describe('callerOverseesForTarget — store-scoped target (GM/SM/AM/DM/manager/office_staff)', () => {
  const rows = mixedLevelGraph();
  // A store-level employee at 104, which resolves to AS2 -> OM1 -> DO1 (per
  // assignment-graph.test.js's own whoOversees('104') assertion).
  const targetRow = { name: 'Casey (GM, store 104)', loc: '104', personKey: null };

  it('the direct AS oversees their own store employee', () => {
    expect(callerOverseesForTarget({ callerPerson: 'AS2', targetRow, staffAssignments: rows })).toBe(true);
  });

  it('an OM/DO further up the SAME chain also oversees them', () => {
    expect(callerOverseesForTarget({ callerPerson: 'OM1', targetRow, staffAssignments: rows })).toBe(true);
    expect(callerOverseesForTarget({ callerPerson: 'DO1', targetRow, staffAssignments: rows })).toBe(true);
  });

  it('whether the overseer is a "primary" approver anywhere is irrelevant -- there is no routing/step_order concept in this check at all', () => {
    // AS2/OM1/DO1 above are plain staff_assignments holders, with no approval-routing row of any
    // kind in this fixture (no AdminRoutingTab step_order 1/2 rows exist here at all) -- the
    // check still grants access purely off the reports-to graph, confirming the two concepts are
    // genuinely independent, not "primary approver, read from a different table."
    expect(callerOverseesForTarget({ callerPerson: 'AS2', targetRow, staffAssignments: rows })).toBe(true);
  });

  it('an AS covering a DIFFERENT patch (no oversight relationship) is denied', () => {
    expect(callerOverseesForTarget({ callerPerson: 'AS3', targetRow, staffAssignments: rows })).toBe(false);
    expect(callerOverseesForTarget({ callerPerson: 'AS1', targetRow, staffAssignments: rows })).toBe(false);
  });

  it('no caller identity (me.person unset -- e.g. a profile never migrated onto the graph) is denied, not an error', () => {
    expect(callerOverseesForTarget({ callerPerson: null, targetRow, staffAssignments: rows })).toBe(false);
    expect(callerOverseesForTarget({ callerPerson: '', targetRow, staffAssignments: rows })).toBe(false);
    expect(callerOverseesForTarget({ callerPerson: undefined, targetRow, staffAssignments: rows })).toBe(false);
  });

  it('no target row at all is denied, not an error', () => {
    expect(callerOverseesForTarget({ callerPerson: 'AS2', targetRow: null, staffAssignments: rows })).toBe(false);
  });
});

describe('callerOverseesForTarget — district/patch-scoped target (AS/OM/DO/VP, no single store)', () => {
  const rows = mixedLevelGraph();
  // AS2 themselves: a district-tier person whose own `loc` is null (their scope is a set of
  // stores, not one) -- exactly the case whoOversees(loc)/personOversees() can't reach at all,
  // which is the entire reason whoOverseesPerson()/personOverseesPerson() exist.
  const targetRow = { name: 'AS2', loc: null, personKey: 'AS2' };

  it('the OM directly above this AS oversees them', () => {
    expect(callerOverseesForTarget({ callerPerson: 'OM1', targetRow, staffAssignments: rows })).toBe(true);
  });

  it('the DO above THAT OM also oversees them (two rungs up)', () => {
    expect(callerOverseesForTarget({ callerPerson: 'DO1', targetRow, staffAssignments: rows })).toBe(true);
  });

  it('a peer AS on a different branch does not oversee this AS', () => {
    expect(callerOverseesForTarget({ callerPerson: 'AS3', targetRow, staffAssignments: rows })).toBe(false);
    expect(callerOverseesForTarget({ callerPerson: 'AS1', targetRow, staffAssignments: rows })).toBe(false);
  });

  it('this AS does not "oversee" their own force-relogin target row (no self-grant via the person path)', () => {
    expect(callerOverseesForTarget({ callerPerson: 'AS2', targetRow, staffAssignments: rows })).toBe(false);
  });

  it('a target at the very top of the graph (nobody assigned over them) is reachable by nobody via this check', () => {
    const topRow = { name: 'DO1', loc: null, personKey: 'DO1' };
    expect(callerOverseesForTarget({ callerPerson: 'OM1', targetRow: topRow, staffAssignments: rows })).toBe(false);
  });
});

describe('callerOverseesForTarget — cycle-safety fails closed, never throws (matches personOversees()/personOverseesPerson())', () => {
  const cyclic = [
    { person: 'A', role: 'om', target_type: 'person', target: 'B', start: '' },
    { person: 'B', role: 'om', target_type: 'person', target: 'A', start: '' },
    { person: 'A', role: 'om', target_type: 'store', target: '203', start: '' },
  ];

  it('a store-scoped target on a cyclic graph denies rather than throwing', () => {
    expect(() => whoOversees('203', '2026-12-09', cyclic)).toThrow();
    const targetRow = { loc: '203', personKey: null };
    expect(() => callerOverseesForTarget({ callerPerson: 'C', targetRow, staffAssignments: cyclic })).not.toThrow();
    expect(callerOverseesForTarget({ callerPerson: 'C', targetRow, staffAssignments: cyclic })).toBe(false);
  });

  it('a person-scoped target on a cyclic graph denies rather than throwing', () => {
    expect(() => whoOverseesPerson('B', '2026-12-09', cyclic)).toThrow();
    const targetRow = { loc: null, personKey: 'B' };
    expect(() => callerOverseesForTarget({ callerPerson: 'C', targetRow, staffAssignments: cyclic })).not.toThrow();
    expect(callerOverseesForTarget({ callerPerson: 'C', targetRow, staffAssignments: cyclic })).toBe(false);
  });
});

// ── rosterUnderHierarchy — "My People" (owner ask, live, 2026-12-09 follow-up): "Approvers will
// need to be able to manage and see their team... I just want them to see their people and be
// able to reset login if needed." The population this feeds MyPeopleTab's row list AND
// visibleTimeOffTabs' `iManageHierarchy` gate (length > 0) -- same predicate as
// callerOverseesForTarget above, so "who shows up in the list" can never drift from "who the
// button actually works on."
describe('rosterUnderHierarchy — the population behind "My People"', () => {
  const rows = mixedLevelGraph();
  const roster = [
    { key: 'as1', name: 'AS1', role: 'area_supervisor', loc: null, personKey: 'AS1' },
    { key: 'as2', name: 'AS2', role: 'area_supervisor', loc: null, personKey: 'AS2' },
    { key: 'as3', name: 'AS3', role: 'area_supervisor', loc: null, personKey: 'AS3' },
    { key: 'om1', name: 'OM1', role: 'om', loc: null, personKey: 'OM1' },
    { key: 'do1', name: 'DO1', role: 'do', loc: null, personKey: 'DO1' },
    { key: 'gm104', name: 'Casey (GM, 104)', role: 'gm', loc: '104', personKey: 'geid-104' },
    { key: 'gm106', name: 'Dana (GM, 106)', role: 'gm', loc: '106', personKey: 'geid-106' },
  ];

  it('an OM sees every AS/GM under BOTH its AS branches, but not the standalone AS3 branch', () => {
    const seen = rosterUnderHierarchy({ callerPerson: 'OM1', roster, staffAssignments: rows }).map(r => r.key);
    expect(seen.sort()).toEqual(['as1', 'as2', 'gm104'].sort());
  });

  it('a DO sees the FULL union across both its mixed-level branches (OM1 + standalone AS3) -- district AND store targets together', () => {
    const seen = rosterUnderHierarchy({ callerPerson: 'DO1', roster, staffAssignments: rows }).map(r => r.key);
    expect(seen.sort()).toEqual(['as1', 'as2', 'as3', 'om1', 'gm104', 'gm106'].sort());
  });

  it('a leaf AS sees only the GM(s) directly under their own store(s), no peers', () => {
    expect(rosterUnderHierarchy({ callerPerson: 'AS2', roster, staffAssignments: rows }).map(r => r.key)).toEqual(['gm104']);
  });

  it('the caller is NEVER included in their own list, even though a store-scoped self-check would otherwise trivially include them', () => {
    // whoOversees('104') includes AS2 itself as the first rung (the button's own use case needs
    // that) -- rosterUnderHierarchy must still drop AS2's own roster row from AS2's own list.
    const seenByAS2 = rosterUnderHierarchy({ callerPerson: 'AS2', roster, staffAssignments: rows });
    expect(seenByAS2.some(r => r.personKey === 'AS2')).toBe(false);
    // Same check one level up: DO1 must not see itself either.
    const seenByDO1 = rosterUnderHierarchy({ callerPerson: 'DO1', roster, staffAssignments: rows });
    expect(seenByDO1.some(r => r.personKey === 'DO1')).toBe(false);
  });

  it('a person with no oversight relationship to anyone sees an empty list, not an error', () => {
    expect(rosterUnderHierarchy({ callerPerson: 'Nobody', roster, staffAssignments: rows })).toEqual([]);
    // A leaf GM (store-level, no staff_assignments rows naming anyone else as their target) oversees nobody.
    expect(rosterUnderHierarchy({ callerPerson: 'geid-104', roster, staffAssignments: rows })).toEqual([]);
  });

  it('no caller identity at all resolves to an empty list, not an error', () => {
    expect(rosterUnderHierarchy({ callerPerson: null, roster, staffAssignments: rows })).toEqual([]);
    expect(rosterUnderHierarchy({ callerPerson: '', roster, staffAssignments: rows })).toEqual([]);
    expect(rosterUnderHierarchy({ roster, staffAssignments: rows })).toEqual([]);
  });

  it('an empty roster resolves to an empty list regardless of the caller', () => {
    expect(rosterUnderHierarchy({ callerPerson: 'DO1', roster: [], staffAssignments: rows })).toEqual([]);
  });
});
