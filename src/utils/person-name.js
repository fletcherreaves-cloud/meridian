// @ts-nocheck
// Zero-dependency person-name normalization — split out of src/engine/org-structure-match.js
// (2026-12-14, Zükarr/ZuKarr duplicate-patch-row safeguard) so that src/constants.js, a
// near-leaf module with no imports of its own that is itself imported by nearly everything in
// the app, can reuse the SAME fold normalizePersonName() already used for admin-invite name
// matching, without also pulling in that file's much heavier dependency chain
// (org-structure-match.js -> bulk-onboarding.js -> engine/permissions.js ->
// app/panel-registry.js) into constants.js. "Check whether a helper exists before writing one"
// (CLAUDE.md Dev Rules) says reuse, not duplicate — this file is the reuse path for both callers
// instead of a second hand-copied implementation living in constants.js.
//
// Lowercase, trim, collapse internal whitespace, and fold diacritics (NFKD then strip combining
// marks). This is the SAME normalization intent as parsers/index.js's/supabase.js's own
// `_normOrgName` (lowercase+trim+single-space), PLUS diacritic folding, which those don't do —
// needed because a real supervisor is spelled "ZüKarr Eaves" and a plain-ASCII "Zukarr Eaves"
// (or "ZuKarr Eaves") must resolve to the same identity, not a fuzzy near-miss.
export function normalizePersonName(s) {
  return String(s == null ? '' : s)
    .normalize('NFKD').replace(/[̀-ͯ]/g, '')
    .trim().toLowerCase().replace(/\s+/g, ' ');
}
