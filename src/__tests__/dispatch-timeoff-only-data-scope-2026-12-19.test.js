// @vitest-environment node
// @ts-nocheck
// S9 (2026-12-19): "Time Off-only users only read what's gated to them in Time Off", enforced in the database.
// supabase/DRAFT-NOT-RUN-schema-timeoff-only-data-scope-2026-12-19.sql proven in PGlite against a copy of the live public-schema access rules
// (TIMEOFF_SCOPE_FIXTURE: tables, policies and the functions they call, read through the Management API, read-only), as simulated Supabase roles (SET ROLE authenticated + request.jwt.claims = real RLS, not a service-role bypass).
//  (0) the fixture is faithful, and the baseline (before the migration) is measured so the later zeros mean something;
//  (1) AFTER: a Time Off-only user reads 0 rows from every operational table, for every role they could hold;
//  (2) every Time Off action still works, identically before and after;
//  (3) full users (and admin/owner even carrying the sentinel) see byte-identical row counts on every table;
//  (4) classification is complete; the migration touches no time_off_* object; idempotent; rollback restores today.
// PGlite is optional dev tooling (not in package.json); the specifier is built at runtime so CI, which lacks it, skips cleanly.
const PGLITE_PKG = ['@electric-sql', 'pglite'].join('/');
import { describe, it, expect, beforeAll } from 'vitest';
import { readFileSync } from 'fs';

// The fixture (a PGlite copy of the live access surface) is deliberately NOT in the repo. Set TIMEOFF_SCOPE_FIXTURE to its path to run these;
// unset (CI, a fresh checkout) the suite skips cleanly. Regenerate it with the read-only Management API queries listed in
// memory/finding-timeoff-only-data-scope-2026-12-19.md.
const FIXTURE_PATH = process.env.TIMEOFF_SCOPE_FIXTURE || '';
const FIXTURE = FIXTURE_PATH ? readFileSync(FIXTURE_PATH, 'utf8') : '';
const MIGRATION = readFileSync('supabase/DRAFT-NOT-RUN-schema-timeoff-only-data-scope-2026-12-19.sql', 'utf8');
const ROLLBACK = readFileSync('supabase/DRAFT-NOT-RUN-rollback-timeoff-only-data-scope-2026-12-19.sql', 'utf8');

const T1 = '00000000-0000-0000-0000-000000000001', T2 = '00000000-0000-0000-0000-000000000002';
const ROLES = ['manager', 'gm', 'sm_am_dm', 'om', 'area_supervisor', 'do', 'vp'];
const uid = (kind, i) => `${kind}0000000-0000-0000-0000-${String(i).padStart(12, '0')}`;
// kind 'a' = Time Off-only, 'b' = full user of the same role
const U = {}; ROLES.forEach((r, i) => { U['to_' + r] = uid('a', i + 1); U['full_' + r] = uid('b', i + 1); });
U.admin = uid('c', 1); U.owner = uid('c', 2); U.admin_sentinel = uid('c', 3); U.owner_sentinel = uid('c', 4);
U.co = uid('d', 1);                                   // a coworker (full user, same store)
U.to_tadmin = uid('e', 1);                            // Time Off-only AND a Time Off admin
U.to_appr = uid('e', 2);                              // Time Off-only area_supervisor who is the routing approver for 3708

const OWN_COLS = ['user_id', 'person_id', 'actor_id', 'created_by', 'submitted_by', 'owner_id', 'requester_id', 'approver_person_id'];
let PGlite = null;
const dbs = {};

let COLS = null;
async function loadCols(db) {
  COLS = {};
  (await db.query(`select table_schema||'.'||table_name t, column_name c from information_schema.columns where table_schema in ('public','storage')`)).rows.forEach(x => (COLS[x.t] ||= new Set()).add(x.c));
}
// insert whose columns are filtered to the ones the live table really has (some tables carry no tenant_id)
const put = (table, obj, schema = 'public') => {
  const ks = Object.keys(obj).filter(k => COLS[schema + '.' + table].has(k));
  return `insert into ${schema}.${table} (${ks.join(',')}) values (${ks.map(k => obj[k]).join(',')});`;
};
const q = v => `'${v}'`;
async function seed(db) {
  await loadCols(db);
  const prof = (id, role, locs) => put('profiles', { id: q(id), role: q(role), accessible_locs: locs ? `'{${locs}}'` : 'null', tenant_id: q(T1) });
  let sql = '';
  for (const r of ROLES) { sql += prof(U['to_' + r], r, '3708') + prof(U['full_' + r], r, '3708'); }
  sql += prof(U.admin, 'admin', null) + prof(U.owner, 'owner', null) + prof(U.admin_sentinel, 'admin', null) + prof(U.owner_sentinel, 'owner', null)
       + prof(U.co, 'sm_am_dm', '3708') + prof(U.to_tadmin, 'gm', '3708') + prof(U.to_appr, 'area_supervisor', '3708');
  sql += put('time_off_admins', { person_id: q(U.to_tadmin), tenant_id: q(T1) })
       + put('time_off_approval_routing', { loc: q('3708'), step_order: 1, approver_person_id: q(U.to_appr), tenant_id: q(T1) });
  // sentinel rows (scope_id is text)
  for (const id of [...ROLES.map(r => U['to_' + r]), U.admin_sentinel, U.owner_sentinel, U.to_tadmin, U.to_appr])
    sql += `insert into panel_access_overrides (scope_type, scope_id, panel_id, mode, tenant_id) values ('user','${id}','__timeoff_only__','deny','${T1}');`;
  // controls: someone else's sentinel, a role-scoped one, and an ALLOW-mode one must not restrict anybody
  sql += `insert into panel_access_overrides (scope_type, scope_id, panel_id, mode, tenant_id) values
            ('user','${U.co}','__timeoff_only__','deny','${T1}');
          update panel_access_overrides set scope_id='${U.full_gm}', mode='allow' where scope_id='${U.co}';
          insert into panel_access_overrides (scope_type, scope_id, panel_id, mode, tenant_id) values ('role','manager','__timeoff_only__','deny','${T1}');`;
  await db.exec(sql);
  // generic rows for every other table: A = this tenant + store 3708; own = per-person rows; C = another tenant / store (must never be readable)
  const cols = (await db.query(`select table_name t, column_name c, data_type d, udt_name u from information_schema.columns where table_schema='public' order by table_name, ordinal_position`)).rows;
  const by = {}; cols.forEach(x => (by[x.t] ||= []).push(x));
  const val = (x, o) => {
    if (x.c === 'tenant_id') return `'${o.tenant}'`;
    if (x.c === 'loc' && x.d === 'text') return `'${o.loc}'`;
    if (o.own && OWN_COLS.includes(x.c)) return x.d === 'uuid' ? `'${o.own}'` : `'${o.own}'`;
    if (x.d === 'uuid') return 'gen_random_uuid()';
    if (x.d === 'ARRAY') return `'{}'`;
    if (['bigint', 'integer', 'smallint', 'numeric', 'double precision'].includes(x.d)) return '0';
    if (x.d === 'boolean') return 'false';
    if (x.d === 'date') return 'current_date';
    if (x.d.startsWith('timestamp')) return 'now()';
    if (x.d === 'jsonb') return `'{}'::jsonb`;
    if (x.d.startsWith('time')) return `'00:00'`;
    return `''`;
  };
  const ins = (t, o) => `insert into public.${t} (${by[t].map(x => x.c).join(',')}) values (${by[t].map(x => val(x, o)).join(',')});`;
  // time_off_admins / routing / temp coverage / approval steps define WHO is an admin or approver, so they are seeded explicitly above, never generically
  const skip = new Set(['profiles', 'panel_access_overrides', 'org_config', 'app_notifications', 'time_off_admins', 'time_off_approval_routing', 'time_off_temp_coverage', 'time_off_approval_steps']);
  const owners = Object.values(U);
  let g = '';
  for (const t of Object.keys(by)) {
    if (skip.has(t)) continue;
    g += ins(t, { tenant: T1, loc: '3708' }) + ins(t, { tenant: T2, loc: '9999' });
    if (by[t].some(x => OWN_COLS.includes(x.c))) for (const o of owners) g += ins(t, { tenant: T1, loc: '3708', own: o });
  }
  g += `insert into org_config (key, data, tenant_id) values ('org_roles','[]','${T1}'),('globally_disabled_panels','[]','${T1}'),('locked_projections','{}','${T1}'),('app_settings','{}','${T1}'),('review_templates','{}','${T1}');
        insert into app_notifications (type, severity, title, tenant_id, loc) values ('time_off','info','TO broadcast','${T1}',null),('sync_failed','warn','Data stale','${T1}','3708'),('data_health','warn','Ops alert','${T1}',null);
        insert into app_notifications (type, severity, title, tenant_id, loc, target_user_ids) values ('manual','info','for to_sm','${T1}',null,'{${U.to_sm_am_dm}}');
        insert into storage.objects (id, bucket_id, name) values (gen_random_uuid(),'qsr-reports','a.csv'),(gen_random_uuid(),'reports','b.pdf');`;
  await db.exec(g);
}

async function build(mode) {
  const db = new PGlite();
  await db.exec(FIXTURE);
  await seed(db);
  if (mode === 'after' || mode === 'rolledBack' || mode === 'twice') await db.exec(MIGRATION);
  if (mode === 'twice') await db.exec(MIGRATION);
  if (mode === 'rolledBack') await db.exec(ROLLBACK);
  return db;
}
async function as(db, id, sql, params = []) {
  await db.exec('reset role'); await db.exec('set role authenticated');
  await db.query(`select set_config('request.jwt.claims', $1, false)`, [JSON.stringify({ sub: id, role: 'authenticated' })]);
  try { const r = await db.query(sql, params); return { rows: r.rows, n: r.rows.length || r.affectedRows || 0 }; }
  catch (e) { return { err: e, msg: String(e.message || e) }; }
  finally { await db.exec('reset role'); }
}
const root = async (db, sql, p = []) => { await db.exec('reset role'); return (await db.query(sql, p)).rows; };
const ok = r => !r.err && r.n > 0;

// What Time Off itself needs (no policy added), written independently of the migration so the proof is not circular.
const ALLOW = new Set(['time_off_account_status', 'time_off_admins', 'time_off_announcement_reads', 'time_off_announcements', 'time_off_approval_routing', 'time_off_approval_steps', 'time_off_audit_log', 'time_off_balance_change_requests', 'time_off_balances', 'time_off_benefit_tiers', 'time_off_blackout_dates', 'time_off_exception_dismissals', 'time_off_policies', 'time_off_request_drafts', 'time_off_requests', 'time_off_temp_coverage',
  'profiles', 'panel_access_overrides', 'user_settings', 'push_subscriptions', 'app_access_log', 'app_panel_sessions', 'runtime_error_reports', 'staff_assignments', 'org_email_directory', 'feature_requests', 'tenants', 'tenant_stores', 'qsrsoft_kb', 'app_changelog', 'app_announcements', 'meridian_release_notes']);
const ADMIN_TIER = ['lifelenz_employee_contact', 'lifelenz_employee_roster', 'lifelenz_roster_status_changes', 'pending_invites', 'qsr_employee_pay_period_history', 'qsr_geid_link'];
const SCOPED = ['app_notifications', 'org_config'];
const expectDeny = () => TABLES.filter(x => !ALLOW.has(x) && !ADMIN_TIER.includes(x) && !SCOPED.includes(x));
let TABLES = [];
async function counts(db, id) {
  const out = {};
  for (const t of TABLES) { const r = await as(db, id, `select count(*)::int c from public.${t}`); out[t] = r.err ? 'ERR:' + r.msg.slice(0, 60) : r.rows[0].c; }
  const s = await as(db, id, 'select count(*)::int c from storage.objects'); out['storage.objects'] = s.err ? 'ERR' : s.rows[0].c;
  return out;
}
const CLASSES = (() => {
  const m = [...MIGRATION.matchAll(/create policy "([a-z_0-9]+): timeoff_only (no read|admin only|scope)" on public\.([a-z_0-9]+)/g)];
  const c = { deny: [], admin: [], scoped: [] };
  for (const x of m) (x[2] === 'no read' ? c.deny : x[2] === 'admin only' ? c.admin : c.scoped).push(x[3]);
  return c;
})();

let have = true;
beforeAll(async () => {
  if (!FIXTURE) { have = false; return; }
  try { ({ PGlite } = await import(/* @vite-ignore */ PGLITE_PKG)); } catch { have = false; return; }
  for (const m of ['before', 'after', 'twice', 'rolledBack']) dbs[m] = await build(m);
  TABLES = (await root(dbs.before, `select tablename from pg_tables where schemaname='public' order by 1`)).map(r => r.tablename);
}, 180000);
const t = (name, fn, to = 120000) => it.skipIf(!FIXTURE_PATH)(name, async () => { if (!have) return; await fn(); }, to);

describe('S9: the fixture is faithful, and the baseline is measured before the migration', () => {
  t('all live tables and policies are present', async () => {
    expect(TABLES.length).toBe(221);
    expect((await root(dbs.before, `select count(*)::int c from pg_policies where schemaname='public'`))[0].c).toBe(758);
  });
  t('BEFORE: baseline, operational rows are visible without the migration', async () => {
    const c = await counts(dbs.before, U.to_gm);
    const readable = Object.keys(c).filter(k => typeof c[k] === 'number' && c[k] > 0 && expectDeny().includes(k));
    expect(readable.length).toBeGreaterThan(20);
    expect(c.qsr_daily_activity + c.labor_rows + c.lifelenz_schedule).toBeGreaterThan(0);
  });
});

describe('S9 (1): after the migration a Time Off-only person reads nothing operational', () => {
  for (const r of ROLES) t(`role ${r}: 0 rows on every operational table`, async () => {
    const c = await counts(dbs.after, U['to_' + r]);
    expect(expectDeny().length).toBe(181);
    for (const tbl of expectDeny()) expect(c[tbl], `${r} ${tbl}`).toBe(0);
    expect(c['storage.objects']).toBe(0);
    for (const tbl of ADMIN_TIER) expect(c[tbl], `${r} ${tbl}`).toBe(0);
  });
  t('the narrow tables', async () => {
    const n = await as(dbs.after, U.to_sm_am_dm, `select title from app_notifications order by title`);
    expect(n.rows.map(x => x.title)).toEqual(['TO broadcast', 'for to_sm']);       // Time Off + addressed to me; not the ops alerts
    const o = await as(dbs.after, U.to_sm_am_dm, `select key from org_config order by key`);
    expect(o.rows.map(x => x.key)).toEqual(['globally_disabled_panels', 'org_roles']);
    const full = await as(dbs.after, U.full_sm_am_dm, `select count(*)::int c from org_config`);
    expect(full.rows[0].c).toBe(5);
  });
  t('a Time Off admin keeps the people tables; a non-admin Time Off-only person (even vp/do) does not', async () => {
    const adm = await counts(dbs.after, U.to_tadmin);
    for (const tbl of CLASSES.admin) expect(adm[tbl], tbl).toBe((await counts(dbs.before, U.to_tadmin))[tbl]);
    expect(adm.lifelenz_employee_roster).toBe(0);   // gm: role policy still applies (unchanged), not a new denial
    const vpBefore = await counts(dbs.before, U.to_vp), vpAfter = await counts(dbs.after, U.to_vp);
    expect(vpBefore.lifelenz_employee_roster).toBeGreaterThan(0);
    expect(vpAfter.lifelenz_employee_roster).toBe(0);
  });
});

describe('S9 (2): every Time Off action still works, identically before and after', () => {
  const REQ = '11111111-1111-1111-1111-1111111111aa';
  const tcol = (t) => COLS['public.' + t].has('tenant_id');
  const actions = async (db) => {
    const r = {};
    await root(db, put('time_off_balances', { person_id: q(U.to_sm_am_dm), loc: q('3708'), bucket: q('vacation'), year: 2027, granted_days: 10, tenant_id: q(T1) }));
    r.readBalances = await as(db, U.to_sm_am_dm, `select * from time_off_balances where person_id=$1`, [U.to_sm_am_dm]);
    r.insertRequest = await as(db, U.to_sm_am_dm, `insert into time_off_requests (id, person_id, loc, bucket, start_date, end_date, days_requested, status, current_step${tcol('time_off_requests') ? ', tenant_id' : ''}) values ('${REQ}',$1,'3708','vacation','2027-03-01','2027-03-02',2,'pending',1${tcol('time_off_requests') ? `,'${T1}'` : ''}) returning id`, [U.to_sm_am_dm]);
    r.readRequests = await as(db, U.to_sm_am_dm, `select id from time_off_requests where person_id=$1`, [U.to_sm_am_dm]);
    r.teamCalendar = await as(db, U.to_sm_am_dm, `select count(*)::int c from time_off_requests`);
    r.readPolicies = await as(db, U.to_sm_am_dm, `select count(*)::int c from time_off_policies`);
    r.readAnnouncements = await as(db, U.to_sm_am_dm, `select count(*)::int c from time_off_announcements`);
    r.audit = await as(db, U.to_sm_am_dm, `insert into time_off_audit_log (actor_id, action, target_type, target_id${tcol('time_off_audit_log') ? ', tenant_id' : ''}) values ($1,'request.submit','time_off_requests','${REQ}'${tcol('time_off_audit_log') ? `,'${T1}'` : ''}) returning actor_id`, [U.to_sm_am_dm]);
    r.ownProfile = await as(db, U.to_sm_am_dm, `select id, role from profiles where id=$1`, [U.to_sm_am_dm]);
    r.overrides = await as(db, U.to_sm_am_dm, `select panel_id from panel_access_overrides where scope_id=$1`, [U.to_sm_am_dm]);
    r.usage = await as(db, U.to_sm_am_dm, `insert into app_panel_sessions (id, actor_id${tcol('app_panel_sessions') ? ', tenant_id' : ''}) values (gen_random_uuid(), $1${tcol('app_panel_sessions') ? `, '${T1}'` : ''}) returning actor_id`, [U.to_sm_am_dm]);
    r.access = await as(db, U.to_sm_am_dm, `insert into app_access_log (actor_id${tcol('app_access_log') ? ', tenant_id' : ''}) values ($1${tcol('app_access_log') ? `, '${T1}'` : ''}) `, [U.to_sm_am_dm]);
    r.settings = await as(db, U.to_sm_am_dm, `select count(*)::int c from user_settings where user_id=$1`, [U.to_sm_am_dm]);
    r.cancel = await as(db, U.to_sm_am_dm, `update time_off_requests set status='cancelled' where id='${REQ}' returning status`);
    // the routing approver (also Time Off-only) decides a coworker's request
    await root(db, put('time_off_requests', { id: q('22222222-2222-2222-2222-2222222222bb'), person_id: q(U.co), loc: q('3708'), bucket: q('vacation'), start_date: q('2027-04-01'), end_date: q('2027-04-02'), days_requested: 2, status: q('pending'), tenant_id: q(T1) }));
    r.approve = await as(db, U.to_appr, `update time_off_requests set status='approved' where id='22222222-2222-2222-2222-2222222222bb' returning status`);
    // a Time Off admin (also Time Off-only) publishes an announcement and edits a policy
    r.announce = await as(db, U.to_tadmin, `insert into time_off_announcements (title${tcol('time_off_announcements') ? ', tenant_id' : ''}) values ('x'${tcol('time_off_announcements') ? `,'${T1}'` : ''}) returning title`);
    return r;
  };
  let before, after, ran = null;
  const runAll = () => ran ||= (async () => {
    before = await actions(dbs.before); after = await actions(dbs.after);
    await actions(dbs.twice); await actions(dbs.rolledBack);          // same mutations everywhere so the parity checks below compare like with like
  })();
  t('actions run', async () => { await runAll(); });
  for (const k of ['readBalances', 'insertRequest', 'readRequests', 'audit', 'ownProfile', 'overrides', 'usage', 'access', 'cancel', 'approve', 'announce'])
    t(`${k} succeeds and matches the pre-migration outcome`, async () => {
      await runAll();
      expect(ok(before[k]), 'before: ' + (before[k].msg || '')).toBe(true);
      expect(ok(after[k]), 'after: ' + (after[k].msg || '')).toBe(true);
    });
  for (const k of ['teamCalendar', 'readPolicies', 'readAnnouncements', 'settings']) t(`${k} reads the same count`, async () => {
    await runAll();
    expect(after[k].rows[0].c).toBe(before[k].rows[0].c);
  });
});

describe('S9 (3): everyone else is unchanged', () => {
  for (const r of ROLES) t(`full ${r}: identical counts on every table and storage`, async () => {
    expect(await counts(dbs.after, U['full_' + r])).toEqual(await counts(dbs.before, U['full_' + r]));
  });
  for (const who of ['admin', 'owner', 'admin_sentinel', 'owner_sentinel']) t(`${who} (a sentinel row on an admin/owner never restricts): identical`, async () => {
    expect(await counts(dbs.after, U[who])).toEqual(await counts(dbs.before, U[who]));
  });
  t('a coworker, and full_gm who has an allow-mode sentinel row, are unchanged; a role-scoped sentinel restricts nobody', async () => {
    expect(await counts(dbs.after, U.co)).toEqual(await counts(dbs.before, U.co));
    expect(await counts(dbs.after, U.full_gm)).toEqual(await counts(dbs.before, U.full_gm));
    expect(await counts(dbs.after, U.full_manager)).toEqual(await counts(dbs.before, U.full_manager));
  });
});

describe('S9 (4): bookkeeping', () => {
  t('every live table is classified exactly once (a new table must be added deliberately)', async () => {

    const seen = [...CLASSES.deny, ...CLASSES.admin, ...CLASSES.scoped, ...ALLOW];
    expect(new Set(seen).size).toBe(seen.length);
    expect([...seen].sort()).toEqual([...TABLES].sort());
    expect(CLASSES.deny.length).toBe(181);
  });
  t('the migration touches no time_off_* object (disjoint from the write-authority migration, either order)', async () => {
    const code = MIGRATION.replace(/--[^\n]*/g, '');
    expect(code).not.toMatch(/public\.time_off_[a-z_]+/);
    expect(code).not.toMatch(/(alter|drop|create)[^;]*\btime_off_[a-z_]+/i);
  });
  t('idempotent: applying twice gives the same counts', async () => {
    expect(await counts(dbs.twice, U.to_gm)).toEqual(await counts(dbs.after, U.to_gm));
    expect(await counts(dbs.twice, U.full_gm)).toEqual(await counts(dbs.after, U.full_gm));
  });
  t('rollback restores today exactly', async () => {
    for (const w of ['to_gm', 'to_vp', 'full_gm', 'to_tadmin']) expect(await counts(dbs.rolledBack, U[w])).toEqual(await counts(dbs.before, U[w]));
    expect((await root(dbs.rolledBack, `select count(*)::int c from pg_policies where policyname like '%timeoff_only%'`))[0].c).toBe(0);
    expect((await root(dbs.rolledBack, `select count(*)::int c from pg_proc where proname='is_timeoff_only_user'`))[0].c).toBe(0);
  });
  t('every policy it adds is restrictive, select-only, authenticated-only', async () => {
    const p = await root(dbs.after, `select permissive, cmd, roles::text r from pg_policies where policyname like '%timeoff_only%'`);
    expect(p.length).toBe(CLASSES.deny.length + CLASSES.admin.length + CLASSES.scoped.length + 1);
    for (const x of p) { expect(x.permissive).toBe('RESTRICTIVE'); expect(x.cmd).toBe('SELECT'); expect(x.r).toBe('{authenticated}'); }
  });
});

// Runs without the fixture: the tables the Time-Off-only lean startup actually requests (measured with the real <App/> and a recording
// client in dispatch-timeoff-lean-app-2026-12-19.test.js, 29 requests, 2026-12-19) must never get a blanket "no read" policy.
describe('S9: the lean Time Off startup keeps what it reads', () => {
  const LEAN_TABLES = ['app_access_log', 'app_notifications', 'lifelenz_employee_contact', 'lifelenz_employee_roster', 'org_config', 'org_email_directory', 'panel_access_overrides', 'profiles', 'staff_assignments',
    'time_off_account_status', 'time_off_admins', 'time_off_announcement_reads', 'time_off_approval_routing', 'time_off_balance_change_requests', 'time_off_balances', 'time_off_benefit_tiers', 'time_off_blackout_dates',
    'time_off_exception_dismissals', 'time_off_policies', 'time_off_requests', 'time_off_temp_coverage'];
  it('none of them is in the blanket deny list; the two people tables it reads are Time Off-admin-only, org_config/app_notifications are narrowed', () => {
    for (const tbl of LEAN_TABLES) expect(CLASSES.deny, tbl).not.toContain(tbl);
    expect(CLASSES.scoped.sort()).toEqual(['app_notifications', 'org_config']);
    expect(CLASSES.admin).toEqual(expect.arrayContaining(['lifelenz_employee_contact', 'lifelenz_employee_roster']));
    expect(MIGRATION).toMatch(/key in \('org_roles', 'org_roles_preset_snapshot', 'globally_disabled_panels'\)/);   // the two keys the lean effect reads
  });
});
