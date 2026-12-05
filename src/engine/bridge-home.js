// @ts-nocheck
// The Bridge — the district/VP/Owner/Admin front door (owner's "Four Decks" mockup exploration,
// 2026-11-07; the 4th and last deck to be built for real — Game Plan/The Patch/Shift Scoreboard
// already shipped, see memory/plan-the-bridge-front-door-2026-12-05.md). Pure data layer only;
// src/views/bridge-view.js owns rendering.
//
// This is the TOP of the role ladder (vp/owner/admin, altitude:'district' in curated-home.js's
// ALTITUDE_BY_ROLE) — so unlike Game Plan (one store's day) or The Patch (one supervisor's
// territory), what belongs here is district/company-wide rollups and cross-store comparisons,
// never a scaled-up single-store dashboard. Per "check whether a helper exists before writing
// one," every real number below is produced by an ENGINE THIS APP ALREADY SHIPPED and proven at
// a different scope — this file only widens the scope (the whole district's `stores` instead of
// one patch/operator) and summarizes the result; it invents no new rollup math:
//   - computePatchRollup/computePatchStandings/rankNeedsAttention (src/engine/patch-plan.js) —
//     The Patch's own dollar-weighted vs-LY math and cross-patch ranking, called here over every
//     store the viewer's RLS-scoped `ds` covers instead of one supervisor's own patch.
//   - operatorRegions (src/engine/operator-ledger.js) — groups by each store's real
//     INV_ORG_COORDS state. Built for one operator's own footprint, but carries no operator
//     filtering internally, so calling it on the FULL district unfiltered is exactly "Oklahoma
//     vs Florida," the one real cross-state comparison this org has (CLAUDE.md's own
//     Organization Context: MCDOK/Oklahoma, Emerald Arches/Florida) — nothing else in this app
//     rolls that up, and nothing new had to be written to get it.
//   - computeProfitLeakIndex/computeOperationalCoherence (src/engine/composite-indices.js,
//     shipped 2026-12-04, the day before this file) — the two "novel composite index"
//     differentiators from vision-and-roadmap.md's Workstream E. Per-store already; summarized
//     here to a district average + worst-N, never re-scored or re-weighted.
//   - worstStream (src/engine/stream-freshness.js) — "can I trust what I'm about to read," a
//     question that only really belongs at this altitude (a GM trusts their own till; an owner
//     reviewing 27 stores' numbers needs to know if a pipeline went dark first).
//
// Same discipline as every other Deck: every number here is real or it doesn't render — no
// fabricated "all clear" at an altitude this large, no invented district figure, no averaging
// of per-store percentages where a dollar-weighted sum is the honest answer (CLAUDE.md's
// standing "dollar-weight aggregates, never average averages" rule — already enforced inside
// computePatchRollup/the district $ benchmark in composite-indices.js; this file does not
// re-derive that math, only calls it at a wider scope).
import { computePatchRollup, computePatchStandings, rankNeedsAttention } from './patch-plan.js';
import { operatorRegions } from './operator-ledger.js';
import { computeProfitLeakIndex, computeOperationalCoherence } from './composite-indices.js';
import { worstStream } from './stream-freshness.js';

// District-wide rollup — identical math to The Patch's own headline stat row (dollar-weighted
// vs-LY, cross-sectional mean of today's labor%/OSAT), just given every store this viewer's own
// `ds` covers instead of one supervisor's patch. A district with zero real LY comparisons, zero
// labor data, etc. returns nulls, same honesty guarantee computePatchRollup already carries.
export function computeDistrictRollup(stores) {
  return computePatchRollup(stores);
}

// Oklahoma vs Florida — the one real cross-STATE comparison this org has. Returns [] when fewer
// than 2 states are represented in `stores` (an account whose own RLS scope somehow only ever
// covers one state would have nothing real to compare — never fabricated as a lone "comparison"
// of 1).
export function computeStateComparison(stores) {
  const regions = operatorRegions(stores);
  return regions.length >= 2 ? regions : [];
}

// Every real patch in the district, ranked against every other — the same
// computePatchStandings() The Patch's own fresh-eyes-audit cross-patch ranking already proved,
// here given the WHOLE district instead of whatever subset a DO/OM/VP's own accessible_locs
// happened to span. Same null-when-fewer-than-2 honesty rule.
export function computeAllPatchStandings(stores) {
  return computePatchStandings(stores);
}

// "A number nobody acts on is not a shipped feature" (CLAUDE.md) — at district scale, an
// uncapped RED/AMBER list across 27 stores is a wall, not a decision an owner can act on in the
// time they'll spend on a home screen. Cap the rendered list; always return the REAL total too,
// so "+N more" never understates how many stores are actually flagged.
const ATTENTION_CAP = 6;
export function districtNeedsAttention(stores) {
  const ranked = rankNeedsAttention(stores);
  return { ranked: ranked.slice(0, ATTENTION_CAP), total: ranked.length };
}

// District-level summary of one composite-indices.js result (`{stores:[{loc,score,band,...}]}`).
// A plain cross-sectional mean of real per-store 0-100 scores — the same "same-day snapshot
// across stores" reasoning patch-plan.js's own computePatchRollup already uses for labor%/OSAT
// (not a time-series average-of-averages, and every score here is already a composite index,
// not a dollar-denominated %, so there is no dollar-weighting rule being bypassed). The worst-N
// stores keep their OWN full per-store object (topDriver/worstArea, legs/areas, band) intact —
// never summarized away — so the drill-through verdict (leakVerdict/coherenceVerdict from
// composite-indices.js) can be called directly on them with no re-derivation.
const WORST_N = 3;
export function summarizeComposite(result) {
  const all = result?.stores || [];
  const scored = all.filter(s => s.score != null);
  if (!scored.length) return { avgScore: null, worst: [], nScored: 0, nTotal: all.length };
  const avgScore = +(scored.reduce((a, s) => a + s.score, 0) / scored.length).toFixed(1);
  const worst = [...scored].sort((a, b) => a.score - b.score).slice(0, WORST_N);
  return { avgScore, worst, nScored: scored.length, nTotal: all.length };
}

// Both indices, scoped to exactly the locs the caller passes (the viewer's own RLS-scoped
// stores, normally — never the engine's own Object.keys(DEFAULT_TARGETS) district-wide default,
// which would silently widen a cascading-scope VP/DO's view past what their own `ds` covers).
export function computeDistrictComposite(ds, locs) {
  const leak = computeProfitLeakIndex(ds, { locs });
  const coherence = computeOperationalCoherence(ds, { locs });
  return { leak: summarizeComposite(leak), coherence: summarizeComposite(coherence) };
}

// A single honest data-trust line, or null when every loaded stream is healthy — never a
// fabricated "all clear," never a second, possibly-disagreeing verdict. Reuses worstStream()
// verbatim, the exact function the Stream Health panel (v5.908) and At-A-Glance's own
// checklist alert already trust as the one answer to "is anything stale right now."
export function districtDataHealth(ds) {
  return worstStream(ds);
}
