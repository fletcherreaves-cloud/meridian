// @ts-nocheck
// Owner report, 2026-12-30: the merge screen suggested two relatives at one store as duplicates. Made-up names.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { findDuplicateProfiles, nameSimilarity, FUZZY_THRESHOLD } from '../engine/profile-dedup.js';
import { buildEligibleRoster } from '../engine/time-off.js';

const P = (id, name) => ({ id, name, email: `${id}@example.com`, role: 'sm_am_dm', accessible_locs: ['1'] });
const names = (a, b, extra = {}) => findDuplicateProfiles({ profiles: [P('a', a), P('b', b)], ...extra }).length;

describe('relatives at the same store are not duplicates', () => {
  it('a shared last name does not carry two different first names over the line', () => {
    expect(nameSimilarity('Karen Featherstone', 'Kevin Featherstone')).toBeGreaterThanOrEqual(FUZZY_THRESHOLD); // the trap
    expect(names('Karen Featherstone', 'Kevin Featherstone')).toBe(0);
  });
  it('still catches the typos and the exact matches it was built for', () => {
    expect(names('Jon Fairweather', 'John Fairweather')).toBe(1);
    expect(names('Sara Fairweather', 'Sarah Fairweather')).toBe(1);
    expect(names('Miguel Fairwether', 'Miguel Fairweather')).toBe(1);
    expect(names('Miguel Fairweather', 'miguel  fairweather')).toBe(1);
  });
  it('close first names with a LifeLenz record each are two employees; one record, or none, still flags', () => {
    const two = new Map([['a', 'K1'], ['b', 'K2']]);
    expect(names('Maria Fairweather', 'Mario Fairweather')).toBe(1);
    expect(names('Maria Fairweather', 'Mario Fairweather', { lifelenzKeyById: two })).toBe(0);
    expect(names('Maria Fairweather', 'Mario Fairweather', { lifelenzKeyById: new Map([['a', 'K1']]) })).toBe(1);
    expect(names('Maria Fairweather', 'Mario Fairweather', { lifelenzKeyById: new Map([['a', 'K1'], ['b', 'k1']]) })).toBe(1);
    expect(names('Maria Fairweather', 'Maria Fairweather', { lifelenzKeyById: two })).toBe(1); // same full name: always worth a look
  });
  it('the people list supplies those records, and the Users tab passes them', () => {
    const roster = buildEligibleRoster({ profiles: [P('a', 'Maria Fairweather'), P('b', 'Mario Fairweather')],
      lifelenzRoster: [{ fullName: 'Maria Fairweather', loc: '1', personKey: 'K1', status: 'Active' }, { fullName: 'Mario Fairweather', loc: '1', personKey: 'K2', status: 'Active' }] });
    expect(roster.filter(r => r.personId).map(r => [r.personId, r.lifelenzPersonKey])).toEqual([['a', 'K1'], ['b', 'K2']]);
    expect(readFileSync('src/views/time-off.js', 'utf8')).toMatch(/findDuplicateProfiles\(\{ profiles, candidates: [^\n]*\n\s*lifelenzKeyById: new Map\(roster\.filter\(r => r\.personId && r\.lifelenzPersonKey\)/);
  });
});
