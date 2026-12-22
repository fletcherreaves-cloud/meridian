// @vitest-environment node
// @ts-nocheck
// Owner, 2026-12-22: "anyone with admin, or rights over the individual requesting time off should also be able to grant
// it." The rule runs in PGlite against a copy of the live schema (optional engine, skipped where it is not installed).
import { describe, it, expect, beforeAll } from 'vitest';
import { readFileSync } from 'node:fs';
import { outranksForTimeOff, mayOfferDecision } from '../engine/time-off.js';

const SQL = readFileSync('supabase/schema-timeoff-overseers-decide-2026-12-22.sql', 'utf8');
const SETTING = readFileSync('supabase/schema-timeoff-leaders-setting-2026-12-22.sql', 'utf8');

describe('who is offered Approve / Deny', () => {
  it('a leader who outranks the requester; never a peer, someone below, or an office role', () => {
    expect(outranksForTimeOff('gm', 'sm_am_dm')).toBe(true);
    expect(outranksForTimeOff('do', 'area_supervisor')).toBe(true);
    for (const [v, r] of [['gm', 'gm'], ['gm', 'area_supervisor'], ['sm_am_dm', 'sm_am_dm'], ['sm_am_dm', 'gm'], ['office_staff', 'sm_am_dm'], ['do', 'office_staff'], ['gm', undefined]]) {
      expect(outranksForTimeOff(v, r), `${v} over ${r}`).toBe(false);
    }
  });
  it('an admin always; a named approver whatever their role; a crew manager with store access only never', () => {
    expect(mayOfferDecision({ isAdmin: true, requesterRole: 'do' })).toBe(true);
    const viewer = { id: 'me', role: 'sm_am_dm' };
    expect(mayOfferDecision({ viewer, requesterRole: 'sm_am_dm' })).toBe(false);
    expect(mayOfferDecision({ viewer, requesterRole: 'sm_am_dm', routingRows: [{ approverPersonId: 'me' }] })).toBe(true);
  });
  it('a leader off the chain is offered it only when the setting is on', () => {
    const o = { viewer: { id: 'me', role: 'gm' }, requesterRole: 'sm_am_dm' };
    expect(mayOfferDecision(o)).toBe(false);
    expect(mayOfferDecision({ ...o, leadersCanDecide: true })).toBe(true);
    expect(mayOfferDecision({ ...o, requesterRole: 'gm', leadersCanDecide: true })).toBe(false);
  });
  it('the app and the database rank roles the same way', () => {
    const js = readFileSync('src/engine/time-off.js', 'utf8').match(/TIME_OFF_ROLE_RANK = \{([^}]*)\}/)[1];
    const fromJs = [...js.matchAll(/(\w+): (\d)/g)].map(m => m[1] + m[2]).sort();
    const fromSql = [...SQL.matchAll(/when '(\w+)' then (\d)/g)].map(m => m[1] + m[2]).sort();
    expect(fromSql).toEqual(fromJs);
  });
});

describe('through the real access rules (PGlite)', () => {
  const PKG = ['@electric-sql', 'pglite'].join('/');
  const id = n => `00000000-0000-0000-0000-00000000c0${String(n).padStart(2, '0')}`;
  const P = { gm: id(1), as: id(2), dO: id(3), crew: id(4), peer: id(5), otherGm: id(6), office: id(7), admin: id(8), approver: id(9), toAdmin: id(10) };
  const REQ = '22222222-2222-2222-2222-222222222222';
  let make = null;
  beforeAll(async () => {
    try {
      const { PGlite } = await import(/* @vite-ignore */ PKG);
      make = async ({ requester = P.crew, migrated = true, setting = null } = {}) => {
        const db = new PGlite();
        for (const f of ['src/__tests__/fixtures/timeoff-live-schema-2026-12-19.sql', 'supabase/schema-timeoff-write-authority-2026-12-19.sql', 'supabase/schema-timeoff-approval-chain-2026-12-22.sql']) await db.exec(readFileSync(f, 'utf8'));
        await db.exec(`insert into profiles (id, role, accessible_locs) values ('${P.gm}','gm','{3708}'),('${P.as}','area_supervisor','{3708,5183}'),('${P.dO}','do','{3708,5183}'),
            ('${P.crew}','sm_am_dm','{3708}'),('${P.peer}','sm_am_dm','{3708}'),('${P.otherGm}','gm','{5183}'),('${P.office}','office_staff','{3708}'),('${P.admin}','admin',null),('${P.approver}','area_supervisor','{5985}'),('${P.toAdmin}','sm_am_dm','{3708}');
          insert into time_off_admins (person_id) values ('${P.toAdmin}');
          insert into time_off_approval_routing (loc, step_order, approver_person_id) values ('3708',1,'${P.approver}');
          insert into time_off_balances (person_id, loc, bucket, year, granted_days) values ('${requester}','3708','vacation',2027,10);
          insert into time_off_requests (id, person_id, loc, bucket, start_date, end_date, days_requested) values ('${REQ}','${requester}','3708','vacation','2027-06-10','2027-06-12',3);`);
        if (migrated) { await db.exec(SQL); await db.exec(SQL); }
        if (setting !== null) {
          await db.exec(`create table time_off_policies (id int primary key default 1, updated_at timestamptz default now()); insert into time_off_policies (id) values (1);
            alter table time_off_policies enable row level security; grant select, update on time_off_policies to authenticated;
            create policy r on time_off_policies for select using (true); create policy w on time_off_policies for all using (is_time_off_admin()) with check (is_time_off_admin());`);
          await db.exec(SETTING);
          if (setting) await db.exec('update time_off_policies set leaders_can_decide = true');
          await db.exec(SETTING); // running it again keeps the setting
        }
        return db;
      };
      await make();
    } catch (e) { if (!/Cannot find|resolve|not found/i.test(e.message)) throw e; make = null; }
  }, 60000);
  const as = async (db, uid, sql, params) => {
    await db.exec('reset role; set role authenticated');
    await db.query(`select set_config('request.jwt.claims', $1, false)`, [JSON.stringify({ sub: uid, role: 'authenticated' })]);
    try { return (await db.query(sql, params)).rows.length; } catch { return 'refused'; } finally { await db.exec('reset role'); }
  };
  const decide = (db, uid, status = 'approved') => as(db, uid, `update time_off_requests set status=$2, decided_at=now() where id=$1 returning id`, [REQ, status]);
  const run = (name, fn) => it(name, async (ctx) => { if (!make) return ctx.skip(); await fn(); }, 60000);
  const no = v => expect([0, 'refused']).toContain(v);

  run('before the change a GM off the chain could not decide; admins already could', async () => {
    no(await decide(await make({ migrated: false }), P.gm));
    expect(await decide(await make({ migrated: false }), P.admin)).toBe(1);
  });
  run('now the GM, area supervisor and DO over the store can, and the days are booked', async () => {
    const db = await make();
    expect(await decide(db, P.gm)).toBe(1);
    expect(Number((await db.query(`select used_days from time_off_balances`)).rows[0].used_days)).toBe(3);
    expect(await decide(await make(), P.as, 'denied')).toBe(1);
    expect(await decide(await make(), P.dO)).toBe(1);
  });
  run('the approver on the chain, an admin and a Time Off admin still can', async () => {
    for (const who of [P.approver, P.admin, P.toAdmin]) expect(await decide(await make(), who)).toBe(1);
  });
  run('a coworker, office staff, a GM of another store and the requester still cannot', async () => {
    for (const who of [P.peer, P.office, P.otherGm, P.crew]) no(await decide(await make(), who));
  });
  run('nobody decides upward or sideways: a GM request goes past the crew and the GM', async () => {
    for (const who of [P.crew, P.gm]) no(await decide(await make({ requester: P.gm }), who));
    expect(await decide(await make({ requester: P.gm }), P.as)).toBe(1);
  });
  run('the setting starts off: leaders cannot, while the chain and admins still can', async () => {
    for (const who of [P.gm, P.as, P.dO]) no(await decide(await make({ setting: false }), who));
    for (const who of [P.approver, P.admin, P.toAdmin]) expect(await decide(await make({ setting: false }), who)).toBe(1);
  });
  run('turned on: leaders can, everyone else is still refused; only an admin can turn it on', async () => {
    expect(await decide(await make({ setting: true }), P.gm)).toBe(1);
    for (const who of [P.peer, P.office, P.otherGm, P.crew]) no(await decide(await make({ setting: true }), who));
    const db = await make({ setting: false });
    const flip = uid => as(db, uid, 'update time_off_policies set leaders_can_decide = true where id = 1 returning id');
    no(await flip(P.gm)); no(await decide(db, P.gm));
    expect(await flip(P.toAdmin)).toBe(1); expect(await decide(db, P.gm)).toBe(1);
  });
  run('it adds decisions only: a GM off the chain still cannot edit the balance', async () => {
    no(await as(await make(), P.gm, `update time_off_balances set granted_days=99 where person_id='${P.crew}' returning person_id`));
  });
});
