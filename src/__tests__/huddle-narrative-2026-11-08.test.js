// @vitest-environment happy-dom
// @ts-nocheck
// The Huddle -- Phase 1 (owner request 2026-11-08): a click-to-generate AI narrative line on
// Curated Home, reusing callSageOnce (the already-deployed sage-chat pipeline). Two halves:
// pure logic (src/engine/huddle-narrative.js) tested directly, and the real HuddleNarrative/
// CuratedHomePanel wiring tested at render-level per this repo's "would this still pass if
// reverted" bar -- a test that only imports the engine can't tell "built" from "built but never
// wired into the panel."
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  huddleScopeKey, huddleStorageKey, buildHuddleFacts, huddleSystemPrompt, huddleUserMessage,
  relayCandidatesFor, slugHeadline,
} from '../engine/huddle-narrative.js';
import {
  snapshotFlagsForHistory, appendFlagHistory, preWarnCandidates, preWarnFactsFor, huddleFlagHistoryKey,
} from '../engine/huddle-pre-warn.js';

describe('huddleScopeKey', () => {
  // ✅ CORRECTED 2026-11-09 (owner bug report: View-As-Role on Durant showed a district-wide
  // note naming other OK stores) — this used to read "operatorGroup wins over everything else,
  // beats any simulation." That was backwards: operatorGroup is a STICKY cross-session setting
  // (any district-altitude viewer, including an Owner who clicked the picker once, can leave it
  // set) and must never silently override an explicit, in-the-moment View-As-Role simulation at
  // store/patch altitude. See huddle-narrative.js's own comment for the full story.
  it('a store/patch-altitude View-As-Role simulation wins over a leftover operatorGroup setting', () => {
    expect(huddleScopeKey('store', '3708', 'Ryan Thorley')).toBe('store:3708');
    expect(huddleScopeKey('patch', 'ZüKarr Eaves', 'Ryan Thorley')).toBe('patch:ZüKarr Eaves');
  });
  it('operatorGroup still wins at district altitude (no narrower simulation is active there)', () => {
    expect(huddleScopeKey('district', '3708', 'Ryan Thorley')).toBe('operator:Ryan Thorley');
    expect(huddleScopeKey('district', null, 'Ryan Thorley')).toBe('operator:Ryan Thorley');
  });
  it('viewAsScope narrows a store-altitude key to the specific store', () => {
    expect(huddleScopeKey('store', '3708', null)).toBe('store:3708');
  });
  it('viewAsScope narrows a patch-altitude key to the specific supervisor', () => {
    expect(huddleScopeKey('patch', 'ZüKarr Eaves', null)).toBe('patch:ZüKarr Eaves');
  });
  it('a real (non-simulated, non-operator) login just gets its own altitude as the key', () => {
    expect(huddleScopeKey('store', null, null)).toBe('store');
    expect(huddleScopeKey('district', null, null)).toBe('district');
  });
});

describe('huddleStorageKey', () => {
  it('combines scope and date into one key, distinct per day', () => {
    expect(huddleStorageKey('store:3708', '2026-11-08')).toBe('huddle_narrative_store:3708_2026-11-08');
    expect(huddleStorageKey('store:3708', '2026-11-09')).not.toBe(huddleStorageKey('store:3708', '2026-11-08'));
  });
});

function flag(over) { return { headline: 'h', detail: 'd', action: 'a', ...over }; }

describe('buildHuddleFacts', () => {
  it('counts severities straight off the real store objects, never re-derived', () => {
    const stores = [
      { name: 'A', severity: 'RED', flags: [flag()] },
      { name: 'B', severity: 'GREEN', flags: [] },
      { name: 'C', severity: 'AMBER', flags: [flag()] },
    ];
    const facts = buildHuddleFacts(stores, 'patch');
    expect(facts).toMatchObject({ altitude: 'patch', storeCount: 3, red: 1, amber: 1, green: 1 });
  });

  it('ranks flagged stores RED before AMBER before GREEN, caps at 3 stores', () => {
    const stores = [
      { name: 'Green-flagged', severity: 'GREEN', flags: [flag({ headline: 'g' })] },
      { name: 'Red-1', severity: 'RED', flags: [flag({ headline: 'r1' })] },
      { name: 'Amber-1', severity: 'AMBER', flags: [flag({ headline: 'a1' })] },
      { name: 'Red-2', severity: 'RED', flags: [flag({ headline: 'r2' })] },
      { name: 'Clean', severity: 'GREEN', flags: [] }, // no flags -- never appears in flaggedStores
    ];
    const facts = buildHuddleFacts(stores, 'district');
    expect(facts.flaggedStores).toHaveLength(3);
    expect(facts.flaggedStores.map(s => s.severity)).toEqual(['RED', 'RED', 'AMBER']);
    expect(facts.flaggedStores.every(s => s.store !== 'Clean')).toBe(true);
  });

  it('caps each flagged store at 2 flags', () => {
    const stores = [{ name: 'A', severity: 'RED', flags: [flag({ headline: '1' }), flag({ headline: '2' }), flag({ headline: '3' })] }];
    const facts = buildHuddleFacts(stores, 'store');
    expect(facts.flaggedStores[0].flags).toHaveLength(2);
  });

  it('handles an empty/missing stores array without throwing', () => {
    expect(buildHuddleFacts(null, 'store')).toMatchObject({ storeCount: 0, red: 0, amber: 0, green: 0, flaggedStores: [] });
    expect(buildHuddleFacts([], 'store')).toMatchObject({ storeCount: 0, flaggedStores: [] });
  });

  it('task #125/#128 -- omitting countCycleHighlights keeps the original 5-key shape, byte-'+
     'identical to before this change', () => {
    const stores = [{ name: 'A', severity: 'GREEN', flags: [] }];
    const facts = buildHuddleFacts(stores, 'store');
    expect(facts).toEqual({ altitude: 'store', storeCount: 1, red: 0, amber: 0, green: 1, flaggedStores: [] });
    expect(facts.countCycleHighlights).toBeUndefined();
  });

  it('task #125/#128 -- a non-empty countCycleHighlights is capped at 3 and passed through', () => {
    const stores = [{ name: 'A', severity: 'GREEN', flags: [] }];
    const hl = [1, 2, 3, 4].map(n => ({ store: 'A', cls: 'Paper', kind: 'streak', streak: n }));
    const facts = buildHuddleFacts(stores, 'store', hl);
    expect(facts.countCycleHighlights).toHaveLength(3);
  });

  it('task #125/#128 -- an empty countCycleHighlights array is treated the same as omitting it', () => {
    const facts = buildHuddleFacts([], 'store', []);
    expect(facts.countCycleHighlights).toBeUndefined();
  });

  // ── Task #125/#128 §3/§4 -- the 4th positional `extra` argument (Pre-Warn/Relay facts) ───────
  it('omitting extra keeps the shape unchanged -- no preWarnFacts/relayFacts keys at all', () => {
    const facts = buildHuddleFacts([{ name: 'A', severity: 'GREEN', flags: [] }], 'store');
    expect(facts.preWarnFacts).toBeUndefined();
    expect(facts.relayFacts).toBeUndefined();
  });

  it('a non-empty preWarnFacts is capped at 2 and passed through', () => {
    const pw = [1, 2, 3].map(n => ({ store: 'A', note: 'note ' + n }));
    const facts = buildHuddleFacts([], 'store', null, { preWarnFacts: pw });
    expect(facts.preWarnFacts).toHaveLength(2);
  });

  it('a non-empty relayFacts is capped at 3 and passed through', () => {
    const rf = ['a', 'b', 'c', 'd'];
    const facts = buildHuddleFacts([], 'patch', null, { relayFacts: rf });
    expect(facts.relayFacts).toHaveLength(3);
  });

  it('an empty preWarnFacts/relayFacts is treated the same as omitting it', () => {
    const facts = buildHuddleFacts([], 'store', null, { preWarnFacts: [], relayFacts: [] });
    expect(facts.preWarnFacts).toBeUndefined();
    expect(facts.relayFacts).toBeUndefined();
  });

  it('preWarnFacts and countCycleHighlights coexist -- neither crowds out the other', () => {
    const hl = [{ store: 'A', cls: 'Paper', kind: 'streak', streak: 3 }];
    const pw = [{ store: 'A', note: 'risk' }];
    const facts = buildHuddleFacts([], 'store', hl, { preWarnFacts: pw });
    expect(facts.countCycleHighlights).toHaveLength(1);
    expect(facts.preWarnFacts).toHaveLength(1);
  });
});

describe('relayCandidatesFor (task #125 §4 -- Cross-Role Relay)', () => {
  it('ranks flagged stores same as buildHuddleFacts (RED before AMBER), caps at 3, keeps the real loc', () => {
    const stores = [
      { loc: '1', name: 'Amber-1', severity: 'AMBER', flags: [flag({ headline: 'a1' })] },
      { loc: '2', name: 'Red-1', severity: 'RED', flags: [flag({ headline: 'r1' })] },
      { loc: '3', name: 'Clean', severity: 'GREEN', flags: [] },
    ];
    const out = relayCandidatesFor(stores, [], 'district');
    expect(out.map(c => c.store)).toEqual(['Red-1', 'Amber-1']);
    expect(out[0]).toMatchObject({ loc: '2', kind: 'risk' });
    expect(out[0].text).toContain('District flagged Red-1 for r1');
  });

  it('words the talking point for the real generating altitude, patch vs district', () => {
    const stores = [{ loc: '1', name: 'A', severity: 'RED', flags: [flag({ headline: 'x' })] }];
    expect(relayCandidatesFor(stores, [], 'district')[0].text).toMatch(/^District flagged/);
    expect(relayCandidatesFor(stores, [], 'patch')[0].text).toMatch(/^Your supervisor flagged/);
  });

  it('includes a count-cycle "save" as a win, separate from risk items', () => {
    const wins = relayCandidatesFor([], [{ kind: 'save', loc: '1', store: 'A', cls: 'Paper', recoveredPct: 95, recoveredDate: '2026-11-15' }], 'district');
    expect(wins).toHaveLength(1);
    expect(wins[0]).toMatchObject({ loc: '1', kind: 'win' });
    expect(wins[0].text).toContain('go tell them it landed well');
  });

  it('a count-cycle "streak" (not a save) never becomes a relay win', () => {
    const out = relayCandidatesFor([], [{ kind: 'streak', loc: '1', store: 'A', cls: 'Paper', streak: 3 }], 'district');
    expect(out).toHaveLength(0);
  });
});

describe('slugHeadline', () => {
  it('lowercases and dashes a headline for a stable ledger dedupe key', () => {
    expect(slugHeadline('19 Drawer Opens')).toBe('19-drawer-opens');
  });
  it('never throws on empty/odd input', () => {
    expect(slugHeadline(null)).toBe('flag');
    expect(slugHeadline('')).toBe('flag');
    expect(slugHeadline(':::')).toBe('flag');
  });
});

describe('huddleSystemPrompt — voice by role/altitude (owner request: "keeping things worded appropriately for each role")', () => {
  it('store altitude gets a shift-lead/GM voice', () => {
    expect(huddleSystemPrompt('store')).toMatch(/GM or manager/i);
  });
  it('patch altitude gets a supervisor-coaching voice that leads with recognition', () => {
    const p = huddleSystemPrompt('patch');
    expect(p).toMatch(/Area Supervisor/i);
    expect(p).toMatch(/win to recognize/i);
  });
  it('district altitude gets a "lead through supervisors" voice, not store-level', () => {
    const p = huddleSystemPrompt('district');
    expect(p).toMatch(/District Ops/i);
    expect(p).toMatch(/THROUGH supervisors/);
  });
  it('an unrecognized altitude falls back to the store voice rather than throwing', () => {
    expect(huddleSystemPrompt('bogus')).toBe(huddleSystemPrompt('store'));
  });
});

describe('huddleUserMessage', () => {
  it('embeds the facts as JSON the model can read', () => {
    const facts = { altitude: 'store', red: 1 };
    const msg = huddleUserMessage(facts);
    expect(msg).toContain(JSON.stringify(facts));
  });
});

// ── Render-level: the real CuratedHomePanel + HuddleNarrative wiring ──────────────────────────
const loadUserSettingMock = vi.fn();
const saveUserSettingMock = vi.fn();
// Task #125/#128 -- HuddleNarrative now also loads count-cycle session history (current + prior
// period) on mount and can log a Save to the Recommendation Ledger. Defaulted to "nothing to
// report" here so every pre-existing test in this file (none of which is about count-cycle)
// keeps passing unchanged; the dedicated count-cycle tests below override these per-case.
const loadInvCountSessionsMock = vi.fn();
const saveRecommendationMock = vi.fn();
// Task #125/#128 §3/§4 (Pre-Warn / Cross-Role Relay) -- two new call sites inside generate().
// Defaulted to "nothing on record" so every pre-existing test in this file (none of which is
// about Pre-Warn/Relay) keeps passing unchanged; the dedicated describe blocks below override
// these per-case.
const loadOpenRecommendationsMock = vi.fn();
const updateRecommendationOutcomeMock = vi.fn();
vi.mock('../lib/supabase.js', () => ({
  // Task: location-selector rollout (2026-12-14) -- PanelControls.js's shared
  // useCustomLocationGroups() hook now reaches through here from any mounted panel that uses
  // LocationSelector's checklist variant (curated-home.js's own scope picker included).
  loadCustomLocationGroups: async () => [],
  loadUserSetting: (...args) => loadUserSettingMock(...args),
  saveUserSetting: (...args) => saveUserSettingMock(...args),
  loadInvCountSessions: (...args) => loadInvCountSessionsMock(...args),
  saveRecommendation: (...args) => saveRecommendationMock(...args),
  loadOpenRecommendations: (...args) => loadOpenRecommendationsMock(...args),
  updateRecommendationOutcome: (...args) => updateRecommendationOutcomeMock(...args),
}));
const callSageOnceMock = vi.fn();
vi.mock('../lib/sage-client.js', () => ({
  callSageOnce: (...args) => callSageOnceMock(...args),
  callSageStream: vi.fn(),
}));

import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';

function freshBrief() {
  return {
    stores: [
      { loc: '3708', name: 'Ardmore-Broadway', hasData: true, severity: 'RED',
        flags: [flag({ headline: '19 drawer opens' })] },
      { loc: '24471', name: 'Ardmore-Cooper', hasData: true, severity: 'GREEN', flags: [] },
    ],
    summary: { red: 1, amber: 0, green: 1, noData: 0, totalFlags: 1 },
  };
}
let BRIEF_FIXTURE;
vi.mock('../features/morning-brief.js', () => ({
  computeMorningBrief: () => BRIEF_FIXTURE,
  getLatestBriefDate: () => new Date('2026-11-08T12:00:00'),
  useBriefDarByLoc: () => ({}),
}));

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const { CuratedHomePanel } = await import('../views/curated-home.js');

let container, root;
beforeEach(() => {
  BRIEF_FIXTURE = freshBrief();
  loadUserSettingMock.mockReset().mockResolvedValue(null);
  saveUserSettingMock.mockReset().mockResolvedValue(undefined);
  loadInvCountSessionsMock.mockReset().mockResolvedValue([]);
  saveRecommendationMock.mockReset().mockResolvedValue({ saved: 1, errors: [] });
  loadOpenRecommendationsMock.mockReset().mockResolvedValue([]);
  updateRecommendationOutcomeMock.mockReset().mockResolvedValue({ saved: 1, errors: [] });
  callSageOnceMock.mockReset().mockResolvedValue('Sample narrative.');
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => { root.unmount(); });
  container.remove();
  // One pre-existing test in this file (View-As-Role store simulation) deliberately sets
  // 'mf_curated_home_operator_group' in localStorage and never clears it -- real cross-test
  // pollution that silently changed `operatorGroup`'s mount-time initializer (and therefore
  // huddleScopeKey's resolved scope) for every test declared after it in this same file. Found
  // while adding the Pre-Warn tests below (their explicit `huddle_flag_history_store` key
  // mock-match only works against a clean 'store' scopeKey). Clearing here, not inside that one
  // test, so no test in this file can leak storage into the next one, this or any future test.
  try { localStorage.clear(); } catch {}
});

async function mount(props) {
  await act(async () => {
    root.render(React.createElement(CuratedHomePanel, { ds: {}, settings: {}, role: 'gm', darRows: [], ...props }));
    await Promise.resolve(); await Promise.resolve(); await Promise.resolve();
  });
}

describe('HuddleNarrative wired into CuratedHomePanel', () => {
  it('renders the click-to-generate affordance and no AI call fires on mount alone', async () => {
    await mount({ role: 'gm' });
    expect(container.textContent).toContain('No huddle note yet for today.');
    expect(callSageOnceMock).not.toHaveBeenCalled();
  });

  it('clicking the Huddle button calls callSageOnce with the store-altitude voice and renders the result', async () => {
    await mount({ role: 'gm' });
    const btn = [...container.querySelectorAll('button')].find(b => b.textContent.includes('Huddle'));
    expect(btn, 'Huddle button not found').toBeTruthy();
    await act(async () => { btn.click(); await Promise.resolve(); await Promise.resolve(); });
    expect(callSageOnceMock).toHaveBeenCalledTimes(1);
    const [messages, systemPrompt] = callSageOnceMock.mock.calls[0];
    expect(systemPrompt).toMatch(/GM or manager/i);
    // The real facts straight from the fixture's two stores -- not re-derived or approximated.
    expect(messages[0].content).toContain('"red":1');
    expect(messages[0].content).toContain('Ardmore-Broadway');
    expect(container.textContent).toContain('Sample narrative.');
  });

  it('caches the generated narrative to user_settings, keyed by scope + business day', async () => {
    await mount({ role: 'gm' });
    const btn = [...container.querySelectorAll('button')].find(b => b.textContent.includes('Huddle'));
    await act(async () => { btn.click(); await Promise.resolve(); await Promise.resolve(); });
    expect(saveUserSettingMock).toHaveBeenCalledWith(
      expect.stringContaining('huddle_narrative_store_2026-11-08'),
      expect.objectContaining({ text: 'Sample narrative.' }),
    );
  });

  it('a cached narrative from a prior click loads without calling the AI again', async () => {
    loadUserSettingMock.mockResolvedValue({ text: 'Already generated today.' });
    await mount({ role: 'gm' });
    expect(container.textContent).toContain('Already generated today.');
    expect(callSageOnceMock).not.toHaveBeenCalled();
  });

  it('an AI failure shows an error instead of crashing the panel', async () => {
    callSageOnceMock.mockRejectedValue(new Error('network down'));
    await mount({ role: 'gm' });
    const btn = [...container.querySelectorAll('button')].find(b => b.textContent.includes('Huddle'));
    await act(async () => { btn.click(); await Promise.resolve(); await Promise.resolve(); });
    expect(container.textContent).toContain('AI narrative unavailable');
    expect(container.textContent).toContain('network down');
  });

  it('a patch-altitude viewer gets the supervisor-coaching voice, not the GM voice', async () => {
    await mount({ role: 'area_supervisor' });
    const btn = [...container.querySelectorAll('button')].find(b => b.textContent.includes('Huddle'));
    await act(async () => { btn.click(); await Promise.resolve(); await Promise.resolve(); });
    const [, systemPrompt] = callSageOnceMock.mock.calls[0];
    expect(systemPrompt).toMatch(/Area Supervisor/i);
  });

  // ✅ CORRECTED 2026-11-09 (owner bug report) — real regression coverage for the fix: an Owner
  // account with a leftover operatorGroup selection (left in localStorage from an earlier,
  // unrelated district-altitude session) simulating a SINGLE store via View-As-Role must get
  // that store's own cache slot and its own facts — never the operator-wide one a prior district
  // session already generated and cached text under.
  it('a View-As-Role store simulation is NOT hijacked by a leftover operatorGroup setting', async () => {
    try { localStorage.setItem('mf_curated_home_operator_group', 'Ryan Thorley'); } catch {}
    await mount({ role: 'gm', viewAsScope: '3708' });
    // Loads from the STORE-specific cache slot, not 'huddle_narrative_operator:Ryan Thorley_...'.
    expect(loadUserSettingMock).toHaveBeenCalledWith(
      expect.stringContaining('huddle_narrative_store:3708_'));
    expect(loadUserSettingMock).not.toHaveBeenCalledWith(
      expect.stringContaining('huddle_narrative_operator:'));

    const btn = [...container.querySelectorAll('button')].find(b => b.textContent.includes('Huddle'));
    await act(async () => { btn.click(); await Promise.resolve(); await Promise.resolve(); });
    // Saves to that same store-specific slot.
    expect(saveUserSettingMock).toHaveBeenCalledWith(
      expect.stringContaining('huddle_narrative_store:3708_'),
      expect.objectContaining({ text: 'Sample narrative.' }),
    );
    // And the facts sent to the model are this one store's own, not the operator's full roster
    // (24471 is also Ryan Thorley/Oklahoma per this file's own fixture, and must NOT appear).
    const [messages] = callSageOnceMock.mock.calls[0];
    expect(messages[0].content).toContain('Ardmore-Broadway');
    expect(messages[0].content).not.toContain('Ardmore-Cooper');
  });
});

// ── Task #125/#128 — count-cycle "Memory"/"The Save" wired into the real HuddleNarrative ─────
describe('HuddleNarrative — count-cycle Memory/Save wiring (task #125/#128)', () => {
  it('a real under-threshold streak reaches the prompt as countCycleHighlights', async () => {
    loadInvCountSessionsMock.mockResolvedValue([
      { loc: '3708', countDate: '2026-10-01', cls: 'Paper', period: '2026-10', itemsCounted: 70, classTotal: 100, covered: false },
      { loc: '3708', countDate: '2026-10-08', cls: 'Paper', period: '2026-10', itemsCounted: 60, classTotal: 100, covered: false },
      { loc: '3708', countDate: '2026-10-15', cls: 'Paper', period: '2026-10', itemsCounted: 65, classTotal: 100, covered: false },
    ]);
    await mount({ role: 'gm' });
    const btn = [...container.querySelectorAll('button')].find(b => b.textContent.includes('Huddle'));
    await act(async () => { btn.click(); await Promise.resolve(); await Promise.resolve(); await Promise.resolve(); });
    const [messages] = callSageOnceMock.mock.calls[0];
    expect(messages[0].content).toContain('countCycleHighlights');
    expect(messages[0].content).toContain('Ardmore-Broadway');
    expect(messages[0].content).toMatch(/"streak":3/);
    expect(saveRecommendationMock).not.toHaveBeenCalled(); // a streak is not a save
  });

  it('a streak that just broke logs a Save to the Recommendation Ledger and reaches the prompt', async () => {
    loadInvCountSessionsMock.mockResolvedValue([
      { loc: '3708', countDate: '2026-10-01', cls: 'Paper', period: '2026-10', itemsCounted: 70, classTotal: 100, covered: false },
      { loc: '3708', countDate: '2026-10-08', cls: 'Paper', period: '2026-10', itemsCounted: 60, classTotal: 100, covered: false },
      { loc: '3708', countDate: '2026-10-15', cls: 'Paper', period: '2026-10', itemsCounted: 95, classTotal: 100, covered: false },
    ]);
    await mount({ role: 'gm' });
    const btn = [...container.querySelectorAll('button')].find(b => b.textContent.includes('Huddle'));
    await act(async () => { btn.click(); await Promise.resolve(); await Promise.resolve(); await Promise.resolve(); });
    expect(saveRecommendationMock).toHaveBeenCalledWith(expect.objectContaining({
      dedupe_key: 'huddle:3708:Paper:2026-10-15', source: 'huddle', loc: '3708', status: 'graded',
    }));
    const [messages] = callSageOnceMock.mock.calls[0];
    expect(messages[0].content).toMatch(/"kind":"save"/);
  });

  it('no count-cycle data on record adds no countCycleHighlights key at all', async () => {
    loadInvCountSessionsMock.mockResolvedValue([]);
    await mount({ role: 'gm' });
    const btn = [...container.querySelectorAll('button')].find(b => b.textContent.includes('Huddle'));
    await act(async () => { btn.click(); await Promise.resolve(); await Promise.resolve(); await Promise.resolve(); });
    const [messages] = callSageOnceMock.mock.calls[0];
    expect(messages[0].content).not.toContain('countCycleHighlights');
    expect(saveRecommendationMock).not.toHaveBeenCalled();
  });
});

// ── Task #125/#128 §3 — Pre-Warn wired into the real HuddleNarrative ─────────────────────────
describe('HuddleNarrative — Pre-Warn wiring (task #125/#128 §3)', () => {
  const SUNDAYS_FLAGGED = ['2026-10-11', '2026-10-18', '2026-10-25', '2026-11-01'].map(date => (
    { date, weekday: 0, items: [{ loc: '3708', store: 'Ardmore-Broadway', headline: '19 drawer opens' }] }
  ));
  const MIDWEEK_CLEAN = ['2026-10-06', '2026-10-13', '2026-10-20', '2026-10-27', '2026-11-03'].map(date => (
    { date, weekday: 2, items: [] }
  ));
  const HISTORY = [...SUNDAYS_FLAGGED, ...MIDWEEK_CLEAN];

  it('a real same-weekday pattern (today is one of the risk weekdays) reaches the prompt as preWarnFacts', async () => {
    loadUserSettingMock.mockImplementation((key) => Promise.resolve(
      key === 'huddle_flag_history_store' ? { days: HISTORY } : null));
    await mount({ role: 'gm' });
    const btn = [...container.querySelectorAll('button')].find(b => b.textContent.includes('Huddle'));
    await act(async () => { btn.click(); await Promise.resolve(); await Promise.resolve(); await Promise.resolve(); });
    const [messages] = callSageOnceMock.mock.calls[0];
    expect(messages[0].content).toContain('preWarnFacts');
    expect(messages[0].content).toContain('Ardmore-Broadway');
    expect(messages[0].content).toContain('19 drawer opens');
    // The history (with today's own snapshot now appended) is persisted back.
    expect(saveUserSettingMock).toHaveBeenCalledWith('huddle_flag_history_store', expect.objectContaining({
      days: expect.arrayContaining([expect.objectContaining({ date: '2026-11-08' })]),
    }));
  });

  it('no flag history on record yet adds no preWarnFacts key -- never fabricated', async () => {
    await mount({ role: 'gm' }); // beforeEach's default loadUserSettingMock resolves null
    const btn = [...container.querySelectorAll('button')].find(b => b.textContent.includes('Huddle'));
    await act(async () => { btn.click(); await Promise.resolve(); await Promise.resolve(); await Promise.resolve(); });
    const [messages] = callSageOnceMock.mock.calls[0];
    expect(messages[0].content).not.toContain('preWarnFacts');
  });

  it('a missing/broken flag-history read never blocks the narrative itself (fail-soft)', async () => {
    loadUserSettingMock.mockImplementation((key) => (
      key === 'huddle_flag_history_store' ? Promise.reject(new Error('boom')) : Promise.resolve(null)));
    await mount({ role: 'gm' });
    const btn = [...container.querySelectorAll('button')].find(b => b.textContent.includes('Huddle'));
    await act(async () => { btn.click(); await Promise.resolve(); await Promise.resolve(); await Promise.resolve(); });
    expect(callSageOnceMock).toHaveBeenCalledTimes(1);
    expect(container.textContent).toContain('Sample narrative.');
  });
});

// ── Task #125/#128 §4 — Cross-Role Relay wired into the real HuddleNarrative ─────────────────
describe('HuddleNarrative — Cross-Role Relay wiring (task #125/#128 §4, dec-huddle-phase2-2026-12-05 Q3)', () => {
  // altitudeForRole('do') is 'patch', not 'district' (src/engine/curated-home.js's
  // ALTITUDE_BY_ROLE -- the owner-corrected 2026-11-11 fresh-eyes audit deliberately collapses
  // `do` into the SAME altitude as `area_supervisor`/`om`, same aggregation, just a bigger `ds`
  // via RLS; only the narration WORD differs elsewhere, via altWordForRole, which this feature
  // doesn't touch). So the real district->patch relay hop fires for vp/owner/admin, and 'do'
  // itself sits on the RECEIVING side of that hop, same altitude as the Area Supervisor the
  // Phase 2 doc's own worked example names. Reusing the real ladder (per this role's own
  // standing rule, "reuse altitudeForRole, don't reinvent a parallel collapse") rather than
  // inventing a 3rd tier for `do` specifically.
  it('a district-altitude note (vp/owner/admin) creates a relay item for its top flagged store, loc-scoped', async () => {
    await mount({ role: 'vp' }); // altitudeForRole('vp') === 'district'
    const btn = [...container.querySelectorAll('button')].find(b => b.textContent.includes('Huddle'));
    await act(async () => { btn.click(); await Promise.resolve(); await Promise.resolve(); await Promise.resolve(); });
    expect(saveRecommendationMock).toHaveBeenCalledWith(expect.objectContaining({
      dedupe_key: 'huddle_relay:3708:19-drawer-opens:2026-11-08',
      source: 'huddle_relay', loc: '3708', status: 'open',
      context: expect.objectContaining({ fromAltitude: 'district', toAltitude: 'patch', kind: 'risk' }),
    }));
    expect(saveRecommendationMock.mock.calls[0][0].recommendation_text).toContain('District flagged Ardmore-Broadway');
  });

  it('a store-altitude note (the leaf) never creates a relay item -- there is no altitude below it', async () => {
    await mount({ role: 'gm' });
    const btn = [...container.querySelectorAll('button')].find(b => b.textContent.includes('Huddle'));
    await act(async () => { btn.click(); await Promise.resolve(); await Promise.resolve(); await Promise.resolve(); });
    expect(saveRecommendationMock.mock.calls.every(c => c[0].source !== 'huddle_relay')).toBe(true);
  });

  it('an open relay item for one of this scope\'s own stores reaches the prompt and renders with a Mark Handled action', async () => {
    const row = {
      dedupe_key: 'huddle_relay:3708:some-flag:2026-11-07', loc: '3708', status: 'open',
      recommendation_text: 'District flagged Ardmore-Broadway for drawer opens — worth a direct conversation this week.',
      created_at: new Date().toISOString(), context: { kind: 'risk' },
    };
    loadOpenRecommendationsMock.mockResolvedValue([row]);
    await mount({ role: 'gm' });
    const btn = [...container.querySelectorAll('button')].find(b => b.textContent.includes('Huddle'));
    await act(async () => { btn.click(); await Promise.resolve(); await Promise.resolve(); await Promise.resolve(); });
    expect(loadOpenRecommendationsMock).toHaveBeenCalledWith(['3708', '24471'], 'huddle_relay');
    const [messages] = callSageOnceMock.mock.calls[0];
    expect(messages[0].content).toContain('relayFacts');
    expect(messages[0].content).toContain('worth a direct conversation this week');
    expect(container.textContent).toContain('District flagged Ardmore-Broadway');
    const markBtn = [...container.querySelectorAll('button')].find(b => b.textContent.includes('Mark handled'));
    expect(markBtn, 'Mark handled button not found').toBeTruthy();

    // Owner answer, dec-huddle-phase2-2026-12-05: "Yes" the AS can mark a relay item handled --
    // closes the loop via the SAME ledger status transition The Save's own accept/override flow
    // already uses (updateRecommendationOutcome, status 'accepted'), not a parallel mechanism.
    await act(async () => { markBtn.click(); });
    expect(updateRecommendationOutcomeMock).toHaveBeenCalledWith(row.dedupe_key, { status: 'accepted' });
    expect(container.textContent).not.toContain('District flagged Ardmore-Broadway'); // optimistic removal
  });

  it('a relay item past its 14-day expiry is never surfaced -- "expires once no longer valid," not shown forever', async () => {
    const stale = {
      dedupe_key: 'huddle_relay:3708:old-flag:2026-10-01', loc: '3708', status: 'open',
      recommendation_text: 'A stale relay item from weeks ago.',
      created_at: new Date(Date.now() - 20 * 864e5).toISOString(), context: { kind: 'risk' },
    };
    loadOpenRecommendationsMock.mockResolvedValue([stale]);
    await mount({ role: 'gm' });
    const btn = [...container.querySelectorAll('button')].find(b => b.textContent.includes('Huddle'));
    await act(async () => { btn.click(); await Promise.resolve(); await Promise.resolve(); await Promise.resolve(); });
    expect(container.textContent).not.toContain('A stale relay item from weeks ago.');
    const [messages] = callSageOnceMock.mock.calls[0];
    expect(messages[0].content).not.toContain('relayFacts');
  });

  it('a relay item already marked handled (status accepted) is never (re-)surfaced', async () => {
    const handled = {
      dedupe_key: 'huddle_relay:3708:handled-flag:2026-11-07', loc: '3708', status: 'accepted',
      recommendation_text: 'Already handled.', created_at: new Date().toISOString(), context: { kind: 'risk' },
    };
    loadOpenRecommendationsMock.mockResolvedValue([handled]);
    await mount({ role: 'gm' });
    const btn = [...container.querySelectorAll('button')].find(b => b.textContent.includes('Huddle'));
    await act(async () => { btn.click(); await Promise.resolve(); await Promise.resolve(); await Promise.resolve(); });
    expect(container.textContent).not.toContain('Already handled.');
  });
});
