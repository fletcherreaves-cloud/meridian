// @ts-nocheck
// dispatch 2026-10-14 (Lindsay 18213 -> 44689 relocation, owner: "give me a way to toggle it or
// set it when needed") -- storeLifecycle: a settable {loc: closedDate} map + isStoreClosedOn/
// activeStoreIds resolvers (constants.js), wired into Smart Targets' roster (the first real
// consumer; see src/features/smart-targets.js's own comment on why it's scoped to just this one
// consumer rather than a sweep of every STORE_NAMES-reading call site in the app).
import { describe, it, expect, afterEach } from 'vitest';
import {
  isStoreClosedOn, activeStoreIds, setLiveStoreLifecycle,
  doGroups, omGroups, operatorGroups, supervisorGroups,
  setLiveDoGroups, setLiveOmGroups, setLiveOperators, setLiveAssignments,
} from '../constants.js';

describe('isStoreClosedOn()', () => {
  it('a store with no entry in storeLifecycle is never closed', () => {
    expect(isStoreClosedOn('18213', {}, '2099-01-01')).toBe(false);
    expect(isStoreClosedOn('18213', { '44689': '2026-11-14' }, '2099-01-01')).toBe(false);
  });
  it('closed as of its closedDate, not before', () => {
    const lifecycle = { '18213': '2026-11-10' };
    expect(isStoreClosedOn('18213', lifecycle, '2026-11-09')).toBe(false);
    expect(isStoreClosedOn('18213', lifecycle, '2026-11-10')).toBe(true);
    expect(isStoreClosedOn('18213', lifecycle, '2026-11-11')).toBe(true);
  });
  it('a future closedDate lets the owner set it ahead of time without it applying early -- "time it right" without a same-day toggle', () => {
    const lifecycle = { '18213': '2026-11-10' };
    expect(isStoreClosedOn('18213', lifecycle, '2026-10-14')).toBe(false); // set weeks ahead, not yet effective
  });
  it('unpads a zero-padded loc the same way whoRan/groupsAt do', () => {
    expect(isStoreClosedOn('018213', { '18213': '2026-11-10' }, '2026-11-10')).toBe(true);
  });
});

describe('activeStoreIds()', () => {
  it('drops a closed-as-of-date store, keeps everything else', () => {
    const lifecycle = { '18213': '2026-11-10' };
    const ids = ['3708', '18213', '44689'];
    expect(activeStoreIds(ids, lifecycle, '2026-11-10')).toEqual(['3708', '44689']);
    expect(activeStoreIds(ids, lifecycle, '2026-11-09')).toEqual(['3708', '18213', '44689']);
  });
  it('accepts {loc,...} objects, not just bare id strings', () => {
    const lifecycle = { '18213': '2026-11-10' };
    const rows = [{ loc: '3708' }, { loc: '18213' }];
    expect(activeStoreIds(rows, lifecycle, '2026-11-10')).toEqual([{ loc: '3708' }]);
  });
  it('an empty storeLifecycle (the default) filters nothing -- no behavior change for every store today', () => {
    expect(activeStoreIds(['3708', '18213'], {}, '2026-11-10')).toEqual(['3708', '18213']);
  });
});

// setLiveStoreLifecycle()/_filterClosedFromGroups (2026-12-12 follow-on) -- the "current org"
// accessors (doGroups/omGroups/operatorGroups/supervisorGroups) each filter a closed store out of
// every group's loc array, instead of needing a hand-edit to the underlying map every time a
// store closes (see each accessor's own comment, and constants.js's setLiveStoreLifecycle header,
// for the real 18213 incident this closes).
describe('setLiveStoreLifecycle() -- closed-store filtering on the "current org" accessors', () => {
  afterEach(() => {
    // Reset every live singleton this block touches so later test files see a clean slate --
    // same convention dispatch-224-operator-plumbing.test.js and
    // dispatch-timeoff-do-om-live-plumbing-2026-12-06.test.js already use for their own setters.
    setLiveStoreLifecycle({ '__reset__': '2000-01-01' }); // non-empty placeholder the real app never uses
    setLiveDoGroups(null); setLiveOmGroups(null); setLiveOperators(null); setLiveAssignments(null);
  });

  it('doGroups()/omGroups()/operatorGroups() drop a closed store out of whichever name lists it', () => {
    setLiveDoGroups({ 'Test DO': ['3708', '18213', '44689'] });
    setLiveOmGroups({ 'Test OM': ['3708', '18213'] });
    setLiveOperators({ 'Test Op': ['18213', '44689'] });
    setLiveStoreLifecycle({ '18213': '2026-11-10' });
    expect(doGroups()).toEqual({ 'Test DO': ['3708', '44689'] });
    expect(omGroups()).toEqual({ 'Test OM': ['3708'] });
    expect(operatorGroups()).toEqual({ 'Test Op': ['44689'] });
  });

  it('supervisorGroups() (the effective-dated timeline) filters the same way', () => {
    setLiveAssignments([
      { loc: '3708', supervisor: 'Test AS', start: '' },
      { loc: '18213', supervisor: 'Test AS', start: '' },
    ]);
    setLiveStoreLifecycle({ '18213': '2026-11-10' });
    expect(supervisorGroups()).toEqual({ 'Test AS': ['3708'] });
  });

  it('an EMPTY object now CLEARS the live storeLifecycle (Duet card 5 review: clearing the last closure in Settings must take effect); null/undefined are ignored', () => {
    setLiveStoreLifecycle({ '18213': '2026-11-10' });
    setLiveStoreLifecycle(undefined);
    setLiveStoreLifecycle(null);
    setLiveDoGroups({ 'Test DO': ['3708', '18213'] });
    expect(doGroups()).toEqual({ 'Test DO': ['3708'] });           // null/undefined never clear it
    setLiveStoreLifecycle({});
    expect(doGroups()).toEqual({ 'Test DO': ['3708', '18213'] });  // {} is a real value: no store has closed
  });
});
