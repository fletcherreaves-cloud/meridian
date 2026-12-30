// @vitest-environment node
// @ts-nocheck
// Approval chain (owner, 2026-12-22): escalation after 48 hours, every step on the chain can decide at any point, and the
// next approver is told by bell and email. The hourly script runs for real against an in-memory database; the access rule
// runs in PGlite against a copy of the live schema (optional engine, skipped where it is not installed).
import { describe, it, expect, beforeAll } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolveApprovalChain, planEscalations, DEFAULT_ESCALATE_HOURS } from '../engine/time-off.js';
import { runEscalations } from '../../scripts/time-off-escalate.mjs';
import { createFakeCommsDb } from '../test-utils/fake-comms-db.js';

const row = (stepOrder, approverPersonId, o = {}) => ({ loc: '3708', stepOrder, approverPersonId, escalateAfterHours: 48, ...o });

describe('the chain a request copies is numbered 1..n', () => {
  it('the GM asking for time off starts with the next approver as step 1, and still escalates', () => {
    const chain = resolveApprovalChain({ personId: 'gm', loc: '3708', routingRows: [row(1, 'gm'), row(2, 'as'), row(3, 'do')] });
    expect(chain.map(s => [s.stepOrder, s.approverPersonId, s.escalateAfterHours])).toEqual([[1, 'as', 48], [2, 'do', 48]]);
    const steps = chain.map((s, i) => ({ id: 's' + i, requestId: 'r', stepOrder: s.stepOrder, escalateAfterHours: s.escalateAfterHours, decision: 'pending' }));
    const plan = planEscalations({ requests: [{ id: 'r', status: 'pending', currentStep: 1, createdAt: '2027-01-01T00:00:00Z' }], steps, now: new Date('2027-01-03T01:00:00Z') });
    expect(plan).toMatchObject([{ kind: 'escalate', fromStep: 1, toStep: 2 }]);
  });
  it('two rules sharing a step number no longer collide', () => {
    const chain = resolveApprovalChain({ personId: 'x', loc: null, routingRows: [{ personId: 'x', stepOrder: 1, approverPersonId: 'a' }, { personId: 'x', stepOrder: 2, approverPersonId: 'b' }, { personId: 'x', stepOrder: 2, approverPersonId: 'c' }] });
    expect(chain.map(s => s.stepOrder)).toEqual([1, 2, 3]);
  });
});

describe('scripts/time-off-escalate.mjs against an in-memory database', () => {
  const T0 = Date.parse('2027-01-04T12:00:00Z');
  const step = (n, who) => ({ id: 'st' + n, request_id: 'r1', step_order: n, approver_person_id: who, escalate_after_hours: DEFAULT_ESCALATE_HOURS, decision: 'pending', decided_at: null, escalated_at: null });
  function setup({ prefs = [] } = {}) {
    const steps = [step(1, 'gm'), step(2, 'as'), step(3, 'do')];
    const db = createFakeCommsDb({
      time_off_requests: [{ id: 'r1', status: 'pending', current_step: 1, created_at: new Date(T0).toISOString(), person_id: 'crew', loc: '3708', bucket: 'pto', start_date: '2027-02-01', end_date: '2027-02-02', days_requested: 2, time_off_approval_steps: steps }],
      time_off_approval_steps: steps, time_off_audit_log: [], app_notifications: [], email_log: [], email_suppressions: [],
      user_settings: prefs.map(([user_id, value]) => ({ user_id, key: 'timeoff_notif_prefs', value })),
      profiles: [{ id: 'crew', name: 'Casey Crew', email: 'casey@example.com' }, { id: 'gm', name: 'Gina Manager', email: 'gina@example.com' }, { id: 'as', name: 'Avery Super', email: 'avery@example.com' }, { id: 'do', name: 'Dana District', email: 'dana@example.com' }],
    });
    const sent = [];
    const at = (hours, env = { TIMEOFF_EMAIL_MODE: 'recipient' }) => runEscalations({ db, env, now: new Date(T0 + hours * 3600e3), send: async m => { sent.push(m); return { ok: true, id: 'res' + sent.length }; } });
    // The embedded steps are separate copies in the fake; keep them in step with the table the script writes.
    const sync = () => { db.tables.time_off_requests[0].time_off_approval_steps = db.tables.time_off_approval_steps; };
    sync();
    return { db, sent, at, sync, step: () => db.tables.time_off_requests[0].current_step };
  }

  it('nothing before 48 hours; then the second approver, then the third, each by bell and email; nobody twice', async () => {
    const s = setup();
    await s.at(47); expect([s.step(), s.sent.length]).toEqual([1, 0]);
    await s.at(48); s.sync(); expect(s.step()).toBe(2);
    await s.at(49); s.sync(); expect(s.step()).toBe(2);
    await s.at(97); s.sync(); expect(s.step()).toBe(3);
    await s.at(500); expect(s.step()).toBe(3); // last step: stays put, still open
    expect(s.sent.map(m => m.to)).toEqual(['avery@example.com', 'dana@example.com']);
    expect(s.sent[0].subject).toBe('Time off request waiting on you');
    expect(s.sent[0].text).toMatch(/Casey Crew/);
    expect(s.sent[0].text).toContain('Gina Manager has not answered yet');
    expect(s.sent[0].html).toContain('req=r1');
    expect(s.db.tables.app_notifications.map(n => [n.target_user_ids, n.notify_email])).toEqual([[['as'], false], [['do'], false]]);
    expect(s.db.tables.email_log.map(e => [e.kind, e.profile_id, e.status])).toEqual([['time_off_notice', 'as', 'sent'], ['time_off_notice', 'do', 'sent']]);
  });
  it('until emails are switched on, the email goes to the owner only', async () => {
    const s = setup();
    await s.at(48, { TIMEOFF_EMAIL_OWNER: 'boss@example.com' });
    expect(s.sent.map(m => m.to)).toEqual(['boss@example.com']);
  });
  it('someone who turned Time Off email off still gets the bell', async () => {
    const s = setup({ prefs: [['as', { email: false }]] });
    await s.at(48);
    expect([s.sent.length, s.db.tables.app_notifications.length]).toEqual([0, 1]);
  });
  it('the workflow passes the email key and the same go-live switch', () => {
    const wf = readFileSync('.github/workflows/time-off-escalate.yml', 'utf8');
    expect(wf).toMatch(/RESEND_API_KEY:\s+\$\{\{ secrets\.RESEND_API_KEY \}\}/);
    expect(wf).toMatch(/TIMEOFF_EMAIL_MODE:\s+\$\{\{ vars\.TIMEOFF_EMAIL_MODE \|\| 'recipient' \}\}/);
  });
});

describe('who may decide, through the real access rules (PGlite)', () => {
  const PKG = ['@electric-sql', 'pglite'].join('/');
  const SQL = readFileSync('supabase/schema-timeoff-approval-chain-2026-12-22.sql', 'utf8');
  const id = n => `00000000-0000-0000-0000-00000000b00${n}`;
  const GM = id(1), AS = id(2), DO = id(3), CREW = id(4), OTHER = id(5), REQ = '22222222-2222-2222-2222-222222222222';
  let make = null;
  beforeAll(async () => {
    try {
      const { PGlite } = await import(/* @vite-ignore */ PKG);
      make = async (migrated) => {
        const db = new PGlite();
        await db.exec(readFileSync('src/__tests__/fixtures/timeoff-live-schema-2026-12-19.sql', 'utf8'));
        await db.exec(readFileSync('supabase/schema-timeoff-write-authority-2026-12-19.sql', 'utf8'));
        await db.exec(`insert into profiles (id, role, accessible_locs) values ('${GM}','gm','{3708}'),('${AS}','area_supervisor','{5183}'),('${DO}','do','{5985}'),('${CREW}','sm_am_dm','{3708}'),('${OTHER}','gm','{3708}');
          insert into time_off_approval_routing (loc, step_order, approver_person_id) values ('3708',1,'${GM}'),('3708',2,'${AS}'),('3708',3,'${DO}');
          insert into time_off_balances (person_id, loc, bucket, year, granted_days) values ('${CREW}','3708','vacation',2027,10),('${DO}','3708','vacation',2027,10);
          insert into time_off_requests (id, person_id, loc, bucket, start_date, end_date, days_requested) values ('${REQ}','${CREW}','3708','vacation','2027-06-10','2027-06-12',3);`);
        if (migrated) { await db.exec(SQL); await db.exec(SQL); }
        return db;
      };
    } catch { make = null; }
  }, 60000);
  const decide = async (db, uid, status = 'approved') => {
    await db.exec('reset role; set role authenticated');
    await db.query(`select set_config('request.jwt.claims', $1, false)`, [JSON.stringify({ sub: uid, role: 'authenticated' })]);
    try { const r = await db.query(`update time_off_requests set status=$2, decided_at=now() where id=$1 returning status`, [REQ, status]); return r.rows.length; }
    catch { return 'refused'; } finally { await db.exec('reset role'); }
  };
  const run = (name, fn) => it(name, async (ctx) => { if (!make) return ctx.skip(); await fn(); }, 60000);

  run('before the change, step 3 could not approve', async () => { expect(await decide(await make(false), DO)).toBe(0); });
  run('after it, step 3 approves while the request is still on step 1, and the days are booked', async () => {
    const db = await make(true);
    expect(await decide(db, DO)).toBe(1);
    expect(Number((await db.query(`select used_days from time_off_balances where person_id='${CREW}'`)).rows[0].used_days)).toBe(3);
    expect(await decide(db, GM, 'denied')).toBe('refused'); // first decision wins
  });
  run('step 2 can too; someone not on the chain still cannot, nor the requester', async () => {
    expect(await decide(await make(true), AS)).toBe(1);
    const db = await make(true);
    expect([0, 'refused']).toContain(await decide(db, OTHER));
    expect(await decide(db, CREW)).toBe('refused');
  });
  run('every step gets the 48-hour wait', async () => {
    const r = await (await make(true)).query(`select distinct escalate_after_hours h from time_off_approval_routing`);
    expect(r.rows.map(x => Number(x.h))).toEqual([48]);
  });
});
