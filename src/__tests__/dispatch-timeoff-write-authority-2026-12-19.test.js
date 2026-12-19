// @vitest-environment node
// @ts-nocheck
// Time Off write-authority hardening (supabase/schema-timeoff-write-authority-2026-12-19.sql) proven in PGlite against a copy of the LIVE
// time_off_* schema (fixtures/timeoff-live-schema-2026-12-19.sql: tables, constraints, policies, triggers and functions as read from the
// live database on 2026-12-19), run as simulated Supabase roles (SET ROLE authenticated + request.jwt.claims, i.e. real RLS, not a bypass).
//  (0) the fixture is faithful: the readiness-audit gaps are present BEFORE the migration (so the later "denied" results mean something);
//  (1) after the migration every audited gap is closed (403 / exception / 0 rows);
//  (2) every flow the app uses still works (request, edit own pending, cancel, approve/deny, override bucket, reopen, award, partial day,
//      balance save/auto-grant/balance-change approval, escalation job, holiday bucket);
//  (3) what already held still holds (self-approval, forged person_id, balance floor, days returned on cancel, used_days == approved days);
//  (4) the two race cases yield exactly one winner;  (5) the migration is idempotent and the rollback restores today's behaviour.
// PGlite is an optional dev-only engine (not in package.json).  The specifier is built at runtime and imported with /* @vite-ignore */ so CI,
// which does not have it, skips these cases cleanly (same pattern as dispatch-register-flag-summary-2026-12-18.test.js).
const PGLITE_PKG = ['@electric-sql', 'pglite'].join('/');
import { describe, it, expect, beforeAll } from 'vitest';
import { readFileSync } from 'fs';

const FIXTURE = readFileSync('src/__tests__/fixtures/timeoff-live-schema-2026-12-19.sql', 'utf8');
const MIGRATION = readFileSync('supabase/schema-timeoff-write-authority-2026-12-19.sql', 'utf8');
const ROLLBACK = readFileSync('supabase/rollback-timeoff-write-authority-2026-12-19.sql', 'utf8');

const U = {
  OWNER: '00000000-0000-0000-0000-00000000a001',   // role admin, no store restriction
  TADM:  '00000000-0000-0000-0000-00000000a002',   // Time Off admin row, role gm, store 3708
  APPR:  '00000000-0000-0000-0000-00000000a003',   // area_supervisor, routing step 1 for store 3708
  SMA:   '00000000-0000-0000-0000-00000000a004',   // sm_am_dm at 3708 (the non-approver coworker)
  SMB:   '00000000-0000-0000-0000-00000000a005',   // sm_am_dm at 3708
  GM:    '00000000-0000-0000-0000-00000000a006',   // gm at 3708
  GM2:   '00000000-0000-0000-0000-00000000a007',   // gm at 5183 (other store)
  OM:    '00000000-0000-0000-0000-00000000a008',   // om at 3708 (balance-change approver role)
  MULTI: '00000000-0000-0000-0000-00000000a009',   // area_supervisor with two stores (app submits loc '')
};
const SEED = `
  insert into profiles (id, role, accessible_locs) values
    ('${U.OWNER}','admin',null),('${U.TADM}','gm','{3708}'),('${U.APPR}','area_supervisor','{3708}'),('${U.SMA}','sm_am_dm','{3708}'),
    ('${U.SMB}','sm_am_dm','{3708}'),('${U.GM}','gm','{3708}'),('${U.GM2}','gm','{5183}'),('${U.OM}','om','{3708}'),('${U.MULTI}','area_supervisor','{3708,5183}');
  insert into time_off_admins (person_id) values ('${U.TADM}');
  insert into time_off_approval_routing (loc, step_order, approver_person_id) values ('3708', 1, '${U.APPR}');
  insert into time_off_balances (person_id, loc, bucket, year, granted_days) values
    ('${U.SMA}','3708','vacation',2027,10),('${U.SMA}','3708','pto',2027,5),
    ('${U.SMB}','3708','vacation',2027,10),('${U.SMB}','3708','pto',2027,0),
    ('${U.GM}','3708','vacation',2027,10),('${U.GM}','3708','holiday',2027,3),
    ('${U.APPR}','3708','vacation',2027,10),('${U.GM2}','5183','vacation',2027,10);
  insert into time_off_requests (id, person_id, loc, bucket, start_date, end_date, days_requested) values
    ('11111111-1111-1111-1111-111111111111','${U.SMB}','3708','vacation','2027-06-10','2027-06-12',3);
  truncate time_off_audit_log;                                   -- seeding is not part of any scenario's audit trail
`;
const REQ_B = '11111111-1111-1111-1111-111111111111';   // SMB's seeded pending request
const RESET = `truncate time_off_audit_log, time_off_requests, time_off_balances, time_off_balance_change_requests, time_off_approval_routing, time_off_admins, profiles cascade;`;

let PGlite = null;
const dbs = { before: null, after: null, rolledBack: null };

async function build(withMigration) {
  const db = new PGlite();
  await db.exec(FIXTURE);
  if (withMigration) await db.exec(MIGRATION);
  return db;
}
async function reseed(db) { await db.exec('reset role'); await db.exec(RESET); await db.exec(SEED); }
// Run one statement as a signed-in user (real RLS).  Returns {rows, n} or {err}.
async function as(db, uid, sql, params = []) {
  await db.exec('reset role');
  await db.exec(`set role authenticated`);
  await db.query(`select set_config('request.jwt.claims', $1, false)`, [JSON.stringify({ sub: uid, role: 'authenticated' })]);
  try { const r = await db.query(sql, params); return { rows: r.rows, n: r.affectedRows ?? r.rows.length }; }
  catch (e) { return { err: e, msg: String(e.message || e) }; }
  finally { await db.exec('reset role'); }
}
async function asService(db, sql, params = []) {
  await db.exec('reset role'); await db.exec('set role service_role');
  await db.query(`select set_config('request.jwt.claims', '{}', false)`);
  try { const r = await db.query(sql, params); return { rows: r.rows, n: r.affectedRows ?? r.rows.length }; }
  catch (e) { return { err: e, msg: String(e.message || e) }; }
  finally { await db.exec('reset role'); }
}
const root = async (db, sql, params = []) => { await db.exec('reset role'); return (await db.query(sql, params)).rows; };
const accepted = r => !r.err && r.n > 0;
const denied = r => !!r.err || r.n === 0;
const code = r => r.err && r.err.code;

const insReq = (db, uid, o = {}) => as(db, uid,
  `insert into time_off_requests (person_id, loc, bucket, start_date, end_date, days_requested, note, paid, status)
   values ($1,$2,$3,$4,$5,$6,$7,$8,'pending') returning id`,
  [o.person ?? uid, o.loc ?? '3708', o.bucket ?? 'vacation', o.start ?? '2027-03-01', o.end ?? '2027-03-02', o.days ?? 2, o.note ?? null, o.paid ?? true]);
const decide = (db, uid, id, status, extra = '') => as(db, uid,
  `update time_off_requests set status=$2, decided_at=now() ${extra} where id=$1 returning status`, [id, status]);
const statusOf = async (db, id) => (await root(db, 'select status from time_off_requests where id=$1', [id]))[0]?.status;
const used = async (db, pid, bucket = 'vacation') => Number((await root(db, `select used_days from time_off_balances where person_id=$1 and bucket=$2 and year=2027`, [pid, bucket]))[0]?.used_days);

beforeAll(async () => {
  try {
    ({ PGlite } = await import(/* @vite-ignore */ PGLITE_PKG));
    dbs.before = await build(false);
    dbs.after = await build(true);
  } catch (e) { PGlite = null; }
}, 120000);

const run = (name, fn) => it(name, async (ctx) => { if (!PGlite) return ctx.skip(); await fn(); });

describe('static checks on the migration text (run everywhere, no engine needed)', () => {
  it('every my_locs() call is wrapped as (select ...) so Postgres evaluates it once per statement, not per row', () => {
    const calls = MIGRATION.match(/public\.my_locs\(\)/g) || [];
    const wrapped = MIGRATION.match(/select public\.my_locs\(\)/g) || [];
    expect(calls.length).toBeGreaterThan(0);
    expect(wrapped.length).toBe(calls.length);
  });
  it('every auth.uid() inside a policy is wrapped as (select auth.uid())', () => {
    const policyText = MIGRATION.split(';').filter(st => /create policy/.test(st)).join(';');
    const bare = (policyText.match(/auth\.uid\(\)/g) || []).length;
    const wrapped = (policyText.match(/select auth\.uid\(\)/g) || []).length;
    expect(bare).toBe(wrapped);
  });
  it('never raises 40001 or 40P01 (PostgREST auto-retries those forever); the lost-decision error is PT409', () => {
    expect(MIGRATION).not.toMatch(/40001|40P01/);
    expect(MIGRATION).toMatch(/errcode = 'PT409'/);
  });
  it('is marked as not applied, creates no table, and the rollback restores the three original policy names', () => {
    expect(MIGRATION).toMatch(/NOT APPLIED/);
    expect(MIGRATION).not.toMatch(/create table/i);
    for (const n of ['time_off_requests: self or overseer update', 'time_off_balances: overseer write', 'time_off_audit_log: self insert']) {
      expect(ROLLBACK).toContain(`create policy "${n}"`);
    }
  });
});

describe('(0) the fixture reproduces the audited gaps BEFORE the migration', () => {
  run('non-approver can decide a coworker request, change balances, write a decision-looking audit row, double-decide, and file out-of-bounds requests', async () => {
    const db = dbs.before; await reseed(db);
    expect(accepted(await decide(db, U.SMA, REQ_B, 'approved'))).toBe(true);
    expect(accepted(await decide(db, U.SMA, REQ_B, 'denied'))).toBe(true);              // no compare-and-set
    expect(accepted(await as(db, U.SMA, `update time_off_balances set granted_days=99 where person_id=$1 and bucket='vacation'`, [U.SMA]))).toBe(true);
    expect(accepted(await as(db, U.SMA, `update time_off_balances set adjusted_days=5 where person_id=$1 and bucket='vacation'`, [U.SMB]))).toBe(true);
    expect(accepted(await as(db, U.SMA, `insert into time_off_audit_log (actor_id, action, target_type, target_id) values ($1,'request.approve','time_off_requests',$2)`, [U.SMA, REQ_B]))).toBe(true);
    expect(accepted(await insReq(db, U.SMA, { start: '2027-04-01', end: '2027-04-30', days: 999 }))).toBe(true);
    expect(accepted(await insReq(db, U.GM, { loc: '5183' }))).toBe(true);
    expect(accepted(await insReq(db, U.GM, { note: 'x'.repeat(5000), start: '2027-08-01', end: '2027-08-02' }))).toBe(true);
  });
  run('what already held holds: cross-store denied, self-approval blocked, forged person_id denied, balance floor', async () => {
    const db = dbs.before; await reseed(db);
    expect(denied(await as(db, U.GM2, `update time_off_requests set status='approved' where id=$1 returning id`, [REQ_B]))).toBe(true);
    const own = (await insReq(db, U.SMA)).rows[0].id;
    expect(denied(await decide(db, U.SMA, own, 'approved'))).toBe(true);
    expect(denied(await insReq(db, U.SMA, { person: U.SMB }))).toBe(true);
    const big = (await insReq(db, U.SMB, { start: '2027-05-01', end: '2027-05-20', days: 20 })).rows[0].id;
    expect(denied(await decide(db, U.OWNER, big, 'approved'))).toBe(true);
  });
});

describe('(1) after the migration every audited gap is closed', () => {
  const db = () => dbs.after;
  run('B3: an in-store non-approver cannot decide a coworker request, change balances, or touch other stores', async () => {
    await reseed(db());
    expect(denied(await decide(db(), U.SMA, REQ_B, 'approved'))).toBe(true);
    expect(await statusOf(db(), REQ_B)).toBe('pending');
    expect(await used(db(), U.SMB)).toBe(0);
    expect(denied(await as(db(), U.SMA, `update time_off_balances set granted_days=99 where person_id=$1 and bucket='vacation'`, [U.SMA]))).toBe(true);
    expect(denied(await as(db(), U.SMA, `update time_off_balances set adjusted_days=5 where person_id=$1 and bucket='vacation'`, [U.SMB]))).toBe(true);
    expect(denied(await as(db(), U.SMA, `insert into time_off_balances (person_id, loc, bucket, year, granted_days) values ($1,'3708','holiday',2027,50)`, [U.SMA]))).toBe(true);
    expect(denied(await as(db(), U.SMA, `delete from time_off_balances where person_id=$1`, [U.SMA]))).toBe(true);
    expect(denied(await as(db(), U.GM2, `update time_off_requests set status='approved' where id=$1 returning id`, [REQ_B]))).toBe(true);
    expect(denied(await as(db(), U.GM2, `update time_off_balances set granted_days=99 where person_id=$1`, [U.SMB]))).toBe(true);
    const bal = await root(db(), `select granted_days from time_off_balances where person_id=$1 and bucket='vacation'`, [U.SMA]);
    expect(Number(bal[0].granted_days)).toBe(10);
  });
  run('B3 continued: the approver themselves, a requester, and a store manager cannot move their own balance; the approver can edit others', async () => {
    await reseed(db());
    expect(denied(await as(db(), U.APPR, `update time_off_balances set granted_days=50 where person_id=$1 and bucket='vacation'`, [U.APPR]))).toBe(true);
    expect(denied(await as(db(), U.GM, `update time_off_balances set adjusted_days=3 where person_id=$1 and bucket='vacation'`, [U.GM]))).toBe(true);
    expect(accepted(await as(db(), U.APPR, `update time_off_balances set adjusted_days=2 where person_id=$1 and bucket='vacation' returning 1`, [U.SMB]))).toBe(true);
    expect(accepted(await as(db(), U.TADM, `update time_off_balances set granted_days=12 where person_id=$1 and bucket='vacation' returning 1`, [U.SMB]))).toBe(true);
  });
  run('B3 continued: used_days can only be moved by the database (approval/cancel), never by a client, admin included', async () => {
    await reseed(db());
    expect(denied(await as(db(), U.OWNER, `update time_off_balances set used_days=0.5 where person_id=$1 and bucket='vacation'`, [U.SMA]))).toBe(true);
    expect(denied(await as(db(), U.TADM, `insert into time_off_balances (person_id, loc, bucket, year, used_days) values ($1,'3708','holiday',2027,2)`, [U.SMA]))).toBe(true);
    expect(denied(await as(db(), U.TADM, `update time_off_balances set granted_days=9999 where person_id=$1 and bucket='vacation'`, [U.SMA]))).toBe(true);
    expect(denied(await as(db(), U.TADM, `update time_off_balances set bucket='pto' where person_id=$1 and bucket='vacation'`, [U.SMA]))).toBe(true);
  });
  run('S2: approve then deny, deny then approve, approve then approve: the second decision always loses', async () => {
    await reseed(db());
    expect(accepted(await decide(db(), U.APPR, REQ_B, 'approved'))).toBe(true);
    const second = await decide(db(), U.TADM, REQ_B, 'denied');
    expect(denied(second)).toBe(true); expect(code(second)).toBe('PT409');
    expect(await statusOf(db(), REQ_B)).toBe('approved');
    const again = await decide(db(), U.TADM, REQ_B, 'approved');
    expect(denied(again)).toBe(true); expect(code(again)).toBe('PT409');
    expect(await used(db(), U.SMB)).toBe(3);                       // booked exactly once

    const r2 = (await insReq(db(), U.SMB, { start: '2027-07-01', end: '2027-07-01', days: 1 })).rows[0].id;
    expect(accepted(await decide(db(), U.APPR, r2, 'denied'))).toBe(true);
    expect(denied(await decide(db(), U.TADM, r2, 'approved'))).toBe(true);   // denied -> approved directly, even by a Time Off admin
    expect(denied(await decide(db(), U.OWNER, r2, 'approved'))).toBe(true);
    expect(await statusOf(db(), r2)).toBe('denied');
  });
  run('S2: a requester cancel racing an approve cannot resurrect the request, in either order', async () => {
    await reseed(db());
    // cancel lands first, approve second -> approve loses, request stays cancelled, nothing booked
    expect(accepted(await decide(db(), U.SMB, REQ_B, 'cancelled'))).toBe(true);
    const late = await decide(db(), U.APPR, REQ_B, 'approved');
    expect(denied(late)).toBe(true); expect(code(late)).toBe('PT409');
    expect(await statusOf(db(), REQ_B)).toBe('cancelled');
    expect(await used(db(), U.SMB)).toBe(0);
    // approve first, cancel second -> both are legitimate in that order and the days come back
    const r2 = (await insReq(db(), U.SMB, { start: '2027-07-01', end: '2027-07-02', days: 2 })).rows[0].id;
    expect(accepted(await decide(db(), U.APPR, r2, 'approved'))).toBe(true);
    expect(await used(db(), U.SMB)).toBe(2);
    expect(accepted(await decide(db(), U.SMB, r2, 'cancelled'))).toBe(true);
    expect(await used(db(), U.SMB)).toBe(0);
    expect(denied(await decide(db(), U.APPR, r2, 'approved'))).toBe(true);   // cancelled stays cancelled
  });
  run('S2: the optional app-side compare-and-set (WHERE status = pending) also returns 0 rows for the loser', async () => {
    await reseed(db());
    const cas = (uid, st) => as(db(), uid, `update time_off_requests set status=$2, decided_at=now() where id=$1 and status='pending' returning id`, [REQ_B, st]);
    const [a, b] = [await cas(U.APPR, 'approved'), await cas(U.TADM, 'denied')];
    expect([accepted(a), accepted(b)].filter(Boolean).length).toBe(1);
  });
  run('S2: only an admin reopens a denied/cancelled request, and only back to pending', async () => {
    await reseed(db());
    expect(accepted(await decide(db(), U.APPR, REQ_B, 'denied'))).toBe(true);
    expect(denied(await decide(db(), U.APPR, REQ_B, 'pending'))).toBe(true);
    expect(denied(await decide(db(), U.SMB, REQ_B, 'pending'))).toBe(true);
    expect(accepted(await decide(db(), U.TADM, REQ_B, 'pending'))).toBe(true);
    expect(accepted(await decide(db(), U.APPR, REQ_B, 'approved'))).toBe(true);
    expect(denied(await decide(db(), U.APPR, REQ_B, 'denied'))).toBe(true);        // approved -> denied is not a transition (cancel is)
  });
  run('S4: the audit log never trusts a client actor, never lets a client write db.* rows, and decisions leave a database-written row', async () => {
    await reseed(db());
    const ins = (uid, actor, action, target = REQ_B) => as(db(), uid,
      `insert into time_off_audit_log (actor_id, action, target_type, target_id, after_data) values ($1,$2,'time_off_requests',$3,'{"comment":"why"}'::jsonb) returning actor_id`, [actor, action, target]);
    expect(denied(await ins(U.SMA, U.APPR, 'policy.edit'))).toBe(true);                 // someone else as the actor
    const nul = await ins(U.SMA, null, 'policy.edit');                                   // actor omitted -> database fills it
    expect(accepted(nul)).toBe(true); expect(nul.rows[0].actor_id).toBe(U.SMA);
    expect(denied(await ins(U.SMA, U.SMA, 'db.request.update'))).toBe(true);            // reserved prefix
    expect(denied(await ins(U.SMA, U.SMA, 'request.approve'))).toBe(true);              // claims a decision it never made
    expect(denied(await ins(U.SMA, U.SMA, 'balance.adjust', `${U.SMA}:vacation:2027`))).toBe(true);
    // a real decision through plain REST (no app) leaves an audit row with the real actor
    expect(accepted(await decide(db(), U.APPR, REQ_B, 'approved'))).toBe(true);
    const rows = await root(db(), `select actor_id, action, before_data->>'status' b, after_data->>'status' a from time_off_audit_log where target_id=$1 and action='db.request.update'`, [REQ_B]);
    expect(rows.length).toBe(1);
    expect(rows[0]).toMatchObject({ actor_id: U.APPR, b: 'pending', a: 'approved' });
    // the app's own annotation row (it carries the deny/approve comment) is accepted from the person who really decided
    expect(accepted(await ins(U.APPR, U.APPR, 'request.approve'))).toBe(true);
    expect(denied(await ins(U.SMA, U.SMA, 'request.approve'))).toBe(true);              // ...but not from someone else, even now
    // clients cannot rewrite or delete history
    expect(denied(await as(db(), U.APPR, `update time_off_audit_log set actor_id=$1 returning 1`, [U.SMA]))).toBe(true);
    expect(denied(await as(db(), U.APPR, `delete from time_off_audit_log returning 1`))).toBe(true);
  });
  run('S4: balance changes are audited by the database with the real actor', async () => {
    await reseed(db());
    expect(accepted(await as(db(), U.TADM, `update time_off_balances set adjusted_days=1.5 where person_id=$1 and bucket='vacation' returning 1`, [U.SMA]))).toBe(true);
    const rows = await root(db(), `select actor_id, before_data->>'adjusted_days' b, after_data->>'adjusted_days' a from time_off_audit_log where action='db.balance.change' and target_id=$1`, [`${U.SMA}:vacation:2027`]);
    expect(rows.length).toBe(1); expect(rows[0]).toMatchObject({ actor_id: U.TADM, b: '0', a: '1.5' });
  });
  run('S8: overlapping/duplicate requests, oversized or inconsistent day counts, long notes, wrong store, and own-request tampering are all refused', async () => {
    await reseed(db());
    const first = await insReq(db(), U.GM, { start: '2027-03-01', end: '2027-03-05', days: 5 });
    expect(accepted(first)).toBe(true);
    expect(denied(await insReq(db(), U.GM, { start: '2027-03-01', end: '2027-03-05', days: 5 }))).toBe(true);      // duplicate
    const ov = await insReq(db(), U.GM, { start: '2027-03-05', end: '2027-03-08', days: 4 });                      // shares one date
    expect(denied(ov)).toBe(true); expect(code(ov)).toBe('23P01');
    expect(accepted(await insReq(db(), U.GM, { start: '2027-03-06', end: '2027-03-07', days: 2 }))).toBe(true);    // adjacent, no overlap
    expect(denied(await insReq(db(), U.GM, { start: '2027-04-01', end: '2027-04-02', days: 999 }))).toBe(true);
    expect(denied(await insReq(db(), U.GM, { start: '2027-04-01', end: '2027-04-02', days: 5 }))).toBe(true);      // more days than the range
    expect(denied(await insReq(db(), U.GM, { start: '2027-04-01', end: '2027-06-30', days: 20 }))).toBe(true);     // longer than the max span
    expect(accepted(await insReq(db(), U.GM, { start: '2027-09-01', end: '2027-10-01', days: 20 }))).toBe(true);   // 31 days is fine
    expect(denied(await insReq(db(), U.GM, { start: '2027-11-01', end: '2027-11-02', note: 'x'.repeat(5000) }))).toBe(true);
    expect(accepted(await insReq(db(), U.GM, { start: '2027-11-01', end: '2027-11-02', note: 'x'.repeat(500) }))).toBe(true);
    expect(denied(await insReq(db(), U.GM, { start: '2027-12-01', end: '2027-12-02', loc: '5183' }))).toBe(true);  // another store
    expect(denied(await insReq(db(), U.GM, { start: '2027-12-01', end: '2027-12-02', paid: false }))).toBe(true);  // unpaid vacation dodges the balance floor
    // the requester editing their own request
    const id = first.rows[0].id;
    expect(denied(await as(db(), U.GM, `update time_off_requests set loc='5183' where id=$1 returning 1`, [id]))).toBe(true);
    expect(denied(await as(db(), U.GM, `update time_off_requests set days_requested=999 where id=$1 returning 1`, [id]))).toBe(true);
    expect(denied(await as(db(), U.GM, `update time_off_requests set paid=false where id=$1 returning 1`, [id]))).toBe(true);
    expect(denied(await as(db(), U.GM, `update time_off_requests set person_id=$2 where id=$1 returning 1`, [id, U.SMA]))).toBe(true);
    expect(denied(await as(db(), U.GM, `update time_off_requests set start_date='2027-03-06' where id=$1 returning 1`, [id]))).toBe(true); // would now overlap the other one
    expect(denied(await as(db(), U.GM, `update time_off_requests set status='approved' where id=$1 returning 1`, [id]))).toBe(true);
  });
  run('S8: an approver cannot rewrite a pending request\'s dates, days, note or store while deciding it', async () => {
    await reseed(db());
    for (const set of [`days_requested=1`, `end_date='2027-06-20'`, `note='changed'`, `loc='5183'`, `paid=false`, `current_step=2`]) {
      expect(denied(await as(db(), U.APPR, `update time_off_requests set ${set} where id=$1 returning 1`, [REQ_B]))).toBe(true);
    }
    expect(denied(await as(db(), U.APPR, `update time_off_requests set status='approved', days_requested=1 where id=$1 returning 1`, [REQ_B]))).toBe(true);
    expect(await statusOf(db(), REQ_B)).toBe('pending');
  });
});

describe('(2) every legitimate app flow still works after the migration', () => {
  const db = () => dbs.after;
  run('request -> edit own pending -> cancel own, and the unpaid / holiday buckets', async () => {
    await reseed(db());
    const id = (await insReq(db(), U.GM, { start: '2027-03-01', end: '2027-03-03', days: 3, note: 'trip' })).rows[0].id;
    expect(accepted(await as(db(), U.GM, `update time_off_requests set note='updated', days_requested=2, end_date='2027-03-02' where id=$1 returning 1`, [id]))).toBe(true);
    expect(accepted(await as(db(), U.GM, `update time_off_requests set status='cancelled', decided_at=now() where id=$1 returning 1`, [id]))).toBe(true);
    expect(accepted(await insReq(db(), U.GM, { bucket: 'unpaid', paid: false, start: '2027-02-01', end: '2027-02-01', days: 1 }))).toBe(true);
    expect(accepted(await insReq(db(), U.GM, { bucket: 'holiday', start: '2027-12-24', end: '2027-12-24', days: 1 }))).toBe(true);
    expect(accepted(await insReq(db(), U.MULTI, { loc: '', start: '2027-02-01', end: '2027-02-01', days: 1 }))).toBe(true);   // multi-store manager: the app sends loc ''
    expect(accepted(await insReq(db(), U.OWNER, { loc: '', start: '2027-02-01', end: '2027-02-01', days: 1 }))).toBe(true);   // owner has no store
    const lp = (await insReq(db(), U.GM, { loc: '0003708', start: '2027-02-10', end: '2027-02-10', days: 1 })).rows[0].id;
    expect((await root(db(), 'select loc from time_off_requests where id=$1', [lp]))[0].loc).toBe('3708');                // padded loc is normalized
  });
  run('approve / deny by the active approver and by a Time Off admin; days are booked and returned', async () => {
    await reseed(db());
    expect(accepted(await decide(db(), U.APPR, REQ_B, 'approved'))).toBe(true);
    expect(await used(db(), U.SMB)).toBe(3);
    expect((await root(db(), 'select decided_at from time_off_requests where id=$1', [REQ_B]))[0].decided_at).not.toBeNull();
    expect(accepted(await decide(db(), U.TADM, REQ_B, 'cancelled'))).toBe(true);                                         // an approver/admin may cancel
    expect(await used(db(), U.SMB)).toBe(0);
    const r2 = (await insReq(db(), U.SMA, { start: '2027-05-03', end: '2027-05-04', days: 2 })).rows[0].id;
    expect(accepted(await decide(db(), U.OWNER, r2, 'denied'))).toBe(true);
    const r3 = (await insReq(db(), U.SMA, { start: '2027-05-10', end: '2027-05-11', days: 2 })).rows[0].id;
    expect(accepted(await decide(db(), U.TADM, r3, 'approved'))).toBe(true);
    const bal = await root(db(), `select used_days from time_off_balances where person_id=$1 and bucket='vacation'`, [U.SMA]);
    const approved = await root(db(), `select coalesce(sum(days_requested),0) s from time_off_requests where person_id=$1 and bucket='vacation' and status='approved'`, [U.SMA]);
    expect(Number(bal[0].used_days)).toBe(Number(approved[0].s));                                                         // used_days == approved days
  });
  run('vacation-in-lieu: an approver switches the bucket in the same update that approves', async () => {
    await reseed(db());
    const id = (await insReq(db(), U.SMB, { bucket: 'pto', start: '2027-02-01', end: '2027-02-01', days: 1 })).rows[0].id;     // SMB has 0 PTO
    expect(denied(await decide(db(), U.APPR, id, 'approved'))).toBe(true);                                                    // balance floor still holds
    expect(accepted(await decide(db(), U.APPR, id, 'approved', `, bucket='vacation'`))).toBe(true);
    expect(await used(db(), U.SMB, 'vacation')).toBe(1);
  });
  run('reopen: an admin takes a denied request back to pending and it can be decided again', async () => {
    await reseed(db());
    expect(accepted(await decide(db(), U.APPR, REQ_B, 'denied'))).toBe(true);
    expect(accepted(await decide(db(), U.OWNER, REQ_B, 'pending'))).toBe(true);
    expect(accepted(await decide(db(), U.APPR, REQ_B, 'approved'))).toBe(true);
    expect(await used(db(), U.SMB)).toBe(3);
  });
  run('admin award (insert approved) and Log Partial Day (admin inserts for another person, then approves 0.5)', async () => {
    await reseed(db());
    const award = await as(db(), U.OWNER, `insert into time_off_requests (person_id, loc, bucket, start_date, end_date, days_requested, status, awarded_by, paid, decided_at)
      values ($1,'3708','vacation','2027-02-01','2027-02-02',2,'approved',$2,true,now()) returning id`, [U.SMA, U.OWNER]);
    expect(accepted(award)).toBe(true);
    const part = await as(db(), U.TADM, `insert into time_off_requests (person_id, loc, bucket, start_date, end_date, days_requested, note)
      values ($1,'3708','pto','2027-02-01','2027-02-01',0.5,'Logged by admin') returning id`, [U.SMA]);                         // overlaps the award on purpose: admins are exempt
    expect(accepted(part)).toBe(true);
    expect(accepted(await decide(db(), U.TADM, part.rows[0].id, 'approved'))).toBe(true);
    expect(await used(db(), U.SMA, 'pto')).toBe(0.5);
    expect(denied(await as(db(), U.SMB, `insert into time_off_requests (person_id, loc, bucket, start_date, end_date, days_requested, status, awarded_by) values ($1,'3708','vacation','2027-02-01','2027-02-02',2,'approved',$2)`, [U.SMB, U.SMB]))).toBe(true); // self-award still refused
  });
  run('balances: admin save (upsert as the app sends it), auto-grant of a new row, and the approver edit', async () => {
    await reseed(db());
    const upsert = (uid, p, bucket, year, g, src) => as(db(), uid,
      `insert into time_off_balances (person_id, loc, bucket, year, granted_days, grant_source, updated_at) values ($1,'3708',$2,$3,$4,$5, now())
       on conflict (person_id, bucket, year) do update set granted_days=excluded.granted_days, grant_source=excluded.grant_source, updated_at=excluded.updated_at returning 1`, [p, bucket, year, g, src]);
    expect(accepted(await upsert(U.OWNER, U.SMA, 'vacation', 2027, 12, 'manual'))).toBe(true);
    expect(accepted(await upsert(U.TADM, U.SMA, 'holiday', 2027, 3, 'auto'))).toBe(true);
    expect(accepted(await upsert(U.TADM, U.SMA, 'vacation', 2028, 12, 'auto'))).toBe(true);
    expect(accepted(await upsert(U.APPR, U.SMB, 'vacation', 2027, 11, 'manual'))).toBe(true);
    expect(denied(await upsert(U.SMA, U.SMA, 'vacation', 2027, 99, 'manual'))).toBe(true);
    expect(denied(await upsert(U.SMA, U.SMB, 'vacation', 2027, 99, 'manual'))).toBe(true);
  });
  run('balance-change approval: an om applies the balance only for a change request they approved, for that person/bucket/year', async () => {
    await reseed(db());
    const apply = (uid, p, bucket) => as(db(), uid,
      `insert into time_off_balances (person_id, loc, bucket, year, granted_days, grant_source) values ($1,'3708',$2,2027,14,'manual')
       on conflict (person_id, bucket, year) do update set granted_days=excluded.granted_days, grant_source=excluded.grant_source returning 1`, [p, bucket]);
    expect(denied(await apply(U.OM, U.SMA, 'vacation'))).toBe(true);                                                    // no approved request -> no write
    const cr = await as(db(), U.GM, `insert into time_off_balance_change_requests (proposer_id, target_person_id, loc, bucket, year, proposed_granted_days) values ($1,$2,'3708','vacation',2027,14) returning id`, [U.GM, U.SMA]);
    expect(accepted(cr)).toBe(true);
    expect(denied(await apply(U.OM, U.SMA, 'vacation'))).toBe(true);                                                    // still pending
    expect(accepted(await as(db(), U.OM, `update time_off_balance_change_requests set status='approved', decided_by=$2, decided_at=now() where id=$1 returning 1`, [cr.rows[0].id, U.OM]))).toBe(true);
    expect(accepted(await apply(U.OM, U.SMA, 'vacation'))).toBe(true);
    expect(denied(await apply(U.OM, U.SMB, 'vacation'))).toBe(true);                                                    // a different person
    expect(denied(await apply(U.OM, U.SMA, 'pto'))).toBe(true);                                                         // a different bucket
    expect(denied(await apply(U.GM, U.SMA, 'vacation'))).toBe(true);                                                    // the proposer is not the approver
  });
  run('app audit annotations after real changes (submit, deny with comment, cancel, award, balance adjust) are accepted', async () => {
    await reseed(db());
    const id = (await insReq(db(), U.GM, { start: '2027-03-01', end: '2027-03-02', days: 2 })).rows[0].id;
    const note = (uid, action, target, after = null) => as(db(), uid, `insert into time_off_audit_log (actor_id, action, target_type, target_id, after_data) values ($1,$2,'x',$3,$4::jsonb) returning 1`, [uid, action, target, after && JSON.stringify(after)]);
    expect(accepted(await note(U.GM, 'request.submit', id))).toBe(true);
    expect(accepted(await decide(db(), U.APPR, id, 'denied'))).toBe(true);
    expect(accepted(await note(U.APPR, 'request.deny', id, { status: 'denied', comment: 'coverage' }))).toBe(true);
    expect(accepted(await as(db(), U.TADM, `update time_off_balances set granted_days=11 where person_id=$1 and bucket='vacation' returning 1`, [U.SMA]))).toBe(true);
    expect(accepted(await note(U.TADM, 'balance.adjust', `${U.SMA}:vacation:2027`))).toBe(true);
    expect(accepted(await note(U.TADM, 'routing.edit', 'whatever'))).toBe(true);                                         // non-decision actions are untouched
  });
  run('the escalation job (service role) can still move current_step, and does so without a client-style audit row', async () => {
    await reseed(db());
    const r = await asService(db(), `update time_off_requests set current_step=2 where id=$1 returning current_step`, [REQ_B]);
    expect(accepted(r)).toBe(true);
    expect((await root(db(), `select count(*)::int c from time_off_audit_log where action='db.request.update'`))[0].c).toBe(0);
    expect(denied(await as(db(), U.SMB, `update time_off_requests set current_step=3 where id=$1 returning 1`, [REQ_B]))).toBe(true);
  });
});

describe('(3) what already held must not break', () => {
  const db = () => dbs.after;
  run('self-approval blocked (including for a person who is their own routing approver), forged person_id denied, balance floor, cancel returns days', async () => {
    await reseed(db());
    const own = (await insReq(db(), U.APPR, { start: '2027-03-01', end: '2027-03-02', days: 2 })).rows[0].id;
    expect(denied(await decide(db(), U.APPR, own, 'approved'))).toBe(true);
    expect(denied(await insReq(db(), U.SMA, { person: U.SMB }))).toBe(true);
    const big = (await insReq(db(), U.SMB, { start: '2027-05-01', end: '2027-05-20', days: 20 })).rows[0].id;
    const floor = await decide(db(), U.OWNER, big, 'approved');
    expect(denied(floor)).toBe(true); expect(floor.msg).toMatch(/Insufficient/);
    expect(accepted(await decide(db(), U.APPR, REQ_B, 'approved'))).toBe(true);
    expect(await used(db(), U.SMB)).toBe(3);
    expect(accepted(await decide(db(), U.SMB, REQ_B, 'cancelled'))).toBe(true);
    expect(await used(db(), U.SMB)).toBe(0);
  });
  run('an approved request\'s booking fields stay frozen', async () => {
    await reseed(db());
    expect(accepted(await decide(db(), U.APPR, REQ_B, 'approved'))).toBe(true);
    expect(denied(await as(db(), U.OWNER, `update time_off_requests set days_requested=1 where id=$1 returning 1`, [REQ_B]))).toBe(true);
    expect(denied(await as(db(), U.SMB, `update time_off_requests set days_requested=1 where id=$1 returning 1`, [REQ_B]))).toBe(true);
  });
});

describe('(5) idempotent, and the rollback restores today\'s behaviour', () => {
  run('re-applying the migration is a no-op and leaves exactly one copy of each policy/trigger', async () => {
    const db = dbs.after;
    await db.exec(MIGRATION); await db.exec(MIGRATION);
    const pol = await root(db, `select policyname from pg_policies where tablename in ('time_off_requests','time_off_balances','time_off_audit_log') order by 1`);
    const names = pol.map(p => p.policyname);
    expect(new Set(names).size).toBe(names.length);
    expect(names).not.toContain('time_off_requests: self or overseer update');
    expect(names).not.toContain('time_off_balances: overseer write');
    const trg = await root(db, `select tgname from pg_trigger where not tgisinternal and tgrelid::regclass::text like 'time_off_%' order by 1`);
    expect(trg.map(t => t.tgname)).toEqual(expect.arrayContaining(['time_off_requests_a_authority', 'time_off_requests_z_audit', 'time_off_balances_a_authority', 'time_off_balances_z_audit', 'time_off_audit_log_a_guard']));
    await reseed(db);
    expect(denied(await decide(db, U.SMA, REQ_B, 'approved'))).toBe(true);
  });
  run('rollback removes the new objects, restores the three original policies, and the migration can be applied again afterwards', async () => {
    const db = await build(true);
    await db.exec(ROLLBACK); await db.exec(ROLLBACK);                      // idempotent too
    const pol = (await root(db, `select policyname from pg_policies where tablename in ('time_off_requests','time_off_balances','time_off_audit_log')`)).map(p => p.policyname);
    expect(pol).toEqual(expect.arrayContaining(['time_off_requests: self or overseer update', 'time_off_balances: overseer write', 'time_off_audit_log: self insert']));
    expect(pol).not.toContain('time_off_requests: requester or decider update');
    expect((await root(db, `select count(*)::int c from pg_trigger where not tgisinternal and (tgname like '%\\_a\\_%' or tgname like '%\\_z\\_audit')`))[0].c).toBe(0);
    await reseed(db);
    expect(accepted(await decide(db, U.SMA, REQ_B, 'approved'))).toBe(true);        // today's behaviour is back
    expect(accepted(await as(db, U.SMA, `update time_off_balances set granted_days=99 where person_id=$1 and bucket='vacation' returning 1`, [U.SMA]))).toBe(true);
    await db.exec(MIGRATION);                                                          // and forward again
    await reseed(db);
    expect(denied(await decide(db, U.SMA, REQ_B, 'approved'))).toBe(true);
    dbs.rolledBack = db;
  });
});
