#!/usr/bin/env node
// scripts/timeoff-backup-restore-drill.mjs — prove a Time Off backup can actually be restored.
//
// Downloads the newest copy from the private `timeoff-backups` bucket (or the one named with
// --object, or a local file with --file), decrypts it, checks every table's checksum against the
// manifest, restores every table into a SCRATCH schema `timeoff_restore_drill` (created here and
// dropped again at the end, never `public`), then compares each restored table's row count and
// checksum with the live table and prints a pass/fail table. Counts and pass/fail only: no row
// content is ever printed, so the output is safe in a public workflow log.
//
// A difference against live can also mean someone changed Time Off data after the backup was
// taken. For a clean drill, run it right after a fresh backup (the manual workflow does this by
// default: .github/workflows/timeoff-backup-restore-drill.yml).
//
// Writes: only inside the scratch schema (scripts/lib/timeoff-backup.mjs's assertScratchSchema
// refuses anything else). Reads of `public` are plain SELECTs.
//
// Env vars:
//   TIMEOFF_BACKUP_PASSPHRASE                     — required
//   VITE_SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY  — to download from Storage (not needed with --file)
//   SQL access, one of:
//     SUPABASE_ACCESS_TOKEN + SUPABASE_PROJECT_REF — Supabase Management API (default)
//     TIMEOFF_DRILL_DATABASE_URL                   — a Postgres connection string, run through psql
// Usage:
//   node scripts/timeoff-backup-restore-drill.mjs [--object timeoff-backup-YYYYMMDDTHHMMSSZ.tar.enc] [--file path]
// Plan: memory/plan-timeoff-nightly-backup-2026-12-19.md.

import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import {
  BUCKET, DRILL_SCHEMA, assertScratchSchema, chunkText, decryptBundle, drillVerdict, openBundle,
  requirePassphrase, sortBackupsNewestFirst, sqlChecksum, sqlCreateScratchSchema, sqlCreateScratchTable,
  sqlDropScratchSchema, sqlLoadFromStage, sqlScratchColumns, sqlStagePart,
} from './lib/timeoff-backup.mjs';

const URL = (process.env.VITE_SUPABASE_URL || '').replace(/\/+$/, '');
const KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;

function die(msg) { console.error('✗ ' + msg); process.exit(1); }
function arg(name) {
  const i = process.argv.indexOf(name);
  return i > 0 ? process.argv[i + 1] : null;
}

// ── SQL runners. Both return the rows of the last statement as objects. ───────────────────────
function managementApiRunner(token, ref) {
  return async (query) => {
    const res = await fetch(`https://api.supabase.com/v1/projects/${ref}/database/query`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ query }),
    });
    if (!res.ok) {
      // The error text is Postgres's message about our own SQL; it never echoes row content.
      const msg = (await res.text()).slice(0, 300);
      throw new Error(`SQL failed: HTTP ${res.status} ${msg}`);
    }
    const out = await res.json();
    return Array.isArray(out) ? out : [];
  };
}

function psqlRunner(dbUrl) {
  return async (query) => {
    const q = query.trim().replace(/;\s*$/, '');
    const wantsRows = /^select\b/i.test(q);
    const sql = wantsRows ? `select coalesce(json_agg(q), '[]'::json) from (${q}) q;` : query;
    const r = spawnSync('psql', [dbUrl, '-X', '-q', '-A', '-t', '-v', 'ON_ERROR_STOP=1'], { input: sql, encoding: 'utf8', maxBuffer: 64 << 20 });
    if (r.status !== 0) throw new Error('SQL failed: ' + (r.stderr || '').slice(0, 300));
    return wantsRows ? JSON.parse(r.stdout.trim() || '[]') : [];
  };
}

async function loadEncrypted() {
  const file = arg('--file');
  if (file) return { enc: readFileSync(file), label: 'local file' };
  if (!URL || !KEY) die('VITE_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required to download a backup (or pass --file)');
  const auth = { apikey: KEY, Authorization: `Bearer ${KEY}` };
  let name = arg('--object');
  if (!name) {
    const res = await fetch(`${URL}/storage/v1/object/list/${BUCKET}`, {
      method: 'POST', headers: { ...auth, 'Content-Type': 'application/json' },
      body: JSON.stringify({ prefix: '', limit: 1000, offset: 0, sortBy: { column: 'name', order: 'desc' } }),
    });
    if (!res.ok) die(`could not list ${BUCKET}: HTTP ${res.status}`);
    name = sortBackupsNewestFirst((await res.json()).map(o => o.name))[0];
    if (!name) die(`no backups in ${BUCKET} yet`);
  }
  const res = await fetch(`${URL}/storage/v1/object/${BUCKET}/${encodeURIComponent(name)}`, { headers: auth });
  if (!res.ok) die(`could not download ${name}: HTTP ${res.status}`);
  return { enc: Buffer.from(await res.arrayBuffer()), label: name };
}

async function main() {
  let passphrase;
  try { passphrase = requirePassphrase(process.env.TIMEOFF_BACKUP_PASSPHRASE); } catch (e) { die(e.message); }
  const dbUrl = process.env.TIMEOFF_DRILL_DATABASE_URL;
  const token = process.env.SUPABASE_ACCESS_TOKEN, ref = process.env.SUPABASE_PROJECT_REF;
  if (!dbUrl && !(token && ref)) die('set SUPABASE_ACCESS_TOKEN and SUPABASE_PROJECT_REF, or TIMEOFF_DRILL_DATABASE_URL');
  const sql = dbUrl ? psqlRunner(dbUrl) : managementApiRunner(token, ref);
  const schema = assertScratchSchema(DRILL_SCHEMA);

  const { enc, label } = await loadEncrypted();
  console.log(`Backup: ${label} (${enc.length} bytes)`);
  const { manifest, tables } = openBundle(decryptBundle(enc, passphrase));
  console.log(`Decrypted. Taken ${manifest.created_at}; ${manifest.tables.length} tables; every checksum matches its manifest.`);

  const results = [];
  try {
    await sql(sqlCreateScratchSchema(schema));
    for (const t of manifest.tables) {
      const { json } = tables.get(t.table);
      await sql(sqlCreateScratchTable(schema, t.table, t.columns));
      const parts = chunkText(json);
      for (let i = 0; i < parts.length; i++) await sql(sqlStagePart(schema, i, parts[i]));
      await sql(sqlLoadFromStage(schema, t.table));
      const cols = (await sql(sqlScratchColumns(schema, t.table))).map(r => r.column_name);
      const [restored] = await sql(sqlChecksum(schema, t.table, cols));
      const [live] = await sql(sqlChecksum('public', t.table, cols));
      results.push(drillVerdict({
        table: t.table, backupRows: t.rows,
        restoredRows: Number(restored.n), liveRows: Number(live.n),
        restoredSum: restored.sum, liveSum: live.sum,
      }));
    }
  } finally {
    try { await sql(sqlDropScratchSchema(schema)); console.log(`Dropped scratch schema ${schema}.`); }
    catch (e) { console.error(`✗ could not drop scratch schema ${schema}: ${e.message}`); process.exitCode = 1; }
  }

  console.log('');
  console.log(`${'table'.padEnd(34)} ${'backup'.padStart(7)} ${'restored'.padStart(8)} ${'live'.padStart(7)}  checksum  result`);
  for (const r of results) {
    console.log(`${r.table.padEnd(34)} ${String(r.backupRows).padStart(7)} ${String(r.restoredRows).padStart(8)} ${String(r.liveRows).padStart(7)}  ${r.checksum.padEnd(8)}  ${r.pass ? 'PASS' : 'FAIL'}`);
  }
  const failed = results.filter(r => !r.pass);
  console.log('');
  if (failed.length) {
    console.log(`RESTORE DRILL FAILED on ${failed.length} of ${results.length} tables.`);
    console.log('If backup = restored but live differs, Time Off data may have changed since the backup; rerun right after a fresh backup.');
    process.exitCode = 1;
  } else {
    console.log(`RESTORE DRILL PASSED: all ${results.length} tables restored and match live.`);
  }
}

main().catch(e => die(e.message));
