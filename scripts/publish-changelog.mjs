#!/usr/bin/env node
// @ts-nocheck
// scripts/publish-changelog.mjs -- publish the technical changelog (src/app/changelog/<version>.js)
// into the admin/owner/developer-only `app_changelog` table
// (supabase/schema-app-changelog-2026-12-15.sql).
//
//   node scripts/publish-changelog.mjs              # DRY RUN (default): validate + print counts, no env, no network
//   VITE_SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... \
//     node scripts/publish-changelog.mjs --apply    # upsert every version, then verify the row count
//
// Why this exists: the changelog text used to be bundled into the client. It carries district
// figures and internal debugging notes, so it now lives ONLY in this table, behind RLS. The files
// under src/app/changelog/ remain the authoring source (one file per version, no merge conflicts)
// but no client module imports them -- src/__tests__/changelog-restricted-2026-12-15.test.js
// enforces that. Credentials come from env ONLY and are never printed; this script prints COUNTS
// and version numbers, never an entry's text.
//
// Upserts on (tenant_id, version), so re-running is safe and an edited file replaces its row. It
// never deletes: a removed version file leaves its row behind until someone drops it by hand.
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { safeCreateClient } from './lib/safe-supabase-client.mjs';

const DIR = 'src/app/changelog';
const BATCH = 100; // ~450 KB per request at today's average entry size; well under any gateway limit
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

// Pure + exported so the test can exercise validation against synthetic input without touching disk.
export function validateEntry(file, entry) {
  const problems = [];
  const tag = file;
  if (!entry || typeof entry !== 'object') return [`${tag}: default export is not an object`];
  if (typeof entry.version !== 'string' || !entry.version) problems.push(`${tag}: missing version`);
  else if (path.basename(file, '.js') !== entry.version) problems.push(`${tag}: declares version ${entry.version}, filename disagrees`);
  if (typeof entry.date !== 'string' || !ISO_DATE.test(entry.date)) problems.push(`${tag}: date is not YYYY-MM-DD`);
  // Empty-string lines are legitimate spacers in a few historical entries (6.137), so they are kept
  // verbatim; what is rejected is a non-string line, or an entry with no real text at all.
  if (!Array.isArray(entry.changes) || !entry.changes.some(c => typeof c === 'string' && c.trim())) problems.push(`${tag}: changes is empty or not an array`);
  else if (entry.changes.some(c => typeof c !== 'string')) problems.push(`${tag}: a change line is not a string`);
  return problems;
}

export function toRow(entry) {
  return {
    version: entry.version,
    released: entry.date,
    entries: entry.changes,
    audience: 'technical',
    updated_at: new Date().toISOString(),
  };
}

export async function readAll(dir = DIR) {
  const files = fs.readdirSync(dir).filter(f => /^\d[\w.]*\.js$/.test(f) && f !== 'index.js').sort();
  const rows = [];
  const problems = [];
  const seen = new Map();
  for (const f of files) {
    let mod;
    try { mod = await import(pathToFileURL(path.resolve(dir, f)).href); }
    catch (e) { problems.push(`${f}: does not parse/import (${e.message.slice(0, 80)})`); continue; }
    const entry = mod.default;
    const p = validateEntry(f, entry);
    if (p.length) { problems.push(...p); continue; }
    if (seen.has(entry.version)) { problems.push(`${f}: duplicate of ${seen.get(entry.version)}`); continue; }
    seen.set(entry.version, f);
    rows.push(toRow(entry));
  }
  return { rows, problems, fileCount: files.length };
}

export async function main(argv = process.argv.slice(2), env = process.env, dir = DIR) {
  const apply = argv.includes('--apply');
  const { rows, problems, fileCount } = await readAll(dir);
  if (problems.length) {
    for (const p of problems) console.error(`[publish-changelog] ✗ ${p}`);
    return 1;
  }
  const lines = rows.reduce((n, r) => n + r.entries.length, 0);
  const bytes = rows.reduce((n, r) => n + JSON.stringify(r.entries).length, 0);
  console.log(`[publish-changelog] ${rows.length}/${fileCount} version files valid (${lines} change lines, ${(bytes / 1048576).toFixed(2)} MB of entry text).`);
  if (!apply) { console.log('[publish-changelog] DRY RUN: nothing written. Re-run with --apply to publish.'); return 0; }

  const client = safeCreateClient(env.VITE_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY);
  if (!client) { console.error('[publish-changelog] VITE_SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY not set.'); return 2; }

  let written = 0;
  for (let i = 0; i < rows.length; i += BATCH) {
    const batch = rows.slice(i, i + BATCH);
    const { error } = await client.from('app_changelog').upsert(batch, { onConflict: 'tenant_id,version' });
    if (error) {
      console.error(`[publish-changelog] ✗ upsert failed at batch ${i / BATCH + 1}: ${error.message}`);
      return 1;
    }
    written += batch.length;
  }
  // Verify against the table itself (service role): every version we meant to publish is present.
  const { count, error: cErr } = await client.from('app_changelog').select('version', { count: 'exact', head: true }).eq('audience', 'technical');
  if (cErr) { console.error(`[publish-changelog] ✗ upserted ${written} but the verification count failed: ${cErr.message}`); return 1; }
  if (count < rows.length) { console.error(`[publish-changelog] ✗ upserted ${written} but the table reports only ${count} technical rows.`); return 1; }
  console.log(`[publish-changelog] ✓ upserted ${written} versions; table now holds ${count} technical rows.`);
  return 0;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().then(code => process.exit(code)).catch(e => { console.error('[publish-changelog] fatal:', e.message); process.exit(1); });
}
