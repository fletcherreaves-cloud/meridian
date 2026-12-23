// @vitest-environment node
// @ts-nocheck
// Owner, 2026-12-23: the backup admin "and any future admins" cannot approve their own time off; the owner and the office
// super admin stay as they are. Runs the real SQL in PGlite against a copy of the live schema (skipped where not installed).
import { describe, it, expect, beforeAll } from 'vitest';
import { readFileSync } from 'node:fs';

const FILE = 'supabase/schema-timeoff-no-self-approval-2026-12-23.sql';
const id = n => `00000000-0000-0000-0000-00000000d0${String(n).padStart(2, '0')}`;
const P = { owner: id(1), superA: id(2), backup: id(3), crew: id(4), offAdmin: id(5), newOwner: id(6), newSuper: id(7) };
const R = n => `33333333-3333-3333-3333-3333333333${String(n).padStart(2, '0')}`;

it('names nobody: this repo is public', () => {
  const sql = readFileSync(FILE, 'utf8');
  expect(sql).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-/i);
  expect(sql).not.toMatch(/@/);
});

describe('through the real access rules (PGlite)', () => {
  const PKG = ['@electric-sql', 'pglite'].join('/');
  let db = null;
  beforeAll(async () => {
    try {
      const { PGlite } = await import(/* @vite-ignore */ PKG);
      db = new PGlite();
    } catch { return; }
    for (const f of ['src/__tests__/fixtures/timeoff-live-schema-2026-12-19.sql', 'supabase/schema-timeoff-write-authority-2026-12-19.sql']) await db.exec(readFileSync(f, 'utf8'));
    await db.exec(`insert into profiles (id, role, accessible_locs, disabled_at) values ('${P.owner}','admin',null,null),('${P.superA}','office_staff','{3708}',null),
        ('${P.backup}','area_supervisor','{3708}',null),('${P.crew}','sm_am_dm','{3708}',null),('${P.offAdmin}','admin',null,now());
      insert into time_off_admins (person_id, super_admin) values ('${P.superA}',true),('${P.backup}',false);`);
    await db.exec(readFileSync(FILE, 'utf8'));
    // Made admins AFTER the rule went in: they must not join the list, even when the file runs again.
    await db.exec(`insert into profiles (id, role, accessible_locs) values ('${P.newOwner}','owner','{3708}'),('${P.newSuper}','area_supervisor','{3708}'); insert into time_off_admins (person_id, super_admin) values ('${P.newSuper}',true);`);
    await db.exec(readFileSync(FILE, 'utf8'));
    for (const p of Object.values(P)) await db.exec(`insert into time_off_balances (person_id, loc, bucket, year, granted_days) values ('${p}','3708','vacation',2027,20)`);
  }, 60000);
  const as = async (uid, sql, params) => {
    await db.exec('reset role; set role authenticated');
    await db.query(`select set_config('request.jwt.claims', $1, false)`, [JSON.stringify({ sub: uid, role: 'authenticated' })]);
    try { return (await db.query(sql, params)).rows; } catch (e) { return e.message; } finally { await db.exec('reset role'); }
  };
  let n = 0;
  const pending = async (who) => { const r = R(++n); await db.exec(`insert into time_off_requests (id, person_id, loc, bucket, start_date, end_date, days_requested) values ('${r}','${who}','3708','vacation','2027-0${1 + (n % 9)}-10','2027-0${1 + (n % 9)}-10',1)`); return r; };
  const set = (uid, r, status) => as(uid, `update time_off_requests set status=$2, decided_at=now() where id=$1 returning status`, [r, status]);
  const record = (uid, who) => as(uid, `insert into time_off_requests (person_id, loc, bucket, start_date, end_date, days_requested, status, awarded_by) values ($1,'3708','vacation','2027-11-02','2027-11-02',1,'approved',$2) returning status`, [who, uid]);
  const run = (name, fn) => it(name, async (ctx) => { if (!db) return ctx.skip(); await fn(); }, 60000);
  const REFUSED = /cannot approve or record your own time off/;

  run('the list holds the two top admins of that day and nobody else', async () => {
    expect((await db.query('select person_id from time_off_self_approvers order by 1')).rows.map(r => r.person_id)).toEqual([P.owner, P.superA]);
  });
  run('they still approve and record their own, as before', async () => {
    for (const who of [P.owner, P.superA]) {
      expect(await set(who, await pending(who), 'approved')).toEqual([{ status: 'approved' }]);
      expect(await record(who, who)).toEqual([{ status: 'approved' }]);
    }
  });
  run('the backup admin and later admins cannot approve, deny or record their own', async () => {
    for (const who of [P.backup, P.newOwner, P.newSuper]) {
      const r = await pending(who);
      expect(await set(who, r, 'approved')).toMatch(REFUSED);
      expect(await set(who, r, 'denied')).toMatch(REFUSED);
      expect(await record(who, who)).toMatch(REFUSED);
      expect((await db.query(`select status from time_off_requests where id='${r}'`)).rows[0].status).toBe('pending');
      expect(await set(who, r, 'cancelled')).toEqual([{ status: 'cancelled' }]); // cancelling their own still works
      expect(await set(who, r, 'pending')).toMatch(REFUSED); // and it cannot be brought back by them
    }
  });
  run('they still decide and record for everyone else, and each other', async () => {
    expect(await set(P.backup, await pending(P.crew), 'approved')).toEqual([{ status: 'approved' }]);
    expect(await record(P.backup, P.crew)).toEqual([{ status: 'approved' }]);
    expect(await set(P.superA, await pending(P.backup), 'approved')).toEqual([{ status: 'approved' }]);
  });
  run('nobody can add themselves to the list, not even a super admin', async () => {
    for (const who of [P.backup, P.newSuper, P.owner]) expect(await as(who, `insert into time_off_self_approvers (person_id) values ($1)`, [P.backup])).toMatch(/permission denied/);
    expect((await as(P.backup, 'select may_approve_own_time_off() ok'))[0].ok).toBe(false);
    expect((await as(P.owner, 'select may_approve_own_time_off() ok'))[0].ok).toBe(true);
  });
});
