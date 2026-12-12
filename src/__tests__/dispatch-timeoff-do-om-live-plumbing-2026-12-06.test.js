// @ts-nocheck
// DO/OM live flat-map plumbing (owner ask, 2026-12-06, Time Off Reports org-tier fix) --
// doGroups()/omGroups()/setLiveDoGroups()/setLiveOmGroups() mirror operatorGroups()'s own
// live-or-seed pattern exactly (dispatch #224's same shape: flat { name: [locs] } map,
// live-settable, seeded from DEF_SETTINGS). settings.doGroups/settings.omGroups already existed
// and already had a live-EDIT path (management.js's GroupsEditor, Settings > Org Chart), but no
// live-SYNC singleton for a panel (Time Off) that never receives `settings` as a prop -- this is
// that missing plumbing. Same simpler test shape as dispatch-224-operator-plumbing.test.js for
// the same reason: no effective-dated timeline to reassign against, just live-set/reset,
// fallback resolution, and the seed itself.
import { describe, it, expect, afterEach } from 'vitest';
import { DEF_SETTINGS, doGroups, omGroups, setLiveDoGroups, setLiveOmGroups } from '../constants.js';

afterEach(() => {
  // Reset doGroups/omGroups to their seeds so later tests in this file see DEF_SETTINGS again --
  // setLiveDoGroups()/setLiveOmGroups() only override when handed a non-empty object, so passing
  // the (non-empty) seed genuinely clears any prior test's live override rather than leaving it
  // in place. omGroups' seed was an empty `{}` scaffold when this file was first written (so
  // setLiveOmGroups({}) was a no-op and there was no way to reset it), but the owner's updated
  // Organization_Structure.xlsx seeded real OM data on 2026-12-08 (see constants.js' omGroups
  // comment) -- the seed is non-empty now, so the same reset pattern as doGroups works for it too.
  setLiveDoGroups(DEF_SETTINGS.doGroups);
  setLiveOmGroups(DEF_SETTINGS.omGroups);
});

describe('doGroups() -- seed default', () => {
  it('returns DEF_SETTINGS.doGroups before any live value is set', () => {
    setLiveDoGroups(null); // no-op per setLiveDoGroups' own guard (falsy input never overrides)
    expect(doGroups()).toBe(DEF_SETTINGS.doGroups);
  });

  it('the seed has Hugh Bonner (OK, 21 stores) and Brad Denley (FL, 7 stores)', () => {
    const groups = DEF_SETTINGS.doGroups;
    expect(Object.keys(groups).sort()).toEqual(['Brad Denley', 'Hugh Bonner']);
    expect(groups['Hugh Bonner'].length).toBe(21);
    expect(groups['Brad Denley'].length).toBe(7);
  });
});

describe('setLiveDoGroups() -- live override', () => {
  it('a live value replaces the seed entirely', () => {
    setLiveDoGroups({ 'Test DO': ['9999'] });
    expect(doGroups()).toEqual({ 'Test DO': ['9999'] });
  });

  it('an empty object does NOT override (same guard as setLiveOperators)', () => {
    setLiveDoGroups({});
    expect(doGroups()).toBe(DEF_SETTINGS.doGroups);
  });

  it('null/undefined does NOT override', () => {
    setLiveDoGroups({ 'Test DO': ['9999'] });
    setLiveDoGroups(null);
    expect(doGroups()).toEqual({ 'Test DO': ['9999'] }); // still the previous live value, not reset
  });
});

describe('omGroups() -- seed default (real data, seeded 2026-12-08)', () => {
  it('returns DEF_SETTINGS.omGroups before any live value is set', () => {
    setLiveOmGroups(null);
    expect(omGroups()).toBe(DEF_SETTINGS.omGroups);
  });

  // 'Brad Denley' removed 2026-12-12 (owner, live) -- Florida structurally has no OM tier at all
  // (unlike OK, which has both OM and AS layers below its DO); the real gap in FL is AS, which
  // this map never represented in the first place. See omGroups' own seed comment.
  it('the seed has Ashley Podraza + Hugh Bonner (OK, 21 stores total), no Florida entry', () => {
    const groups = DEF_SETTINGS.omGroups;
    expect(Object.keys(groups).sort()).toEqual(['Ashley Podraza', 'Hugh Bonner']);
    expect(groups['Ashley Podraza'].length + groups['Hugh Bonner'].length).toBe(21);
  });
});

describe('setLiveOmGroups() -- live override (e.g. once the owner edits it via Settings)', () => {
  it('a live value replaces the seed entirely', () => {
    setLiveOmGroups({ 'Ashley Podraza': ['6972', '13113'] });
    expect(omGroups()).toEqual({ 'Ashley Podraza': ['6972', '13113'] });
  });

  // Self-contained (sets its own precondition) rather than relying on cross-test reset ordering.
  it('an empty object does NOT override an existing live value', () => {
    setLiveOmGroups({ 'Someone': ['1'] });
    setLiveOmGroups({});
    expect(omGroups()).toEqual({ 'Someone': ['1'] }); // still the previous live value, not reset
  });
});
