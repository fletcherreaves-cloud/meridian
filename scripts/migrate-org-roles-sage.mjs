#!/usr/bin/env node
// SAGE for supervisors and up (owner 2026-12-17: "Sage let's go for supervisors and up") -- the org_config half.
//
//   node scripts/migrate-org-roles-sage.mjs                      dry run: READS the live org_roles (one tenant), prints exactly what
//                                                                would change per role, writes a backup into the OS temp dir,
//                                                                changes NOTHING in the database or the repo
//   node scripts/migrate-org-roles-sage.mjs --apply              same, then writes org_roles (backup first, into memory/)
//   ... --tenant <uuid>                                          required only if org_config holds org_roles for >1 tenant
//   node scripts/migrate-org-roles-sage.mjs --restore <backup>   write a backup's org_roles back (rollback)
//   node scripts/migrate-org-roles-sage.mjs --offline <roles.json>   pure computation on a file, NO network
//
// What it changes, and ONLY this (pure function grantSageToRoles below, the same one the tests use):
//   area_supervisor, om, do, vp:
//     - a role on the bundle model gets bundle B25 (the one-panel SAGE bundle) appended to enabledBundles, unless it already
//       holds the sage panel through some bundle;
//     - permissions['analytics.sageBeta'] = true (the Settings -> Roles switch; on the bundle model the effective answer is
//       derived from the bundles, so the two are kept in agreement);
//   every other role (admin, owner, gm, sm_am_dm, manager, office_staff, maintenance, it_tech, people_training, store_support, any
//   custom role) is left byte-for-byte as saved. disabledPanels, descriptions, levels, every other permission: untouched.
// Idempotent: a second run reports "already has SAGE" for all four and plans no write. globally_disabled_panels is not read or
// written (SAGE is not on the hold list).
//
// Needs SUPABASE_ACCESS_TOKEN + SUPABASE_PROJECT_REF (Management API). One request per read/write, 25 s timeout, NO retries.
// Reuses migrate-org-roles-bundles.mjs's upsertSql (explicit-tenant UPDATE-or-INSERT, never `on conflict (key)`) and assertUuid.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { usesBundles } from '../src/engine/permissions.js';
import { isPanelInBundles } from '../src/engine/panel-bundles.js';
import { upsertSql, assertUuid } from './migrate-org-roles-bundles.mjs';

export const SAGE_ROLE_IDS = ['area_supervisor', 'om', 'do', 'vp'];
export const SAGE_BUNDLE = 'B25';
const PERM = 'analytics.sageBeta';

let args = process.argv.slice(2);
const flag = (n) => args.includes(n);
const val = (n) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : null; };
const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const backupDir = () => process.env.MIGRATE_BACKUP_DIR || path.join(ROOT, 'memory');

// Pure. Returns { roles, changes } where changes is one entry per SAGE role id:
//   { id, status: 'change'|'unchanged'|'missing', addBundle: bool, setPerm: bool, before:{bundles,perm}, after:{bundles,perm} }
export function grantSageToRoles(rolesNow) {
  const list = Array.isArray(rolesNow) ? rolesNow : [];
  const changes = [];
  const roles = list.map(r => {
    if (!r || !SAGE_ROLE_IDS.includes(r.id)) return r;
    const bundles = usesBundles(r) ? (Array.isArray(r.enabledBundles) ? r.enabledBundles : []) : null;
    const permNow = !!r.permissions?.[PERM];
    const addBundle = bundles !== null && !isPanelInBundles('sage', bundles);
    const setPerm = r.permissions?.[PERM] !== true;
    const ch = { id: r.id, addBundle, setPerm, before: { bundles, perm: r.permissions?.[PERM] ?? null } };
    if (!addBundle && !setPerm) { changes.push({ ...ch, status: 'unchanged', after: ch.before }); return r; }
    const next = { ...r, permissions: { ...(r.permissions || {}), [PERM]: true } };
    if (addBundle) next.enabledBundles = [...bundles, SAGE_BUNDLE];
    changes.push({ ...ch, status: 'change', after: { bundles: next.enabledBundles ?? null, perm: true } });
    return next;
  });
  for (const id of SAGE_ROLE_IDS) if (!list.some(r => r?.id === id)) changes.push({ id, status: 'missing', addBundle: false, setPerm: false });
  return { roles, changes };
}

export function describeChanges(changes) {
  return changes.map(c => {
    if (c.status === 'missing') return `! role ${c.id}: NOT in the saved list -- left alone (the app appends built-in roles from code defaults, which already carry SAGE)`;
    if (c.status === 'unchanged') return `= role ${c.id}: already has SAGE (bundle model: ${c.before.bundles ? 'sage panel held' : 'legacy role'}; ${PERM}=true) -- no change`;
    const bits = [];
    if (c.addBundle) bits.push(`enabledBundles ${JSON.stringify(c.before.bundles)} -> ${JSON.stringify(c.after.bundles)}`);
    if (c.setPerm) bits.push(`${PERM} ${c.before.perm} -> true`);
    return `~ role ${c.id}: ${bits.join('; ')}`;
  });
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

async function main() {
  if (val('--offline')) {
    const rolesNow = JSON.parse(fs.readFileSync(val('--offline'), 'utf8'));
    const { changes } = grantSageToRoles(rolesNow);
    console.log(describeChanges(changes).join('\n'));
    return;
  }
  if (val('--restore')) {
    const b = JSON.parse(fs.readFileSync(val('--restore'), 'utf8'));
    if (!('org_roles' in (b.values || {}))) throw new Error('backup has no org_roles value');
    const tenant = b.tenants?.org_roles;
    if (!tenant) throw new Error('backup has no tenant_id for org_roles; refusing to guess');
    await mgmt(upsertSql('org_roles', assertUuid(tenant), b.values.org_roles));
    console.log('restored org_roles for tenant', tenant);
    return;
  }

  const rows = await mgmt(`select key, tenant_id::text as tenant_id, data from org_config where key = 'org_roles'`);
  const tenants = [...new Set(rows.map(r => r.tenant_id))];
  const tenant = val('--tenant') ? assertUuid(val('--tenant')) : (tenants.length === 1 ? assertUuid(tenants[0]) : null);
  if (!tenant) throw new Error(`org_config holds org_roles for ${tenants.length} tenants (${tenants.join(', ')}); pass --tenant <uuid>`);
  const rolesNow = rows.find(r => r.tenant_id === tenant)?.data;
  console.log('tenant:', tenant, '| org_roles present:', Array.isArray(rolesNow), '| roles saved:', Array.isArray(rolesNow) ? rolesNow.length : 0);
  if (!Array.isArray(rolesNow)) throw new Error('org_roles is missing/not an array for this tenant; refusing to migrate from nothing');

  const { roles: rolesNext, changes } = grantSageToRoles(rolesNow);
  console.log(describeChanges(changes).join('\n'));
  const todo = changes.filter(c => c.status === 'change');
  console.log(`\n${todo.length} of ${SAGE_ROLE_IDS.length} role(s) would change; every other role is untouched.`);

  const target = flag('--apply') && todo.length ? path.join(backupDir(), `backup-org-roles-before-sage-${stamp}.json`) : path.join(os.tmpdir(), `backup-org-roles-before-sage-dryrun-${stamp}.json`);
  if (todo.length) {
    fs.writeFileSync(target, JSON.stringify({ savedAt: new Date().toISOString(), tenants: { org_roles: tenant }, note: 'org_roles immediately before the SAGE-for-supervisors migration', values: { org_roles: rolesNow } }, null, 2));
    console.log('backup written:', target, flag('--apply') ? '' : '(dry run: temp dir, not the repo)');
  }
  if (!flag('--apply')) { console.log('\nDRY RUN -- nothing written to the database or the repo. Re-run with --apply.'); return; }
  if (!todo.length) { console.log('\nNothing to apply (already migrated).'); return; }
  await mgmt(upsertSql('org_roles', tenant, rolesNext));
  const after = await mgmt(`select jsonb_array_length(data) as n from org_config where tenant_id = '${tenant}'::uuid and key = 'org_roles'`);
  console.log('applied. verify read-back:', JSON.stringify(after), '| roles before:', rolesNow.length);
}
// Test seam: run main() with an explicit argv (tests inject a fake global fetch -- no network).
export async function runForTest(argv) { args = argv; return main(); }
if (import.meta.url === `file://${process.argv[1]}`) main().catch(e => { console.error('FAILED:', e.message); process.exit(1); });
