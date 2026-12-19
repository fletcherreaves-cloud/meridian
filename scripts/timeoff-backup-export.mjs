#!/usr/bin/env node
// scripts/timeoff-backup-export.mjs — nightly encrypted copy of the Time Off data (2026-12-19).
//
// Runs nightly in GitHub Actions (.github/workflows/timeoff-nightly-backup.yml). Reads every
// time_off_* table plus panel_access_overrides, pending_invites and the Time Off columns of
// profiles (list and column rules: scripts/lib/timeoff-backup.mjs), writes one gzipped JSON per
// table plus a manifest into a tar, encrypts it with TIMEOFF_BACKUP_PASSPHRASE, uploads it to the
// private Storage bucket `timeoff-backups`, then deletes our copies past the newest 30.
// Plan, restore steps and owner steps: memory/plan-timeoff-nightly-backup-2026-12-19.md.
//
// The repo is public and so are its workflow logs: this script prints table names and row counts
// only, never row content. Nothing is written into the repo; the bundle lives in memory and goes
// straight to Storage. It reads Time Off tables and writes only to the backup bucket.
//
// Required env vars:
//   VITE_SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY  — same names every service-role script reads
//   TIMEOFF_BACKUP_PASSPHRASE                     — missing or short = the run fails, never unencrypted
// Optional:
//   TIMEOFF_BACKUP_OUT=<path>  — also write the encrypted file there (for a by-hand run)
//   TIMEOFF_BACKUP_NO_UPLOAD=1 — skip the upload and retention (use with TIMEOFF_BACKUP_OUT)

import { writeFileSync } from 'node:fs';
import {
  BUCKET, KEEP_COPIES, backupObjectName, buildBundle, encryptBundle, joinJsonArrayPages,
  mergeDiscoveredTables, requirePassphrase, selectExpiredBackups, selectQuery, sortBackupsNewestFirst,
} from './lib/timeoff-backup.mjs';

const URL = (process.env.VITE_SUPABASE_URL || '').replace(/\/+$/, '');
const KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
const PAGE = 1000;

function die(msg) { console.error('✗ ' + msg); process.exit(1); }
const auth = { apikey: KEY, Authorization: `Bearer ${KEY}` };

async function liveDefinitions() {
  const res = await fetch(`${URL}/rest/v1/`, { headers: { ...auth, Accept: 'application/openapi+json' } });
  if (!res.ok) throw new Error(`schema description: HTTP ${res.status}`);
  return (await res.json()).definitions || {};
}

async function exportTableOnce(t) {
  const q = selectQuery(t);
  const pages = [];
  let rows = 0, total = null;
  for (let off = 0; ; off += PAGE) {
    const res = await fetch(`${URL}/rest/v1/${t.table}?${q}`, {
      headers: { ...auth, Range: `${off}-${off + PAGE - 1}`, 'Range-Unit': 'items', Prefer: 'count=exact' },
    });
    // 416 = the range starts past the end (rows were deleted mid-read); the count check below catches it.
    if (res.status === 416) break;
    if (!res.ok) throw new Error(`${t.table}: HTTP ${res.status}`);
    const cr = res.headers.get('content-range') || '';
    const m = cr.match(/\/(\d+)$/);
    if (m && total === null) total = Number(m[1]);
    const text = await res.text();
    const n = JSON.parse(text).length;
    pages.push(text);
    rows += n;
    if (n < PAGE || (total !== null && rows >= total)) break;
  }
  return { json: joinJsonArrayPages(pages), rows, total };
}

async function exportTable(t) {
  for (let attempt = 1; attempt <= 2; attempt++) {
    const r = await exportTableOnce(t);
    // The total comes from the first page; a row added or removed mid-read shows up here.
    if (r.total === null || r.total === r.rows) return { ...t, json: r.json, rows: r.rows };
    console.log(`  ${t.table}: changed while reading (${r.rows} read, ${r.total} counted), reading again`);
  }
  throw new Error(`${t.table}: row count kept changing while reading`);
}

async function storage(path, init = {}) {
  const res = await fetch(`${URL}/storage/v1/${path}`, { ...init, headers: { ...auth, ...(init.headers || {}) } });
  if (!res.ok) throw new Error(`storage ${init.method || 'GET'} ${path.split('/').slice(0, 2).join('/')}: HTTP ${res.status}`);
  return res;
}

async function listBackups() {
  const res = await storage(`object/list/${BUCKET}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ prefix: '', limit: 1000, offset: 0, sortBy: { column: 'name', order: 'desc' } }),
  });
  return (await res.json()).map(o => o.name);
}

async function main() {
  let passphrase;
  try { passphrase = requirePassphrase(process.env.TIMEOFF_BACKUP_PASSPHRASE); } catch (e) { die(e.message); }
  if (!URL || !KEY) die('VITE_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required');
  const noUpload = process.env.TIMEOFF_BACKUP_NO_UPLOAD === '1';
  const outPath = process.env.TIMEOFF_BACKUP_OUT || '';
  if (noUpload && !outPath) die('TIMEOFF_BACKUP_NO_UPLOAD=1 needs TIMEOFF_BACKUP_OUT, or the copy goes nowhere');

  const { tables, missing, added } = mergeDiscoveredTables(await liveDefinitions());
  if (missing.length) die(`expected table(s) not found live: ${missing.join(', ')}`);
  if (added.length) console.log(`New time_off_* table(s) found and included: ${added.join(', ')}`);

  const now = new Date();
  const exports = [];
  console.log(`Exporting ${tables.length} tables`);
  for (const t of tables) {
    const e = await exportTable(t);
    console.log(`  ${e.table.padEnd(34)} ${String(e.rows).padStart(7)} rows`);
    exports.push(e);
  }

  const { tar } = buildBundle(exports, now);
  const enc = encryptBundle(tar, passphrase);
  const name = backupObjectName(now);
  console.log(`Bundle: ${exports.length} tables, ${exports.reduce((a, e) => a + e.rows, 0)} rows, ${enc.length} bytes encrypted`);

  if (outPath) { writeFileSync(outPath, enc); console.log('Wrote the encrypted copy to the path in TIMEOFF_BACKUP_OUT'); }
  if (noUpload) { console.log('TIMEOFF_BACKUP_NO_UPLOAD=1: not uploading, not pruning'); return; }

  await storage(`object/${BUCKET}/${name}`, {
    method: 'POST', headers: { 'Content-Type': 'application/octet-stream', 'x-upsert': 'false' }, body: enc,
  });
  console.log(`Uploaded ${name} to ${BUCKET}`);

  const names = await listBackups();
  const expired = selectExpiredBackups(names, KEEP_COPIES, name);
  if (!names.includes(name)) console.log('The new copy is not in the listing yet; skipping retention this run');
  if (expired.length) {
    await storage(`object/${BUCKET}`, {
      method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ prefixes: expired }),
    });
  }
  console.log(`Retention: ${sortBackupsNewestFirst(names).length - expired.length} kept, ${expired.length} deleted`);
}

main().catch(e => die(e.message));
