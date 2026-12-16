#!/usr/bin/env node
// Claude role and panel plan (2026-12-15), cards 2-5 -- the org_config half of the migration.
//
//   node scripts/migrate-org-roles-bundles.mjs                  dry run: READS the live values (one tenant), checks the
//                                                               Time-Off-only users, writes the backup file, prints the
//                                                               diff, changes NOTHING in the database
//   node scripts/migrate-org-roles-bundles.mjs --apply          same, then writes org_roles + globally_disabled_panels
//   ... --apply --only=roles | --only=globals                   write just one. ORDER MATTERS: write `globals` only AFTER the
//                                                               code in the PR is deployed -- the OLD code applies that list to
//                                                               admin/owner too (it hid panels from them), the new code does not.
//                                                               `roles` is inert under old code (it only adds enabledBundles + descriptions; permissions are never touched).
//   ... --tenant <uuid>                                         required only if org_config holds these keys for >1 tenant (validated as a UUID)
//   ... --allow-gains                                           apply even though some role would GAIN a panel it cannot see today (default: refuse)
//   ... --force                                                 also RESET enabledBundles on roles that already carry them (default: leave them)
//   ... --ignore-timeoff-gaps                                   apply even though some Time-Off-only user lacks a time-off ALLOW row
//   node scripts/migrate-org-roles-bundles.mjs --restore <backup.json>   write a backup's values back (rollback)
//   node scripts/migrate-org-roles-bundles.mjs --offline <roles.json> [<globals.json>]   pure computation, NO network
//
// Needs SUPABASE_ACCESS_TOKEN + SUPABASE_PROJECT_REF (Management API, same path CLAUDE.md's standing schema
// authorization uses). One request per read/write, a hard 25 s timeout each, NO retries -- if the database is
// struggling this script reports it and stops rather than adding load.
//
// org_config's primary key: schema-fix-org-config-tenant-pk-2026-11-13.sql changes it from (key) to
// (key, tenant_id) and the app upserts with onConflict 'key,tenant_id'. This script does NOT depend on which
// shape is live: it reads pg_constraint and prints it, reads ONE tenant's rows, and writes with
// UPDATE ... WHERE key AND tenant_id, falling back to an INSERT carrying that explicit tenant_id when no row
// exists -- never `on conflict (key)`, which fails once the composite key is live. --restore uses the same writer.
//
// What it does (all from permissions.js buildBundleMigration, the same pure function the tests use):
//   - org_roles: every built-in role gets `enabledBundles` from card 3 (NOT translated from its old
//     disabledPanels); `disabledPanels` is left exactly as is (the rollback path); the missing built-in roles are
//     appended so 14 are saved; every role's `permissions` left exactly as saved (OM keeps payroll.view, owner decision
//     2026-12-16); absent descriptions filled.
//   - globally_disabled_panels: the card 4 list is UNIONED with whatever is already saved.
// The FIRST backup (memory/backup-org-roles-before-bundles.json) is the clean pre-migration state and is never
// overwritten: a later run writes a timestamped sibling instead.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildBundleMigration, DEFAULT_ROLES, normalizeOrgRoles, canSeePanel, usesBundles } from '../src/engine/permissions.js';
import { PANELS } from '../src/app/panel-registry.js';
import { KILL_SWITCH_IDS, RETIRED_KILL_IDS, ROLE_DEFAULT_BUNDLES } from '../src/engine/panel-bundles.js';

let args = process.argv.slice(2);
const flag = (n) => args.includes(n);
const val = (n) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : null; };
const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const backupDir = () => process.env.MIGRATE_BACKUP_DIR || path.join(ROOT, 'memory'); // overridable so tests never write into memory/
const KEYS = ['org_roles', 'globally_disabled_panels'];
// A "Time Off only" user is one with a DENY row for (nearly) every panel (buildTimeOffOnlyOverrideRows writes
// one per registered panel); this is a floor well below that count, well above any hand-made single denial.
const TIMEOFF_ONLY_MIN_DENIES = 40;

// `force` re-sets enabledBundles on roles that already carry them; without it a second full --apply leaves any role
// the owner (or an earlier run) already migrated exactly as it is. Retired kill ids (morning-brief, quick-capture:
// the owner took them off the list on 2026-12-15) are removed from whatever is already saved.
export function computeTargets(rolesNow, globalsNow, { force = false } = {}) {
  const rolesNext = buildBundleMigration(rolesNow, { force });
  const globalsNext = [...new Set([...(Array.isArray(globalsNow) ? globalsNow : []), ...KILL_SWITCH_IDS])]
    .filter(id => !RETIRED_KILL_IDS.includes(id));
  return { rolesNext, globalsNext };
}

// The tenant is interpolated into SQL text, so it must be a canonical UUID -- anything else is refused outright.
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function assertUuid(v, what = 'tenant') {
  if (typeof v !== 'string' || !UUID_RE.test(v)) throw new Error(`${what} must be a UUID, got ${JSON.stringify(String(v)).slice(0, 60)}`);
  return v.toLowerCase();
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

// Pure: per role, the registry panels the BUNDLE model would show that the role's CURRENT (legacy) setup does not --
// computed from the FETCHED live list exactly the way the app loads it (normalizeOrgRoles), using each saved role's own
// perm keys and disabledPanels (bundle mode ignores disabledPanels, so a panel a live role hides today can come back).
// The hold list is left out of both sides: it applies equally to both models. Admin/owner see everything either way.
export function visibleGains(rolesNow, rolesNext) {
  const legacy = normalizeOrgRoles(rolesNow || []).map(({ enabledBundles, ...r }) => r);
  const next = normalizeOrgRoles(rolesNext || []);
  const out = {};
  for (const r of next) {
    if (!usesBundles(r) || r.level <= 1) continue;
    const gained = PANELS.filter(p => canSeePanel(p, { roleId: r.id, roles: next, globalList: [] }) && !canSeePanel(p, { roleId: r.id, roles: legacy, globalList: [] })).map(p => p.id);
    if (gained.length) out[r.id] = gained;
  }
  return out;
}

// Pure: per role, [panels visible today (legacy, from the live list), panels visible after the migration]. Same
// normalization and same "hold list left out of both sides" rule as visibleGains.
export function visibleCounts(rolesNow, rolesNext) {
  const legacy = normalizeOrgRoles(rolesNow || []).map(({ enabledBundles, ...r }) => r);
  const next = normalizeOrgRoles(rolesNext || []);
  const n = (roles, id) => PANELS.filter(p => canSeePanel(p, { roleId: id, roles, globalList: [] })).length;
  return Object.fromEntries(next.map(r => [r.id, [n(legacy, r.id), n(next, r.id)]]));
}

// Prints the gains + before/after counts block (shared by the offline run and the live dry run).
function printSafetyReport(rolesNow, rolesNext) {
  const gains = visibleGains(rolesNow, rolesNext);
  const counts = visibleCounts(rolesNow, rolesNext);
  console.log('\nVisible registry panels per role, today (legacy) -> after the migration, and panels GAINED:');
  for (const [id, [before, after]] of Object.entries(counts)) console.log(`   ${id.padEnd(16)} ${String(before).padStart(3)} -> ${String(after).padStart(3)}   gained: ${gains[id] ? gains[id].join(', ') : '0'}`);
  return gains;
}

// Pure: roles that ALREADY carry enabledBundles (an earlier run / the first PR) that differ from today's defaults.
// A normal --apply keeps them exactly as they are, so this is printed LOUDLY in the dry run.
export function staleBundleRoles(rolesNow) {
  const out = [];
  for (const r of rolesNow || []) {
    const def = ROLE_DEFAULT_BUNDLES[r?.id];
    if (!def || !usesBundles(r)) continue;
    const have = Array.isArray(r.enabledBundles) ? r.enabledBundles : [];
    const added = have.filter(b => !def.includes(b)), removed = def.filter(b => !have.includes(b));
    if (added.length || removed.length) out.push({ id: r.id, added, removed });
  }
  return out;
}

// Pure: which Time-Off-only users would lose their only visible panel because they lack a time-off ALLOW row.
// `rows` = [{ scope_id, denies, has_allow }].
export function timeOffGaps(rows) {
  return (rows || []).filter(r => Number(r.denies) >= TIMEOFF_ONLY_MIN_DENIES && !r.has_allow).map(r => r.scope_id);
}

// Pure: SQL for one org_config write that works under BOTH primary-key shapes, for one explicit tenant.
export function upsertSql(key, tenantId, value) {
  const v = `'${JSON.stringify(value).replace(/'/g, "''")}'::jsonb`;
  const k = `'${key.replace(/'/g, "''")}'`;
  const t = `'${assertUuid(tenantId)}'::uuid`;
  return `with u as (update org_config set data = ${v}, updated_at = now() where key = ${k} and tenant_id = ${t} returning 1) ` +
    `insert into org_config (key, tenant_id, data, updated_at) select ${k}, ${t}, ${v}, now() where not exists (select 1 from u)`;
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
    const gFile = args[args.indexOf('--offline') + 2];
    const globalsNow = gFile && !gFile.startsWith('--') ? JSON.parse(fs.readFileSync(gFile, 'utf8')) : [];
    const { rolesNext, globalsNext } = computeTargets(rolesNow, globalsNow);
    console.log(describeDiff(rolesNow, rolesNext, globalsNow, globalsNext).join('\n'));
    console.log(`roles after: ${rolesNext.length} (${DEFAULT_ROLES.length} built-in expected)`);
    const g = printSafetyReport(rolesNow, rolesNext);
    console.log(Object.keys(g).length ? `\n!! ${Object.keys(g).length} role(s) would GAIN panels -- an --apply would refuse.` : '\nZERO gained panels for every role.');
    return;
  }
  if (val('--restore')) {
    const b = JSON.parse(fs.readFileSync(val('--restore'), 'utf8'));
    for (const key of KEYS) {
      if (!(key in b.values)) continue;
      const tenant = b.tenants?.[key];
      if (!tenant) throw new Error(`backup has no tenant_id for ${key}; refusing to guess`);
      await mgmt(upsertSql(key, assertUuid(tenant), b.values[key]));
      console.log('restored', key, 'for tenant', tenant);
    }
    return;
  }

  // Informational: which primary key shape is live (the writer below works under either).
  const pk = await mgmt(`select pg_get_constraintdef(oid) as def from pg_constraint where conrelid = 'public.org_config'::regclass and contype = 'p'`);
  console.log('org_config primary key:', pk[0]?.def || '(none found)');

  // Tenant-specific read: never "first match across tenants".
  const rows = await mgmt(`select key, tenant_id::text as tenant_id, data from org_config where key in ('org_roles','globally_disabled_panels')`);
  const tenants = [...new Set(rows.map(r => r.tenant_id))];
  const tenant = val('--tenant') ? assertUuid(val('--tenant')) : (tenants.length === 1 ? assertUuid(tenants[0]) : null);
  if (!tenant) throw new Error(`org_config holds these keys for ${tenants.length} tenants (${tenants.join(', ')}); pass --tenant <uuid>`);
  const get = (k) => rows.find(r => r.key === k && r.tenant_id === tenant)?.data;
  const rolesNow = get('org_roles'), globalsNow = get('globally_disabled_panels');
  console.log('tenant:', tenant, '| org_roles present:', Array.isArray(rolesNow), '| globally_disabled_panels present:', Array.isArray(globalsNow));
  if (!Array.isArray(rolesNow)) throw new Error('org_roles is missing/not an array for this tenant; refusing to migrate from nothing');

  // Time-Off-only users must hold an ALLOW row for time-off, or the bundle model leaves them with NO panel.
  const tg = await mgmt(`select scope_id::text as scope_id, count(*) filter (where mode = 'deny') as denies, ` +
    `coalesce(bool_or(panel_id = 'time-off' and mode = 'allow'), false) as has_allow ` +
    `from panel_access_overrides where scope_type = 'user' group by scope_id having count(*) filter (where mode = 'deny') >= ${TIMEOFF_ONLY_MIN_DENIES}`);
  const gaps = timeOffGaps(tg);
  console.log(`Time-Off-only users found: ${tg.length}; WITHOUT a time-off ALLOW row: ${gaps.length}${gaps.length ? ' -> ' + gaps.join(', ') : ''}`);

  const force = flag('--force');
  const { rolesNext, globalsNext } = computeTargets(rolesNow, globalsNow, { force });
  const gains = visibleGains(rolesNow, rolesNext);
  const stale = force ? [] : staleBundleRoles(rolesNow);

  console.log(describeDiff(rolesNow, rolesNext, globalsNow, globalsNext).join('\n'));
  for (const s of stale) console.log(`!! role ${s.id} ALREADY carries enabledBundles that differ from the current defaults (+${s.added.join(',') || '-'} / -${s.removed.join(',') || '-'}): KEPT AS IS (older, possibly broader). Pass --force to reset it to the defaults.`);
  const gainRoles = Object.keys(gains);
  if (gainRoles.length) {
    console.log('\n!! PANELS GAINED under the bundle model (not visible to that role today):');
    for (const r of gainRoles) console.log(`   ${r}: ${gains[r].join(', ')}`);
  } else console.log('\nNo role gains a panel it cannot see today (bundle model is a subset of the current setup).');
  printSafetyReport(rolesNow, rolesNext);

  // Refuse BEFORE touching anything (not even a backup file) when a safety check fails.
  const onlyFlag = (args.find(a => a.startsWith('--only=')) || '').slice(7);
  if (flag('--apply')) {
    if (onlyFlag !== 'globals' && gainRoles.length && !flag('--allow-gains')) throw new Error(`refusing to apply: ${gainRoles.length} role(s) would GAIN panels they cannot see today (${gainRoles.join(', ')}). Review the list above; pass --allow-gains to apply anyway`);
    if (gaps.length && !flag('--ignore-timeoff-gaps')) throw new Error('refusing to apply: Time-Off-only users above have no time-off ALLOW row (add it, or pass --ignore-timeoff-gaps)');
  }

  // Backup. A dry run must not write into the repo: it goes to the OS temp dir. Only --apply writes memory/'s backup,
  // and the FIRST one there is the clean one and is never overwritten.
  const already = (rolesNow || []).some(r => r && 'enabledBundles' in r);
  const firstBackup = path.join(backupDir(), 'backup-org-roles-before-bundles.json');
  const target = !flag('--apply') ? path.join(os.tmpdir(), `backup-org-roles-before-bundles-dryrun-${stamp}.json`)
    : (fs.existsSync(firstBackup) ? path.join(backupDir(), `backup-org-roles-before-bundles-${stamp}.json`) : firstBackup);
  fs.writeFileSync(target, JSON.stringify({
    savedAt: new Date().toISOString(), tenants: { org_roles: tenant, globally_disabled_panels: tenant },
    note: already ? 'live org_roles ALREADY carried enabledBundles -- NOT a clean pre-migration state; restore from the first backup' : 'clean pre-migration state',
    values: { org_roles: rolesNow ?? [], globally_disabled_panels: globalsNow ?? [] },
  }, null, 2));
  console.log('backup written:', target, flag('--apply') ? '' : '(dry run: temp dir, not the repo)', already ? '(live value already migrated -- not a clean state)' : '');
  if (!flag('--apply')) { console.log('\nDRY RUN -- nothing written to the database or the repo. Re-run with --apply.'); return; }
  const only = onlyFlag;
  if (only !== 'globals') await mgmt(upsertSql('org_roles', tenant, rolesNext));
  if (only !== 'roles') await mgmt(upsertSql('globally_disabled_panels', tenant, globalsNext));
  const after = await mgmt(`select key, jsonb_array_length(data) as n from org_config where tenant_id = '${tenant}'::uuid and key in ('org_roles','globally_disabled_panels')`);
  console.log('applied. verify read-back:', JSON.stringify(after));
}
// Test seam: run main() with an explicit argv (the tests inject a fake global fetch -- no network).
export async function runForTest(argv) { args = argv; return main(); }
if (import.meta.url === `file://${process.argv[1]}`) main().catch(e => { console.error('FAILED:', e.message); process.exit(1); });
