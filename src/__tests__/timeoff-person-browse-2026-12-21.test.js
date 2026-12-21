// @vitest-environment happy-dom
// @ts-nocheck
// Person Browse + forgiving name search (owner ask, 2026-12-21): "Is there any chance the search could frustrate
// someone as is and make it where they have to know the exact spelling? ... should we offer a way to search a list
// of active people through a dropdown or something? Like an advanced search option out to the side ... that allows
// selecting scope and narrowing down lists and allowing to select when the individual is found."
// Engine: nameMatches takes the query's words in any order; a typo fallback (one letter off, words of 4+ letters)
// only runs when nothing matches plainly. Render: the REAL AdminRecordVacationTab and MergeDuplicateProfilesModal
// get a Browse button whose list narrows by store and role and whose pick fills the lookup exactly as a search
// result does. Fake people only.
import { describe, it, expect, beforeAll, beforeEach, afterAll, vi } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import { createFakeTimeOffBackend } from '../test-utils/fake-time-off-supabase.js';
import { nameMatches, nameMatchesApprox, searchPeopleByName, browsePeople, browseTierOptions, foldName, suggestSyncMatch } from '../engine/time-off.js';

const H = vi.hoisted(() => ({ backend: null }));
vi.mock('@supabase/supabase-js', () => ({
  createClient: () => ({
    from: (...a) => H.backend.client.from(...a),
    rpc: (...a) => H.backend.client.rpc(...a),
    auth: {
      getUser: (...a) => H.backend.client.auth.getUser(...a),
      onAuthStateChange: (...a) => H.backend.client.auth.onAuthStateChange(...a),
    },
  }),
}));

const h = React.createElement;
let view;
beforeAll(async () => {
  vi.stubEnv('VITE_SUPABASE_URL', 'https://fake.supabase.test');
  vi.stubEnv('VITE_SUPABASE_ANON_KEY', 'fake-anon-key');
  H.backend = createFakeTimeOffBackend({}, { now: () => '2026-12-21T15:00:00.000Z' });
  view = await import('../views/time-off.js');
});
afterAll(() => { vi.unstubAllEnvs(); });
beforeEach(() => { H.backend.reset({}); H.backend.setUid('admin-1'); document.body.innerHTML = ''; });

describe('nameMatches: every word, any order', () => {
  it('finds a name with the words in a different order, accents and case ignored', () => {
    expect(nameMatches('Joann Smith', 'smith jo')).toBe(true);
    expect(nameMatches('Joann Smith', 'SMITH joann')).toBe(true);
    expect(nameMatches('José Ñúñez Example', 'nunez jose')).toBe(true);
    expect(nameMatches('Joann Smith', 'smith bo')).toBe(false); // every word must be there
  });
  it('single-word searches behave exactly as before (accent-blind substring)', () => {
    expect(nameMatches('Zükarr Example', 'Zuk')).toBe(true);
    expect(nameMatches('Joann Smith', 'ann')).toBe(true);
    expect(nameMatches('Joann Smith', 'zuk')).toBe(false);
    expect(nameMatches('Anyone', '   ')).toBe(true);
    expect(nameMatches(null, 'a')).toBe(false);
  });
  it('leaves foldName and the Sync Exceptions exact-name rule alone', () => {
    expect(foldName('Zükarr')).toBe('zukarr');
    expect(typeof suggestSyncMatch).toBe('function');
  });
});

describe('nameMatchesApprox: one letter off, words of 4+ letters', () => {
  it('catches a dropped, extra or changed letter, and a missing apostrophe', () => {
    expect(nameMatchesApprox('Zükarr Example', 'zukkarr')).toBe(true); // extra letter
    expect(nameMatchesApprox('Zükarr Example', 'zjkarr')).toBe(true);  // changed letter
    expect(nameMatchesApprox('Zükarr Example', 'exmple')).toBe(true);  // dropped letter
    expect(nameMatchesApprox("Testa O'Brienne", 'obrienne testa')).toBe(true);
    expect(nameMatchesApprox('Mary-Kate Sample', 'smple')).toBe(true); // hyphenated names split into words
  });
  it('does not stretch further than one edit, or to short words', () => {
    expect(nameMatchesApprox('Zükarr Example', 'zukrra')).toBe(false); // two edits
    expect(nameMatchesApprox('Jo Example', 'ji')).toBe(false);         // under 4 letters: must match plainly
    expect(nameMatchesApprox('Zükarr Example', 'zjkarr nobody')).toBe(false); // every word still has to land
  });
});

describe('searchPeopleByName: plain hits first, close spellings only when there are none', () => {
  const people = [{ name: 'Testa Mann' }, { name: 'Testa Man' }, { name: 'Other Person' }];
  it('returns only plain hits when any exist', () => {
    const r = searchPeopleByName(people, 'mann');
    expect(r.rows.map(p => p.name)).toEqual(['Testa Mann']);
    expect(r.approximate).toBe(false);
  });
  it('falls back to close spellings, flagged approximate', () => {
    const r = searchPeopleByName(people, 'persen');
    expect(r.rows.map(p => p.name)).toEqual(['Other Person']);
    expect(r.approximate).toBe(true);
  });
  it('an empty query returns everyone', () => {
    expect(searchPeopleByName(people, '').rows).toHaveLength(3);
  });
});

const roster = [
  { key: 'p-a', personId: 'p-a', name: 'Testa Alpha', role: 'gm', loc: '3708', provenance: 'both' },
  { key: 'p-c', personId: 'p-c', name: 'Testa Charlie', role: 'manager', jobTitleCode: '00647', loc: '3708', provenance: 'both' },
  { key: 'p-b', personId: 'p-b', name: 'Testa Bravo', role: 'gm', loc: '5183', provenance: 'both' },
  { key: 'p-u', personId: 'p-u', name: 'Testa Zükarr', role: 'area_supervisor', loc: null, accessibleLocs: ['5183'], provenance: 'both' },
  { key: 'p-gone', personId: 'p-gone', name: 'Testa Gone', role: 'gm', loc: '3708', provenance: 'both' },
];

describe('browsePeople / browseTierOptions', () => {
  it('lists everyone A to Z, narrowed by store scope, role and name', () => {
    expect(browsePeople(roster).rows.map(r => r.personId)).toEqual(['p-a', 'p-b', 'p-c', 'p-gone', 'p-u']);
    expect(browsePeople(roster, { scopeLocs: ['3708'] }).rows.map(r => r.personId)).toEqual(['p-a', 'p-c', 'p-gone']);
    expect(browsePeople(roster, { scopeLocs: ['5183'] }).rows.map(r => r.personId)).toEqual(['p-b', 'p-u']); // supervisor counts via the stores they cover
    expect(browsePeople(roster, { tier: 'Shift Manager' }).rows.map(r => r.personId)).toEqual(['p-c']);
    expect(browsePeople(roster, { scopeLocs: ['3708'], query: 'alpha testa' }).rows.map(r => r.personId)).toEqual(['p-a']);
  });
  it('offers only roles somebody has, in roster order', () => {
    expect(browseTierOptions(roster)).toEqual(['General Manager', 'Shift Manager', 'Supervisor']);
  });
});

// ── Render ───────────────────────────────────────────────────────────────────────────────────────
const settle = () => act(async () => { await new Promise(r => setTimeout(r, 0)); });
async function mount(el) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => { root.render(el); });
  await settle();
  return container;
}
const q = (c, sel) => c.querySelector(sel);
const qa = (c, sel) => [...c.querySelectorAll(sel)];
async function type(el, value) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
async function choose(sel, value) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(sel, value);
    sel.dispatchEvent(new Event('change', { bubbles: true }));
  });
}
const click = async el => { await act(async () => { el.click(); }); await settle(); };
const browseIds = c => qa(c, '[data-browse-row]').map(r => r.getAttribute('data-browse-row'));
const scopeSelect = c => qa(c, '[data-person-browse] select').find(s => !s.hasAttribute('data-browse-tier'));

const recordVacation = () => h(view.AdminRecordVacationTab, {
  roster, pendingInvites: [{ email: 'staged.only@example.test', name: 'Testa Staged', status: 'staged', loc: '3708', role: 'manager' }],
  profiles: [], accountStatus: [{ personId: 'p-gone', status: 'deactivated' }], balances: [], requests: [], policies: null,
  me: { id: 'admin-1', name: 'Test Admin' }, onChanged: () => {},
});

describe('Record Vacation: Browse beside the lookup', () => {
  it('lists every active person (not capped, no deactivated or staged-only rows), narrows by store and role, and a click picks them', async () => {
    const c = await mount(recordVacation());
    expect(q(c, '[data-person-browse]')).toBeNull();
    await click(q(c, '[data-rv-browse]'));
    expect(browseIds(c)).toEqual(['p-a', 'p-b', 'p-c', 'p-u']);

    await choose(scopeSelect(c), 'store:3708');
    expect(browseIds(c)).toEqual(['p-a', 'p-c']);
    await choose(q(c, '[data-browse-tier]'), 'Shift Manager');
    expect(browseIds(c)).toEqual(['p-c']);
    await choose(q(c, '[data-browse-tier]'), 'all');
    await type(q(c, '[data-browse-search]'), 'alfa'); // close spelling of "Alpha"? no: two edits -- nobody
    expect(browseIds(c)).toEqual([]);
    await type(q(c, '[data-browse-search]'), 'alpa'); // one letter off "alpha"
    expect(browseIds(c)).toEqual(['p-a']);
    await type(q(c, '[data-browse-search]'), '');

    await click(q(c, '[data-browse-row="p-c"]'));
    expect(q(c, '[data-rv-person]').getAttribute('data-rv-person')).toBe('p-c');
    expect(q(c, '[data-person-browse]')).toBeNull();
    expect(q(c, '[data-rv-search]')).toBeNull();
  });

  it('the search box takes words in any order, and offers close spellings when nothing matches exactly', async () => {
    const c = await mount(recordVacation());
    await type(q(c, '[data-rv-search]'), 'charlie testa');
    expect(qa(c, '[data-rv-result]').map(r => r.getAttribute('data-rv-result'))).toEqual(['p-c']);
    expect(q(c, '[data-rv-approx]')).toBeNull();
    await type(q(c, '[data-rv-search]'), 'zukar');
    expect(qa(c, '[data-rv-result]').map(r => r.getAttribute('data-rv-result'))).toEqual(['p-u']);
    await type(q(c, '[data-rv-search]'), 'charly');
    expect(qa(c, '[data-rv-result]').map(r => r.getAttribute('data-rv-result'))).toEqual([]);
    await type(q(c, '[data-rv-search]'), 'charle');
    expect(qa(c, '[data-rv-result]').map(r => r.getAttribute('data-rv-result'))).toEqual(['p-c']);
    expect(q(c, '[data-rv-approx]')).not.toBeNull();
  });
});

describe('Merge Duplicate Profiles: Browse beside each manual picker', () => {
  const profiles = [
    { id: 'p-a', name: 'Testa Alpha', email: 'alpha@example.test', role: 'gm', accessible_locs: ['3708'] },
    { id: 'p-a2', name: 'Testa Alpha', email: 'alpha2@example.test', role: 'manager', accessible_locs: null },
    { id: 'p-b', name: 'Testa Bravo', email: 'bravo@example.test', role: 'gm', accessible_locs: ['5183'] },
    { id: 'p-x', name: 'Testa Merged', email: 'x@example.test', role: 'gm', merged_into: 'p-a', accessible_locs: ['3708'] },
    { id: 'p-d', name: 'Testa Disabled', email: 'd@example.test', role: 'gm', disabled_at: '2026-12-01T00:00:00Z', accessible_locs: ['3708'] },
  ];
  const mergeRoster = [{ key: 'p-a2', personId: 'p-a2', name: 'Testa Alpha', role: 'manager', loc: '3708' }];

  it('lists only pickable profiles, narrows by store, fills the side it was opened from, and the other side leaves that person out', async () => {
    const c = await mount(h(view.MergeDuplicateProfilesModal, { profiles, roster: mergeRoster, pairs: [], onChanged: () => {}, onClose: () => {} }));
    await click(q(c, '[data-merge-browse="A"]'));
    expect(browseIds(c)).toEqual(['p-a', 'p-a2', 'p-b']);
    await choose(scopeSelect(c), 'store:5183');
    expect(browseIds(c)).toEqual(['p-b']);
    await choose(scopeSelect(c), 'store:3708');
    expect(browseIds(c)).toEqual(['p-a', 'p-a2']); // p-a2 has no store scope of its own; its roster row puts it at 3708
    await click(q(c, '[data-browse-row="p-a2"]'));
    expect(q(c, '[data-person-browse]')).toBeNull();
    expect(q(c, '[data-merge-search="A"]')).toBeNull(); // side A now shows the pick instead of a search box
    expect(c.textContent).toContain('Testa Alpha');

    await click(q(c, '[data-merge-browse="B"]'));
    expect(browseIds(c)).toEqual(['p-a', 'p-b']);
  });

  it('the typed search on each side also takes words in any order', async () => {
    const c = await mount(h(view.MergeDuplicateProfilesModal, { profiles, roster: mergeRoster, pairs: [], onChanged: () => {}, onClose: () => {} }));
    await type(q(c, '[data-merge-search="B"]'), 'bravo testa');
    expect(c.textContent).toContain('Testa Bravo (bravo@example.test)');
  });
});
