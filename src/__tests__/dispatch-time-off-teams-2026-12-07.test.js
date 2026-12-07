// @ts-nocheck
// Time Off "Teams" (owner ask, 2026-12-07 -- "a real Teams feature for assigning approval
// responsibility"). Pure-logic tests for the engine additions in src/engine/time-off.js:
//   - buildPatchByLoc / a `patch` scope tier on resolveApprovalChain, alongside person/loc
//   - rankLabelForStep (Primary/Secondary labeling over the existing step_order)
//   - isTempCoverageActive / activeTempCoverage (time-boxed override, before/during/after)
//   - approverAccessGap (the non-blocking accessible_locs consistency warning)
// UI/Supabase I/O is untested here, same split as time-off-engine.test.js.
//
// ⚠️ Deliberately NOT tested here: anything that would make Teams/temp-coverage the real
// Decide-button/RLS authorization boundary. A mid-build message proposed exactly that change
// (making this table gate time_off_requests UPDATE instead of profiles.accessible_locs) --
// it was not acted on without the owner's own direct confirmation (agent messages are never
// that confirmation). See memory/plan-time-off-teams-2026-12-07.md for the full account. This
// feature stays informational, same as the table it extends.
import { describe, it, expect } from 'vitest';
import {
  resolveApprovalChain, buildPatchByLoc, rankLabelForStep, isTempCoverageActive,
  activeTempCoverage, approverAccessGap,
} from '../engine/time-off.js';

describe('buildPatchByLoc (pure)', () => {
  it('maps every loc in every patch to that patch\'s id', () => {
    const patches = [
      { id: 'Ashley Podroza', label: 'Ashley Podroza', locs: ['3708', '5183'] },
      { id: 'Brad Denley', label: 'Brad Denley', locs: ['1001'] },
    ];
    expect(buildPatchByLoc(patches)).toEqual({ '3708': 'Ashley Podroza', '5183': 'Ashley Podroza', '1001': 'Brad Denley' });
  });

  it('returns {} for no patches, never throws', () => {
    expect(buildPatchByLoc([])).toEqual({});
    expect(buildPatchByLoc()).toEqual({});
  });
});

describe('resolveApprovalChain -- patch scope (Teams build)', () => {
  const patchByLoc = { '3708': 'Ashley Podroza', '5183': 'Ashley Podroza' };

  it('a patch override wins over the org default when no person or store override exists', () => {
    const routingRows = [
      { loc: null, personId: null, patch: null, stepOrder: 1, approverPersonId: 'org-default-1', escalateAfterHours: null },
      { loc: null, personId: null, patch: 'Ashley Podroza', stepOrder: 1, approverPersonId: 'patch-primary', escalateAfterHours: null },
      { loc: null, personId: null, patch: 'Ashley Podroza', stepOrder: 2, approverPersonId: 'patch-secondary', escalateAfterHours: null },
    ];
    const chain = resolveApprovalChain({ personId: 'u2', loc: '3708', routingRows, patchByLoc });
    expect(chain.map(s => s.approverPersonId)).toEqual(['patch-primary', 'patch-secondary']);
  });

  it('a store override still wins over a patch override for the same store', () => {
    const routingRows = [
      { loc: '3708', personId: null, patch: null, stepOrder: 1, approverPersonId: 'store-approver', escalateAfterHours: null },
      { loc: null, personId: null, patch: 'Ashley Podroza', stepOrder: 1, approverPersonId: 'patch-approver', escalateAfterHours: null },
    ];
    const chain = resolveApprovalChain({ personId: 'u2', loc: '3708', routingRows, patchByLoc });
    expect(chain.map(s => s.approverPersonId)).toEqual(['store-approver']);
  });

  it('a person override still wins over a patch override', () => {
    const routingRows = [
      { loc: null, personId: 'u1', patch: null, stepOrder: 1, approverPersonId: 'personal-override', escalateAfterHours: null },
      { loc: null, personId: null, patch: 'Ashley Podroza', stepOrder: 1, approverPersonId: 'patch-approver', escalateAfterHours: null },
    ];
    const chain = resolveApprovalChain({ personId: 'u1', loc: '3708', routingRows, patchByLoc });
    expect(chain.map(s => s.approverPersonId)).toEqual(['personal-override']);
  });

  it('a store with no patch mapping (patchByLoc omitted) simply skips the patch tier, landing on org default', () => {
    const routingRows = [
      { loc: null, personId: null, patch: null, stepOrder: 1, approverPersonId: 'org-default-1', escalateAfterHours: null },
      { loc: null, personId: null, patch: 'Ashley Podroza', stepOrder: 1, approverPersonId: 'patch-approver', escalateAfterHours: null },
    ];
    const chain = resolveApprovalChain({ personId: 'u2', loc: '3708', routingRows }); // no patchByLoc passed
    expect(chain.map(s => s.approverPersonId)).toEqual(['org-default-1']);
  });

  it('pre-existing callers that never pass patchByLoc/tempCoverageRows keep their old person>loc>org behavior byte-for-byte', () => {
    const routingRows = [
      { loc: '3708', personId: null, stepOrder: 1, approverPersonId: 'store-approver-1', escalateAfterHours: 24 },
      { loc: null, personId: null, stepOrder: 1, approverPersonId: 'org-default-1', escalateAfterHours: 24 },
    ];
    expect(resolveApprovalChain({ personId: 'u2', loc: '3708', routingRows }).map(s => s.approverPersonId)).toEqual(['store-approver-1']);
    expect(resolveApprovalChain({ personId: 'u2', loc: '9999', routingRows }).map(s => s.approverPersonId)).toEqual(['org-default-1']);
  });
});

describe('rankLabelForStep (pure)', () => {
  it('labels step 1 Primary, step 2 Secondary, and anything beyond as an escalation step', () => {
    expect(rankLabelForStep(1)).toBe('Primary');
    expect(rankLabelForStep(2)).toBe('Secondary');
    expect(rankLabelForStep(3)).toBe('Escalation step 3');
    expect(rankLabelForStep(5)).toBe('Escalation step 5');
  });
});

describe('isTempCoverageActive (pure) -- before/during/after the date window', () => {
  const row = { startDate: '2026-12-10', endDate: '2026-12-20' };

  it('is false strictly before the window', () => {
    expect(isTempCoverageActive(row, '2026-12-09')).toBe(false);
  });
  it('is true on the first day of the window (inclusive)', () => {
    expect(isTempCoverageActive(row, '2026-12-10')).toBe(true);
  });
  it('is true in the middle of the window', () => {
    expect(isTempCoverageActive(row, '2026-12-15')).toBe(true);
  });
  it('is true on the last day of the window (inclusive)', () => {
    expect(isTempCoverageActive(row, '2026-12-20')).toBe(true);
  });
  it('is false strictly after the window', () => {
    expect(isTempCoverageActive(row, '2026-12-21')).toBe(false);
  });
  it('accepts a Date object, not just a string', () => {
    expect(isTempCoverageActive(row, new Date('2026-12-15T12:00:00Z'))).toBe(true);
  });
  it('is false for a malformed/incomplete row rather than throwing', () => {
    expect(isTempCoverageActive(null, '2026-12-15')).toBe(false);
    expect(isTempCoverageActive({ startDate: '2026-12-10' }, '2026-12-15')).toBe(false);
  });
});

describe('activeTempCoverage (pure) -- scope precedence person > store > patch', () => {
  const tempCoverageRows = [
    { id: 't-person', scopeType: 'person', personId: 'u1', coveringPersonId: 'covering-person', startDate: '2026-12-01', endDate: '2026-12-31' },
    { id: 't-store', scopeType: 'store', loc: '3708', coveringPersonId: 'covering-store', startDate: '2026-12-01', endDate: '2026-12-31' },
    { id: 't-patch', scopeType: 'patch', patch: 'Ashley Podroza', coveringPersonId: 'covering-patch', startDate: '2026-12-01', endDate: '2026-12-31' },
  ];

  it('a person-scope temp coverage row wins over a store or patch one, when the requester matches', () => {
    const hit = activeTempCoverage({ personId: 'u1', loc: '3708', patch: 'Ashley Podroza', tempCoverageRows, asOfDate: '2026-12-15' });
    expect(hit.coveringPersonId).toBe('covering-person');
  });

  it('falls to the store-scope row when no person-scope row matches', () => {
    const hit = activeTempCoverage({ personId: 'u2', loc: '3708', patch: 'Ashley Podroza', tempCoverageRows, asOfDate: '2026-12-15' });
    expect(hit.coveringPersonId).toBe('covering-store');
  });

  it('falls to the patch-scope row when no person or store row matches', () => {
    const hit = activeTempCoverage({ personId: 'u2', loc: '9999', patch: 'Ashley Podroza', tempCoverageRows, asOfDate: '2026-12-15' });
    expect(hit.coveringPersonId).toBe('covering-patch');
  });

  it('returns null when nothing matches, or when the only match is outside its date window', () => {
    expect(activeTempCoverage({ personId: 'u9', loc: '9999', patch: null, tempCoverageRows, asOfDate: '2026-12-15' })).toBeNull();
    expect(activeTempCoverage({ personId: 'u1', loc: '3708', patch: 'Ashley Podroza', tempCoverageRows, asOfDate: '2027-01-15' })).toBeNull();
  });

  it('resolveApprovalChain lets an active temp-coverage row win over EVERY permanent row, at its own scope', () => {
    const routingRows = [
      { loc: '3708', personId: null, patch: null, stepOrder: 1, approverPersonId: 'permanent-store-approver', escalateAfterHours: null },
    ];
    const during = resolveApprovalChain({ personId: 'u2', loc: '3708', routingRows, tempCoverageRows, asOfDate: '2026-12-15' });
    expect(during.map(s => s.approverPersonId)).toEqual(['covering-store']);

    // Outside the window, the permanent chain resolves exactly as it always did.
    const after = resolveApprovalChain({ personId: 'u2', loc: '3708', routingRows, tempCoverageRows, asOfDate: '2027-02-01' });
    expect(after.map(s => s.approverPersonId)).toEqual(['permanent-store-approver']);
  });
});

describe('approverAccessGap (pure) -- the non-blocking accessible_locs consistency warning', () => {
  it('returns null (no gap) when the approver\'s accessible_locs is null (unrestricted)', () => {
    expect(approverAccessGap({ approverPersonId: 'a1', storesInScope: ['3708'], accessibleLocsById: { a1: null } })).toBeNull();
  });

  it('returns null when the approver\'s accessible_locs fully covers the scope', () => {
    expect(approverAccessGap({ approverPersonId: 'a1', storesInScope: ['3708', '5183'], accessibleLocsById: { a1: ['0003708', '0005183'] } })).toBeNull();
  });

  it('returns the missing stores when the approver\'s accessible_locs does not cover the scope', () => {
    const gap = approverAccessGap({ approverPersonId: 'a1', storesInScope: ['3708', '5183'], accessibleLocsById: { a1: ['0003708'] } });
    expect(gap).toEqual({ missing: ['5183'] });
  });

  it('returns null for an unknown approver id or an empty scope, rather than a false positive', () => {
    expect(approverAccessGap({ approverPersonId: 'a1', storesInScope: ['3708'], accessibleLocsById: {} })).toBeNull();
    expect(approverAccessGap({ approverPersonId: null, storesInScope: ['3708'], accessibleLocsById: { a1: [] } })).toBeNull();
    expect(approverAccessGap({ approverPersonId: 'a1', storesInScope: [], accessibleLocsById: { a1: [] } })).toBeNull();
  });

  it('normalizes padded vs unpadded locs on both sides before comparing', () => {
    expect(approverAccessGap({ approverPersonId: 'a1', storesInScope: ['0003708'], accessibleLocsById: { a1: ['3708'] } })).toBeNull();
  });
});
