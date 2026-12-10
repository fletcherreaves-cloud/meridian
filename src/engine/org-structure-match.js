// @ts-nocheck
// ── Org Structure match/suggest — pre-population for the single-user invite flow (backlog item,
// 2026-12-10) ────────────────────────────────────────────────────────────────────────────────
// Owner ask: "Pre-populate Roles & Assignments from org structure." Meridian already has two
// real, already-ingested sources that very often already know the answer when an admin is
// inviting/editing a person:
//   1. `org_email_directory` (loadOrgEmailDirectory) — name + email + a role hint
//      ('operator'|'supervisor'|'gm'|'directory_contact'|'manual_invite'), fed by
//      parseOrgStructureEmails/parseOrgStructureContacts. It carries NO per-store loc — the
//      `org_email_directory` table/saveOrgEmailDirectory() only ever persist
//      {person_name_norm, person_name, email, role_hint, source, updated_at}; the per-store
//      `loc` that parseOrgStructureEmails's row shape *does* carry at parse time is discarded on
//      save (confirmed by reading saveOrgEmailDirectory and schema-org-email-directory-
//      2026-12-06.sql before writing this file — this is a real, load-bearing gap, not an
//      oversight to silently patch around: adding a loc column is schema/DDL, out of this
//      feature's scope, see this feature's own memory file for the flag).
//   2. The hand-maintained, name-keyed org-chart maps in `src/constants.js` —
//      `supervisorGroups()`/`doGroups()`/`omGroups()`/`operatorGroups()` — each person -> the
//      real list of store locs they cover. This is the ONLY source in the app that can answer
//      "which stores" for a patch/district-level person, and CLAUDE.md's own RBAC section says
//      the `owner` role id is literally the tier real operators (Ryan Thorley, Gary Mornhinweg —
//      both named in `operatorGroups()`) hold, so a name match there -> role 'owner' is not a
//      guess, it is this app's own documented mapping.
//
// This file is the PURE matching/scoring logic only (no React, no Supabase) -- same engine/lib
// split as bulk-onboarding.js, time-off.js's buildEligibleRoster, etc. The caller
// (src/views/admin.js's InviteUserWizard) renders the result as a dismissible suggestion the
// admin clicks to apply; nothing here ever mutates app state.
//
// ── Confidence tiers, in order best -> worst (surfaced to the admin verbatim, never hidden) ───
//   'exact'     — an exact email match against org_email_directory, OR an exact name match
//                 (after normalizePersonName below) against org_email_directory or one of the
//                 four org-chart maps. "Exact" is after folding case/whitespace/diacritics only
//                 — "Zukarr Eaves" typed by an admin normalizes identically to "ZüKarr Eaves" in
//                 constants.js's own supervisorGroups seed, and that is still an exact match, not
//                 a fuzzy one; it is never a guess at WHICH person.
//   'fuzzy'     — the best available name match is close but not identical (nameSimilarity below
//                 FUZZY_THRESHOLD <= score < 1). Always shown with the two strings being compared
//                 so the admin can judge the typo themselves, per CLAUDE.md's "measure it, don't
//                 reason about it" — this file never claims an exact match it didn't get.
//   'ambiguous' — more than one distinct person reaches the best tier found (e.g. two people with
//                 similarly-spelled names). Every candidate is returned; none is pre-selected.
//   'none'      — nothing reached even the fuzzy threshold. The caller shows no suggestion UI at
//                 all (an empty/low-confidence box is worse than no box).
//
// ── Role-suggestion precedence (deliberately conservative) ─────────────────────────────────────
// An org-chart-map match always outranks a directory roleHint for ROLE (the maps are the current,
// hand-maintained org chart; the directory is a name+email list with a coarser hint). Within the
// directory, only 'gm' and 'supervisor' ever suggest a role at all — 'operator' (ambiguous
// between the 'owner' and 'vp' tiers, see bulk-onboarding.js's positionTagHintFromRoleHint's own
// comment on this exact point) and 'directory_contact'/'manual_invite' (no management-tier
// information at all) suggest NO role, only confirm identity + feed the position-tag hint. A
// person who exactly matches operatorGroups() BY NAME is the one case this file does suggest
// 'owner' for, since that match is not a coarse hint — it's the literal org chart.
import { positionTagHintFromRoleHint } from './bulk-onboarding.js';

// Below this similarity score, a name comparison isn't shown as a candidate at all (too weak to
// be useful, and showing it would read as this tool guessing). Chosen so a single-character typo
// on a short name still passes (e.g. "Zukar Eaves" vs "Zukarr Eaves" / "Ashley Podraz" vs
// "Ashley Podraza") while two different short first names (e.g. "Ashley" vs "Ashlee" alone, no
// last name typed) do not get silently treated as the same person later in the picker.
export const FUZZY_THRESHOLD = 0.82;

// Lowercase, trim, collapse internal whitespace, and fold diacritics (NFKD then strip combining
// marks) — same normalization intent as parsers/index.js's/supabase.js's own `_normOrgName`
// (lowercase+trim+single-space), PLUS diacritic folding, which those don't do and this file
// needs: constants.js's own real seed data spells one supervisor "ZüKarr Eaves", and an admin
// typing a plain-ASCII "Zukarr Eaves" into the invite form must resolve to the SAME normalized
// key, not a fuzzy near-miss.
export function normalizePersonName(s) {
  return String(s == null ? '' : s)
    .normalize('NFKD').replace(/[̀-ͯ]/g, '')
    .trim().toLowerCase().replace(/\s+/g, ' ');
}

// Classic Levenshtein edit distance (iterative DP, O(len(a)*len(b))) — no library needed for
// strings this short (person names).
function levenshteinDistance(a, b) {
  const la = a.length, lb = b.length;
  if (la === 0) return lb;
  if (lb === 0) return la;
  let prev = new Array(lb + 1);
  let curr = new Array(lb + 1);
  for (let j = 0; j <= lb; j++) prev[j] = j;
  for (let i = 1; i <= la; i++) {
    curr[0] = i;
    for (let j = 1; j <= lb; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
    }
    [prev, curr] = [curr, prev];
  }
  return prev[lb];
}

// 1 = identical (after normalizePersonName), 0 = completely dissimilar/either side blank.
// Exported for its own direct test coverage (the "fuzzy" threshold is the one number worth
// pinning down precisely, per CLAUDE.md's "measure it" standing rule).
export function nameSimilarity(a, b) {
  const na = normalizePersonName(a), nb = normalizePersonName(b);
  if (!na || !nb) return 0;
  if (na === nb) return 1;
  const maxLen = Math.max(na.length, nb.length);
  if (!maxLen) return 0;
  return 1 - levenshteinDistance(na, nb) / maxLen;
}

// Directory roleHint -> a role id to SUGGEST, deliberately narrow (see file header). Exported so
// a test (or another caller) can assert the exact, intentionally-short mapping without
// re-deriving it.
export const DIRECTORY_ROLE_HINT_TO_ROLE_ID = { gm: 'gm', supervisor: 'area_supervisor' };

// The four org-chart maps this file reads by name, each -> the role id a name match in it
// suggests, plus a human label used in the "matched via" explanation shown to the admin.
export const GROUP_SOURCES = [
  { key: 'supervisorGroups', roleId: 'area_supervisor', label: "Supervisor patch (Org Structure org chart)" },
  { key: 'doGroups',         roleId: 'do',              label: "District Ops (DO) group (Org Structure org chart)" },
  { key: 'omGroups',         roleId: 'om',               label: "Ops Manager (OM) group (Org Structure org chart)" },
  { key: 'operatorGroups',   roleId: 'owner',            label: "Owner/Operator group (Org Structure org chart)" },
];

const TIER_RANK = { fuzzy: 1, exact: 2 };

// Builds (or merges into) one accumulating "candidate identity" per normalized name, across
// every signal (directory rows, group-map entries) that names them.
function makeAccumulator() {
  const byKey = new Map();
  function get(rawName) {
    const key = normalizePersonName(rawName);
    if (!key) return null;
    if (!byKey.has(key)) {
      byKey.set(key, {
        name: rawName, key, tier: null, score: 0,
        roleId: null, roleSource: null, positionTag: null,
        locs: new Set(), matchedVia: [],
      });
    }
    return byKey.get(key);
  }
  function bumpTier(id, tier, score) {
    if (!id.tier || TIER_RANK[tier] > TIER_RANK[id.tier] || (TIER_RANK[tier] === TIER_RANK[id.tier] && score > id.score)) {
      id.tier = tier; id.score = score;
    }
  }
  return { get, bumpTier, all: () => [...byKey.values()] };
}

// The main entry point. `directory` is loadOrgEmailDirectory()'s own shape ({name, email,
// roleHint, ...} rows) — pass it straight through, no reshaping needed. `groups` is
// { supervisorGroups, doGroups, omGroups, operatorGroups }, each the live {personName: [locs]}
// object the matching constants.js function returns (pass the function CALL result, e.g.
// `supervisorGroups()`, not the function itself — this file takes plain data, never imports
// constants.js, to stay a pure, dependency-light engine module testable with made-up fixtures).
//
// Returns one of:
//   { type: 'none' }
//   { type: 'exact' | 'fuzzy', candidate: {...} }
//   { type: 'ambiguous', tier: 'exact' | 'fuzzy', candidates: [...] }
// A `candidate` is { name, roleId, roleSource, positionTag, locs (array|null), matchedVia
// (array of {basis, detail, sim}), tier, score }.
export function buildOrgStructureSuggestion({ name, email, directory = [], groups = {} } = {}) {
  const nName = normalizePersonName(name);
  const nEmail = String(email == null ? '' : email).trim().toLowerCase();
  if (!nName && !nEmail) return { type: 'none' };

  const acc = makeAccumulator();

  const applyDirectoryRoleHint = (id, roleHint) => {
    const mapped = DIRECTORY_ROLE_HINT_TO_ROLE_ID[roleHint];
    if (mapped && !id.roleId) { id.roleId = mapped; id.roleSource = 'directory:' + roleHint; }
    if (!id.positionTag) { const tag = positionTagHintFromRoleHint(roleHint); if (tag) id.positionTag = tag; }
  };

  // ── Email match against the directory (strongest single signal — confirms identity exactly).
  if (nEmail) {
    for (const row of directory) {
      if (!row?.email) continue;
      if (String(row.email).trim().toLowerCase() !== nEmail) continue;
      const id = acc.get(row.name);
      if (!id) continue;
      acc.bumpTier(id, 'exact', 1);
      id.matchedVia.push({ basis: 'email', detail: `Exact email match (${row.email})`, sim: 1 });
      applyDirectoryRoleHint(id, row.roleHint);
    }
  }

  // ── Name match against the directory + every org-chart map.
  if (nName) {
    for (const row of directory) {
      if (!row?.name) continue;
      const sim = nameSimilarity(row.name, name);
      if (sim < FUZZY_THRESHOLD) continue;
      const id = acc.get(row.name);
      if (!id) continue;
      const tier = sim === 1 ? 'exact' : 'fuzzy';
      acc.bumpTier(id, tier, sim);
      id.matchedVia.push({
        basis: 'name',
        detail: tier === 'exact'
          ? 'Exact name match in the Org Structure contact directory'
          : `Fuzzy name match in the Org Structure contact directory ("${name}" vs "${row.name}")`,
        sim,
      });
      applyDirectoryRoleHint(id, row.roleHint);
    }
    for (const src of GROUP_SOURCES) {
      const map = groups[src.key] || {};
      for (const personName of Object.keys(map)) {
        const sim = nameSimilarity(personName, name);
        if (sim < FUZZY_THRESHOLD) continue;
        const id = acc.get(personName);
        if (!id) continue;
        const tier = sim === 1 ? 'exact' : 'fuzzy';
        acc.bumpTier(id, tier, sim);
        id.matchedVia.push({
          basis: 'group',
          detail: tier === 'exact'
            ? `Exact match in Org Structure's ${src.label}`
            : `Fuzzy match in Org Structure's ${src.label} ("${name}" vs "${personName}")`,
          sim,
        });
        for (const loc of (map[personName] || [])) id.locs.add(loc);
        // Group-map role suggestion always outranks a directory-derived one (see file header) —
        // overwrite unless the existing roleSource is ALSO a group match (first group found wins
        // among group matches, there's no real precedence between e.g. supervisorGroups/doGroups
        // since a real person is rarely in both, and if they are, listing one role is still an
        // honest suggestion the admin can correct via "+ Add role" in Roles & Assignments).
        if (!id.roleId || id.roleSource?.startsWith('directory:')) {
          id.roleId = src.roleId; id.roleSource = 'group:' + src.key;
        }
      }
    }
  }

  const reached = acc.all().filter(id => id.tier);
  if (!reached.length) return { type: 'none' };
  const bestTier = reached.some(id => id.tier === 'exact') ? 'exact' : 'fuzzy';
  const best = reached.filter(id => id.tier === bestTier);

  const finalize = (id) => ({
    name: id.name,
    roleId: id.roleId || null,
    roleSource: id.roleSource || null,
    positionTag: id.positionTag || null,
    locs: id.locs.size ? [...id.locs] : null,
    matchedVia: id.matchedVia,
    tier: id.tier,
    score: id.score,
  });

  if (best.length === 1) return { type: bestTier, candidate: finalize(best[0]) };
  return { type: 'ambiguous', tier: bestTier, candidates: best.map(finalize) };
}
