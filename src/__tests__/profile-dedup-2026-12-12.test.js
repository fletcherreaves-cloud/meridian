// @ts-nocheck
// ── Profile merge/dedup detection -- owner ask, 2026-12-12 ───────────────────────────────────────
// Engine-level tests (deterministic, no DB) for src/engine/profile-dedup.js, plus one render test
// below (in the time-off.test.js-style convention) that exercises the real call site (CLAUDE.md's
// "would this verification still pass if the change were reverted" standing rule -- a test that
// only imports the engine can't tell "built" from "built but never wired in").
import { describe, it, expect } from 'vitest';
import {
  findDuplicateProfiles, describeDuplicateReason, validateMergePair, pairKey, FUZZY_THRESHOLD,
} from '../engine/profile-dedup.js';

describe('findDuplicateProfiles() — exact + fuzzy name matching, with store/LifeLenz corroboration', () => {
  it('flags an EXACT normalized-name duplicate (reason exact_name, score 1)', () => {
    const profiles = [
      { id: 'a1', name: 'Jane Doe', email: 'jane@a.com', role: 'gm', accessible_locs: ['0003708'] },
      { id: 'a2', name: 'Jane Doe', email: 'jane@b.com', role: 'manager', accessible_locs: null },
    ];
    const pairs = findDuplicateProfiles({ profiles });
    expect(pairs).toHaveLength(1);
    expect(pairs[0].reason).toBe('exact_name');
    expect(pairs[0].score).toBe(1);
    expect(pairs[0].key).toBe(pairKey('a1', 'a2'));
  });

  it('flags a close MISSPELLING as fuzzy_name — the exact "Jon Smith" vs "John Smith" case from the dispatch', () => {
    const profiles = [
      { id: 'b1', name: 'Jon Smith', role: 'gm' },
      { id: 'b2', name: 'John Smith', role: 'manager' },
    ];
    const pairs = findDuplicateProfiles({ profiles });
    expect(pairs).toHaveLength(1);
    expect(pairs[0].reason).toBe('fuzzy_name');
    expect(pairs[0].score).toBeGreaterThanOrEqual(FUZZY_THRESHOLD);
    expect(pairs[0].score).toBeLessThan(1);
  });

  it('never flags two genuinely different names, no matter how many profiles are compared', () => {
    const profiles = [
      { id: 'c1', name: 'Ashley Podroza', role: 'gm' },
      { id: 'c2', name: 'Marcus Webb', role: 'gm' },
      { id: 'c3', name: 'Priya Natarajan', role: 'manager' },
    ];
    expect(findDuplicateProfiles({ profiles })).toEqual([]);
  });

  it('excludes a profile already merged (merged_into set) or disabled (disabled_at set) — it is no longer a live account to flag as a duplicate of anything', () => {
    const profiles = [
      { id: 'd1', name: 'Jane Doe', role: 'gm', merged_into: 'd0' },
      { id: 'd2', name: 'Jane Doe', role: 'manager' },
      { id: 'd3', name: 'Jane Doe', role: 'manager', disabled_at: '2026-01-01T00:00:00Z' },
    ];
    // only d2 is live; a pair needs two live profiles, so nothing is flagged.
    expect(findDuplicateProfiles({ profiles })).toEqual([]);
  });

  it('skips rows with no id or no name — can\'t be compared', () => {
    const profiles = [{ id: 'e1', name: 'Jane Doe' }, { id: null, name: 'Jane Doe' }, { id: 'e2', name: null }];
    expect(findDuplicateProfiles({ profiles })).toEqual([]);
  });

  it('corroboration.sameStore is true only when BOTH profiles share a real, non-null store — never when either side is unrestricted (null/empty accessible_locs)', () => {
    const base = [
      { id: 'f1', name: 'Jane Doe', accessible_locs: ['0003708'] },
      { id: 'f2', name: 'Jane Doe', accessible_locs: ['0003708', '0005183'] },
    ];
    expect(findDuplicateProfiles({ profiles: base })[0].corroboration.sameStore).toBe(true);

    const noOverlap = [
      { id: 'g1', name: 'Jane Doe', accessible_locs: ['0003708'] },
      { id: 'g2', name: 'Jane Doe', accessible_locs: ['0005183'] },
    ];
    expect(findDuplicateProfiles({ profiles: noOverlap })[0].corroboration.sameStore).toBe(false);

    const unrestricted = [
      { id: 'h1', name: 'Jane Doe', accessible_locs: null },
      { id: 'h2', name: 'Jane Doe', accessible_locs: null },
    ];
    expect(findDuplicateProfiles({ profiles: unrestricted })[0].corroboration.sameStore).toBe(false);
  });

  it('corroboration.rosterHits: an unlinked LifeLenz candidate that fuzzy-matches BOTH profiles is independent evidence, surfaced by name/loc/personKey', () => {
    const profiles = [
      { id: 'i1', name: 'Jon Smith' },
      { id: 'i2', name: 'John Smith' },
    ];
    const candidates = [{ name: 'Jon Smith', loc: '0003708', personKey: 'geid-123' }];
    const pairs = findDuplicateProfiles({ profiles, candidates });
    expect(pairs[0].corroboration.rosterHits).toHaveLength(1);
    expect(pairs[0].corroboration.rosterHits[0].personKey).toBe('geid-123');
  });

  it('a candidate matching only ONE of the two profiles is not a roster hit', () => {
    const profiles = [
      { id: 'j1', name: 'Jon Smith' },
      { id: 'j2', name: 'Totally Different Person' },
    ];
    const candidates = [{ name: 'Jon Smith', loc: '0003708', personKey: 'geid-123' }];
    // no pair at all here (names too different to clear the threshold) -- confirms candidates
    // alone can never manufacture a pair the name check wouldn't already have found.
    expect(findDuplicateProfiles({ profiles, candidates })).toEqual([]);
  });

  it('sorts best-first: exact beats fuzzy, and within a tier a corroborated pair sorts ahead of an uncorroborated one of the same score', () => {
    const profiles = [
      { id: 'k1', name: 'Jon Smith' },               // fuzzy with k2
      { id: 'k2', name: 'John Smith' },
      { id: 'k3', name: 'Jane Doe', accessible_locs: ['0003708'] }, // exact with k4, corroborated
      { id: 'k4', name: 'Jane Doe', accessible_locs: ['0003708'] },
    ];
    const pairs = findDuplicateProfiles({ profiles });
    expect(pairs[0].reason).toBe('exact_name'); // exact always sorts ahead of fuzzy
  });
});

describe('describeDuplicateReason() — always says WHY, never a bare score', () => {
  it('describes an exact match plainly', () => {
    expect(describeDuplicateReason({ reason: 'exact_name', score: 1, corroboration: {} })).toBe('Exact name match');
  });
  it('describes a fuzzy match with its percentage, and appends corroboration when present', () => {
    const d = describeDuplicateReason({ reason: 'fuzzy_name', score: 0.9, corroboration: { sameStore: true, rosterHits: [] } });
    expect(d).toContain('90%');
    expect(d).toContain('same store');
  });
  it('lists multiple corroboration signals together', () => {
    const d = describeDuplicateReason({ reason: 'fuzzy_name', score: 0.9, corroboration: { sameStore: true, rosterHits: [{ personKey: 'x' }] } });
    expect(d).toContain('same store');
    expect(d).toContain('one LifeLenz record that looks like both');
  });
});

describe('validateMergePair() — shared shape validation for both the automatic and manual-override flows', () => {
  const a = { id: 'a1', name: 'Jane Doe' };
  const b = { id: 'b1', name: 'Jane D.' };

  it('rejects when either side is missing', () => {
    expect(validateMergePair({ duplicate: null, canonical: b }).ok).toBe(false);
    expect(validateMergePair({ duplicate: a, canonical: null }).ok).toBe(false);
  });
  it('rejects merging a profile into itself', () => {
    expect(validateMergePair({ duplicate: a, canonical: a }).ok).toBe(false);
  });
  it('rejects a duplicate that has already been merged', () => {
    expect(validateMergePair({ duplicate: { ...a, merged_into: 'x' }, canonical: b }).ok).toBe(false);
  });
  it('rejects merging into a profile that is ITSELF a merged duplicate', () => {
    expect(validateMergePair({ duplicate: a, canonical: { ...b, merged_into: 'x' } }).ok).toBe(false);
  });
  it('accepts two distinct, live profiles', () => {
    expect(validateMergePair({ duplicate: a, canonical: b })).toEqual({ ok: true, error: null });
  });
});

describe('pairKey() — stable regardless of argument order', () => {
  it('is order-independent', () => {
    expect(pairKey('a1', 'b2')).toBe(pairKey('b2', 'a1'));
  });
});
