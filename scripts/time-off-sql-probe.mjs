#!/usr/bin/env node
// ── Time Off real-SQL probe (stress-test dispatch, 2026-12-06) ───────────────────────────────────
// Runs the REAL supabase/schema-time-off.sql (+ schema-rls-my-locs.sql's my_locs() and the
// 2026-12-06 time_off_admins recursion fix) inside an embedded, in-process Postgres (PGlite), with
// auth.uid() stubbed from a session setting, and exercises the balance trigger and RLS policies as
// a NON-superuser role -- so RLS genuinely applies. Never touches live Supabase; no credentials.
//
// Why this exists: the vitest suite (src/__tests__/time-off-e2e-harness.test.js) can only model the
// enforce_time_off_balance() trigger in JS and cannot evaluate RLS at all. This is the measurement
// the JS model and the DRAFT fix were checked against.
//
// Usage (PGlite is deliberately NOT a project dependency -- install it without saving):
//   npm i --no-save @electric-sql/pglite@0.2.17
//   node scripts/time-off-sql-probe.mjs              # current schema
//   node scripts/time-off-sql-probe.mjs --with-fix   # + supabase/DRAFT-NOT-RUN-schema-fix-time-off-request-self-approval-2026-12-06.sql
//
// Measured 2026-12-06 (current schema -> with the draft fix):
//   cal_insert_for_someone_else  REJECTED (RLS)   -> REJECTED   (calibration: RLS is live in this harness)
//   cal_gm_reads_other_store     0 rows           -> 0 rows     (calibration)
//   x_self_award_30d_on_5_left   ACCEPTED         -> REJECTED
//   x_self_approved_insert       ACCEPTED         -> REJECTED
//   x_self_update_approve        ACCEPTED         -> REJECTED
//   x_extend_approved            ACCEPTED         -> REJECTED
//   used_after_cancel            -25 (minted)     -> 0
//   x_year_boundary              7 days to 2026, 0 to 2027 (unchanged by the fix -- product decision)
//   x_days_vs_span               1 day booked for a 31-day span (unchanged by the fix -- product decision)
//   ok_* legit paths             all accepted     -> all accepted
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// MERIDIAN_REPO lets a copy of this script run from a scratch dir that has PGlite installed,
// without installing anything into the checkout's own node_modules.
const REPO = process.env.MERIDIAN_REPO || path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const WITH_FIX = process.argv.includes('--with-fix');
const FIX = 'supabase/DRAFT-NOT-RUN-schema-fix-time-off-request-self-approval-2026-12-06.sql';

let PGlite;
try { ({ PGlite } = await import('@electric-sql/pglite')); }
catch { console.error('PGlite not installed. Run: npm i --no-save @electric-sql/pglite@0.2.17'); process.exit(2); }

const db = new PGlite();
const ex = s => db.exec(s);
const q = async s => { try { return { ok: true, rows: (await db.query(s)).rows }; } catch (e) { return { ok: false, err: e.message.split('\n')[0] }; } };

await ex(`create role authenticated nologin; create schema auth;
 create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('test.uid', true), '')::uuid $$;
 create table public.profiles (id uuid primary key, role text, accessible_locs text[], name text, email text);
 grant usage on schema auth to authenticated; grant execute on function auth.uid() to authenticated;`);
for (const f of ['schema-rls-my-locs.sql', 'schema-time-off.sql', 'schema-fix-time-off-admins-rls-recursion-2026-12-06.sql']) {
  await ex(fs.readFileSync(path.join(REPO, 'supabase', f), 'utf8'));
}
if (WITH_FIX) await ex(fs.readFileSync(path.join(REPO, FIX), 'utf8'));
await ex(`grant usage on schema public to authenticated; grant all on all tables in schema public to authenticated;
 grant execute on all functions in schema public to authenticated;`);

const GM = '11111111-1111-1111-1111-111111111111', AS = '22222222-2222-2222-2222-222222222222';
const ADM = '33333333-3333-3333-3333-333333333333', OTHER = '44444444-4444-4444-4444-444444444444';
await ex(`insert into public.profiles values ('${GM}','gm','{3708}','G','g'),('${AS}','area_supervisor','{3708}','A','a'),
   ('${ADM}','admin',null,'Ad','ad'),('${OTHER}','gm','{5183}','O','o');
 insert into public.time_off_balances (person_id,loc,bucket,year,granted_days) values
   ('${GM}','3708','vacation',2026,10),('${GM}','3708','vacation',2027,10),('${OTHER}','5183','vacation',2026,10);`);

const as = async (uid, s) => { await ex(`reset role; select set_config('test.uid','${uid}',false); set role authenticated;`); const r = await q(s); await ex('reset role'); return r; };
const used = async (id, y = 2026) => (await q(`select used_days::float u from public.time_off_balances where person_id='${id}' and year=${y}`)).rows[0].u;
const ins = (who, id, extra = '', vals = '', dates = `'2026-03-02','2026-03-06',5`) =>
  as(who, `insert into public.time_off_requests (id,person_id,loc,bucket,start_date,end_date,days_requested${extra}) values ('${id}','${who}','3708','vacation',${dates}${vals}) returning status`);
const reset = () => ex(`delete from public.time_off_requests; update public.time_off_balances set used_days=0;`);
const r = {};

r.cal_insert_for_someone_else = await as(GM, `insert into public.time_off_requests (person_id,loc,bucket,start_date,end_date,days_requested) values ('${OTHER}','5183','vacation','2026-03-02','2026-03-02',1)`);
r.cal_gm_reads_other_store = await as(GM, `select count(*)::int n from public.time_off_balances where person_id='${OTHER}'`);

await ex(`update public.time_off_balances set used_days=5 where person_id='${GM}' and year=2026`);
r.x_self_award_30d_on_5_left = await ins(GM, 'aaaaaaaa-0000-0000-0000-000000000001', ',status,awarded_by', `,'approved','${GM}'`, `'2026-06-01','2026-06-30',30`);
await reset();
r.x_self_approved_insert = await ins(GM, 'aaaaaaaa-0000-0000-0000-000000000002', ',status', `,'approved'`);
await ins(GM, 'aaaaaaaa-0000-0000-0000-000000000003');
r.x_self_update_approve = await as(GM, `update public.time_off_requests set status='approved' where id='aaaaaaaa-0000-0000-0000-000000000003' returning status`);

await reset();
r.ok_submit = await ins(GM, 'bbbbbbbb-0000-0000-0000-000000000001');
r.ok_overseer_approve = await as(AS, `update public.time_off_requests set status='approved' where id='bbbbbbbb-0000-0000-0000-000000000001' returning status`);
r.used_after_approve = await used(GM);
r.x_extend_approved = await as(GM, `update public.time_off_requests set end_date='2026-03-31', days_requested=30 where id='bbbbbbbb-0000-0000-0000-000000000001' returning status`);
r.ok_self_cancel_approved = await as(GM, `update public.time_off_requests set status='cancelled' where id='bbbbbbbb-0000-0000-0000-000000000001' returning status`);
r.used_after_cancel = await used(GM);
r.ok_admin_award = await as(ADM, `insert into public.time_off_requests (person_id,loc,bucket,start_date,end_date,days_requested,status,awarded_by) values ('${GM}','3708','vacation','2026-05-01','2026-05-01',1,'approved','${ADM}') returning status`);
r.ok_admin_award_unpaid = await as(ADM, `insert into public.time_off_requests (person_id,loc,bucket,start_date,end_date,days_requested,status,awarded_by,paid) values ('${GM}','3708','unpaid','2026-05-02','2026-05-02',1,'approved','${ADM}',false) returning status`);
await ins(GM, 'bbbbbbbb-0000-0000-0000-000000000002');
r.ok_overseer_deny = await as(AS, `update public.time_off_requests set status='denied' where id='bbbbbbbb-0000-0000-0000-000000000002' returning status`);

await reset();
await ins(GM, 'cccccccc-0000-0000-0000-000000000001', '', '', `'2026-12-28','2027-01-03',7`);
await as(AS, `update public.time_off_requests set status='approved' where id='cccccccc-0000-0000-0000-000000000001'`);
r.x_year_boundary = `2026 used ${await used(GM, 2026)}, 2027 used ${await used(GM, 2027)}`;
await reset();
await ins(GM, 'cccccccc-0000-0000-0000-000000000002', '', '', `'2026-10-01','2026-10-31',1`);
await as(AS, `update public.time_off_requests set status='approved' where id='cccccccc-0000-0000-0000-000000000002'`);
r.x_days_vs_span = `31-day span booked as ${await used(GM)} day(s)`;
await reset();
await ins(GM, 'cccccccc-0000-0000-0000-000000000003', '', '', `'2026-04-01','2026-04-01',11`);
r.ok_floor_refuses_overdraw = await as(AS, `update public.time_off_requests set status='approved' where id='cccccccc-0000-0000-0000-000000000003' returning status`);

console.log(`Time Off SQL probe -- ${WITH_FIX ? 'WITH draft fix' : 'current schema'}`);
for (const [k, v] of Object.entries(r)) {
  const shown = typeof v !== 'object' ? v : v.ok ? 'OK ' + JSON.stringify(v.rows) : 'REJECTED: ' + v.err;
  console.log('  ' + k.padEnd(30) + shown);
}
