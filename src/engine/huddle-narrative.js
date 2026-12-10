// @ts-nocheck
// The Huddle -- Phase 1 (owner request 2026-11-08): one short AI-generated narrative line on
// Curated Home, reusing the already-deployed SAGE pipeline (callSageOnce, src/lib/sage-client.js)
// rather than any new infrastructure. Pure logic lives here -- scope keying, the facts fed to the
// model, the role-voice system prompt -- so it's testable without rendering; the component
// wrapper in curated-home.js just calls these and owns the click/cache/loading state.
//
// Deliberately click-to-generate, not auto-fired on every render: an AI call costs real money
// and there's no reason to spend one on a page view that's just checking a number. The result is
// cached per (scope, business day) in user_settings (no new DDL -- same table/pattern every other
// per-user cache in this file already uses), so one click a day is all it costs once someone's
// seen the note for today.
//
// Full design + the bigger "Huddle" vision this is Phase 1 of: memory/plan-huddle-narrative-
// 2026-11-08.md.

// A stable string identifying "whose narrative is this", for the cache key -- NOT the full
// user_settings key by itself (the caller appends the business day via huddleStorageKey).
// ✅ CORRECTED 2026-11-09 (owner bug report, View-As-Role sandbox on Durant showed a district-
// wide note naming other OK stores) -- this used to check operatorGroup FIRST ("a real operator
// identity beats any simulation"), on the theory that a genuine operator self-identifying their
// own district should never have that overridden. Measured wrong in practice: operatorGroup is
// a STICKY, cross-session setting (localStorage + user_settings) that any district-altitude
// viewer can set via the operator picker -- including an Owner/Admin account that clicked it
// once while at district altitude. View-As-Role (viewAsScope) is a DELIBERATE, explicit "show me
// what this narrower role/scope sees" simulation (task #97) -- the one tool that exists
// specifically to preview a store/patch-level view honestly. A leftover operatorGroup selection
// silently overriding that simulation is backwards: the explicit, in-the-moment narrowing must
// win over a sticky setting from an unrelated earlier session. operatorGroup now only applies
// when no narrower View-As-Role simulation is active.
export function huddleScopeKey(altitude, viewAsScope, operatorGroup) {
  if ((altitude === 'store' || altitude === 'patch') && viewAsScope) return altitude + ':' + viewAsScope;
  if (operatorGroup) return 'operator:' + operatorGroup;
  return altitude; // 'store' | 'patch' | 'district' for a real, non-simulated login
}

export function huddleStorageKey(scopeKey, dateKey) {
  return 'huddle_narrative_' + scopeKey + '_' + dateKey;
}

// Facts fed to the model -- built straight from the same per-store {loc,name,severity,flags}
// shape every Curated Home format already renders from (summarizeStores' own input), never a
// derived/aggregated "pattern item" that could claim something the raw stores don't actually
// support. Capped at the 3 most-severe flagged stores, 2 flags each, so the prompt stays small
// and the model can't ramble through a long list.
const SEV_RANK = { RED: 0, AMBER: 1, GREEN: 2, NODATA: 3 };
// Task #125/#128 (memory/plan-huddle-phase2-2026-11-08.md's "Memory"/"The Save") -- optional
// third argument, additive like task #126's own sessionQualities(extra) pattern: every existing
// caller that omits it keeps getting exactly the original 5-key object. `countCycleHighlights`
// is built by the CALLER (curated-home.js's HuddleNarrative) from count-cycle.js's
// classStreak/classSave over real session history -- this function only shapes and caps what
// reaches the prompt, same "ground truth in, ground truth out" rule flaggedStores already
// follows. Capped at 3, same as flaggedStores, so the prompt can't ramble through every store's
// every class.
// Task #125/#128 (memory/plan-huddle-pre-warn-relay-2026-12-10.md) -- `extra` is an OPTIONAL
// 4th positional argument, additive exactly like `countCycleHighlights` before it: every
// pre-existing call site (3 positional args) sees no change at all. `extra.preWarnFacts` (Pre-
// Warn, §3) and `extra.relayFacts` (Cross-Role Relay, §4) are both arrays of ready-made facts --
// pattern-detection output already shaped by huddle-pre-warn.js / relayCandidatesFor() below --
// never raw history, so this function stays a pure shaping/capping step, same job it already
// does for flaggedStores/countCycleHighlights.
export function buildHuddleFacts(stores, altitude, countCycleHighlights, extra) {
  const list = stores || [];
  const red = list.filter(s => s.severity === 'RED').length;
  const amber = list.filter(s => s.severity === 'AMBER').length;
  const green = list.filter(s => s.severity === 'GREEN').length;
  const flaggedStores = list
    .filter(s => (s.flags || []).length > 0)
    .sort((a, b) => (SEV_RANK[a.severity] ?? 9) - (SEV_RANK[b.severity] ?? 9))
    .slice(0, 3)
    .map(s => ({
      store: s.name, severity: s.severity,
      flags: (s.flags || []).slice(0, 2).map(f => ({ headline: f.headline, detail: f.detail, action: f.action })),
    }));
  let out = { altitude, storeCount: list.length, red, amber, green, flaggedStores };
  if (countCycleHighlights && countCycleHighlights.length) out = { ...out, countCycleHighlights: countCycleHighlights.slice(0, 3) };
  if (extra?.preWarnFacts && extra.preWarnFacts.length) out = { ...out, preWarnFacts: extra.preWarnFacts.slice(0, 2) };
  if (extra?.relayFacts && extra.relayFacts.length) out = { ...out, relayFacts: extra.relayFacts.slice(0, 3) };
  return out;
}

// Cross-Role Relay (task #125 §4, decision card dec-huddle-phase2-2026-12-05 Q3) -- the
// concrete artifacts ONE altitude's own huddle-note generation hands DOWN to the next altitude,
// built from the exact same top-ranked flagged stores / count-cycle "save" wins this file's own
// buildHuddleFacts() and countCycleHighlightsFor() (curated-home.js) already rank -- never a
// second, independently-derived "what's relay-worthy" judgment. Kept with the real `loc`
// buildHuddleFacts() itself strips out for the model-facts shape, since the ledger row this
// feeds needs a real loc to scope by (see curated-home.js's generate()).
//
// `fromAltitude` is the GENERATING altitude ('district' or 'patch') -- used only to word the
// talking point ("District flagged..." vs "Your supervisor flagged..."), matching the Phase 2
// doc's own worked example verbatim ("District flagged Ardmore for X -- worth raising this
// week").
const ALTITUDE_FROM_LABEL = { district: 'District', patch: 'Your supervisor' };
export function relayCandidatesFor(stores, countCycleHighlights, fromAltitude) {
  const fromLabel = ALTITUDE_FROM_LABEL[fromAltitude] || 'The altitude above you';
  const risks = (stores || [])
    .filter(s => (s.flags || []).length > 0 && (s.severity === 'RED' || s.severity === 'AMBER'))
    .sort((a, b) => (SEV_RANK[a.severity] ?? 9) - (SEV_RANK[b.severity] ?? 9))
    .slice(0, 3)
    .map(s => {
      const headline = (s.flags[0] || {}).headline || 'an issue';
      return {
        loc: s.loc, store: s.name, kind: 'risk', headline,
        text: `${fromLabel} flagged ${s.name} for ${headline} — worth a direct conversation this week.`,
      };
    });
  const wins = (countCycleHighlights || [])
    .filter(hl => hl.kind === 'save')
    .slice(0, 2)
    .map(hl => ({
      loc: hl.loc, store: hl.store, kind: 'win', headline: `${hl.cls} recovered`,
      text: `${hl.store}'s ${hl.cls} count coverage recovered to ${hl.recoveredPct}% on ${hl.recoveredDate} — go tell them it landed well.`,
    }));
  return [...risks, ...wins];
}

// A plain id-safe slug of a flag headline, for a ledger dedupe_key (recommendation-ledger.js's
// dedupeKeyFor() joins fields with ':' -- a raw headline can itself contain ':' or other odd
// characters picked up from a parser/report label, so this keeps the key stable and greppable).
export function slugHeadline(s) {
  return String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 32) || 'flag';
}

// Role-voice system prompts (owner request 2026-11-08: "keeping things worded appropriately for
// each role"). Mirrors the three lenses from the Huddle concept pitch -- a GM/manager runs the
// shift, a supervisor coaches the coaches, a DO leads through supervisors rather than around them.
// Task #125/#128 -- shared line on how to use countCycleHighlights, appended to every voice
// below rather than duplicated three times: "Memory" (a real streak) reads as a pattern worth
// naming before it gets worse; "The Save" (a streak that just broke) reads as a genuine win,
// same standing as any other win in the facts -- not a bigger deal than it is, but never skipped
// either, since catching an improvement is exactly the point of logging it.
const COUNT_CYCLE_LINE = ' If a count-cycle pattern is in the facts (a streak of under-threshold '+
  'inventory counts, or one that just broke), treat a streak as a real pattern worth naming and a '+
  'break as a genuine, specific win -- never invented, never overstated.';
// Task #125/#128 §3 (Pre-Warn) -- preWarnFacts only ever reach the prompt when today really is
// one of the risk weekdays (huddle-pre-warn.js's preWarnCandidates already gates on that), so
// the model's job is just to say it plainly and forward-looking, not to re-derive or hedge it.
const PRE_WARN_LINE = ' If preWarnFacts are in the facts, that is a real, forward-looking risk '+
  'for TODAY specifically (not a general warning) -- name it so it can be acted on before the '+
  'shift it concerns, using only the numbers given, never invented or exaggerated.';
// Task #125/#128 §4 (Cross-Role Relay) -- relayFacts were put there by the altitude ABOVE this
// one specifically for this reader to act on; the model must treat them as a direct handoff, not
// optional background color it can quietly drop if space is tight.
const RELAY_LINE = ' If relayFacts are in the facts, those were flagged by the level above you '+
  'for you specifically to act on -- raise at least one of them directly in the note.';
const ALTITUDE_VOICE = {
  store: 'You are a shift-lead coach writing for a single restaurant\'s GM or manager. Write ONE '+
    'or TWO short sentences, plain restaurant language, saying what to watch for and what to do '+
    'about it today -- a huddle note, not a report. Lead with the most urgent real issue if there '+
    'is one; otherwise say plainly that things are clean and name the one thing worth keeping an '+
    'eye on anyway. Never invent a number, a name, or a cause that wasn\'t given to you in the facts.'+
    COUNT_CYCLE_LINE+PRE_WARN_LINE+RELAY_LINE,
  patch: 'You are writing for an Area Supervisor coaching the GMs in their patch. Write ONE or TWO '+
    'short sentences: which store or situation most deserves a direct conversation this week, and '+
    'lead with a win to recognize if one is in the facts -- a supervisor should always have '+
    'something specific to praise, not only a problem to fix. Never invent a number, a name, or a '+
    'cause that wasn\'t given to you in the facts.'+COUNT_CYCLE_LINE+PRE_WARN_LINE+RELAY_LINE,
  district: 'You are writing for a District Ops lead. Write ONE or TWO short sentences framed '+
    'around leading THROUGH supervisors, not around individual stores -- name a pattern worth a '+
    'supervisor conversation, never a store-level fix list. Never invent a number, a name, or a '+
    'cause that wasn\'t given to you in the facts.'+COUNT_CYCLE_LINE+PRE_WARN_LINE,
};
export function huddleSystemPrompt(altitude) {
  return ALTITUDE_VOICE[altitude] || ALTITUDE_VOICE.store;
}

export function huddleUserMessage(facts) {
  return 'Today\'s facts: ' + JSON.stringify(facts) + '. Write the huddle note now.';
}
