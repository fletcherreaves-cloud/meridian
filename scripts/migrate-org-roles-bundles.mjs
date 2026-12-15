#!/usr/bin/env node
// Claude role and panel plan (2026-12-15), cards 2-5 -- the org_config half of the migration.
//
//   node scripts/migrate-org-roles-bundles.mjs                  dry run: READS the live values, backs them up
//                                                               to memory/, prints the diff, writes nothing
//   node scripts/migrate-org-roles-bundles.mjs --apply          same, then writes org_roles + globally_disabled_panels
//   ... --apply --only=roles | --only=globals                   write just one. ORDER MATTERS: write `globals` only AFTER the
//                                                               code in this PR is deployed -- the OLD code applies that list to
//                                                               admin/owner too (it hid panels from them), the new code does not.
//                                                               `roles` is inert under old code except OM's payroll.view (intended).
//   node scripts/migrate-org-roles-bundles.mjs --restore <file> writes a backup file's values back (rollback)
//   node scripts/migrate-org-roles-bundles.mjs --offline <roles.json> [<globals.json>]
//                                                               pure computation on local files, NO network (tests/review)
//
// Needs SUPABASE_ACCESS_TOKEN + SUPABASE_PROJECT_REF (Management API, same path CLAUDE.md's standing
// schema authorization uses). One request per read/write, a hard 25 s timeout each, NO retries -- if the
// database is struggling this script reports it and stops rather than adding load.
//
// What it does (all from permissions.js buildBundleMigration, the same pure function the tests use):
//   - org_roles: every built-in role gets `enabledBundles` from card 3 (NOT translated from its old
//     disabledPanels); `disabledPanels` is left exactly as is (the rollback path); the missing built-in
//     roles are appended so 14 are saved; OM's payroll.view -> false; absent descriptions filled.
//   - globally_disabled_panels: the card 4 list is UNIONED with whatever is already saved (nothing
//     already switched off is switched back on by this script).
import fs from 'node:fs';
import path from 'node:path';
import { buildBundleMigration, DEFAULT_ROLES } from '../src/engine/permissions.js';
import { KILL_SWITCH_IDS } from '../src/engine/panel-bundles.js';

const args = process.argv.slice(2);
const flag = (n) => args.includes(n);
const val = (n) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : null; };
const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');

export function computeTargets(rolesNow, globalsNow) {
  const rolesNext = buildBundleMigration(rolesNow);
  const globalsNext = [...new Set([...(Array.isArray(globalsNow) ? globalsNow : []), ...KILL_SWITCH_IDS])];
  return { rolesNext, globalsNext };
}

export function describeDiff(rolesNow, rolesNext, globalsNow, globalsNext) {
  const lines = [];
  const before = new Map((rolesNow || []).map(r => [r.id, r]));
  for (const r of rolesNext) {
    const b = before.get(r.id);
    if (!b) { lines.push(`+ role ${r.id}: ADDED (bundles ${r.enabledBundles?.join(',') || '-'})`); continue; }
    const bits = [];
    if (JSON.stringify(b.enabledBundles) !== JSON.stringify(r.enabledBundles)) bits.push(`enabledBundles ${JSON.stringify(b.enabledBundles ?? null)} -> ${JSON.stringify(r.enabledBundles ?? null)}`);
    if (b.permissions?.['payroll.view'] !== r.permissions?.['payroll.view']) bits.push(`payroll.view ${b.permissions?.['payroll.view']} -> ${r.permissions?.['payroll.view']}`);
    if ((b.description || null) !== (r.description || null)) bits.push('description set');
    if (JSON.stringify(b.disabledPanels || []) !== JSON.stringify(r.disabledPanels || [])) bits.push('!! disabledPanels CHANGED (must not)');
    if (bits.length) lines.push(`~ role ${r.id}: ${bits.join('; ')}`);
  }
  const addedG = globalsNext.filter(x => !(globalsNow || []).includes(x));
  lines.push(`globally_disabled_panels: ${(globalsNow || []).length} -> ${globalsNext.length} (+${addedG.length}: ${addedG.join(', ')})`);
  return lines;
}

async function mgmt(query) {
  const tok = process.env.SUPABASE_ACCESS_TOKEN, ref = process.env.SUPABASE_PROJECT_REF;
  if (!tok || !ref) throw new Error('SUPABASE_ACCESS_TOKEN / SUPABASE_PROJECT_REF not set');
  const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 25000);
  try {
    const res = await fetch(`https://api.supabase.com/v1/projects/${ref}/database/query`, {
      method: 'POST', signal: ctl.signal,
      headers: { Authorization: `Bearer ${tok}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ query }),
    });
    const text = await res.text();
    if (!res.ok) throw new Error(`Management API ${res.status}: ${text.slice(0, 300)}`);
    return JSON.parse(text);
  } finally { clearTimeout(t); }
}
const lit = (v) => `'${JSON.stringify(v).replace(/'/g, "''")}'::jsonb`;

async function main() {
  if (val('--offline')) {
    const rolesNow = JSON.parse(fs.readFileSync(val('--offline'), 'utf8'));
    const gFile = args[args.indexOf('--offline') + 2];
    const globalsNow = gFile && !gFile.startsWith('--') ? JSON.parse(fs.readFileSync(gFile, 'utf8')) : [];
    const { rolesNext, globalsNext } = computeTargets(rolesNow, globalsNow);
    console.log(describeDiff(rolesNow, rolesNext, globalsNow, globalsNext).join('\n'));
    console.log(`roles after: ${rolesNext.length} (${DEFAULT_ROLES.length} built-in expected)`);
    return;
  }
  if (val('--restore')) {
    const b = JSON.parse(fs.readFileSync(val('--restore'), 'utf8'));
    for (const [key, value] of Object.entries(b.values)) {
      await mgmt(`insert into org_config(key,data,updated_at) values ('${key}', ${lit(value)}, now()) on conflict (key) do update set data=excluded.data, updated_at=now()`);
      console.log('restored', key);
    }
    return;
  }
  const rows = await mgmt(`select key, data from org_config where key in ('org_roles','globally_disabled_panels')`);
  const get = (k) => rows.find(r => r.key === k)?.data;
  const rolesNow = get('org_roles'), globalsNow = get('globally_disabled_panels');
  const backup = path.join(ROOT, 'memory', `backup-org-roles-before-bundles-${stamp}.json`);
  fs.writeFileSync(backup, JSON.stringify({ savedAt: new Date().toISOString(), values: { org_roles: rolesNow ?? [], globally_disabled_panels: globalsNow ?? [] } }, null, 2));
  console.log('backup written:', backup);
  const { rolesNext, globalsNext } = computeTargets(rolesNow, globalsNow);
  console.log(describeDiff(rolesNow, rolesNext, globalsNow, globalsNext).join('\n'));
  if (!flag('--apply')) { console.log('\nDRY RUN -- nothing written. Re-run with --apply.'); return; }
  const only = (args.find(a => a.startsWith('--only=')) || '').slice(7);
  if (only !== 'globals') await mgmt(`insert into org_config(key,data,updated_at) values ('org_roles', ${lit(rolesNext)}, now()) on conflict (key) do update set data=excluded.data, updated_at=now()`);
  if (only !== 'roles') await mgmt(`insert into org_config(key,data,updated_at) values ('globally_disabled_panels', ${lit(globalsNext)}, now()) on conflict (key) do update set data=excluded.data, updated_at=now()`);
  console.log('applied. Verify: select key, jsonb_array_length(data) from org_config where key in (\'org_roles\',\'globally_disabled_panels\');');
}
if (import.meta.url === `file://${process.argv[1]}`) main().catch(e => { console.error('FAILED:', e.message); process.exit(1); });
