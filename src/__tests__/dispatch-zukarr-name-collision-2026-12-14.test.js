// @ts-nocheck
// Owner report, 2026-12-14: Weekly Count Status's Patch tier (src/components/PanelControls.js's
// circle-row rendering, PR #2404) showed "Zukarr Eaves (3)" — missing the umlaut that
// src/app/changelog/6.030.js already established as her real, canonical spelling ("ZüKarr
// Eaves" — diaeresis on the u, AND capital K). Measured directly against live production
// Supabase org_config ('app_settings'): the flat `supervisorGroups` map carried THREE keys for
// this one person ('Zukarr Eaves', 'ZüKarr Eaves', 'Zükarr Eaves', all -> the identical 3-store
// list) plus an unrelated duplicate pair ('Ashley Podraza' canonical / 'Ashley Podroza' typo,
// both -> the identical 3-store list); the live `orgAssignments` effective-dated timeline had the
// same person's 3 rows under the single misspelled string 'Zukarr Eaves'. The live-data rows
// themselves are fixed directly in Supabase (not this file's job) — this covers the durable
// safeguard added to src/constants.js (_canonicalizeGroupKeys, wired into the single choke point
// _filterClosedFromGroups shares across supervisorGroups()/doGroups()/omGroups()/
// operatorGroups()) so the SAME class of bug — a re-typed org chart producing a phantom extra
// Patch/Operator/Group row — can't silently recur, for this person or anyone else.
import { describe, it, expect, afterEach } from 'vitest';
import {
  DEF_SETTINGS, INV_ORG_COORDS, operatorGroups, doGroups, omGroups, supervisorGroups,
  setLiveOperators, setLiveDoGroups, setLiveOmGroups, setLiveAssignments,
  whoRan, supervisorOf,
} from '../constants.js';
import { buildLocationHierarchy } from '../components/PanelControls.js';
import { normalizePersonName as normalizeFromUtil } from '../utils/person-name.js';
import { normalizePersonName as normalizeFromOrgMatch } from '../engine/org-structure-match.js';

afterEach(() => {
  // Same reset convention as dispatch-224-operator-plumbing.test.js /
  // dispatch-timeoff-do-om-live-plumbing-2026-12-06.test.js — restore every live singleton this
  // file touches so later test files see the real seeds again.
  setLiveOperators(DEF_SETTINGS.operators);
  setLiveDoGroups(DEF_SETTINGS.doGroups);
  setLiveOmGroups(DEF_SETTINGS.omGroups);
  setLiveAssignments([]); // empty -> orgAssignments() falls back to the seed again
});

describe('normalizePersonName refactor (moved to src/utils/person-name.js)', () => {
  it('org-structure-match.js re-exports the exact same function, not a second copy', () => {
    expect(normalizeFromOrgMatch).toBe(normalizeFromUtil);
  });

  it('still folds diacritics/case/whitespace the same way', () => {
    expect(normalizeFromUtil('ZüKarr Eaves')).toBe('zukarr eaves');
    expect(normalizeFromUtil('  Zukarr   Eaves ')).toBe('zukarr eaves');
  });
});

describe('group-key collision safeguard — flat maps (operatorGroups/doGroups/omGroups share _filterClosedFromGroups)', () => {
  it('three diacritic/case variants of the real "Zukarr Eaves (3)" bug collapse to ONE canonical key, locs unioned', () => {
    setLiveOperators({
      'Zukarr Eaves': ['3708', '24471'],
      'ZüKarr Eaves': ['24471', '43380'],
      'Zükarr Eaves': ['3708'],
    });
    const groups = operatorGroups();
    expect(Object.keys(groups)).toEqual(['ZüKarr Eaves']); // exactly one row, correctly spelled
    expect(groups['ZüKarr Eaves'].sort()).toEqual(['24471', '3708', '43380']); // union, deduped
  });

  it('a LONE misspelled key (no other variant present) still renders under its canonical spelling — the exact live orgAssignments shape', () => {
    setLiveOperators({ 'Zukarr Eaves': ['3708', '24471', '43380'] });
    const groups = operatorGroups();
    expect(groups).toEqual({ 'ZüKarr Eaves': ['3708', '24471', '43380'] });
    expect(groups['Zukarr Eaves']).toBeUndefined();
  });

  it('the OTHER live duplicate found the same day (Ashley Podraza / Ashley Podroza — a real letter substitution, not diacritic noise) collapses via the explicit alias table', () => {
    setLiveDoGroups({
      'Ashley Podraza': ['5985', '10422'],
      'Ashley Podroza': ['33109'],
    });
    const groups = doGroups();
    expect(Object.keys(groups)).toEqual(['Ashley Podraza']);
    expect(groups['Ashley Podraza'].sort()).toEqual(['10422', '33109', '5985']);
  });

  it('a future, never-anticipated diacritic-only variant still collapses with no table entry needed (defense in depth)', () => {
    setLiveOmGroups({
      'José Martinez': ['6972'],
      'Jose Martinez': ['13113'],
    });
    const groups = omGroups();
    expect(Object.keys(groups)).toHaveLength(1); // one person, one row — never two
    const [onlyKey] = Object.keys(groups);
    expect(groups[onlyKey].sort()).toEqual(['13113', '6972']);
  });

  it('does NOT merge genuinely different people (negative control — no over-aggressive merging)', () => {
    setLiveOperators({ 'Robert Spencer': ['6972'], 'Steven Vaughn': ['10915'] });
    const groups = operatorGroups();
    expect(Object.keys(groups).sort()).toEqual(['Robert Spencer', 'Steven Vaughn']);
  });

  it('is a true no-op (same object reference) for the real seeds, so existing toBe() tests on operatorGroups()/doGroups()/omGroups() are unaffected', () => {
    setLiveOperators(null); setLiveDoGroups(null); setLiveOmGroups(null);
    expect(operatorGroups()).toBe(DEF_SETTINGS.operators);
    expect(doGroups()).toBe(DEF_SETTINGS.doGroups);
    expect(omGroups()).toBe(DEF_SETTINGS.omGroups);
  });
});

describe('group-key collision safeguard — supervisorGroups() via the real effective-dated orgAssignments timeline', () => {
  it('reproduces the exact live bug: 3 orgAssignments rows all spelled "Zukarr Eaves" resolve under the canonical "ZüKarr Eaves"', () => {
    setLiveAssignments([
      { loc: '3708', supervisor: 'Zukarr Eaves', start: '2026-10-05' },
      { loc: '24471', supervisor: 'Zukarr Eaves', start: '2026-10-05' },
      { loc: '43380', supervisor: 'Zukarr Eaves', start: '2026-10-05' },
    ]);
    const groups = supervisorGroups();
    expect(groups['ZüKarr Eaves']?.sort()).toEqual(['24471', '3708', '43380']);
    expect(groups['Zukarr Eaves']).toBeUndefined();
  });

  it('a mixed timeline — some rows canonical, some misspelled, for the same person — still yields one row, not two', () => {
    setLiveAssignments([
      { loc: '3708', supervisor: 'ZüKarr Eaves', start: '2026-10-05' },
      { loc: '24471', supervisor: 'Zukarr Eaves', start: '2026-10-05' }, // typo on this row only
      { loc: '43380', supervisor: 'ZüKarr Eaves', start: '2026-10-05' },
    ]);
    const groups = supervisorGroups();
    expect(Object.keys(groups).filter(k => k.toLowerCase().includes('eaves'))).toHaveLength(1);
    expect(groups['ZüKarr Eaves'].sort()).toEqual(['24471', '3708', '43380']);
  });
});

describe('whoRan()/supervisorOf() — the single-store lookup PATCH TIER ACTUALLY RENDERS THROUGH, not supervisorGroups()', () => {
  // buildLocationHierarchy() (src/components/PanelControls.js), the real function behind the
  // owner's screenshot, does NOT call supervisorGroups() for its Patch tier — it resolves each
  // store individually via supervisorOf() -> whoRan() -> latestEffective(), reading
  // orgAssignments() rows directly. A fix that only touched supervisorGroups()/
  // _filterClosedFromGroups would have left this exact path — the one actually reported —
  // unfixed. These tests exercise that real path end to end, per CLAUDE.md's "would this
  // verification still pass if the change were reverted" rule.
  it('whoRan() canonicalizes a misspelled single orgAssignments row', () => {
    setLiveAssignments([{ loc: '3708', supervisor: 'Zukarr Eaves', start: '2026-10-05' }]);
    expect(whoRan('3708', '2026-12-14')).toBe('ZüKarr Eaves');
  });

  it('supervisorOf() (buildLocationHierarchy\'s own resolver) returns the canonical spelling too', () => {
    setLiveAssignments([{ loc: '3708', supervisor: 'Zukarr Eaves', start: '2026-10-05' }]);
    expect(supervisorOf('3708')).toBe('ZüKarr Eaves');
  });

  it('reproduces the exact reported bug end-to-end: buildLocationHierarchy()\'s Patch tier never renders "Zukarr Eaves"', () => {
    setLiveAssignments([
      { loc: '3708', supervisor: 'Zukarr Eaves', start: '2026-10-05' },
      { loc: '24471', supervisor: 'Zukarr Eaves', start: '2026-10-05' },
      { loc: '43380', supervisor: 'Zukarr Eaves', start: '2026-10-05' },
    ]);
    const stores = [{ loc: '3708' }, { loc: '24471' }, { loc: '43380' }];
    const tree = buildLocationHierarchy(stores, INV_ORG_COORDS, {});
    const patchIds = tree.patches.map(p => p.id);
    expect(patchIds).toEqual(['ZüKarr Eaves']); // exactly one Patch row, correctly spelled
    expect(patchIds).not.toContain('Zukarr Eaves');
    expect(tree.patches[0].locs.sort()).toEqual(['24471', '3708', '43380']);
  });
});
