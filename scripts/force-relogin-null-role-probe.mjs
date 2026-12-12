#!/usr/bin/env node
// ── admin_force_relogin() NULL-role probe (dispatch follow-up, 2026-12-12) ──────────────────────
// Runs the REAL schema-force-relogin-2026-12-08.sql + schema-force-relogin-hierarchy-2026-12-09.sql
// + schema-profile-merge-2026-12-12.sql (for the merged_into/disabled_at-aware get_my_role()) and,
// with --with-fix, schema-force-relogin-null-role-fix-2026-12-12.sql on top, inside an embedded
// in-process Postgres (PGlite), auth.uid() stubbed from a session setting -- same technique as
// scripts/time-off-sql-probe.mjs. Never touches live Supabase; no credentials.
//
// What this reproduces: the profile-merge dispatch flagged admin_force_relogin() as having "the
// identical" NULL-role bypass to the one it fixed in merge_profiles()/undo_profile_merge(). Read
// live, admin_force_relogin()'s actual shape is different (an IN-check that sets a boolean, not a
// NOT-IN check inside a raise) -- but there IS a real, measured bug: get_my_role() returns NULL
// for a disabled/merged profile while the profile ROW (person, accessible_locs) still exists, and
// admin_force_relogin()'s non-admin fallback branch re-reads that same row and walks the oversight
// graph with it, never checking disabled_at/merged_into itself. So a disabled/merged account's
// still-unexpired JWT can still force-relogin anyone it used to oversee. Confirmed live 2026-12-12
// via throwaway Supabase rows (rolled back, no data retained); this script re-proves the same
// result with zero credentials, for any future session to re-run.
//
// Usage (PGlite is deliberately NOT a project dependency -- install it without saving):
//   npm i --no-save @electric-sql/pglite@0.2.17
//   node scripts/force-relogin-null-role-probe.mjs              # before the fix
//   node scripts/force-relogin-null-role-probe.mjs --with-fix    # + the fix file
//
// Measured 2026-12-12 (before -> with the fix):
//   disabled_as_force_relogins_old_target   SUCCEEDED (bypass)  -> RAISED: not authorized
//   enabled_as_force_relogins_own_target    SUCCEEDED (legit)   -> SUCCEEDED (legit, unaffected)
//   merged_do_force_relogins_old_report     SUCCEEDED (bypass)  -> RAISED: not authorized
//   admin_still_works                       SUCCEEDED           -> SUCCEEDED (unaffected)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = process.env.MERIDIAN_REPO || path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const WITH_FIX = process.argv.includes('--with-fix');
const FIX = 'schema-force-relogin-null-role-fix-2026-12-12.sql';

let PGlite;
try { ({ PGlite } = await import('@electric-sql/pglite')); }
catch { console.error('PGlite not installed. Run: npm i --no-save @electric-sql/pglite@0.2.17'); process.exit(2); }

const db = new PGlite();
const ex = s => db.exec(s);
const q = async s => { try { return { ok: true, rows: (await db.query(s)).rows }; } catch (e) { return { ok: false, err: e.message.split('\n')[0] }; } };

// Minimal stand-ins for the real tables -- same approach as time-off-sql-probe.mjs: only the
// columns these specific functions touch, not the full schema.sql.
await ex(`
  create role authenticated nologin;
  create schema auth;
  create function auth.uid() returns uuid language sql stable as
    $$ select nullif(current_setting('test.uid', true), '')::uuid $$;
  grant usage on schema auth to authenticated;
  grant execute on function auth.uid() to authenticated;

  create table public.profiles (
    id uuid primary key, role text, person text, accessible_locs text[],
    merged_into uuid, disabled_at timestamptz, force_relogin_at timestamptz
  );
  create table public.staff_assignments (
    person text, target_type text, target text, start_date date
  );
`);

for (const f of ['schema-force-relogin-2026-12-08.sql', 'schema-force-relogin-hierarchy-2026-12-09.sql']) {
  await ex(fs.readFileSync(path.join(REPO, 'supabase', f), 'utf8'));
}
// get_my_role()'s merged_into/disabled_at-aware body lives in the profile-merge migration; pull
// just that function out rather than the whole file (which also creates profile_merges,
// merge_profiles(), etc. that this probe doesn't need).
const mergeSql = fs.readFileSync(path.join(REPO, 'supabase', 'schema-profile-merge-2026-12-12.sql'), 'utf8');
const m = mergeSql.match(/create or replace function public\.get_my_role\(\)[\s\S]*?\$\$;/);
if (!m) { console.error('Could not extract get_my_role() from schema-profile-merge-2026-12-12.sql -- file may have changed shape.'); process.exit(2); }
await ex(m[0]);

if (WITH_FIX) await ex(fs.readFileSync(path.join(REPO, 'supabase', FIX), 'utf8'));

await ex(`grant usage on schema public to authenticated; grant all on all tables in schema public to authenticated;
 grant execute on all functions in schema public to authenticated;`);

const AS_DISABLED = '11111111-1111-1111-1111-111111111111';
const TARGET1 = '22222222-2222-2222-2222-222222222222';
const AS_ENABLED = '33333333-3333-3333-3333-333333333333';
const TARGET1B = '88888888-8888-8888-8888-888888888888';
const DO_MERGED = '44444444-4444-4444-4444-444444444444';
const TARGET2_OM = '55555555-5555-5555-5555-555555555555';
const ADMIN_ID = '66666666-6666-6666-6666-666666666666';
const TARGET3 = '77777777-7777-7777-7777-777777777777';

await ex(`
  insert into public.profiles (id, role, person, accessible_locs, disabled_at) values
    ('${AS_DISABLED}', 'area_supervisor', 'AS_Old', '{9001}', now()),
    -- Separate store, separate target -- AS_Live's own legit oversight, no collision with
    -- AS_Old's walk so the two scenarios can't interfere with each other's resolution.
    ('${AS_ENABLED}',  'area_supervisor', 'AS_Live', '{9002}', null),
    ('${DO_MERGED}',   'do', 'DO_Old', null, null);
  update public.profiles set merged_into = '${AS_ENABLED}' where id = '${DO_MERGED}';
  insert into public.profiles (id, role, person, accessible_locs) values
    ('${TARGET1}', 'gm', 'Target1', '{9001}'),
    ('${TARGET1B}', 'gm', 'Target1B', '{9002}'),
    ('${TARGET2_OM}', 'om', 'Target2_OM', null),
    ('${ADMIN_ID}', 'admin', null, null),
    ('${TARGET3}', 'gm', 'Target3', '{9099}');

  insert into public.staff_assignments (person, target_type, target, start_date) values
    ('AS_Old',  'store', '9001', '2026-01-01'),
    ('AS_Live', 'store', '9002', '2026-01-01'),
    ('DO_Old',  'person', 'Target2_OM', '2026-01-01');
`);

async function tryCall(uid, targetId) {
  await db.exec(`set test.uid = '${uid}';`);
  const role = await q(`select public.get_my_role() as r`);
  const res = await q(`select public.admin_force_relogin('${targetId}'::uuid)`);
  await db.exec(`reset test.uid;`);
  return { role: role.ok ? (role.rows[0].r ?? '<NULL>') : `ERR:${role.err}`, outcome: res.ok ? 'SUCCEEDED' : `RAISED: ${res.err}` };
}

const scenarios = [
  ['disabled_as_force_relogins_old_target', AS_DISABLED, TARGET1],
  ['enabled_as_force_relogins_own_target', AS_ENABLED, TARGET1B],
  ['merged_do_force_relogins_old_report', DO_MERGED, TARGET2_OM],
  ['admin_still_works', ADMIN_ID, TARGET3],
];

console.log(`\n=== force-relogin-null-role-probe ${WITH_FIX ? '(WITH FIX)' : '(current schema)'} ===`);
for (const [name, uid, targetId] of scenarios) {
  const { role, outcome } = await tryCall(uid, targetId);
  console.log(`${name.padEnd(42)} caller_role=${String(role).padEnd(10)} -> ${outcome}`);
}
await db.close();
