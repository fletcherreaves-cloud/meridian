// @ts-nocheck
// mergeOrgEventsIntoLocalDayMap (src/engine/events-import.js) — owner's live startup trace
// (2026-12-09) caught App.js's org-events hydration effect throwing QuotaExceededError on
// `localStorage.setItem('mf_events', ...)`: loadOrgEvents() fetches every org_events row ever
// (unbounded), and a district-wide event fans out into one entry per store it scopes to, so the
// local day-map cache this hydration writes into had been growing without limit since day one.
//
// Fix: bound what gets merged INTO the local cache to a window (trailing ~18mo / leading ~12mo
// in the real App.js caller) and prune any previously-cached cloud entry that's aged out of it.
// `ds.orgEventRows` (the full, unbounded array App.js also keeps for Signals' "Logged Events"
// correlation) is untouched by any of this — only the local day-map cache is windowed.
import { describe, it, expect } from 'vitest';
import { mergeOrgEventsIntoLocalDayMap } from '../engine/events-import.js';

const WIN = { windowStartKey: '2026-06-01', windowEndKey: '2027-06-01' };

function cloudEntry(label) {
  return { type: 'event', label, note: label, icon: '📌', source: 'Bulk Import', orgSourced: true, orgEventId: 1 };
}
function handEntry(label) {
  return { type: 'event', label, note: label, icon: '📌', source: 'manual' };
}

describe('mergeOrgEventsIntoLocalDayMap', () => {
  it('adds a cloud entry for an empty slot inside the window', () => {
    const cloudMap = { '3708': { '2026-12-15': cloudEntry('Christmas') } };
    const { map, added, refreshed, pruned } = mergeOrgEventsIntoLocalDayMap({}, cloudMap, WIN);
    expect(map['3708']['2026-12-15'].label).toBe('Christmas');
    expect(added).toBe(1); expect(refreshed).toBe(0); expect(pruned).toBe(0);
  });

  it('drops a cloud entry entirely when its date falls outside the window', () => {
    const cloudMap = { '3708': { '2020-01-01': cloudEntry('Ancient event') } };
    const { map, added, pruned } = mergeOrgEventsIntoLocalDayMap({}, cloudMap, WIN);
    expect(map['3708']?.['2020-01-01']).toBeUndefined();
    expect(added).toBe(0); expect(pruned).toBe(0);
  });

  it('never clobbers a hand-entered local event, even on the same day a cloud entry targets', () => {
    const cur = { '3708': { '2026-12-15': handEntry('My own note') } };
    const cloudMap = { '3708': { '2026-12-15': cloudEntry('Christmas') } };
    const { map, added, refreshed } = mergeOrgEventsIntoLocalDayMap(cur, cloudMap, WIN);
    expect(map['3708']['2026-12-15'].label).toBe('My own note');
    expect(added).toBe(0); expect(refreshed).toBe(0);
  });

  it('refreshes a previously orgSourced entry with the latest cloud value', () => {
    const cur = { '3708': { '2026-12-15': cloudEntry('Christmas (old label)') } };
    const cloudMap = { '3708': { '2026-12-15': cloudEntry('Christmas') } };
    const { map, refreshed } = mergeOrgEventsIntoLocalDayMap(cur, cloudMap, WIN);
    expect(map['3708']['2026-12-15'].label).toBe('Christmas');
    expect(refreshed).toBe(1);
  });

  it('prunes a previously-cached orgSourced entry that has since aged out of the window', () => {
    const cur = { '3708': { '2020-01-01': cloudEntry('Stale cached cloud event') } };
    const { map, pruned } = mergeOrgEventsIntoLocalDayMap(cur, {}, WIN);
    expect(map['3708']['2020-01-01']).toBeUndefined();
    expect(pruned).toBe(1);
  });

  it('never prunes a hand-entered event, no matter how far outside the window', () => {
    const cur = { '3708': { '2019-01-01': handEntry('Old hand-entered note') } };
    const { map, pruned } = mergeOrgEventsIntoLocalDayMap(cur, {}, WIN);
    expect(map['3708']['2019-01-01'].label).toBe('Old hand-entered note');
    expect(pruned).toBe(0);
  });

  it('does not mutate the input `cur` object (pure function)', () => {
    const cur = { '3708': { '2026-12-15': handEntry('Untouched') } };
    const frozenCopy = JSON.parse(JSON.stringify(cur));
    mergeOrgEventsIntoLocalDayMap(cur, { '3708': { '2026-12-20': cloudEntry('New') } }, WIN);
    expect(cur).toEqual(frozenCopy);
  });

  it('a district-wide event fanned out across many stores is bounded the same way per store', () => {
    const cloudMap = {
      '3708': { '2026-12-15': cloudEntry('District meeting') },
      '6972': { '2026-12-15': cloudEntry('District meeting') },
      '5183': { '2020-01-01': cloudEntry('Old district meeting') },
    };
    const { map, added } = mergeOrgEventsIntoLocalDayMap({}, cloudMap, WIN);
    expect(added).toBe(2);
    expect(map['3708']['2026-12-15'].label).toBe('District meeting');
    expect(map['6972']['2026-12-15'].label).toBe('District meeting');
    expect(map['5183']?.['2020-01-01']).toBeUndefined();
  });
});
