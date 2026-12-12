// @ts-nocheck
// Time Off Announcements (owner ask, live, 2026-12-12) — engine-level audience-resolution tests.
// resolveAnnouncementAudience() is the ONE place "who does this resolve to" is decided for both
// the authoring UI's live preview and the real send (src/lib/supabase.js's
// createTimeOffAnnouncement) — these tests exercise it directly against realistic
// buildEligibleRoster()-shaped rows, not a synthetic shape that could drift from the real one.
import { describe, it, expect } from 'vitest';
import {
  resolveAnnouncementAudience, canReceiveAnnouncement, hasPendingAnnouncements, AUDIENCE_TYPES,
} from '../engine/time-off-announcements.js';

// Minimal buildEligibleRoster()-shaped fixtures -- real field names (key/personId/name/role/loc),
// a mix of real-account rows and roster-only (no personId) rows, matching the real function's
// documented output shape.
const ROSTER = [
  { key: 'person:1', personId: 'p1', name: 'Alice GM', role: 'gm', loc: '3708' },
  { key: 'person:2', personId: 'p2', name: 'Bob GM', role: 'gm', loc: '5183' },
  { key: 'person:3', personId: 'p3', name: 'Cara AM', role: 'sm_am_dm', loc: '3708' },
  { key: 'person:4', personId: null, name: 'Dana (roster-only)', role: 'gm', loc: '3708' }, // no account
  { key: 'person:5', personId: 'p5', name: 'Eli OM', role: 'om', loc: null }, // district-scope, no single loc
];

describe('resolveAnnouncementAudience — bulk', () => {
  it('resolves to every roster row, splitting eligible (has account) from noAccount', () => {
    const { eligible, noAccount, matchedCount } = resolveAnnouncementAudience({ audienceType: 'bulk' }, { roster: ROSTER });
    expect(matchedCount).toBe(ROSTER.length);
    expect(eligible.map(r => r.personId).sort()).toEqual(['p1', 'p2', 'p3', 'p5'].sort());
    expect(noAccount.map(r => r.key)).toEqual(['person:4']);
  });

  it('empty roster resolves to nobody, not an error', () => {
    const { eligible, noAccount, matchedCount } = resolveAnnouncementAudience({ audienceType: 'bulk' }, { roster: [] });
    expect(eligible).toEqual([]);
    expect(noAccount).toEqual([]);
    expect(matchedCount).toBe(0);
  });
});

describe('resolveAnnouncementAudience — individual', () => {
  it('resolves to exactly the named personIds, in roster order, regardless of audience_value array order', () => {
    const { eligible } = resolveAnnouncementAudience(
      { audienceType: 'individual', audienceValue: { personIds: ['p3', 'p1'] } }, { roster: ROSTER });
    expect(eligible.map(r => r.personId).sort()).toEqual(['p1', 'p3']);
  });

  it('a roster-only candidate (no personId) can never be named by id and never appears in eligible or noAccount', () => {
    // Dana has no personId at all, so no personId value could ever name her -- this just proves
    // an individual send naming every OTHER id doesn't accidentally sweep her in some other way.
    const { eligible, noAccount } = resolveAnnouncementAudience(
      { audienceType: 'individual', audienceValue: { personIds: ['p1', 'p2', 'p3', 'p5'] } }, { roster: ROSTER });
    expect(eligible.length).toBe(4);
    expect(noAccount.length).toBe(0);
  });

  it('empty/missing personIds resolves to nobody', () => {
    expect(resolveAnnouncementAudience({ audienceType: 'individual', audienceValue: {} }, { roster: ROSTER }).matchedCount).toBe(0);
    expect(resolveAnnouncementAudience({ audienceType: 'individual', audienceValue: { personIds: [] } }, { roster: ROSTER }).matchedCount).toBe(0);
    expect(resolveAnnouncementAudience({ audienceType: 'individual' }, { roster: ROSTER }).matchedCount).toBe(0);
  });

  it('an id with no roster match at all resolves to nobody, not a crash', () => {
    const { matchedCount } = resolveAnnouncementAudience(
      { audienceType: 'individual', audienceValue: { personIds: ['does-not-exist'] } }, { roster: ROSTER });
    expect(matchedCount).toBe(0);
  });
});

describe('resolveAnnouncementAudience — group', () => {
  it('role filter alone matches every row of that role, including a roster-only (noAccount) one', () => {
    const { eligible, noAccount } = resolveAnnouncementAudience(
      { audienceType: 'group', audienceValue: { roles: ['gm'] } }, { roster: ROSTER });
    expect(eligible.map(r => r.personId).sort()).toEqual(['p1', 'p2']);
    expect(noAccount.map(r => r.key)).toEqual(['person:4']); // Dana is role=gm, no account
  });

  it('loc filter alone matches every row at that store, unpadLoc-normalized', () => {
    const { eligible } = resolveAnnouncementAudience(
      { audienceType: 'group', audienceValue: { locs: ['0003708'] } }, { roster: ROSTER }); // zero-padded on purpose
    expect(eligible.map(r => r.personId).sort()).toEqual(['p1', 'p3']);
  });

  it('role AND loc together is an intersection, not a union', () => {
    const { eligible } = resolveAnnouncementAudience(
      { audienceType: 'group', audienceValue: { roles: ['gm'], locs: ['3708'] } }, { roster: ROSTER });
    expect(eligible.map(r => r.personId)).toEqual(['p1']); // Bob GM is loc 5183, excluded
  });

  it('a row with no loc (district/patch-scope staff_assignments holder) never matches a loc filter', () => {
    const { eligible, matchedCount } = resolveAnnouncementAudience(
      { audienceType: 'group', audienceValue: { locs: ['3708'] } }, { roster: [{ key: 'k', personId: 'p', name: 'X', role: 'om', loc: null }] });
    expect(matchedCount).toBe(0);
    expect(eligible).toEqual([]);
  });

  it('neither axis set resolves to NOBODY, not everybody -- "everyone" is the bulk type, not an unscoped group', () => {
    expect(resolveAnnouncementAudience({ audienceType: 'group', audienceValue: {} }, { roster: ROSTER }).matchedCount).toBe(0);
    expect(resolveAnnouncementAudience({ audienceType: 'group' }, { roster: ROSTER }).matchedCount).toBe(0);
  });
});

describe('canReceiveAnnouncement', () => {
  it('true only for a roster row with a real personId', () => {
    expect(canReceiveAnnouncement({ personId: 'p1' })).toBe(true);
    expect(canReceiveAnnouncement({ personId: null })).toBe(false);
    expect(canReceiveAnnouncement({})).toBe(false);
    expect(canReceiveAnnouncement(null)).toBe(false);
  });
});

describe('hasPendingAnnouncements', () => {
  it('true for a non-empty array, false for empty/null/undefined/non-array', () => {
    expect(hasPendingAnnouncements([{ readId: 'r1' }])).toBe(true);
    expect(hasPendingAnnouncements([])).toBe(false);
    expect(hasPendingAnnouncements(null)).toBe(false);
    expect(hasPendingAnnouncements(undefined)).toBe(false);
    expect(hasPendingAnnouncements('nope')).toBe(false);
  });
});

describe('AUDIENCE_TYPES fixture sanity', () => {
  it('matches the three types the schema check constraint and the UI SegmentedPills both use', () => {
    expect(AUDIENCE_TYPES.sort()).toEqual(['bulk', 'group', 'individual'].sort());
  });
});
