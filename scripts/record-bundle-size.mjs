#!/usr/bin/env node
// scripts/record-bundle-size.mjs — appends ONE weekly entry to memory/bundle-size-history.jsonl.
//
// Runs its own `npx vite build` (same command check-bundle-budget.mjs runs — reusing its build
// invocation isn't practical since that script's own process exits non-zero on an over-budget
// build before this logger could read its result, and this logger must record the number
// whether or not the budget still passes) and reuses that script's exact parsing RULES via
// scripts/lib/bundle-budget-parse.mjs (pure functions, no duplicated regexes) to get the eager
// gzip total. Intended to run ONCE A WEEK from the Weekly Platform Digest workflow
// (.github/workflows/weekly-platform-digest.yml), never from the per-PR CI build — see that
// workflow and memory/project-weekly-platform-digest.md for why a once-a-week cadence is enough
// to show a creeping trend without a second build on every PR.
//
//   node scripts/record-bundle-size.mjs [--budget-kb=850] [--log=memory/bundle-size-history.jsonl]
import { execSync } from 'child_process';
import { readFileSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';
import { parseGzipByFile, parseEagerFiles, computeEagerTotal } from './lib/bundle-budget-parse.mjs';
import { appendBundleSizeEntry } from './lib/bundle-size-history.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = join(__dirname, '..');
const DIST_INDEX_HTML = join(REPO_ROOT, 'dist', 'index.html');

function argValue(flag, fallback) {
  const hit = process.argv.find(a => a.startsWith(`--${flag}=`));
  return hit ? hit.split('=')[1] : fallback;
}

const BUDGET_KB = Number(argValue('budget-kb', 850));
const LOG_PATH = join(REPO_ROOT, argValue('log', 'memory/bundle-size-history.jsonl'));

function gitShortSha() {
  if (process.env.GITHUB_SHA) return process.env.GITHUB_SHA.slice(0, 7);
  try { return execSync('git rev-parse --short HEAD', { cwd: REPO_ROOT, encoding: 'utf8' }).trim(); }
  catch { return 'unknown'; }
}

function todayUtc() {
  return new Date().toISOString().slice(0, 10);
}

/** The whole measure → entry pipeline, pure past the one execSync call — split out so a test
 *  can exercise buildEntry()'s shape directly without a real vite build. */
export function buildEntry({ viteOutput, html, budgetKB, date, buildId }) {
  const gzipByFile = parseGzipByFile(viteOutput);
  if (gzipByFile.size === 0) {
    throw new Error('Could not find any gzip size lines in vite build output — the reporter format may have changed.');
  }
  const eagerFiles = parseEagerFiles(html);
  const { eagerKB, entryKB } = computeEagerTotal(gzipByFile, eagerFiles);
  return {
    date, buildId,
    eagerKB: Math.round(eagerKB * 100) / 100,
    entryKB: Math.round(entryKB * 100) / 100,
    budgetKB,
  };
}

function main() {
  let viteOutput;
  try {
    viteOutput = execSync('npx vite build', { cwd: REPO_ROOT, encoding: 'utf8', stdio: ['inherit', 'pipe', 'pipe'], maxBuffer: 32 * 1024 * 1024 });
  } catch (e) {
    process.stdout.write(e.stdout || '');
    process.stderr.write(e.stderr || '');
    console.error('\n✗ [record-bundle-size] vite build failed — not appending a log entry.');
    process.exit(e.status || 1);
  }

  let html;
  try { html = readFileSync(DIST_INDEX_HTML, 'utf8'); }
  catch (e) {
    console.error(`\n✗ [record-bundle-size] could not read ${DIST_INDEX_HTML}: ${e.message}`);
    process.exit(1);
  }

  let entry;
  try {
    entry = buildEntry({ viteOutput, html, budgetKB: BUDGET_KB, date: todayUtc(), buildId: gitShortSha() });
  } catch (e) {
    console.error(`\n✗ [record-bundle-size] ${e.message}`);
    process.exit(1);
  }

  appendBundleSizeEntry(LOG_PATH, entry);
  console.log(`[record-bundle-size] appended ${LOG_PATH}: ${JSON.stringify(entry)}`);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main();
}
