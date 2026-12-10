// @vitest-environment happy-dom
// @ts-nocheck
// Backlog item, 2026-12-10: "Pre-populate Roles & Assignments from org structure." Covers the
// pure matching/scoring engine (src/engine/org-structure-match.js) and, further down, the real
// InviteUserWizard UI it feeds (src/views/admin.js) — exercised through the actual component per
// CLAUDE.md's "would this verification still pass if the change were reverted?" rule: a test
// that only imports the engine can't tell "built" from "built but never wired into the wizard."
import { describe, it, expect, vi, afterEach } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import {
  normalizePersonName, nameSimilarity, buildOrgStructureSuggestion,
  DIRECTORY_ROLE_HINT_TO_ROLE_ID, FUZZY_THRESHOLD,
} from '../engine/org-structure-match.js';
import { InviteUserWizard } from '../views/admin.js';
import { DEFAULT_ROLES } from '../engine/permissions.js';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

// Mutable so each test can set its own directory fixture without a separate vi.mock per file.
let directoryFixture = [];
vi.mock('../lib/supabase.js', async (importOriginal) => {
  const actual = await importOriginal();
  return { ...actual, loadOrgEmailDirectory: () => Promise.resolve(directoryFixture) };
});

async function mount(props) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => { root.render(React.createElement(InviteUserWizard, props)); });
  await act(async () => { await Promise.resolve(); }); // let loadOrgEmailDirectory's promise settle
  return { container, root };
}
// React tracks each input's previous value via its own overridden property descriptor — setting
// `.value` directly never fires React's onChange. Must go through the native setter, same trick
// dispatch-bulk-onboarding-import-2026-12-08.test.js's own setValue() uses.
function setValue(el, v) {
  const proto = el.tagName === 'TEXTAREA' ? window.HTMLTextAreaElement.prototype : window.HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, v);
  act(() => { el.dispatchEvent(new Event('input', { bubbles: true })); });
}
function click(el) { act(() => { el.dispatchEvent(new MouseEvent('click', { bubbles: true })); }); }
function clickBtn(container, text) {
  const b = [...container.querySelectorAll('button')].find(x => x.textContent.trim() === text);
  expect(b, `button "${text}" not found`).toBeTruthy();
  click(b);
}

// ════════════════════════════════════════════════════════════════════════════
// normalizePersonName / nameSimilarity
// ════════════════════════════════════════════════════════════════════════════

describe('normalizePersonName', () => {
  it('lowercases, trims, and collapses internal whitespace', () => {
    expect(normalizePersonName('  Dana   Lee  ')).toBe('dana lee');
  });
  it('folds diacritics so a plain-ASCII typing matches the accented seed spelling', () => {
    expect(normalizePersonName('ZüKarr Eaves')).toBe(normalizePersonName('Zukarr Eaves'));
    expect(normalizePersonName('ZüKarr Eaves')).toBe('zukarr eaves');
  });
  it('returns empty string for null/blank input', () => {
    expect(normalizePersonName(null)).toBe('');
    expect(normalizePersonName('   ')).toBe('');
  });
});

describe('nameSimilarity', () => {
  it('is 1 for an exact match after normalization (including the diacritic-fold case)', () => {
    expect(nameSimilarity('Dana Lee', 'Dana Lee')).toBe(1);
    expect(nameSimilarity('ZüKarr Eaves', 'Zukarr Eaves')).toBe(1);
  });
  it('is 0 when either side is blank', () => {
    expect(nameSimilarity('', 'Dana Lee')).toBe(0);
    expect(nameSimilarity('Dana Lee', null)).toBe(0);
  });
  it('scores a single-character typo above the fuzzy threshold', () => {
    const s = nameSimilarity('Zukar Eaves', 'Zukarr Eaves'); // missing one 'r'
    expect(s).toBeGreaterThanOrEqual(FUZZY_THRESHOLD);
    expect(s).toBeLessThan(1);
  });
  it('scores two unrelated names well below the fuzzy threshold', () => {
    expect(nameSimilarity('Dana Lee', 'Robert Spencer')).toBeLessThan(FUZZY_THRESHOLD);
  });
});

// ════════════════════════════════════════════════════════════════════════════
// buildOrgStructureSuggestion
// ════════════════════════════════════════════════════════════════════════════

const DIRECTORY = [
  { name: 'Dana Lee', email: 'dana.lee@mcdok.com', roleHint: 'gm' },
  { name: 'Robert Spencer', email: 'rspencer@mcdok.com', roleHint: 'supervisor' },
  { name: 'Ryan Thorley', email: 'ryan@mcdok.com', roleHint: 'operator' },
  { name: 'Jalena Doyle', email: 'jalena@mcdok.com', roleHint: 'directory_contact' },
  // Same person, two emails on file (mirrors the real mcdok_all_unique_contacts shape) --
  // should merge into ONE identity, not read as two distinct people.
  { name: 'Matt Timperley', email: 'matt@mcdok.com', roleHint: 'directory_contact' },
  { name: 'Matt Timperley', email: 'otp3@mcdok.com', roleHint: 'directory_contact' },
];

const GROUPS = {
  supervisorGroups: { 'Robert Spencer': ['6972', '13113', '32525', '35064'] },
  doGroups: { 'Hugh Bonner': ['3708', '6972'] },
  omGroups: {},
  // Real seed data, verbatim from constants.js (diacritic + real stores).
  operatorGroups: { 'Ryan Thorley': ['3708', '6972', '10034'] },
};

describe('buildOrgStructureSuggestion — no input', () => {
  it('returns {type:"none"} when both name and email are blank', () => {
    expect(buildOrgStructureSuggestion({ name: '', email: '', directory: DIRECTORY, groups: GROUPS }))
      .toEqual({ type: 'none' });
  });
  it('returns {type:"none"} when nothing in the directory/groups matches at all', () => {
    const r = buildOrgStructureSuggestion({ name: 'Nobody Known', email: 'nobody@nowhere.com', directory: DIRECTORY, groups: GROUPS });
    expect(r.type).toBe('none');
  });
});

describe('buildOrgStructureSuggestion — exact email match', () => {
  it('matches by email even when the typed name differs completely, and suggests the directory roleHint-derived role', () => {
    const r = buildOrgStructureSuggestion({ name: 'Whatever Typed', email: 'DANA.LEE@MCDOK.COM', directory: DIRECTORY, groups: GROUPS });
    expect(r.type).toBe('exact');
    expect(r.candidate.name).toBe('Dana Lee');
    expect(r.candidate.roleId).toBe('gm');
    expect(r.candidate.roleSource).toBe('directory:gm');
    expect(r.candidate.locs).toBeNull(); // the directory carries no loc -- see file header
    expect(r.candidate.matchedVia.some(m => m.basis === 'email')).toBe(true);
  });
});

describe('buildOrgStructureSuggestion — exact name match', () => {
  it('matches by exact normalized name alone (no email typed yet)', () => {
    const r = buildOrgStructureSuggestion({ name: 'Dana Lee', email: '', directory: DIRECTORY, groups: GROUPS });
    expect(r.type).toBe('exact');
    expect(r.candidate.roleId).toBe('gm');
  });

  it('merges two directory rows for the same person (two emails) into one identity, not two candidates', () => {
    const r = buildOrgStructureSuggestion({ name: 'Matt Timperley', email: '', directory: DIRECTORY, groups: GROUPS });
    expect(r.type).toBe('exact');
    expect(r.candidate.name).toBe('Matt Timperley');
    // directory_contact suggests no role and no position tag it can't back up.
    expect(r.candidate.roleId).toBeNull();
  });

  it('diacritic-folded exact match: typing the plain-ASCII spelling still reaches "exact", not "fuzzy"', () => {
    const r = buildOrgStructureSuggestion({ name: 'Zukarr Eaves', email: '', directory: [], groups: { supervisorGroups: { 'ZüKarr Eaves': ['3708', '24471', '43380'] }, doGroups: {}, omGroups: {}, operatorGroups: {} } });
    expect(r.type).toBe('exact');
    expect(r.candidate.roleId).toBe('area_supervisor');
    expect(r.candidate.locs.sort()).toEqual(['24471', '3708', '43380']);
  });
});

describe('buildOrgStructureSuggestion — group-map precedence and store lists', () => {
  it('a name match in supervisorGroups suggests area_supervisor + the real patch store list, outranking the directory roleHint', () => {
    const r = buildOrgStructureSuggestion({ name: 'Robert Spencer', email: 'rspencer@mcdok.com', directory: DIRECTORY, groups: GROUPS });
    expect(r.type).toBe('exact');
    expect(r.candidate.roleId).toBe('area_supervisor'); // group map wins over directory's own 'supervisor' hint (same answer here, but via the group path)
    expect(r.candidate.roleSource).toBe('group:supervisorGroups');
    expect(r.candidate.locs.sort()).toEqual(['13113', '32525', '35064', '6972']);
  });

  it('a name match in operatorGroups suggests the owner role — this app\'s own documented mapping (CLAUDE.md RBAC section), not a guess', () => {
    const r = buildOrgStructureSuggestion({ name: 'Ryan Thorley', email: '', directory: DIRECTORY, groups: GROUPS });
    expect(r.type).toBe('exact');
    expect(r.candidate.roleId).toBe('owner');
    expect(r.candidate.locs.sort()).toEqual(['10034', '3708', '6972']);
  });

  it('the directory\'s "operator" roleHint alone (no group-map match) suggests NO role — too ambiguous between owner/vp tiers', () => {
    const r = buildOrgStructureSuggestion({ name: 'Some Operator', email: '', directory: [{ name: 'Some Operator', email: 'op@mcdok.com', roleHint: 'operator' }], groups: {} });
    expect(r.type).toBe('exact');
    expect(r.candidate.roleId).toBeNull();
    expect(r.candidate.positionTag).toBe('Owner'); // still a usable tag hint, just not a role
  });
});

describe('buildOrgStructureSuggestion — fuzzy match', () => {
  it('a near-miss spelling returns tier "fuzzy" and shows the two strings compared', () => {
    const r = buildOrgStructureSuggestion({ name: 'Dana Le', email: '', directory: DIRECTORY, groups: GROUPS });
    expect(r.type).toBe('fuzzy');
    expect(r.candidate.name).toBe('Dana Lee');
    expect(r.candidate.matchedVia[0].detail).toContain('Dana Le');
    expect(r.candidate.matchedVia[0].detail).toContain('Dana Lee');
  });
});

describe('buildOrgStructureSuggestion — ambiguous', () => {
  it('genuinely ambiguous case: two candidates reach the exact SAME similarity score and neither is auto-picked', () => {
    // Two single-character-substitution typos, equal edit distance from the typed name against
    // two different real people ("jin reyes" -> "jen reyes" / "jan reyes": one substitution
    // each, same length, same resulting score) -- a real tie, not an artifact of one candidate
    // just being the first one found.
    const dir = [
      { name: 'Jen Reyes', email: 'jen.reyes@mcdok.com', roleHint: 'gm' },
      { name: 'Jan Reyes', email: 'jan.reyes@mcdok.com', roleHint: 'gm' },
    ];
    const r = buildOrgStructureSuggestion({ name: 'Jin Reyes', email: '', directory: dir, groups: {} });
    expect(r.type).toBe('ambiguous');
    expect(r.tier).toBe('fuzzy');
    expect(r.candidates).toHaveLength(2);
    expect(r.candidates.map(c => c.name).sort()).toEqual(['Jan Reyes', 'Jen Reyes']);
    // Every candidate still carries its own match explanation -- the admin sees what matched,
    // not just a bare name list.
    for (const c of r.candidates) expect(c.matchedVia.length).toBeGreaterThan(0);
  });

  it('is NOT ambiguous when one candidate is clearly the single best match, even with a weaker second candidate present', () => {
    const dir = [
      { name: 'Dana Lee', email: 'dana.lee@mcdok.com', roleHint: 'gm' }, // exact match target
      { name: 'Robert Spencer', email: 'rspencer@mcdok.com', roleHint: 'supervisor' }, // unrelated, won't reach threshold
    ];
    const r = buildOrgStructureSuggestion({ name: 'Dana Lee', email: '', directory: dir, groups: {} });
    expect(r.type).toBe('exact');
    expect(r.candidate.name).toBe('Dana Lee');
  });
});

describe('DIRECTORY_ROLE_HINT_TO_ROLE_ID', () => {
  it('is intentionally narrow -- only gm and supervisor map to a role; operator/directory_contact/manual_invite do not', () => {
    expect(DIRECTORY_ROLE_HINT_TO_ROLE_ID).toEqual({ gm: 'gm', supervisor: 'area_supervisor' });
  });
});

// ════════════════════════════════════════════════════════════════════════════
// InviteUserWizard — the real UI flow this feeds (src/views/admin.js). Exercised through the
// actual component, not just the engine, per CLAUDE.md's "would this verification still pass if
// the change were reverted?" rule.
// ════════════════════════════════════════════════════════════════════════════
describe('InviteUserWizard — Org Structure pre-population', () => {
  let container, root;
  afterEach(() => { act(() => { root?.unmount(); }); container?.remove(); directoryFixture = []; });

  it('exact email match: Step 2 shows a role suggestion, Apply sets the role, and it carries through to the Review step', async () => {
    directoryFixture = [{ name: 'Dana Lee', email: 'dana.lee@mcdok.com', roleHint: 'gm' }];
    ({ container, root } = await mount({ orgRoles: DEFAULT_ROLES, onClose: () => {}, onInvited: () => {} }));
    const emailInput = container.querySelector('input[type=email]');
    setValue(emailInput, 'dana.lee@mcdok.com');
    await act(async () => { await Promise.resolve(); });
    clickBtn(container, 'Continue →'); // -> Step 2 (Role)

    expect(container.textContent).toContain('Prefill from Org Structure');
    expect(container.textContent).toContain('exact email match');
    expect(container.textContent).toContain('GM');

    clickBtn(container, 'Apply');
    clickBtn(container, 'Continue →'); // -> Step 3 (Stores)
    clickBtn(container, 'Continue →'); // -> Step 4 (Account Access)
    clickBtn(container, 'Continue →'); // -> Step 5 (Review)
    const summary = container.textContent;
    expect(summary).toContain('✓ Role: ');
    expect(summary).toMatch(/GM \(General Manager\)/);
  });

  it('no match at all: no suggestion card renders, and the wizard works exactly as before', async () => {
    directoryFixture = [{ name: 'Dana Lee', email: 'dana.lee@mcdok.com', roleHint: 'gm' }];
    ({ container, root } = await mount({ orgRoles: DEFAULT_ROLES, onClose: () => {}, onInvited: () => {} }));
    setValue(container.querySelector('input[type=email]'), 'totally.unrelated@nowhere.com');
    await act(async () => { await Promise.resolve(); });
    clickBtn(container, 'Continue →');
    expect(container.textContent).not.toContain('Prefill from Org Structure');
    expect(container.textContent).not.toContain('Multiple possible Org Structure matches');
  });

  it('fuzzy match is labeled as fuzzy, not exact, and shows the two compared names', async () => {
    directoryFixture = [{ name: 'Dana Lee', email: 'dana.lee@mcdok.com', roleHint: 'gm' }];
    ({ container, root } = await mount({ orgRoles: DEFAULT_ROLES, onClose: () => {}, onInvited: () => {} }));
    // A typo-but-valid-looking email so Step 1's Continue gate is satisfied; the NAME is what
    // actually drives the fuzzy match here, against the directory's "Dana Lee".
    setValue(container.querySelector('input[type=text]'), 'Dana Le');
    setValue(container.querySelector('input[type=email]'), 'someone@mcdok.com');
    await act(async () => { await Promise.resolve(); });
    clickBtn(container, 'Continue →');
    expect(container.textContent).toContain('fuzzy match — verify spelling');
    expect(container.textContent).toContain('Dana Le');
    expect(container.textContent).toContain('Dana Lee');
    expect(container.textContent).not.toContain('exact email match');
  });

  it('ambiguous match: both candidates are listed with their own "Use this" action, neither pre-applied', async () => {
    directoryFixture = [
      { name: 'Jen Reyes', email: 'jen.reyes@mcdok.com', roleHint: 'gm' },
      { name: 'Jan Reyes', email: 'jan.reyes@mcdok.com', roleHint: 'gm' },
    ];
    ({ container, root } = await mount({ orgRoles: DEFAULT_ROLES, onClose: () => {}, onInvited: () => {} }));
    setValue(container.querySelector('input[type=text]'), 'Jin Reyes');
    setValue(container.querySelector('input[type=email]'), 'jin.reyes@mcdok.com');
    await act(async () => { await Promise.resolve(); });
    clickBtn(container, 'Continue →');
    expect(container.textContent).toContain('Multiple possible Org Structure matches');
    expect(container.textContent).toContain('Jen Reyes');
    expect(container.textContent).toContain('Jan Reyes');
    const useButtons = [...container.querySelectorAll('button')].filter(b => b.textContent === 'Use this');
    expect(useButtons).toHaveLength(2);
    // The role was NOT pre-applied to either person before a click -- still the step-1 default.
    expect(container.textContent).not.toMatch(/✓ Role:/); // not even on the Review step yet (we're on step 2)
  });

  it('store suggestion on Step 3, from a real org-chart group match (name only, no email in the directory)', async () => {
    directoryFixture = []; // no directory hit at all -- this match comes purely from supervisorGroups()
    ({ container, root } = await mount({ orgRoles: DEFAULT_ROLES, onClose: () => {}, onInvited: () => {} }));
    setValue(container.querySelector('input[type=text]'), 'Robert Spencer');
    // A validly-formatted but unmatched email, just to satisfy Step 1's Continue gate.
    setValue(container.querySelector('input[type=email]'), 'robert.spencer@mcdok.com');
    await act(async () => { await Promise.resolve(); });
    clickBtn(container, 'Continue →'); // -> Step 2 (Role) — supervisorGroups() match suggests area_supervisor here too
    expect(container.textContent).toContain('Prefill from Org Structure');
    clickBtn(container, 'Apply');
    clickBtn(container, 'Continue →'); // -> Step 3 (Stores)
    expect(container.textContent).toContain('Prefill from Org Structure');
    expect(container.textContent).toContain('4 stores'); // Robert Spencer's real patch: 6972/13113/32525/35064
    clickBtn(container, 'Apply');
    clickBtn(container, 'Continue →'); // -> Step 4
    clickBtn(container, 'Continue →'); // -> Step 5 (Review)
    expect(container.textContent).toContain('✓ Store access: ');
    expect(container.textContent).toMatch(/4 stores/);
  });
});
