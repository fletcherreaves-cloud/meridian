// @ts-nocheck
// scripts/lib/geid-match.mjs -- the QSRSoft geid <-> Time Off profile identity bridge (owner ask,
// 2026-12-14). Pure logic, no Supabase/fetch dependency, same "cheap to test directly" reasoning
// qsrsoft-pay-history-pull-2026-11-05.test.js already gives for a scripts/ module.
//
// All names below are 100% synthetic -- this repo's standing PII-fixture discipline (never a real
// captured name in a test file, even though this module's real input carries one in production).
import { describe, it, expect } from 'vitest';
import { resolveGeidMatches } from '../../scripts/lib/geid-match.mjs';

describe('resolveGeidMatches -- pass 1: exact (loc, name) match', () => {
  it('matches a profile to its tenure geid by exact normalized name at the same store', () => {
    const tenure = [{ loc: '0003708', geid: 'g1', fullEmployeeName: 'Jamie Rivera', jobTitleCode: 647 }];
    const profiles = [{ profileId: 'p1', loc: '0003708', name: 'Jamie Rivera', jobTitleCode: null, hireDate: null }];
    const res = resolveGeidMatches(tenure, profiles);
    expect(res.matches).toEqual([{ profileId: 'p1', geid: 'g1', loc: '0003708', matchedBy: 'name' }]);
    expect(res.unresolved).toBe(0);
    expect(res.ambiguous).toBe(0);
  });

  it('name matching is case/whitespace-normalized', () => {
    const tenure = [{ loc: '0003708', geid: 'g1', fullEmployeeName: '  JAMIE   RIVERA ', jobTitleCode: 647 }];
    const profiles = [{ profileId: 'p1', loc: '0003708', name: 'jamie rivera', jobTitleCode: null, hireDate: null }];
    expect(resolveGeidMatches(tenure, profiles).matches).toHaveLength(1);
  });

  it('the SAME name at a DIFFERENT store never matches (loc-scoped)', () => {
    const tenure = [{ loc: '0003708', geid: 'g1', fullEmployeeName: 'Jamie Rivera', jobTitleCode: 647 }];
    const profiles = [{ profileId: 'p1', loc: '0005183', name: 'Jamie Rivera', jobTitleCode: null, hireDate: null }];
    const res = resolveGeidMatches(tenure, profiles);
    expect(res.matches).toHaveLength(0);
    expect(res.unresolved).toBe(1);
  });

  it('two distinct tenure geids sharing one (loc, name) is flagged ambiguous, never guessed', () => {
    const tenure = [
      { loc: '0003708', geid: 'g1', fullEmployeeName: 'Pat Lee', jobTitleCode: 647 },
      { loc: '0003708', geid: 'g2', fullEmployeeName: 'Pat Lee', jobTitleCode: 647 },
    ];
    const profiles = [{ profileId: 'p1', loc: '0003708', name: 'Pat Lee', jobTitleCode: null, hireDate: null }];
    const res = resolveGeidMatches(tenure, profiles);
    expect(res.matches).toHaveLength(0);
    expect(res.ambiguous).toBe(1);
    expect(res.unresolved).toBe(0); // ambiguous and unresolved are counted separately
  });

  it('a profile with no loc (above-store role) or no name never matches by name', () => {
    const tenure = [{ loc: '0003708', geid: 'g1', fullEmployeeName: 'Jamie Rivera', jobTitleCode: 647 }];
    const profiles = [
      { profileId: 'p1', loc: null, name: 'Jamie Rivera', jobTitleCode: null, hireDate: null },
      { profileId: 'p2', loc: '0003708', name: null, jobTitleCode: null, hireDate: null },
    ];
    const res = resolveGeidMatches(tenure, profiles);
    expect(res.matches).toHaveLength(0);
    expect(res.unresolved).toBe(2);
  });
});

describe('resolveGeidMatches -- pass 2: job-code (+ optional hire-date) fallback', () => {
  it('falls back to a UNIQUE (loc, job_title_code) candidate when the name does not match (e.g. a married/maiden name change)', () => {
    const tenure = [{ loc: '0003708', geid: 'g1', fullEmployeeName: 'Jamie Rivera-Married', jobTitleCode: 647, hireDate: '2022-01-01' }];
    const profiles = [{ profileId: 'p1', loc: '0003708', name: 'Jamie Rivera', jobTitleCode: '00647', hireDate: '2022-01-01' }];
    const res = resolveGeidMatches(tenure, profiles);
    expect(res.matches).toEqual([{ profileId: 'p1', geid: 'g1', loc: '0003708', matchedBy: 'job_code' }]);
    expect(res.jobCodeMatched).toBe(1);
  });

  it('job codes are compared numerically -- "00647" (profiles/LifeLenz style) matches 647 (QSRSoft numeric)', () => {
    const tenure = [{ loc: '0003708', geid: 'g1', fullEmployeeName: 'Someone Else', jobTitleCode: 647 }];
    const profiles = [{ profileId: 'p1', loc: '0003708', name: 'A Totally Different Name', jobTitleCode: '00647', hireDate: null }];
    expect(resolveGeidMatches(tenure, profiles).matches[0].geid).toBe('g1');
  });

  it('hireDate is cross-checked only when BOTH sides have one -- a missing hireDate on either side never blocks the match', () => {
    const tenure = [{ loc: '0003708', geid: 'g1', fullEmployeeName: 'Someone Else', jobTitleCode: 647, hireDate: null }];
    const profiles = [{ profileId: 'p1', loc: '0003708', name: 'A Totally Different Name', jobTitleCode: '00647', hireDate: '2022-01-01' }];
    expect(resolveGeidMatches(tenure, profiles).matches[0].geid).toBe('g1');
  });

  it('a MISMATCHED hireDate, when both sides have one, blocks the job-code fallback (left unresolved)', () => {
    const tenure = [{ loc: '0003708', geid: 'g1', fullEmployeeName: 'Someone Else', jobTitleCode: 647, hireDate: '2020-01-01' }];
    const profiles = [{ profileId: 'p1', loc: '0003708', name: 'A Totally Different Name', jobTitleCode: '00647', hireDate: '2022-01-01' }];
    const res = resolveGeidMatches(tenure, profiles);
    expect(res.matches).toHaveLength(0);
    expect(res.unresolved).toBe(1);
  });

  it('2+ job-code candidates at the same store is genuinely ambiguous -- left unresolved, never guessed', () => {
    const tenure = [
      { loc: '0003708', geid: 'g1', fullEmployeeName: 'Person One', jobTitleCode: 647 },
      { loc: '0003708', geid: 'g2', fullEmployeeName: 'Person Two', jobTitleCode: 647 },
    ];
    const profiles = [{ profileId: 'p1', loc: '0003708', name: 'A Totally Different Name', jobTitleCode: '00647', hireDate: null }];
    const res = resolveGeidMatches(tenure, profiles);
    expect(res.matches).toHaveLength(0);
    expect(res.jobCodeAmbiguous).toBe(1);
    expect(res.unresolved).toBe(1);
  });

  it('a geid already claimed by an exact-name match this same run is never also offered as a job-code candidate', () => {
    const tenure = [
      { loc: '0003708', geid: 'g1', fullEmployeeName: 'Exact Match', jobTitleCode: 647 }, // claimed by p1 (name)
    ];
    const profiles = [
      { profileId: 'p1', loc: '0003708', name: 'Exact Match', jobTitleCode: null, hireDate: null },
      { profileId: 'p2', loc: '0003708', name: 'Someone Not In Tenure', jobTitleCode: '00647', hireDate: null },
    ];
    const res = resolveGeidMatches(tenure, profiles);
    expect(res.matches).toEqual([{ profileId: 'p1', geid: 'g1', loc: '0003708', matchedBy: 'name' }]);
    expect(res.unresolved).toBe(1); // p2 has no candidate left -- g1 was already spoken for
  });

  it('no job title code on the profile at all skips straight to unresolved, no false candidate search', () => {
    const tenure = [{ loc: '0003708', geid: 'g1', fullEmployeeName: 'Someone Else', jobTitleCode: 647 }];
    const profiles = [{ profileId: 'p1', loc: '0003708', name: 'Nobody Matches', jobTitleCode: null, hireDate: null }];
    expect(resolveGeidMatches(tenure, profiles).unresolved).toBe(1);
  });
});

describe('resolveGeidMatches -- defensive input handling', () => {
  it('never throws on empty or malformed rows', () => {
    expect(() => resolveGeidMatches([], [])).not.toThrow();
    expect(() => resolveGeidMatches(null, null)).not.toThrow();
    expect(() => resolveGeidMatches([{}], [{}])).not.toThrow();
    expect(() => resolveGeidMatches([{ loc: '0003708', geid: null, fullEmployeeName: 'X' }], [{ profileId: 'p1', loc: '0003708', name: 'X' }])).not.toThrow();
  });

  it('a profileRow with no profileId is skipped entirely, not matched', () => {
    const tenure = [{ loc: '0003708', geid: 'g1', fullEmployeeName: 'Jamie Rivera' }];
    const res = resolveGeidMatches(tenure, [{ loc: '0003708', name: 'Jamie Rivera' }]);
    expect(res.matches).toHaveLength(0);
  });
});
