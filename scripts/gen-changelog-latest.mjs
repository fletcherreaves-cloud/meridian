#!/usr/bin/env node
// ── Generate changelog-latest.js from the highest version under src/app/changelog/ ──
// R6 (dispatch16, 2026-08-17). Before this, changelog-latest.js and changelog-data.js's newest
// entry were two hand-maintained literals kept in sync by convention + a test that only caught
// drift AFTER it shipped. Splitting into one file per version (src/app/changelog/<version>.js)
// removes the shared-tail-of-array contention that caused five sequential PR rebases in one
// morning — but it also means there is no longer one array to eyeball for "what's newest". This
// script IS the sync mechanism now: it derives LATEST_CHANGELOG_ENTRY from the real files instead
// of asking a human (or an agent) to hand-copy the newest entry into a second location.
//
// 2026-12-15 (changelog restricted to admin/owner/developer): the generated entry may also carry an
// optional one-line `headline`, taken from the newest version file's own optional `headline:'...'`
// field (absent = none). It is the ONLY changelog-derived text that reaches non-privileged roles
// (the generic "What's new" note in changelog-panel.js), so it is validated here: a single line,
// at most 140 characters, and free of anything that looks like a dollar figure. An invalid
// headline FAILS generation loudly rather than being silently dropped or shipped.
//
// Deliberately drops `changes` — App.js only ever reads .version and .date from
// LATEST_CHANGELOG_ENTRY (see App.js's MERIDIAN_VERSION/MERIDIAN_BUILD_DATE derivation). Shipping
// the newest entry's full prose here was #234: dead weight in the entry chunk every version file
// already carries once, correctly, for the lazy changelog panel.
//
// Usage:  node scripts/gen-changelog-latest.mjs [--write]
//         --write updates src/app/changelog-latest.js in place. Without it, prints what would be
//         written and exits non-zero if that differs from the committed file (staleness check —
//         same shape as gen-loader-emits.mjs's EMITS block, run in CI via
//         src/__tests__/changelog-latest-sync.test.js so a forgotten regen fails the suite, not
//         just a human's memory). Catches a stale committed file; it has no way to catch a
//         forgotten src/app/changelog/<version>.js file in the first place (v5.501-5.504, 2026-10).
import { readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';

const DIR = 'src/app/changelog';
const OUT = 'src/app/changelog-latest.js';

const files = readdirSync(DIR).filter(f => /^\d[\w.]*\.js$/.test(f) && f !== 'index.js');

let best = null;
for (const f of files) {
  const src = readFileSync(`${DIR}/${f}`, 'utf8');
  const m = src.match(/export default \{version:'([^']+)', date:'(\d{4}-\d{2}-\d{2})'/);
  if (!m) { console.error(`[gen-changelog-latest] ${f}: could not parse version/date, skipping`); continue; }
  const [, version, date] = m;
  // Same Major.Minor numeric comparator changelog-panel.js's versionSort and the old
  // changelog-version.test.js used — a non-numeric segment (the historical '4.18x' entry)
  // compares as NaN, which is never > anything, so it can never win this race.
  const [maj, min] = version.split('.').map(Number);
  if (!best || maj > best.maj || (maj === best.maj && min > best.min)) {
    best = { version, date, maj, min, file: f };
  }
}

if (!best) { console.error('[gen-changelog-latest] no version files found'); process.exit(1); }

// Optional headline of the newest version (see the header comment). Import the real module rather
// than regexing a string literal, so escapes behave exactly as they do in the app.
//
// The headline is the ONLY changelog text every role sees, and it sits in the eager bundle, so it
// is held to a deliberately paranoid, generic-only standard: one short line with no figures of any
// kind (dollars, percentages, K/M/B magnitudes, sales/labor/cost next to a number, any 4-7 digit
// number such as a store loc id), no mention of a district, and no store name. Anything specific
// belongs in the restricted entry body, never here.
import { STORE_NAMES } from '../src/constants.js';
const HEADLINE_MAX = 140;
const STORE_TERMS = [...new Set(Object.values(STORE_NAMES).flatMap(n => [n, n.split('-')[0]]))]
  .map(t => t.trim()).filter(t => t.length >= 3);
const escRe = t => t.replace(/[.*+?^${}()|[\]\\\/]/g, '\\$&');
const STORE_RE = new RegExp('(?<![A-Za-z])(?:' + STORE_TERMS.map(escRe).join('|') + ')(?![A-Za-z])', 'i');
function headlineProblem(h) {
  if (typeof h !== 'string') return 'headline must be a string';
  if (/[\r\n]/.test(h)) return 'headline must be a single line';
  if (!h.trim()) return 'headline is empty (omit the field instead)';
  if (h.length > HEADLINE_MAX) return `headline is ${h.length} chars (max ${HEADLINE_MAX})`;
  if (/\$\s*\d|\d\s*(?:dollars|usd)\b/i.test(h)) return 'headline looks like it contains a dollar figure';
  if (h.includes('%')) return 'headline contains a percent sign';
  if (/\d[\d.,]*\s?[kmb]\b/i.test(h)) return 'headline contains a K/M/B magnitude after a number';
  if (/\bdistrict/i.test(h)) return 'headline mentions a district';
  if (STORE_RE.test(h)) return 'headline names a store';
  if (/\b\d{4,7}\b/.test(h)) return 'headline contains a 4-7 digit number (looks like a store loc id)';
  if (/\b(?:sales|labor|cost)s?\b[^\d]{0,8}\d|\d[^\d]{0,8}\b(?:sales|labor|cost)s?\b/i.test(h)) return 'headline puts sales/labor/cost within a few characters of a number';
  return null;
}
let headline = null;
{
  const mod = await import(pathToFileURL(resolve(DIR, best.file)).href);
  if (mod.default && mod.default.headline !== undefined) {
    const problem = headlineProblem(mod.default.headline);
    if (problem) { console.error(`[gen-changelog-latest] ${best.file}: ${problem}`); process.exit(1); }
    headline = mod.default.headline;
  }
}
const q = str => "'" + str.replace(/\\/g, '\\\\').replace(/'/g, "\\'") + "'";

const content = `// @ts-nocheck
// #230 — the ONE changelog entry App.js needs synchronously: the latest version+date, for the
// footer text ('Meridian. v'+MERIDIAN_VERSION) and window.__MERIDIAN_VERSION__. Deliberately
// standalone — does NOT import from src/app/changelog/, and is not imported by it — so App.js's
// static import of this file stays tiny regardless of how large the full changelog grows.
// 2026-12-15: the full changelog is restricted to admin/owner/developer (app_changelog table);
// this file is the only changelog data in the client bundle: version, date and, when the newest
// version file declares one, a single-line non-sensitive \`headline\`.
//
// GENERATED by scripts/gen-changelog-latest.mjs — do not hand-edit. Run
// \`node scripts/gen-changelog-latest.mjs --write\` after adding a new src/app/changelog/<version>.js
// file; src/__tests__/changelog-latest-sync.test.js fails the suite if this drifts from the real
// max version, so a forgotten regen is caught before it ships, not after (R6, dispatch16).
export const LATEST_CHANGELOG_ENTRY = {version:'${best.version}', date:'${best.date}'${headline ? `, headline:${q(headline)}` : ''}};
`;

if (process.argv.includes('--write')) {
  writeFileSync(OUT, content);
  console.log(`[gen-changelog-latest] wrote ${OUT}: v${best.version} (${best.date}, from ${best.file})`);
} else {
  const current = (() => { try { return readFileSync(OUT, 'utf8'); } catch { return null; } })();
  if (current !== content) {
    console.error(`[gen-changelog-latest] STALE: committed ${OUT} does not match derived v${best.version} (${best.date}). Run with --write.`);
    process.exit(1);
  }
  console.log(`[gen-changelog-latest] up to date: v${best.version} (${best.date})`);
}
