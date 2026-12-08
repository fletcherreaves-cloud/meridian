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
  // Reset doGroups to the seed so later tests in this file see DEF_SETTINGS.doGroups again --
  // setLiveDoGroups() only overrides when handed a non-empty object, so passing the (non-empty)
  // seed genuinely clears any prior test's live override rather than leaving it in place.
  setLiveDoGroups(DEF_SETTINGS.doGroups);
  // omGroups has NO equivalent reset: its own seed is `{}`, and setLiveOmGroups({}) is
  // deliberately a no-op (same guard every live-singleton in this app shares) -- there is no way
  // to force _liveOmGroups back to "unset" from outside constants.js. This is a real, pre-existing
  // limitation of the live-singleton pattern itself (shared with operatorGroups/supervisorGroups),
  // not something introduced here. Worked around by ordering: every test in this file that sets a
  // live omGroups override runs in the LAST describe block, after the "seed default" assertions
  // that need the real empty state -- do not reorder those blocks.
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

describe('omGroups() -- seed default (empty scaffold)', () => {
  it('returns DEF_SETTINGS.omGroups ({}) before any live value is set -- an honest empty scope, not a fabricated name', () => {
    setLiveOmGroups(null);
    expect(omGroups()).toBe(DEF_SETTINGS.omGroups);
    expect(omGroups()).toEqual({});
  });
});

describe('setLiveOmGroups() -- live override (e.g. once the owner populates it via Settings)', () => {
  it('a live value replaces the empty seed once the owner adds real OM data', () => {
    setLiveOmGroups({ 'Ashley Podraza': ['6972', '13113'] });
    expect(omGroups()).toEqual({ 'Ashley Podraza': ['6972', '13113'] });
  });

  // Self-contained (sets its own precondition) rather than relying on cross-test reset -- there is
  // no way to reset _liveOmGroups back to "unset" once any test sets it (see this file's own
  // afterEach comment on why omGroups' empty seed makes that impossible), so this test must not
  // assume what the previous test left behind.
  it('an empty object does NOT override an existing live value', () => {
    setLiveOmGroups({ 'Someone': ['1'] });
    setLiveOmGroups({});
    expect(omGroups()).toEqual({ 'Someone': ['1'] }); // still the previous live value, not reset
  });
});
