#!/usr/bin/env node
// @ts-nocheck
// scripts/seed-org-contact-directory.mjs — load the real contact addresses into the admin-only
// `org_contact_directory` table (supabase/schema-org-contact-directory-2026-12-15.sql).
//
//   VITE_SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... \
//     node scripts/seed-org-contact-directory.mjs /path/to/contact-directory-seed.json
//   node scripts/seed-org-contact-directory.mjs /path/to/seed.json --dry-run     # validate only, no env, no network
//
// The JSON file is LOCAL and must never be committed (.gitignore carries the pattern). Shape:
//   { "version": 1, "rows": [ { "kind": "above_store"|"operator"|"supervisor"|"gm",
//                               "key": "...", "name": "...", "org": "...", "role": "...",
//                               "emails": ["..."] }, ... ] }
// Credentials come from env ONLY. This script never logs an address or a credential -- it prints
// per-kind COUNTS only. Upserts on (tenant_id, kind, key), so re-running is safe and an edited
// address in the JSON replaces the stored one.
import fs from 'node:fs';
import { safeCreateClient } from './lib/safe-supabase-client.mjs';

const KINDS = ['above_store', 'operator', 'supervisor', 'gm'];
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// Pure + exported so the test can exercise validation without a DB or a file on disk.
export function validateSeed(json) {
  const rows = Array.isArray(json) ? json : json?.rows;
  const problems = [];
  if (!Array.isArray(rows) || !rows.length) return { rows: [], problems: ['no rows array (or it is empty)'] };
  const seen = new Set();
  const out = [];
  rows.forEach((r, i) => {
    const tag = `row ${i} (${r?.kind || '?'}/${r?.key || '?'})`;
    if (!r || !KINDS.includes(r.kind)) return problems.push(`${tag}: kind must be one of ${KINDS.join('|')}`);
    if (!r.key || typeof r.key !== 'string') return problems.push(`${tag}: key is required`);
    const emails = (Array.isArray(r.emails) ? r.emails : []).map(e => String(e).trim());
    if (!emails.length) return problems.push(`${tag}: emails is empty`);
    if (emails.some(e => !EMAIL_RE.test(e))) return problems.push(`${tag}: an email is malformed`);
    const dup = `${r.kind}|${r.key}`;
    if (seen.has(dup)) return problems.push(`${tag}: duplicate (kind,key)`);
    seen.add(dup);
    out.push({
      kind: r.kind, key: r.key, name: r.name || null, org: r.org || null, role: r.role || null,
      emails, updated_at: new Date().toISOString(),
    });
  });
  return { rows: out, problems };
}

export function countsByKind(rows) {
  const c = {};
  for (const r of rows) c[r.kind] = (c[r.kind] || 0) + 1;
  return c;
}

export async function main(argv = process.argv.slice(2), env = process.env) {
  const dry = argv.includes('--dry-run');
  const file = argv.find(a => !a.startsWith('--'));
  if (!file) { console.error('usage: node scripts/seed-org-contact-directory.mjs <seed.json> [--dry-run]'); return 2; }
  let json;
  try { json = JSON.parse(fs.readFileSync(file, 'utf8')); }
  catch (e) { console.error(`[seed-org-contact-directory] cannot read/parse ${file}: ${e.message}`); return 2; }
  const { rows, problems } = validateSeed(json);
  if (problems.length) { for (const p of problems) console.error(`[seed-org-contact-directory] ✗ ${p}`); return 1; }
  console.log(`[seed-org-contact-directory] ${rows.length} rows valid: ${JSON.stringify(countsByKind(rows))}`);
  if (dry) { console.log('[seed-org-contact-directory] --dry-run: nothing written.'); return 0; }
  const client = safeCreateClient(env.VITE_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY);
  if (!client) { console.error('[seed-org-contact-directory] VITE_SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY not set.'); return 2; }
  const { error } = await client.from('org_contact_directory').upsert(rows, { onConflict: 'tenant_id,kind,key' });
  if (error) { console.error(`[seed-org-contact-directory] ✗ upsert failed: ${error.message}`); return 1; }
  console.log(`[seed-org-contact-directory] ✓ upserted ${rows.length} rows.`);
  return 0;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().then(code => process.exit(code)).catch(e => { console.error('[seed-org-contact-directory] fatal:', e.message); process.exit(1); });
}
