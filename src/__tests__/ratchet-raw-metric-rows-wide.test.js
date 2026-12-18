// @ts-nocheck
// R1-wide (2026-12-16) — screens must not read the raw row sets the metric chains read, and must
// not query the database directly. Sibling of ratchet-raw-metric-rows.test.js (R1), which is
// UNCHANGED and keeps guarding its 3 fields (laborRows/ctrlRows/opsRows) in src/views at 135.
//
// WHY: R1 only counted 3 of the 19 row sets that src/engine/metric-source.js's METRIC_SOURCES
// chains read. A screen could read qsrActSummaryRows / glimpseRows / schedRows / fobRows / ... on
// its own, pick its own source, and drift from the tiles without failing anything. This test
// reads the row-set list FROM METRIC_SOURCES ITSELF (every `srcs: [['rowSet','field'], ...]`
// entry, plus any row set reachable only through a `derive.inputs` path), so a row set added to
// a chain is covered the day it is added — nobody has to remember to edit a regex.
//
// ⚠️ A CEILING AT TODAY'S COUNT FREEZES EXISTING READS — IT DOES NOT FIX THEM. Everything counted
// below is still a place where a screen picks its own source. This test only guarantees the debt
// cannot GROW (and that paying it down is noticed and locked in). The burn-down order is the
// BURN_DOWN constant below. Do not read a green run as "the screens are on the shared helpers".
//
// SCOPE (counted): src/views, src/components, src/features — EXCEPT src/features/session.js, which
// is the pipeline layer where `ds` itself is assembled (reading raw rows there is its job; same
// carve-out R1's own header explains, and the same reason R1 must not be widened to include it).
// EXCLUDED ON PURPOSE: src/engine and src/lib. That is the chain layer — metric-source.js,
// vs-ly.js, tolerance-status.js, etc. READ raw rows by design (that is what a chain is), and
// fob-reference.js reads fobRows as its own fallback by design. The rule is "screens must go
// through the chain layer", not "nothing may touch rows".
//
// WHAT IS COUNTED: `<ds-ish>.<rowSet>` / `<ds-ish>?.<rowSet>` where <ds-ish> is `ds`, `dsClean`,
// `rds`, `filteredDs` and the like (identifier ending in or starting with `ds`/`Ds`). Whole-line
// comments (`//`, `/*`, `*`) are NOT counted: unlike R1 (which counts comment lines too), a
// comment that merely names `ds.laborRows` is not a read, and counting it would push people to
// delete explanatory comments. Comment-inclusive totals on this base were 370 views / 1
// components / 52 features (the card's 369/1/52 plus one `dsClean.laborRows` alias R1's `\bds`
// pattern misses); the numbers below are comment-excluded.
// KNOWN BLIND SPOTS (stated so nobody mistakes them for coverage): dynamic reads (`ds[key]` — e.g.
// promo-roi.js's PROMO_DS_ROW_KEYS loop), destructuring (`const {laborRows} = ds`), and rows
// passed to a helper as an argument after being read once (the read is still counted where it
// happens). The grep that sized this on 2026-12-16 found none of the first two outside those.
//
// CEILINGS ARE PER FILE, both directions, naming file:line — a new read in file A fails even if
// file B dropped one:
//   - more than the file's ceiling  → FAIL, listing that file's reads with file:line
//   - fewer than the file's ceiling → FAIL, "lower the ceiling to N" (a stale ceiling is slack
//     the class can regrow into)
//   - a file with reads and NO entry is a ceiling of 0 → FAIL naming it.
//
// ALLOWLIST: reads that are not metric sourcing at all (coverage counts, "is any data loaded"
// existence guards, cache fingerprints). Each entry has a ONE-LINE reason and its own exact
// count (also both-directions, so an allowlist entry cannot quietly absorb new reads). Anything
// that cannot be justified in one line stays counted. An entry matches by enclosing top-level
// function name (`fn`) and/or a regex on the line (`match`) — symbols/phrases, never line numbers.
//
// DATABASE READS: a second ratchet counts direct `.from(` calls (supabase) in src/views, same
// per-file rules. Tables that are not metric streams (profiles, org_config, store_vlh_config, the
// Data Manager's own freshness probes) are allowlisted with a reason; what remains counted is a
// screen reading a metric stream (qsr_daily_activity, ...) itself instead of going through a
// loader + metric-source. Direct DB reads in src/features (morning-brief.js, projections.js read
// qsr_daily_activity) and src/components (AuthGate.js reads profiles) are NOT covered — the card
// scoped this to src/views.
//
// Measured on the base (v6.174 PM coordination branch), 2026-12-16, comment-excluded:
//   row-set reads, 345 total: src/views 306 (242 counted + 64 allowlisted), src/components 0,
//   src/features ex session.js 39 (all counted)  =>  281 counted across 26 files.
//   direct DB reads in src/views: 28 total (26 allowlisted non-metric tables, 2 counted) across 8 files.
import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { METRIC_SOURCES, MANUAL_FED_SOURCES } from '../engine/metric-source.js';

// ── Floor for the parser: the number of distinct row sets METRIC_SOURCES names on the base.
// Measured 2026-12-16 = 19. If the parser (or an edit that empties the chains) finds fewer, the
// test FAILS rather than silently ratcheting over nothing. Raise it when row sets are added;
// never lower it to make a failure go away.
const MIN_ROW_SETS = 19;

const ROW_SET_SCOPES = ['src/views', 'src/components', 'src/features'];
const ROW_SET_EXCLUDED_FILES = new Set(['src/features/session.js']);
const DB_SCOPES = ['src/views'];

// Files with the most counted reads at landing — the order to burn them down. (Counted means
// after the allowlist: Data Manager's own coverage grid in analytics.js is allowlisted, so
// analytics.js's remaining reads are real.) Not enforced for order; enforced to exist, so the
// list cannot rot into naming a file that was deleted or already paid off.
export const BURN_DOWN = [
  'src/views/at-a-glance.js',        // 96
  'src/views/analytics.js',          // 35 (after the allowlisted Data Manager grid)
  'src/views/labor-tools.js',        // 30
  'src/features/morning-brief.js',   // 19
  'src/features/location-intel.js',  // 11 (tied with src/views/smart-targets.js)
];

// ── Per-file ceilings (counted reads AFTER the allowlist). file -> count.
const ROW_SET_CEILINGS = {
  'src/features/lifelenz.js': 5,
  'src/features/location-intel.js': 11,
  'src/features/morning-brief.js': 19,
  'src/features/projections.js': 4,
  'src/views/above-store-onepager.js': 3,
  'src/views/analytics.js': 35,
  'src/views/at-a-glance.js': 96,
  'src/views/attention-now.js': 7,
  'src/views/delivery-mix.js': 1,
  'src/views/eom-dashboard.js': 1,
  'src/views/eom-supervisor.js': 5,
  'src/views/graded-visits.js': 4,
  'src/views/inventory.js': 2,
  'src/views/labor-tools.js': 30,
  'src/views/opportunity-dollars.js': 1,
  'src/views/patch-heatmap.js': 1,
  'src/views/performance-reviews.js': 3,
  'src/views/record-day.js': 2,
  'src/views/schedule-retention.js': 7,
  'src/views/schedule-summary.js': 2,
  'src/views/scheduling.js': 9,
  'src/views/signals.js': 4,
  'src/views/smart-targets.js': 10,
  'src/views/store-analytics.js': 7,
  'src/views/store-cockpit.js': 2,
  'src/views/store-dash.js': 3,
};

// ── Allowlist: { file, fn?, match?, count, reason }.
const ROW_SET_ALLOWLIST = [
  { file: 'src/views/analytics.js', fn: 'DataManagerPanel', count: 34, reason: "Data Manager's per-stream coverage/audit grid counts rows and date spans loaded on THIS device — a diagnostic, not a metric value (its own comment forbids routing it through metric-source.js)." },
  { file: 'src/views/sage.js', fn: 'sageHasData', count: 11, reason: "SAGE empty-state guard: 'is any stream loaded at all' (.length existence check), no metric value read." },
  { file: 'src/views/signals.js', fn: 'DataReadiness', count: 10, reason: "Signals data-readiness chips: row counts per upload vs a minimum, not a metric value." },
  { file: 'src/views/signals.js', match: /const hasData =/, count: 3, reason: "Signals empty-state guard: row-count existence check, no metric value read." },
  { file: 'src/views/eom-supervisor.js', match: /const fobLoaded =/, count: 2, reason: "EOM header 'is any FOB loaded' banner flag (.length existence check), no metric value read." },
  { file: 'src/views/targets-vs-actual-report.js', match: /\?\.length/, count: 6, reason: "Targets-vs-Actual late-data re-run fingerprint/deps: row counts plus fobRows identity (v6.215, same-length cloud copy replacing the device cache), only to notice a background fetch landing." },
];

const DB_CEILINGS = {
  'src/views/labor-tools.js': 1,      // qsr_daily_activity read in the Scheduling/labor panel
  'src/views/store-analytics.js': 1,  // qsr_daily_activity read in Store Analytics
};

const DB_ALLOWLIST = [
  { file: 'src/views/analytics.js', fn: 'DataManagerPanel', count: 12, reason: "Data Manager freshness/coverage probes (row counts, min/max dates, pending_reports) — diagnostics about the streams, not metric values." },
  { file: 'src/views/analytics.js', fn: 'StoreVlhConfigPanel', count: 3, reason: "store_vlh_config is per-store physical config (VLH guide lookup), not a metric stream." },
  { file: 'src/views/time-off.js', match: /\.from\('profiles'\)/, count: 3, reason: "profiles lookups for Time Off admin/people pickers — account data, not a metric stream." },
  { file: 'src/views/access-log.js', match: /\.from\('profiles'\)/, count: 1, reason: "profiles name lookup for the access log — account data, not a metric stream." },
  { file: 'src/views/bulk-import.js', match: /\.from\('profiles'\)/, count: 1, reason: "profiles lookup by email during bulk user import — account data, not a metric stream." },
  { file: 'src/views/admin.js', match: /\.from\('profiles'\)/, count: 4, reason: "Admin Users tab reads/writes profiles — account administration, not a metric stream." },
  { file: 'src/views/eom-supervisor.js', match: /\.from\('org_config'\)/, count: 2, reason: "EOM supervisor-group assignment settings live in org_config — org settings, not a metric stream." },
];

// ── Row sets, read from METRIC_SOURCES itself ───────────────────────────────────────────────
// Every `srcs` entry's first element, plus anything a `derive.inputs` path names that is not
// itself a metric key but looks like a row set (a derive can only name metric keys today, which
// are resolved transitively; the fallback is for a future derive that names a row set directly).
export function rowSetsFrom(sources, manualFed = []) {
  const found = new Set(manualFed);
  const seen = new Set();
  const visit = (key) => {
    if (seen.has(key)) return;
    seen.add(key);
    const def = sources[key];
    if (!def) {
      if (/Rows$/.test(String(key))) found.add(key);
      return;
    }
    for (const s of def.srcs || []) if (s && s[0]) found.add(s[0]);
    for (const inp of (def.derive && def.derive.inputs) || []) visit(inp);
  };
  for (const key of Object.keys(sources)) visit(key);
  return [...found].sort();
}

export function buildRowSetPattern(rowSets) {
  // `ds`, `dsClean`, `rds`, `filteredDs`, ... followed by `.` or `?.` and a chain row set.
  return new RegExp(`\\b[a-z]*[dD]s(?:[A-Z]\\w*)?\\??\\.(?:${rowSets.join('|')})\\b`, 'g');
}

// Direct database access: `.from(` that is not Array.from / Object.from / Buffer.from / etc.
export const DB_PATTERN = /(?<!\b(?:Array|Object|Buffer|Uint8Array|Int32Array|Float64Array|String|Promise))\.from\(/g;

// ── Walking + hit finding ───────────────────────────────────────────────────────────────────
function walk(dir) {
  return readdirSync(dir).flatMap(name => {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) return walk(p);
    return /\.(js|jsx)$/.test(name) && !/\.test\.jsx?$/.test(name) ? [p] : [];
  });
}

const COMMENT_LINE = /^\s*(\/\/|\/\*|\*)/;
const TOP_LEVEL_DECL = /^(?:export\s+(?:default\s+)?)?(?:async\s+)?(?:function\s*\*?\s*|const\s+|let\s+|var\s+|class\s+)(\w+)/;

function findHits(files, pattern) {
  const hits = [];
  for (const file of files) {
    const lines = readFileSync(file, 'utf8').split('\n');
    let fn = null;
    lines.forEach((line, i) => {
      const decl = line.match(TOP_LEVEL_DECL);
      if (decl) fn = decl[1];
      if (COMMENT_LINE.test(line)) return;
      const matches = line.match(pattern);
      if (matches) for (const m of matches) hits.push({ file, line: i + 1, text: line.trim().slice(0, 110), fn, m });
    });
  }
  return hits;
}

function filesFor(scopes, excluded = new Set()) {
  return scopes.flatMap(walk).filter(f => !excluded.has(f)).sort();
}

const fmt = h => `  ${h.file}:${h.line}  ${h.m}  |  ${h.text}`;

// Splits hits into allowlisted (per entry, with exact-count check) and counted.
export function applyAllowlist(hits, allowlist) {
  const problems = [];
  const used = new Set();
  const counted = [];
  const perEntry = allowlist.map(() => 0);
  for (const h of hits) {
    const idx = allowlist.findIndex(e =>
      e.file === h.file && (!e.fn || e.fn === h.fn) && (!e.match || e.match.test(h.text)));
    if (idx === -1) counted.push(h);
    else { perEntry[idx]++; used.add(idx); }
  }
  allowlist.forEach((e, i) => {
    const label = `${e.file}${e.fn ? ` (fn ${e.fn})` : ''}${e.match ? ` /${e.match.source}/` : ''}`;
    if (perEntry[i] > e.count) {
      problems.push(`ALLOWLIST ${label}: ${perEntry[i]} matching reads, entry allows ${e.count} (+${perEntry[i] - e.count}). ` +
        `Reason on file: "${e.reason}". If the new read is not that, route it through metric-source.js; ` +
        `if it genuinely is, raise count to ${perEntry[i]}.`);
    } else if (perEntry[i] < e.count) {
      problems.push(`ALLOWLIST ${label}: only ${perEntry[i]} matching reads remain, entry allows ${e.count} — ` +
        `lower the ceiling to ${perEntry[i]}${perEntry[i] === 0 ? ' (and delete the entry)' : ''}.`);
    }
  });
  return { counted, problems };
}

// Per-file, both directions. Returns an array of problem strings (empty = pass).
export function diffCeilings(countedHits, ceilings, what) {
  const byFile = {};
  for (const h of countedHits) (byFile[h.file] ||= []).push(h);
  const problems = [];
  for (const file of new Set([...Object.keys(byFile), ...Object.keys(ceilings)])) {
    const hits = byFile[file] || [];
    const cap = ceilings[file] ?? 0;
    if (hits.length > cap) {
      problems.push(
        `${file}: ${hits.length} ${what}, ceiling ${cap} (+${hits.length - cap}). ` +
        `${cap === 0 && !(file in ceilings) ? 'This file has no ceiling entry. ' : ''}` +
        `Reads in this file (one of them is new):\n${hits.map(fmt).join('\n')}`);
    } else if (hits.length < cap) {
      problems.push(`${file}: ${hits.length} ${what} remain, ceiling was ${cap} — lower the ceiling to ${hits.length}` +
        `${hits.length === 0 ? ' (delete the entry)' : ''}. This is not a bug in your change; it is this ratchet's own upkeep.`);
    }
  }
  return problems;
}

const failWith = (title, problems, advice) => {
  if (problems.length) throw new Error(`${title}\n\n${problems.join('\n\n')}\n\n${advice}`);
};

const ROW_SETS = rowSetsFrom(METRIC_SOURCES, MANUAL_FED_SOURCES);

describe('R1-wide: the row-set list comes from METRIC_SOURCES and the parser is alive', () => {
  it(`finds at least ${MIN_ROW_SETS} row sets (a half-working parser must not pass quietly)`, () => {
    expect(ROW_SETS.length, `parser found ${ROW_SETS.length} row sets: ${ROW_SETS.join(',')}`).toBeGreaterThanOrEqual(MIN_ROW_SETS);
  });

  it('includes the three fields R1 guards, so R1 and this test stay consistent', () => {
    for (const k of ['laborRows', 'ctrlRows', 'opsRows']) expect(ROW_SETS).toContain(k);
  });

  it('rowSetsFrom handles srcs entries AND derive-only paths (synthetic fixture)', () => {
    const fixture = {
      a: { srcs: [['aRows', 'x'], ['bRows', 'y']] },
      b: { derive: { inputs: ['a', 'cRows'], fn: () => 0 } },   // cRows: not a metric key, named only via derive
      c: { derive: { inputs: ['b'], fn: () => 0 } },            // transitive
    };
    expect(rowSetsFrom(fixture)).toEqual(['aRows', 'bRows', 'cRows']);
    expect(rowSetsFrom({})).toEqual([]);                        // the empty case the floor guards
  });
});

describe('R1-wide: screens must not read chain row sets directly (per-file ceilings)', () => {
  const files = filesFor(ROW_SET_SCOPES, ROW_SET_EXCLUDED_FILES);

  it('scope sanity: walked a real number of files and excluded session.js', () => {
    expect(files.length).toBeGreaterThan(50);
    expect(files).not.toContain('src/features/session.js');
    expect(files).toContain('src/views/at-a-glance.js');
  });

  it('every file stays at its own ceiling — route new reads through metric-source.js / vs-ly.js', () => {
    const hits = findHits(files, buildRowSetPattern(ROW_SETS));
    expect(hits.length, 'pattern found nothing — would false-pass').toBeGreaterThan(0);
    const { counted, problems: allowProblems } = applyAllowlist(hits, ROW_SET_ALLOWLIST);
    const problems = [...allowProblems, ...diffCeilings(counted, ROW_SET_CEILINGS, 'raw row-set reads')];
    failWith(
      `Raw metric row-set reads changed (${counted.length} counted, ${hits.length - counted.length} allowlisted, ` +
      `${hits.length} total across src/views + src/components + src/features minus session.js).`,
      problems,
      `Route new reads through metricDaily/metricSeries/metricAvg (src/engine/metric-source.js) or vs-ly.js ` +
      `instead of reading ds.<rowSet> directly — see CLAUDE.md's "Source data through the shared helpers" ` +
      `standing rule. Row sets covered (from METRIC_SOURCES): ${ROW_SETS.join(', ')}.`);
  });

  it('BURN_DOWN names files that still have counted reads', () => {
    for (const f of BURN_DOWN) expect(ROW_SET_CEILINGS[f], `${f} has no ceiling entry — remove it from BURN_DOWN`).toBeGreaterThan(0);
  });

  it('every allowlist entry carries a one-line reason', () => {
    for (const e of ROW_SET_ALLOWLIST.concat(DB_ALLOWLIST)) {
      expect(typeof e.reason === 'string' && e.reason.length > 10 && !e.reason.includes('\n'), `${e.file}`).toBe(true);
    }
  });
});

describe('R1-wide: screens must not query the database directly (src/views, `.from(`)', () => {
  const files = filesFor(DB_SCOPES);

  it('every file stays at its own direct-DB-read ceiling', () => {
    const hits = findHits(files, DB_PATTERN);
    expect(hits.length, 'pattern found nothing — would false-pass').toBeGreaterThan(0);
    const { counted, problems: allowProblems } = applyAllowlist(hits, DB_ALLOWLIST);
    const problems = [...allowProblems, ...diffCeilings(counted, DB_CEILINGS, 'direct .from( database calls')];
    failWith(
      `Direct database reads in src/views changed (${counted.length} counted, ${hits.length - counted.length} allowlisted, ${hits.length} total).`,
      problems,
      `Read metric streams through a loader in src/lib/supabase.js (and the metric-source.js chain), not with ` +
      `supabase.from(...) inside a screen. Non-metric tables (profiles, org_config, config tables) can be ` +
      `allowlisted in DB_ALLOWLIST with a one-line reason.`);
  });
});

describe('R1-wide: the ratchet machinery fails the way it claims to (synthetic)', () => {
  const mk = (file, n) => Array.from({ length: n }, (_, i) => ({ file, line: i + 1, text: 'x', fn: null, m: 'ds.laborRows' }));

  it('a read added in one file fails and names file:line even when another file dropped one', () => {
    const p = diffCeilings([...mk('src/views/a.js', 3), ...mk('src/views/b.js', 1)], { 'src/views/a.js': 2, 'src/views/b.js': 2 }, 'reads');
    expect(p.length).toBe(2);
    expect(p[0]).toMatch(/src\/views\/a\.js: 3 reads, ceiling 2 \(\+1\)/);
    expect(p[0]).toMatch(/src\/views\/a\.js:3 /);
    expect(p[1]).toMatch(/lower the ceiling to 1/);
  });

  it('a file with reads and no entry fails as a ceiling of 0', () => {
    const p = diffCeilings(mk('src/views/new.js', 1), {}, 'reads');
    expect(p[0]).toMatch(/no ceiling entry/);
  });

  it('allowlist entries are exact in both directions', () => {
    const hits = [{ file: 'f.js', line: 1, text: 'ds.laborRows?.length', fn: 'G', m: 'ds.laborRows' }];
    expect(applyAllowlist(hits, [{ file: 'f.js', fn: 'G', count: 1, reason: 'a reason here ok' }]).problems).toEqual([]);
    expect(applyAllowlist(hits, [{ file: 'f.js', fn: 'G', count: 2, reason: 'a reason here ok' }]).problems[0]).toMatch(/lower the ceiling to 1/);
    expect(applyAllowlist(hits, [{ file: 'f.js', fn: 'G', count: 0, reason: 'a reason here ok' }]).problems[0]).toMatch(/entry allows 0/);
  });

  it('DB pattern ignores Array.from / Object.from but matches chained and direct supabase.from', () => {
    const t = s => s.match(DB_PATTERN)?.length || 0;
    expect(t("Array.from(new Set(x))")).toBe(0);
    expect(t("supabase.from('profiles').select('id')")).toBe(1);
    expect(t("  .from('profiles').select('id')")).toBe(1);
  });
});
