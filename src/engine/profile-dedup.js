// @ts-nocheck
// ── Profile duplicate detection (merge duplicate accounts) — owner ask, 2026-12-12 ───────────────
// Problem: when someone is manually invited AND also later picked up through the automated
// LifeLenz roster/bulk-onboarding path (or vice versa), you end up with two separate real
// `profiles` rows — two logins — for the same human. Owner, verbatim: "bound to happen," wants a
// way to MERGE them, app-wide, primarily motivated by Time Off (balances split across the two
// accounts) but not limited to it. This file is the PURE detection half only — no React, no
// Supabase — same engine/UI split as org-structure-match.js, bulk-onboarding.js,
// lifelenz-roster-dedup.js. The actual merge (reassigning every FK reference) is a database
// function (supabase/schema-profile-merge-2026-12-12.sql's merge_profiles()); this file only
// finds candidate pairs and scores them.
//
// ⚠️ Correction to the dispatch's own premise, measured before writing a line of this file (per
// CLAUDE.md's "check whether a helper exists before writing one" / "measure it, don't reason
// about it" standing rules): the dispatch prompt said "There is NO existing fuzzy-matching
// helper in this repo today... you're building this from scratch," citing
// lifelenz-roster-dedup.js and bulk-onboarding.js as the two files checked. Both of those really
// do only exact normalized-name matching. But a THIRD file was not checked:
// src/engine/org-structure-match.js (built 2026-12-10 for the invite-wizard's "pre-populate
// Roles & Assignments" suggestion) already hand-rolls exactly this — a dependency-free iterative
// Levenshtein distance, a normalizePersonName() that folds case/whitespace/diacritics, a
// nameSimilarity() scorer (1 = identical, 0 = completely dissimilar), and an already-tuned
// FUZZY_THRESHOLD (0.82, chosen so a single-character typo on a short name still passes while
// two distinct short first names don't). Reusing it here — rather than writing a second
// Levenshtein implementation — is exactly the "four copies of the org map... check whether a
// helper exists before writing one" lesson CLAUDE.md's Dev Rules already name. Same threshold,
// same reasoning: these are still person names, and the tuning rationale (typo-tolerant, not
// distinct-short-name-tolerant) applies identically to "duplicate human, two accounts" as it
// does to "admin typed a name that's almost in the org chart."
import { realLocs } from './accessible-locs.js';
import { nameSimilarity, normalizePersonName, FUZZY_THRESHOLD } from './org-structure-match.js';

export { nameSimilarity, normalizePersonName, FUZZY_THRESHOLD };

// A stable, order-independent key for a candidate pair — used as a React list key and to
// de-duplicate/look up a specific pair (e.g. "has this exact pair already been dismissed").
export function pairKey(idA, idB) {
  return String(idA) < String(idB) ? `${idA}::${idB}` : `${idB}::${idA}`;
}

// accessible_locs overlap — a corroborating signal only, never a trigger on its own (two
// different people at the same store are extremely common; this just adds confidence once a
// name match already cleared the threshold). `null`/empty accessible_locs means "all stores" for
// EITHER profile and is deliberately NOT treated as an overlap — "both see everything" says
// nothing about whether they're the same person, and treating it as a match would make every
// admin/owner/DO-tier pair of similarly-named people look corroborated.
function sameStore(accessibleLocsA, accessibleLocsB) {
  // The zero-store sentinel is not a store: two unassigned sign-ups do not "share" one.
  const a = realLocs(accessibleLocsA), b = realLocs(accessibleLocsB);
  if (!a || !a.length) return false;
  if (!b || !b.length) return false;
  const setB = new Set(b);
  return a.some(l => setB.has(l));
}

// Second corroborating signal: "same LifeLenz person_key." profiles carry no person_key of
// their own, so this can't be a direct profiles-to-profiles comparison — instead it asks whether
// an UNLINKED LifeLenz roster identity (a candidate row with no personId yet — see caller)
// independently name-matches BOTH of the two profiles being compared. Two different profiles
// both plausibly "being" the same still-unlinked LifeLenz person is real, independent evidence
// they're actually one human with two accounts, distinct from the two profiles' names merely
// resembling each other.
function sharedRosterHits(nameA, nameB, candidates) {
  if (!Array.isArray(candidates) || !candidates.length) return [];
  const hits = [];
  for (const c of candidates) {
    if (!c || !c.name) continue;
    const simA = nameSimilarity(nameA, c.name);
    const simB = nameSimilarity(nameB, c.name);
    if (simA >= FUZZY_THRESHOLD && simB >= FUZZY_THRESHOLD) {
      hits.push({ loc: c.loc || null, personKey: c.personKey || null, name: c.name, simA, simB });
    }
  }
  return hits;
}

// Relatives at one store (owner report, 2026-12-30): two people who share a long last name score over FUZZY_THRESHOLD on
// the whole name even when their first names are nothing alike, and the screen then offers to disable one of their logins.
// Two checks, because either alone misses a case:
//   1. The first names must resemble each other on their own. 0.6 keeps the typos this list exists for (Jon/John 0.75,
//      Sara/Sarah 0.8) and drops different names (0.5 for the reported pair). Needs nothing but the names, so it also
//      protects a viewer who cannot read the LifeLenz roster.
//   2. Each has their own LifeLenz record: two records, two employees. Covers relatives whose first names are close too.
// An exact name match skips both. Merging any two people by hand is unaffected.
export const FIRST_NAME_THRESHOLD = 0.6;
const firstNameOf = (name) => normalizePersonName(name).split(' ')[0] || '';
function differentPeople(a, b, lifelenzKeyById) {
  if (nameSimilarity(firstNameOf(a.name), firstNameOf(b.name)) < FIRST_NAME_THRESHOLD) return true;
  const ka = lifelenzKeyById?.get(a.id), kb = lifelenzKeyById?.get(b.id);
  return !!ka && !!kb && String(ka).toLowerCase() !== String(kb).toLowerCase();
}

// `profiles`: plain profiles rows ({id, name, email, role, accessible_locs, ...}) — the same
// shape loadTimeOffEligibleProfiles()/the main Admin app's Users tab already load; no re-shaping
// needed. Rows missing an id or a name are skipped (can't be compared), and a profile already
// merged into another (`merged_into` set) or disabled (`disabled_at` set) is excluded — it is no
// longer a live account worth flagging as a duplicate of anything.
//
// `candidates` (optional): unlinked LifeLenz roster rows ({name, loc, personKey}) — the "same
// LifeLenz person_key" corroborating signal. Pass roster.filter(r => !r.personId) from this
// app's own eligible-roster shape (buildEligibleRoster(), src/engine/time-off.js) — no new
// loader needed, this is the same roster the Users & Balances / Sync Exceptions tabs already
// hold in memory.
//
// `lifelenzKeyById` (optional): Map of profile id -> that person's own LifeLenz person_key (buildEligibleRoster's
// lifelenzPersonKey). Two different keys = two employees, never suggested.
//
// Returns candidate pairs, sorted best-first (exact name > fuzzy name; within a tier, higher
// score first, then corroborated pairs first). Each pair:
//   { key, a, b, reason: 'exact_name'|'fuzzy_name', score,
//     corroboration: { sameStore, rosterHits: [{loc, personKey, name}] } }
// Nothing below FUZZY_THRESHOLD is returned at all — corroboration can raise confidence in a
// pair that already cleared the name-similarity bar, but it is never, on its own, enough to
// flag two people with dissimilar names as the same person (that would be a much higher false-
// positive rate for a much weaker signal — see sameStore()'s own comment).
export function findDuplicateProfiles({ profiles = [], candidates = [], lifelenzKeyById = null } = {}) {
  const live = (profiles || []).filter(p => p && p.id && p.name && !p.merged_into && !p.disabled_at);
  const pairs = [];
  for (let i = 0; i < live.length; i++) {
    for (let j = i + 1; j < live.length; j++) {
      const a = live[i], b = live[j];
      const score = nameSimilarity(a.name, b.name);
      if (score < FUZZY_THRESHOLD) continue;
      const reason = score === 1 ? 'exact_name' : 'fuzzy_name';
      if (reason === 'fuzzy_name' && differentPeople(a, b, lifelenzKeyById)) continue;
      const rosterHits = sharedRosterHits(a.name, b.name, candidates);
      pairs.push({
        key: pairKey(a.id, b.id),
        a, b, reason, score,
        corroboration: {
          sameStore: sameStore(a.accessible_locs, b.accessible_locs),
          rosterHits,
        },
      });
    }
  }
  return pairs.sort((x, y) => {
    if (y.score !== x.score) return y.score - x.score;
    const cx = (x.corroboration.sameStore ? 1 : 0) + (x.corroboration.rosterHits.length ? 1 : 0);
    const cy = (y.corroboration.sameStore ? 1 : 0) + (y.corroboration.rosterHits.length ? 1 : 0);
    return cy - cx;
  });
}

// One-line, human-readable explanation for the UI — never just a bare score.
export function describeDuplicateReason(pair) {
  if (!pair) return '';
  const pct = Math.round(pair.score * 100);
  let base = pair.reason === 'exact_name' ? 'Exact name match' : `Fuzzy name match (${pct}% similar)`;
  const extras = [];
  if (pair.corroboration?.sameStore) extras.push('same store');
  if (pair.corroboration?.rosterHits?.length) extras.push('one LifeLenz record that looks like both');
  if (extras.length) base += ` — corroborated by ${extras.join(' + ')}`;
  return base;
}

// Validates a candidate merge pair before either the automatic or the manual-override flow
// submits it — shared so both paths reject the same obviously-invalid inputs with the same
// message, rather than the UI silently disabling a button with no explanation and the RPC's own
// `raise exception` being the only feedback. Does NOT re-check role/permission (that is gated at
// the UI entry point and re-enforced server-side inside merge_profiles() itself) — purely the
// "do these two ids even make sense as a merge pair" shape check.
export function validateMergePair({ duplicate, canonical } = {}) {
  if (!duplicate || !canonical) return { ok: false, error: 'Pick two profiles to merge.' };
  if (!duplicate.id || !canonical.id) return { ok: false, error: 'Both profiles need an id.' };
  if (duplicate.id === canonical.id) return { ok: false, error: 'Pick two different profiles — a profile cannot be merged into itself.' };
  if (duplicate.merged_into) return { ok: false, error: `${duplicate.name || 'That profile'} has already been merged into another account.` };
  if (canonical.merged_into) return { ok: false, error: `${canonical.name || 'That profile'} has already been merged into another account — merge into ITS canonical profile instead.` };
  return { ok: true, error: null };
}
