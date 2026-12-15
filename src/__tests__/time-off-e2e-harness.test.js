// @ts-nocheck
// ── Time Off end-to-end "test mode" (stress-test dispatch, 2026-12-06) ───────────────────────────
// Owner, while the Time Off system was being built out across several same-night dispatches:
// "put someone on stress testing this too. need to make sure it works end to end" / "create tests
// and test modes to dump in data and handle what live interactions would look like and work."
//
// Until this file, every Time Off test covered only the slice its own dispatch wrote. This one
// drives the WHOLE chain against one synthetic world (src/test-utils/time-off-fixtures.js):
//   submit -> route -> snapshot chain -> approve/deny/cancel -> balance booked/restored ->
//   escalation after the window -> year-end carryover/forfeiture -> utilization report ->
//   sync exceptions -> a Time-Off-only restricted user's panel visibility
// through the REAL code at every hop: src/lib/supabase.js's loaders/mutators (running against the
// in-memory backend in src/test-utils/fake-time-off-supabase.js, via this repo's existing
// vi.mock('@supabase/supabase-js') convention -- see dispatch-218-fetchall-retry.test.js), the
// pure engines in src/engine/time-off.js and src/engine/permissions.js, and panel-registry.js's
// real visibility consumers. No live Supabase, no credentials.
//
// Tests whose name starts with "FINDING:" pin CURRENT behavior that this dispatch found to be
// wrong or a genuine open product question -- they are deliberately written to FAIL the day that
// behavior changes, so whoever fixes it is pointed straight here to flip the assertion, rather
// than the two silently disagreeing. Each one names what it found; the PR body carries the detail.
//
// What this does NOT cover (it does not exist on main yet -- other in-flight dispatches own it):
// the Home/Admin landing-page redesign and Profile screen in src/views/time-off.js, and the
// minimal restricted-user shell in App.js/shell.js. Nothing here guesses at their API.
import { describe, it, expect, beforeAll, beforeEach, afterAll, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { buildTimeOffFixture, toDbTables, realOrgStructure, calendarDays, ESCALATION_WINDOW_HOURS } from '../test-utils/time-off-fixtures.js';
import { createFakeTimeOffBackend } from '../test-utils/fake-time-off-supabase.js';
import {
  buildEligibleRoster, detectSyncExceptions, resolveApprovalChain, availableDays, blackoutConflicts,
  daysRequested, planEscalations, timeOffUtilizationReport,
} from '../engine/time-off.js';
import { canSeePanel, DEFAULT_ROLES } from '../engine/permissions.js';
import { PANELS, panelsForSection, testKitchenPanels, SECTIONS } from '../app/panel-registry.js';
import { STORE_NAMES, INV_ORG_COORDS } from '../constants.js';
import { buildBackfillRows } from '../../scripts/backfill-staff-assignments-2026.mjs';

const H = vi.hoisted(() => ({ backend: null }));
vi.mock('@supabase/supabase-js', () => ({
  createClient: () => ({
    from: (...a) => H.backend.client.from(...a),
    rpc: (...a) => H.backend.client.rpc(...a),
    // onAuthStateChange forwarded too (dispatch 2026-12-09, auth.getUser() caching) -- this
    // harness's own setUid() fires a SIGNED_IN/SIGNED_OUT event through it (see
    // fake-time-off-supabase.js's own comment) specifically so src/lib/supabase.js's new
    // getCachedUser() cache invalidates correctly every time this harness "switches actor" --
    // without forwarding this too, the wrapper here would silently swallow it and the cache
    // would keep serving whichever uid resolved first for the rest of the file.
    auth: {
      getUser: (...a) => H.backend.client.auth.getUser(...a),
      onAuthStateChange: (...a) => H.backend.client.auth.onAuthStateChange(...a),
    },
  }),
}));

const REPO = path.resolve(__dirname, '../..');
const NOW = '2026-12-06T15:00:00.000Z';
let lib;
let fx;

beforeAll(async () => {
  vi.stubEnv('VITE_SUPABASE_URL', 'https://fake.supabase.test');
  vi.stubEnv('VITE_SUPABASE_ANON_KEY', 'fake-anon-key');
  H.backend = createFakeTimeOffBackend({}, { now: () => NOW });
  lib = await import('../lib/supabase.js');
});
afterAll(() => { vi.unstubAllEnvs(); });

beforeEach(() => {
  fx = buildTimeOffFixture({ now: NOW });
  H.backend.reset(toDbTables(fx));
  H.backend.setNow(() => NOW);
  H.backend.setUid(null);
});

// ── harness helpers: what the panel does, through the real lib + engine ─────────────────────────
// Mirrors RequestTab.submit() in src/views/time-off.js (which cannot be imported here without
// rendering a panel another dispatch is rewriting tonight): submit -> resolve chain from the
// LOADED routing -> resolve graph keys through the roster -> snapshot steps. A source-level
// guard below fails if RequestTab.submit stops calling these same functions.
async function submitAs(me, { bucket = 'vacation', startDate, endDate, note = null }) {
  H.backend.setUid(me.id);
  const loc = me.accessible_locs && me.accessible_locs.length === 1 ? String(me.accessible_locs[0]).replace(/^0+/, '') : null;
  const { error, id } = await lib.submitTimeOffRequest({ personId: me.id, loc, bucket, startDate, endDate, daysRequested: daysRequested(startDate, endDate), note });
  if (error) return { error, id: null, chain: [] };
  const routing = await lib.loadTimeOffApprovalRouting();
  const roster = buildEligibleRoster({ profiles: fx.profiles, staffAssignments: fx.staffAssignments, asOfDate: NOW.slice(0, 10) });
  const profilesById = Object.fromEntries(fx.profiles.map(p => [p.id, p]));
  const raw = resolveApprovalChain({ personId: me.id, loc, routingRows: routing, personKey: me.person, staffAssignments: fx.staffAssignments, asOfDate: NOW.slice(0, 10) });
  const chain = raw.map(step => {
    const approverPersonId = step.approverPersonId || (step.approverPersonKey ? (roster.find(r => r.personKey === step.approverPersonKey)?.personId || null) : null);
    return { stepOrder: step.stepOrder, approverPersonId, escalateAfterHours: step.escalateAfterHours, approverRole: profilesById[approverPersonId]?.role || 'manager' };
  });
  if (chain.length) await lib.saveTimeOffApprovalSteps(id, chain);
  return { error: null, id, chain };
}
async function decideAs(approver, id, status) { H.backend.setUid(approver.id); return lib.decideTimeOffRequest({ id, status }); }
const balanceOf = async (personId, bucket, year = 2026) => (await lib.loadTimeOffBalances({ year })).find(b => b.personId === personId && b.bucket === bucket);
const auditActions = () => H.backend.table('time_off_audit_log').map(a => a.action);

// Applies a planEscalations() plan with EXACTLY scripts/time-off-escalate.mjs's compare-and-swap
// writes (step -> escalated guarded on decision='pending'; current_step advanced guarded on the
// old value + status='pending'). That script calls main() at import, so its writes are mirrored
// here rather than imported; the decision logic itself is the real planEscalations().
async function runEscalationJob(nowIso) {
  const db = H.backend.client;
  const { data: reqs } = await db.from('time_off_requests').select('id, status, current_step, created_at').eq('status', 'pending');
  const ids = new Set(reqs.map(r => r.id));
  const steps = H.backend.table('time_off_approval_steps').filter(s => ids.has(s.request_id)).map(s => ({
    id: s.id, requestId: s.request_id, stepOrder: s.step_order, escalateAfterHours: s.escalate_after_hours,
    decision: s.decision, decidedAt: s.decided_at, escalatedAt: s.escalated_at,
  }));
  const plan = planEscalations({ requests: reqs.map(r => ({ id: r.id, status: r.status, currentStep: r.current_step, createdAt: r.created_at })), steps, now: new Date(nowIso) });
  for (const a of plan) {
    if (a.kind === 'exhausted') continue;
    if (a.kind === 'escalate') {
      const { data } = await db.from('time_off_approval_steps').update({ decision: 'escalated', escalated_at: nowIso }).eq('id', a.stepId).eq('decision', 'pending').select('id');
      if (!data.length) continue;
      await db.from('time_off_audit_log').insert({ actor_id: null, action: 'request.escalate', target_type: 'time_off_requests', target_id: String(a.requestId) });
    }
    await db.from('time_off_requests').update({ current_step: a.toStep }).eq('id', a.requestId).eq('current_step', a.fromStep).eq('status', 'pending').select('id');
  }
  return plan;
}
// Snapshot chains onto requests the fixture generated directly (they predate the harness).
async function snapshotChainFor(req) {
  const me = fx.profiles.find(p => p.id === req.personId);
  const raw = resolveApprovalChain({ personId: me.id, loc: req.loc || null, routingRows: fx.routingRows, personKey: me.person, staffAssignments: fx.staffAssignments, asOfDate: NOW.slice(0, 10) });
  await lib.saveTimeOffApprovalSteps(req.id, raw.map(s => ({ ...s, approverRole: 'manager' })));
  return raw;
}
const hoursAfter = (iso, h) => new Date(new Date(iso).getTime() + h * 3600000).toISOString();

// ═════════════════════════════════════════════════════════════════════════════════════════════
describe('fixture generator -- realistic, internally consistent, reusable', () => {
  it('is deterministic per seed and differs across seeds', () => {
    expect(JSON.stringify(buildTimeOffFixture({ seed: 7 }))).toBe(JSON.stringify(buildTimeOffFixture({ seed: 7 })));
    expect(JSON.stringify(buildTimeOffFixture({ seed: 7 }).requests)).not.toBe(JSON.stringify(buildTimeOffFixture({ seed: 8 }).requests));
  });

  it('uses the REAL store list and org structure, not invented stores', () => {
    const storeLocs = new Set(fx.org.stores.map(s => s.loc));
    expect(storeLocs).toEqual(new Set(Object.keys(STORE_NAMES)));
    for (const s of fx.org.stores) expect(INV_ORG_COORDS[s.loc].state).toBe(s.state);
    expect(fx.org.states.map(s => s.id)).toEqual(['FL', 'OK']);
    expect(Object.keys(fx.roles.asByPatch).length).toBe(fx.org.patches.length);
    // Sized: a subset run is a subset.
    expect(realOrgStructure(['3708', '6178']).stores.map(s => s.loc).sort()).toEqual(['3708', '6178']);
  });

  it('covers every role in DEFAULT_ROLES and every request status', () => {
    const roles = new Set(fx.profiles.map(p => p.role));
    for (const r of DEFAULT_ROLES) expect(roles.has(r.id), r.id).toBe(true);
    const statuses = new Set(fx.requests.map(r => r.status));
    for (const s of ['pending', 'approved', 'denied', 'cancelled']) expect(statuses.has(s), s).toBe(true);
    expect(fx.requests.some(r => r.awardedBy)).toBe(true);
  });

  it('balances obey the exact booking rule enforce_time_off_balance() applies, and never go negative', () => {
    const expected = new Map();
    for (const r of fx.requests) {
      if (r.status !== 'approved' || r.awardedBy || !r.paid || r.bucket === 'unpaid') continue;
      const k = `${r.personId}|${r.bucket}|${Number(r.startDate.slice(0, 4))}`;
      expected.set(k, (expected.get(k) || 0) + r.daysRequested);
    }
    for (const b of fx.balances) {
      expect(b.usedDays).toBe(expected.get(`${b.personId}|${b.bucket}|${b.year}`) || 0);
      expect(availableDays(b)).toBeGreaterThanOrEqual(0);
    }
    for (const r of fx.requests) expect(r.daysRequested).toBe(daysRequested(r.startDate, r.endDate));
  });

  it('district/patch-tier people carry loc "" (what the real save paths write), never null', () => {
    const district = fx.profiles.filter(p => ['area_supervisor', 'om', 'do', 'vp'].includes(p.role)).map(p => p.id);
    expect(district.length).toBeGreaterThan(0);
    for (const b of fx.balances.filter(b => district.includes(b.personId))) expect(b.loc).toBe('');
    for (const b of fx.balances) expect(b.loc).not.toBeNull();
  });

  it('embeds every named edge case the harness relies on', () => {
    const s = fx.scenarios;
    const avail = (p, bucket) => availableDays(fx.balances.find(b => b.personId === p.id && b.bucket === bucket));
    expect(avail(s.zeroBalance, 'vacation')).toBe(0);
    expect(avail(s.atCap, 'vacation') + avail(s.atCap, 'pto')).toBe(fx.policies.carryoverCapDays);
    expect(avail(s.overCap, 'vacation') + avail(s.overCap, 'pto')).toBe(14);
    expect(avail(s.splitUnderCap, 'vacation')).toBeLessThan(fx.policies.carryoverCapDays);
    expect(avail(s.splitUnderCap, 'pto')).toBeLessThan(fx.policies.carryoverCapDays);
    expect(s.yearBoundary.startDate.slice(0, 4)).not.toBe(s.yearBoundary.endDate.slice(0, 4));
    expect(fx.panelAccessOverrides.every(o => o.scope_id === s.restrictedUser.id && (o.mode === 'deny' || (o.mode === 'allow' && o.panel_id === 'time-off')))).toBe(true);
  });
});

// ═════════════════════════════════════════════════════════════════════════════════════════════
describe('happy path: submit -> route -> approve -> balance booked -> cancel -> restored', () => {
  it('an Oklahoma store manager routes AS -> DO -> VP with the routing\'s escalation windows', async () => {
    const store = fx.org.stores.find(s => s.state === 'OK');
    const me = fx.roles.storeStaff[store.loc][2];
    const { error, id, chain } = await submitAs(me, { startDate: '2026-12-14', endDate: '2026-12-15' });
    expect(error).toBeNull();
    expect(chain.map(c => c.approverPersonId)).toEqual([fx.roles.asByPatch[store.patch].id, fx.roles.doByState.OK.id, fx.roles.vp.id]);
    expect(chain.map(c => c.escalateAfterHours)).toEqual([ESCALATION_WINDOW_HOURS, 72, null]);
    const steps = await lib.loadTimeOffApprovalSteps(id);
    expect(steps.map(s => [s.stepOrder, s.approverPersonId, s.decision])).toEqual(chain.map(c => [c.stepOrder, c.approverPersonId, 'pending']));
    expect(steps[0].approverRole).toBe('area_supervisor');
    const req = (await lib.loadTimeOffRequests()).find(r => r.id === id);
    expect(req).toMatchObject({ status: 'pending', currentStep: 1, loc: store.loc, daysRequested: 2 });
  });

  it('approval books exactly daysRequested; a later cancel gives exactly those days back', async () => {
    const me = fx.roles.storeStaff[fx.org.stores[3].loc][1];
    const before = (await balanceOf(me.id, 'vacation')).usedDays;
    const avail0 = availableDays(await balanceOf(me.id, 'vacation'));
    const { id } = await submitAs(me, { startDate: '2026-12-08', endDate: '2026-12-08' });
    expect((await balanceOf(me.id, 'vacation')).usedDays).toBe(before); // pending books nothing
    const res = await decideAs(fx.roles.asByPatch[fx.org.stores[3].patch], id, 'approved');
    expect(res.error ?? null).toBeNull();
    expect(avail0).toBeGreaterThanOrEqual(1);
    expect((await balanceOf(me.id, 'vacation')).usedDays).toBe(before + 1);
    H.backend.setUid(me.id);
    await lib.cancelTimeOffRequest(id);
    expect((await balanceOf(me.id, 'vacation')).usedDays).toBe(before);
    expect(auditActions()).toEqual(expect.arrayContaining(['request.submit', 'request.approve', 'request.cancel']));
  });

  it('a denial books nothing, and a PTO approval never touches the vacation bucket', async () => {
    const me = fx.roles.storeStaff[fx.org.stores[4].loc][2];
    const vac0 = (await balanceOf(me.id, 'vacation')).usedDays, pto0 = (await balanceOf(me.id, 'pto')).usedDays;
    const a = await submitAs(me, { startDate: '2026-12-09', endDate: '2026-12-09' });
    await decideAs(fx.roles.vp, a.id, 'denied');
    const ptoAvail = availableDays(await balanceOf(me.id, 'pto'));
    const b = await submitAs(me, { bucket: 'pto', startDate: '2026-12-10', endDate: '2026-12-10' });
    const r = await decideAs(fx.roles.vp, b.id, 'approved');
    expect((await balanceOf(me.id, 'vacation')).usedDays).toBe(vac0);
    expect((await balanceOf(me.id, 'pto')).usedDays).toBe(ptoAvail >= 1 ? pto0 + 1 : pto0);
    if (ptoAvail < 1) expect(r.error).toMatch(/Insufficient/);
  });

  it('a Florida store (no store override) falls back to the org-wide default chain', async () => {
    const { chain } = await submitAs(fx.scenarios.orgDefaultRequester, { startDate: '2026-12-16', endDate: '2026-12-16' });
    expect(chain.map(c => c.approverPersonId)).toEqual([fx.roles.vp.id, fx.roles.owner.id]);
  });

  it('an individual person override beats the store override', async () => {
    const { chain } = await submitAs(fx.scenarios.personOverrideGm, { startDate: '2026-12-17', endDate: '2026-12-17' });
    expect(chain).toEqual([expect.objectContaining({ stepOrder: 1, approverPersonId: fx.roles.owner.id, escalateAfterHours: 24 })]);
  });

  it('a routing edit AFTER submit never rewrites the snapshotted chain', async () => {
    const store = fx.org.stores.find(s => s.state === 'OK');
    const { id, chain } = await submitAs(fx.roles.storeStaff[store.loc][2], { startDate: '2026-12-18', endDate: '2026-12-18' });
    for (const r of fx.routingRows.filter(r => r.loc === store.loc)) await lib.deleteTimeOffApprovalRoutingRow(r.id);
    expect((await lib.loadTimeOffApprovalRouting()).some(r => r.loc === store.loc)).toBe(false);
    expect((await lib.loadTimeOffApprovalSteps(id)).map(s => s.approverPersonId)).toEqual(chain.map(c => c.approverPersonId));
  });

  it('the overlap count excludes the requester and counts only pending/approved, never names', async () => {
    const loc = fx.org.stores[0].loc;
    const [a, b, c] = fx.roles.storeStaff[loc];
    const x = await submitAs(a, { startDate: '2026-12-29', endDate: '2026-12-30' });
    const y = await submitAs(b, { startDate: '2026-12-30', endDate: '2026-12-31' });
    await decideAs(fx.roles.vp, y.id, 'denied');
    H.backend.setUid(c.id);
    const before = fx.requests.filter(r => r.loc === loc && r.personId !== c.id && ['pending', 'approved'].includes(r.status) && r.startDate <= '2026-12-30' && r.endDate >= '2026-12-30').length;
    expect(await lib.getTimeOffOverlapCount({ loc, startDate: '2026-12-30', endDate: '2026-12-30' })).toBe(before + 1); // a counts, b (denied) does not
    H.backend.setUid(a.id);
    expect(await lib.getTimeOffOverlapCount({ loc, startDate: '2026-12-29', endDate: '2026-12-29' })).toBe(
      fx.requests.filter(r => r.loc === loc && r.personId !== a.id && ['pending', 'approved'].includes(r.status) && r.startDate <= '2026-12-29' && r.endDate >= '2026-12-29').length);
    expect(typeof x.id).toBe('string');
  });
});

// ═════════════════════════════════════════════════════════════════════════════════════════════
describe('adversarial edge cases', () => {
  it('zero balance: the request can be SUBMITTED, but approval is refused by the floor and nothing is booked or logged as approved', async () => {
    const me = fx.scenarios.zeroBalance;
    const { id, error } = await submitAs(me, { startDate: '2026-12-21', endDate: '2026-12-21' });
    expect(error).toBeNull();
    const res = await decideAs(fx.roles.vp, id, 'approved');
    expect(res.error).toMatch(/Insufficient vacation balance: 0 available, 1 requested/);
    expect((await lib.loadTimeOffRequests()).find(r => r.id === id).status).toBe('pending');
    expect(availableDays(await balanceOf(me.id, 'vacation'))).toBe(0);
    expect(H.backend.table('time_off_audit_log').filter(a => a.action === 'request.approve' && a.target_id === id)).toHaveLength(0);
  });

  it('zero balance: a Time Off Admin AWARD still goes through, unbooked, paid or unpaid', async () => {
    const me = fx.scenarios.zeroBalance;
    H.backend.setUid(fx.roles.admin.id);
    const paid = await lib.awardTimeOff({ personId: me.id, loc: me.accessible_locs[0], bucket: 'vacation', startDate: '2026-12-22', endDate: '2026-12-22', daysRequested: 1, paid: true });
    const unpaid = await lib.awardTimeOff({ personId: me.id, loc: me.accessible_locs[0], bucket: 'unpaid', startDate: '2026-12-23', endDate: '2026-12-23', daysRequested: 1, paid: true });
    expect(paid.error).toBeNull(); expect(unpaid.error).toBeNull();
    const rows = (await lib.loadTimeOffRequests()).filter(r => [paid.id, unpaid.id].includes(r.id));
    expect(rows.find(r => r.id === unpaid.id)).toMatchObject({ status: 'approved', bucket: 'unpaid', paid: false, awardedBy: fx.roles.admin.id });
    expect(availableDays(await balanceOf(me.id, 'vacation'))).toBe(0);
  });

  it('a request for a year with NO balance row is refused at approval ("No vacation balance on file")', async () => {
    const me = fx.roles.storeStaff[fx.org.stores[2].loc][2];
    const { id } = await submitAs(me, { startDate: '2027-02-01', endDate: '2027-02-02' });
    const res = await decideAs(fx.roles.vp, id, 'approved');
    expect(res.error).toMatch(/No vacation balance on file/);
  });

  it('FINDING: a request spanning a year boundary books ALL its days to the START year', async () => {
    // Dec 28 2026 -> Jan 3 2027 = 7 calendar days; 4 fall in 2026, 3 in 2027. The trigger books
    // all 7 against 2026 (extract(year from start_date)), same as this model -- verified against
    // the real SQL in scripts/time-off-sql-probe.mjs. With a use-it-or-lose-it policy that means
    // 3 days of next year's time are paid for with this year's expiring balance (or refused
    // outright if this year's balance is short). Product decision, not a code typo -- flagged.
    const req = fx.scenarios.yearBoundary;
    const me = fx.profiles.find(p => p.id === req.personId);
    H.backend.table('time_off_balances').push({ person_id: me.id, loc: req.loc, bucket: 'vacation', year: 2027, granted_days: 10, carried_in_days: 0, used_days: 0, adjusted_days: 0 });
    const used26 = (await balanceOf(me.id, 'vacation', 2026)).usedDays;
    const res = await decideAs(fx.roles.vp, req.id, 'approved');
    expect(res.error ?? null).toBeNull();
    expect(calendarDays(req.startDate, req.endDate)).toBe(7);
    expect((await balanceOf(me.id, 'vacation', 2026)).usedDays).toBe(used26 + 7);
    expect((await balanceOf(me.id, 'vacation', 2027)).usedDays).toBe(0);
  });

  it('FIXED 2026-12-06: an APPROVED request\'s booking fields can no longer be edited by the requester -- the self-approval/balance-minting hole is closed', async () => {
    // Previously reproduced against the REAL trigger + RLS (scripts/time-off-sql-probe.mjs): a GM
    // extended their own approved 5-day request to 30 days, then cancelled it -> used_days went to
    // -25. supabase/schema-fix-time-off-request-self-approval-2026-12-06.sql (applied live,
    // owner-approved, same session) adds guard_time_off_request_update(): editing ANY booking
    // field (days_requested/start_date/end_date/bucket/person_id/paid/awarded_by) on an already-
    // approved row is now rejected outright -- cancel and resubmit instead. Modeled here by
    // guardTimeOffRequestUpdateModel (fake-time-off-supabase.js), mirrored line-for-line against
    // the live trigger.
    const me = fx.roles.storeStaff[fx.org.stores[5].loc][2];
    H.backend.setUid(me.id);
    const used0 = (await balanceOf(me.id, 'vacation')).usedDays;
    const { id } = await submitAs(me, { startDate: '2026-12-01', endDate: '2026-12-01' });
    await decideAs(fx.roles.vp, id, 'approved');
    H.backend.setUid(me.id);
    const { error } = await H.backend.client.from('time_off_requests').update({ end_date: '2026-12-30', days_requested: 30 }).eq('id', id);
    expect(error).not.toBeNull();
    expect(error.message).toMatch(/cannot be edited/);
    expect((await balanceOf(me.id, 'vacation')).usedDays).toBe(used0 + 1); // unchanged -- the edit never applied
    await H.backend.client.from('time_off_requests').update({ status: 'cancelled' }).eq('id', id);
    expect((await balanceOf(me.id, 'vacation')).usedDays).toBe(used0); // exact refund, no minted balance
  });

  it('FIXED 2026-12-06: a requester can no longer self-approve a pending request, or insert one pre-approved/pre-awarded', async () => {
    // The real fix also tightens the INSERT policy (self insert now requires status='pending',
    // awarded_by is null, current_step=1) and blocks a self-UPDATE that changes status away from
    // pending except to 'cancelled'. The INSERT-policy half is RLS-only (this mock backend
    // deliberately does not model RLS, see scripts/time-off-sql-probe.mjs for that half) -- this
    // test covers the UPDATE-guard half, which the mock DOES model.
    const me = fx.roles.storeStaff[fx.org.stores[6].loc][2];
    H.backend.setUid(me.id);
    const { id } = await submitAs(me, { startDate: '2026-12-05', endDate: '2026-12-05' });
    const { error } = await H.backend.client.from('time_off_requests').update({ status: 'approved' }).eq('id', id);
    expect(error).not.toBeNull();
    expect(error.message).toMatch(/cannot approve or deny your own/);
  });

  it('FINDING: days_requested is never checked against the date range (1 day booked for a 31-day absence)', async () => {
    const me = fx.roles.storeStaff[fx.org.stores[6].loc][2];
    H.backend.setUid(me.id);
    const { id, error } = await lib.submitTimeOffRequest({ personId: me.id, loc: me.accessible_locs[0], bucket: 'vacation', startDate: '2026-10-01', endDate: '2026-10-31', daysRequested: 1 });
    expect(error).toBeNull();
    const used0 = (await balanceOf(me.id, 'vacation')).usedDays;
    await decideAs(fx.roles.vp, id, 'approved');
    expect((await balanceOf(me.id, 'vacation')).usedDays).toBe(used0 + 1);
  });

  it('district/patch-tier requester (loc null): submits with loc "", routes up the reports-to graph to their OM, books normally', async () => {
    const as = fx.scenarios.districtPerson;
    expect(as.accessible_locs.length).toBeGreaterThan(1); // not a single store
    const { id, chain, error } = await submitAs(as, { startDate: '2026-12-11', endDate: '2026-12-11' });
    expect(error).toBeNull();
    // nextOverseerOf() resolves the graph key ('OM <state> Synthetic') and submitAs maps it to a
    // real profile id through the eligible roster, exactly as RequestTab.submit does.
    const omProfile = fx.roles.omByState[fx.org.patches[0].state];
    expect(chain).toEqual([expect.objectContaining({ stepOrder: 1, approverPersonId: omProfile.id, approverRole: 'om' })]);
    expect(H.backend.table('time_off_requests').find(r => r.id === id).loc).toBe('');
    const used0 = (await balanceOf(as.id, 'vacation')).usedDays;
    await decideAs(omProfile, id, 'approved');
    expect((await balanceOf(as.id, 'vacation')).usedDays).toBe(used0 + 1);
  });

  it('FINDING: a district requester\'s blackout check treats EVERY store\'s store-scoped blackout as theirs', () => {
    // blackoutConflicts() only filters store-scoped rows when the REQUEST has a loc; a district
    // person (loc null) therefore collides with a remodel blackout at any one store in the org.
    // Possibly intended (they cover those stores) but it also blocks e.g. a Florida AS on an
    // Oklahoma store's remodel week. Product call -- flagged, not changed.
    const remodel = fx.blackouts.find(b => b.loc);
    const hits = blackoutConflicts({ startDate: remodel.startDate, endDate: remodel.startDate, loc: null, blackoutRows: fx.blackouts });
    expect(hits.map(b => b.id)).toContain(remodel.id);
    const flStore = fx.org.stores.find(s => s.state === 'FL').loc;
    expect(blackoutConflicts({ startDate: remodel.startDate, endDate: remodel.startDate, loc: flStore, blackoutRows: fx.blackouts })).toHaveLength(0);
  });

  it('FINDING: the engine will route a requester to THEMSELVES when a store override names them', async () => {
    // e.g. a GM whose store's step 1 is that GM. resolveApprovalChain() never skips the requester;
    // ApprovalsTab hides your own request from you, so step 1 can never be decided by its named
    // approver -- the STEP chain just waits out the escalation window (or forever, if
    // escalateAfterHours is null). The request is not unreachable: ApprovalsTab still decides at
    // the request level and ignores the chain, so any OTHER overseer whose RLS covers the row can
    // approve it. What breaks is the routed chain + escalation, which is the feature's whole point.
    const loc = fx.org.stores.find(s => s.state === 'FL').loc; // no existing store override
    const gm = fx.roles.storeStaff[loc][0];
    await lib.saveTimeOffApprovalRoutingRow({ loc, stepOrder: 1, approverPersonId: gm.id, escalateAfterHours: null });
    await lib.saveTimeOffApprovalRoutingRow({ loc, stepOrder: 2, approverPersonId: fx.roles.vp.id, escalateAfterHours: null });
    const { id, chain } = await submitAs(gm, { startDate: '2026-12-24', endDate: '2026-12-24' });
    expect(chain[0].approverPersonId).toBe(gm.id);
    const plan = await runEscalationJob(hoursAfter(NOW, 24 * 365));
    expect(plan.find(a => a.requestId === id)).toBeUndefined(); // stuck on self, never escalates
  });
});

// ═════════════════════════════════════════════════════════════════════════════════════════════
describe('escalation: primary approver never acts -> backup after the configured window', () => {
  it('fires at exactly the window, not an hour before; advances to the snapshotted backup', async () => {
    const s = fx.scenarios;
    for (const r of [s.escalationNotYetDue, s.escalationExactlyDue, s.escalationOverdue]) await snapshotChainFor(r);
    const plan = await runEscalationJob(NOW);
    const kinds = Object.fromEntries(plan.map(a => [a.requestId, a.kind]));
    expect(kinds[s.escalationNotYetDue.id]).toBeUndefined();
    expect(kinds[s.escalationExactlyDue.id]).toBe('escalate');
    expect(kinds[s.escalationOverdue.id]).toBe('escalate');
    const req = (await lib.loadTimeOffRequests()).find(r => r.id === s.escalationOverdue.id);
    expect(req.currentStep).toBe(2);
    const steps = await lib.loadTimeOffApprovalSteps(s.escalationOverdue.id);
    expect(steps[0]).toMatchObject({ decision: 'escalated', escalatedAt: NOW });
    const store = fx.org.stores.find(x => x.loc === s.escalationStore);
    expect(steps[1]).toMatchObject({ approverPersonId: fx.roles.doByState[store.state].id, decision: 'pending' });
    expect(auditActions().filter(a => a === 'request.escalate')).toHaveLength(2);
  });

  it('never cascades: the backup gets a FULL fresh window (72h), then the final step never escalates', async () => {
    const r = fx.scenarios.escalationOverdue;
    await snapshotChainFor(r);
    await runEscalationJob(NOW);
    expect((await runEscalationJob(NOW)).find(a => a.requestId === r.id)).toBeUndefined(); // same hour, idempotent
    expect((await runEscalationJob(hoursAfter(NOW, 71))).find(a => a.requestId === r.id)).toBeUndefined();
    expect((await runEscalationJob(hoursAfter(NOW, 72))).find(a => a.requestId === r.id)?.kind).toBe('escalate');
    expect((await lib.loadTimeOffRequests()).find(x => x.id === r.id).currentStep).toBe(3);
    expect((await runEscalationJob(hoursAfter(NOW, 24 * 365))).find(a => a.requestId === r.id)).toBeUndefined(); // VP step: null hours
  });

  it('a human decision before the window stops the clock entirely', async () => {
    const r = fx.scenarios.escalationNotYetDue;
    await snapshotChainFor(r);
    await decideAs(fx.roles.vp, r.id, 'denied');
    expect((await runEscalationJob(hoursAfter(NOW, 500))).find(a => a.requestId === r.id)).toBeUndefined();
  });

  it('a one-step chain whose window lapses is reported EXHAUSTED, with no write', async () => {
    const { id } = await submitAs(fx.scenarios.personOverrideGm, { startDate: '2026-12-26', endDate: '2026-12-26' });
    const before = JSON.stringify(H.backend.table('time_off_approval_steps'));
    const plan = await runEscalationJob(hoursAfter(NOW, 25));
    expect(plan.find(a => a.requestId === id)?.kind).toBe('exhausted');
    expect(JSON.stringify(H.backend.table('time_off_approval_steps'))).toBe(before);
  });
});

// ═════════════════════════════════════════════════════════════════════════════════════════════
// Year-end carryover. There is NO rollover job anywhere in the codebase (nothing writes
// carried_in_days except a manual admin balance edit) -- the only code that computes "what
// carries / what is forfeited" is timeOffUtilizationReport()'s at-risk figure. So these tests
// pin that computation per policy, and a tripwire below fails the day a rollover job appears,
// so its author makes it agree with this report instead of inventing a second formula.
describe('year-end carryover / forfeiture, per policy type (via the real report)', () => {
  const atRiskFor = (policies, person) => timeOffUtilizationReport({ balances: fx.balances, policies, year: 2026, scopePersonId: person.id }).atRisk[0]?.atRiskDays ?? 0;
  const availOf = p => fx.balances.filter(b => b.personId === p.id && b.year === 2026).reduce((s, b) => s + availableDays(b), 0);

  it('use_it_or_lose_it forfeits every unused day', () => {
    for (const p of [fx.scenarios.atCap, fx.scenarios.overCap, fx.scenarios.splitUnderCap, fx.scenarios.zeroBalance]) {
      expect(atRiskFor({ carryoverRule: 'use_it_or_lose_it' }, p)).toBe(availOf(p));
    }
    // zeroBalance has spent every VACATION day but still holds 5 PTO -- those are what it forfeits.
    expect(atRiskFor({ carryoverRule: 'use_it_or_lose_it' }, fx.scenarios.zeroBalance)).toBe(5);
  });

  it('capped_carryover: a person EXACTLY at the cap forfeits nothing; over the cap forfeits only the excess', () => {
    const pol = { carryoverRule: 'capped_carryover', carryoverCapDays: 5 };
    expect(availOf(fx.scenarios.atCap)).toBe(5);
    expect(atRiskFor(pol, fx.scenarios.atCap)).toBe(0);
    expect(atRiskFor(pol, fx.scenarios.overCap)).toBe(14 - 5);
  });

  it('unlimited_carryover never forfeits anything, for anyone in the world', () => {
    const rep = timeOffUtilizationReport({ balances: fx.balances, policies: { carryoverRule: 'unlimited_carryover' }, year: 2026 });
    expect(rep.atRiskCount).toBe(0);
  });

  it('FINDING: capped_carryover is applied to vacation+PTO SUMMED per person, not per bucket', () => {
    // 4 vacation + 4 PTO left, cap 5: each bucket is under the cap, but the report says 3 days are
    // at risk. carried_in_days lives on the PER-BUCKET balance row, so a future rollover job has
    // to decide how to split one person-level cap across two rows -- and the singleton policy row
    // never says whether the cap is per bucket or per person. Owner decision needed before a
    // rollover job is built; until then this pins the report's current reading.
    const pol = { carryoverRule: 'capped_carryover', carryoverCapDays: 5 };
    const p = fx.scenarios.splitUnderCap;
    const perBucket = fx.balances.filter(b => b.personId === p.id && b.year === 2026).reduce((s, b) => s + Math.max(0, availableDays(b) - 5), 0);
    expect(perBucket).toBe(0);
    expect(atRiskFor(pol, p)).toBe(3);
  });

  it('FINDING: capped_carryover with NO cap configured forfeits nothing (reads as unlimited)', () => {
    // The Policies form lets an admin pick "Capped carryover" and leave the cap blank; the report
    // then treats it as unlimited. A blank cap is arguably a configuration error to block in the form.
    expect(atRiskFor({ carryoverRule: 'capped_carryover', carryoverCapDays: null }, fx.scenarios.overCap)).toBe(0);
  });

  it('TRIPWIRE: nothing in src/ or scripts/ writes carried_in_days except the manual balance editor', () => {
    const hits = [];
    const walk = dir => {
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        const p = path.join(dir, e.name);
        if (e.isDirectory()) { if (!['__tests__', 'test-utils', 'node_modules', 'changelog'].includes(e.name)) walk(p); continue; }
        if (!/\.(m?js|ts)$/.test(e.name)) continue;
        if (/carried_in_days\s*[:=]/.test(fs.readFileSync(p, 'utf8'))) hits.push(path.relative(REPO, p));
      }
    };
    walk(path.join(REPO, 'src')); walk(path.join(REPO, 'scripts'));
    // If this fails because a real rollover job now exists: make it compute carry-in as
    // (available - timeOffUtilizationReport's atRiskDays) per person, or change both together.
    expect(hits).toEqual(['src/lib/supabase.js']);
  });
});

// ═════════════════════════════════════════════════════════════════════════════════════════════
describe('utilization report reflects the live flow', () => {
  it('an approval moves Days used and Utilization % by exactly the approved days', async () => {
    const me = fx.roles.storeStaff[fx.org.stores[7].loc][2];
    const policies = await lib.loadTimeOffPolicies();
    const before = timeOffUtilizationReport({ balances: await lib.loadTimeOffBalances({ year: 2026 }), policies, year: 2026 });
    const { id } = await submitAs(me, { startDate: '2026-12-02', endDate: '2026-12-03' });
    const r = await decideAs(fx.roles.vp, id, 'approved');
    const after = timeOffUtilizationReport({ balances: await lib.loadTimeOffBalances({ year: 2026 }), policies, year: 2026 });
    const booked = r.error ? 0 : 2;
    expect(after.totalUsedDays - before.totalUsedDays).toBe(booked);
    expect(after.totalGrantedDays).toBe(before.totalGrantedDays);
    expect(after.utilizationPct).toBeCloseTo(after.totalUsedDays / after.totalGrantedDays, 12);
  });

  it('district/patch people: in the org total and the "District/patch" row, never in a store row or a store scope', async () => {
    const balances = await lib.loadTimeOffBalances({ year: 2026 });
    const org = timeOffUtilizationReport({ balances, policies: fx.policies, year: 2026 });
    // 'owner' added 2026-12-12 -- now Time-Off eligible (see ELIGIBLE_ROLES' own comment,
    // src/engine/time-off.js) and, like vp/do/om/area_supervisor, carries accessible_locs:null,
    // so the fixture `owner` profile lands in this same district/patch bucket, not a store row.
    const districtIds = new Set(fx.profiles.filter(p => ['area_supervisor', 'om', 'do', 'vp', 'owner'].includes(p.role)).map(p => p.id));
    const districtRow = org.byStore.find(g => g.loc == null);
    expect(districtRow.peopleCount).toBe(districtIds.size);
    const allLocs = fx.org.stores.map(s => s.loc);
    const allStores = timeOffUtilizationReport({ balances, policies: fx.policies, year: 2026, scopeLocs: allLocs });
    expect(org.peopleCount - allStores.peopleCount).toBe(districtIds.size);
    expect(org.totalGrantedDays - allStores.totalGrantedDays).toBeCloseTo(districtRow.granted, 9);
    const as = fx.scenarios.districtPerson;
    expect(timeOffUtilizationReport({ balances, policies: fx.policies, year: 2026, scopePersonId: as.id }).peopleCount).toBe(1);
  });
});

// ═════════════════════════════════════════════════════════════════════════════════════════════
describe('sync exceptions over the synthetic roster', () => {
  it('flags the terminated account holder, skips the already-deactivated one, lists the new manager but not crew/dismissed/baseline', () => {
    const roster = buildEligibleRoster({ profiles: fx.profiles, staffAssignments: fx.staffAssignments, lifelenzRoster: fx.lifelenzRoster, lifelenzContact: fx.lifelenzContact, asOfDate: '2026-12-06' });
    const out = detectSyncExceptions({ roster, statusChanges: fx.statusChanges, accountStatus: fx.accountStatus, dismissals: fx.dismissals });
    expect(out.mode).toBe('change_log');
    const flagged = out.flaggedInactive.map(r => r.personId);
    expect(flagged).toContain(fx.scenarios.inactiveWithAccount.id);
    expect(flagged).not.toContain(fx.scenarios.alreadyDeactivated.id);
    const newKeys = out.newOrEligible.map(r => r.personKey);
    expect(newKeys).toContain(fx.scenarios.newManagerKey);
    expect(newKeys).not.toContain(fx.scenarios.newCrewKey);
    expect(newKeys).not.toContain('G900004');
    expect(newKeys).not.toContain('G900003');
    expect(out.baselineCount).toBeGreaterThanOrEqual(1);
  });

  it('FINDING: with backfill-shaped staff_assignments, only ONE person per store survives the eligible-roster union', () => {
    // scripts/backfill-staff-assignments-2026.mjs writes a GM/AM/DM/SM row AND an Area Supervisor
    // row with target_type:'store' on the SAME store; assignment-graph.js's currentHolderOfTarget()
    // models one holder per target ("latest start wins"), and buildEligibleRoster() takes one holder
    // per distinct target. So for every store, every staff_assignments person but the latest-
    // starting one silently drops out of Users & Balances / Sync Exceptions' "org-assigned seat"
    // list (unless they also have a login or a readable LifeLenz row).
    const loc = '3708';
    const tenureRows = [
      { geid: 'GM1', loc: '0003708', job_title_code: 45, employment_status: 'Active', store_start_date: '2024-02-01', job_title_code_start_date: '2024-02-01' },
      { geid: 'SM1', loc: '0003708', job_title_code: 647, employment_status: 'Active', store_start_date: '2025-03-01', job_title_code_start_date: '2025-03-01' },
    ];
    const rows = buildBackfillRows({ tenureRows, orgAssignmentRows: [{ loc, supervisor: 'AS Name', start: '' }] })
      .map(r => ({ person: r.person, role: r.role, target_type: r.target_type, target: r.target, start: r.start_date, end: r.end_date }));
    expect(rows.filter(r => r.target_type === 'store' && r.target === loc).map(r => r.person).sort()).toEqual(['AS Name', 'GM1', 'SM1']);
    const roster = buildEligibleRoster({ staffAssignments: rows, asOfDate: '2026-12-06' });
    expect(roster.map(r => r.personKey)).toEqual(['AS Name']); // GM1 and SM1 dropped
    expect(roster[0].loc).toBe(loc); // ...and the AS is mis-scoped to a single store
  });
});

// ═════════════════════════════════════════════════════════════════════════════════════════════
// Task 2 (2026-12-07) -- "match to existing user" / "move to user", end to end through the REAL
// src/lib/supabase.js functions against the fake backend: write -> read back -> feeds
// buildEligibleRoster() -> undo -> reverted. The fake backend needs no changes for the table
// read/write/upsert itself -- its ops are already generic over any table name, same as
// time_off_exception_dismissals' shape. NOT covered here: the log_time_off_identity_link() DB
// trigger that auto-writes time_off_audit_log (schema-time-off-identity-links.sql) -- this fake
// backend only models that kind of trigger for time_off_requests (enforceTimeOffBalanceModel /
// guardTimeOffRequestUpdateModel above); it has no generic audit-trigger simulation for any
// other table, and neither do time_off_account_status/time_off_exception_dismissals' own real
// triggers get one here. That's an existing harness gap, not something Task 2 introduces --
// src/lib/supabase.js's linkTimeOffIdentity()/undoTimeOffIdentityLink() deliberately make NO
// app-side writeTimeOffAuditLog() call (same convention as setTimeOffAccountStatus/
// dismissTimeOffException), relying on the trigger -- verified by reading the SQL and the app
// code, not by this harness.
describe('identity links: "match to existing user" / "move to user" (Task 2)', () => {
  const ADMIN = 'admin-u1';

  beforeEach(() => {
    H.backend.table('profiles').push({ id: ADMIN, name: 'Ops Admin', role: 'admin' });
    H.backend.table('profiles').push({ id: 'u-jane', name: 'Jane Doe', role: 'gm', accessible_locs: ['0003708'], person: null });
    H.backend.setUid(ADMIN);
  });

  it('links a LifeLenz-only candidate to an existing person', async () => {
    const { error } = await lib.linkTimeOffIdentity({ loc: '0003708', lifelenzPersonKey: 'name:jane smith', linkedPersonId: 'u-jane' });
    expect(error).toBeNull();
    const links = await lib.loadTimeOffIdentityLinks();
    expect(links).toHaveLength(1);
    expect(links[0]).toMatchObject({ loc: '3708', lifelenzPersonKey: 'name:jane smith', linkedPersonId: 'u-jane', linkedBy: ADMIN, undoneAt: null });
  });

  it('a linked candidate merges into the existing profile\'s row in buildEligibleRoster -- the real fix for "resurfaces on every future sync"', async () => {
    await lib.linkTimeOffIdentity({ loc: '0003708', lifelenzPersonKey: 'name:jane smith', linkedPersonId: 'u-jane' });
    const links = await lib.loadTimeOffIdentityLinks();
    const lifelenzRoster = [{ loc: '0003708', personKey: 'name:jane smith', fullName: 'Jane Smith', jobTitleCode: '00641', status: 'Active' }];
    const roster = buildEligibleRoster({ profiles: [{ id: 'u-jane', name: 'Jane Doe', role: 'gm', accessible_locs: ['0003708'], person: null }], lifelenzRoster, identityLinks: links });
    expect(roster).toHaveLength(1);
    expect(roster[0]).toMatchObject({ personId: 'u-jane', provenance: 'both' });
    // And it drops out of Sync Exceptions' "New or possibly eligible" entirely (personId is set).
    const out = detectSyncExceptions({ roster, statusChanges: null });
    expect(out.newOrEligible).toEqual([]);
  });

  it('undoing a link is reversible -- the candidate reappears as new', async () => {
    await lib.linkTimeOffIdentity({ loc: '0003708', lifelenzPersonKey: 'name:jane smith', linkedPersonId: 'u-jane' });
    const [link] = await lib.loadTimeOffIdentityLinks();
    const { error } = await lib.undoTimeOffIdentityLink(link.id);
    expect(error).toBeNull();
    const links = await lib.loadTimeOffIdentityLinks();
    expect(links[0].undoneAt).not.toBeNull();
    const lifelenzRoster = [{ loc: '0003708', personKey: 'name:jane smith', fullName: 'Jane Smith', jobTitleCode: '00641', status: 'Active' }];
    const roster = buildEligibleRoster({ profiles: [{ id: 'u-jane', name: 'Jane Doe', role: 'gm', accessible_locs: ['0003708'], person: null }], lifelenzRoster, identityLinks: links });
    expect(roster).toHaveLength(2); // back to two separate rows, exactly as before the link
  });

  it('re-linking the same (loc, lifelenzPersonKey) overwrites rather than duplicates (upsert onConflict)', async () => {
    H.backend.table('profiles').push({ id: 'u-other', name: 'Other Person', role: 'gm', accessible_locs: ['0003708'], person: null });
    await lib.linkTimeOffIdentity({ loc: '0003708', lifelenzPersonKey: 'name:jane smith', linkedPersonId: 'u-jane' });
    await lib.linkTimeOffIdentity({ loc: '0003708', lifelenzPersonKey: 'name:jane smith', linkedPersonId: 'u-other' });
    const links = await lib.loadTimeOffIdentityLinks();
    expect(links).toHaveLength(1);
    expect(links[0].linkedPersonId).toBe('u-other');
  });
});

// ═════════════════════════════════════════════════════════════════════════════════════════════
describe('Time-Off-only restricted user (panel_access_overrides -> canSeePanel)', () => {
  const ctx = (userId, roleId, overrides, globalList = []) => ({ roleId, userId, roles: DEFAULT_ROLES, overrides, globalList });

  it('sees exactly one panel -- time-off -- across the entire registry', () => {
    const u = fx.scenarios.restrictedUser;
    const visible = PANELS.filter(p => canSeePanel(p, ctx(u.id, u.role, fx.panelAccessOverrides))).map(p => p.id);
    expect(visible).toEqual(['time-off']);
  });

  // 2026-12-09: Time Off was promoted out of Test Kitchen (kind:'test-kitchen' -> kind:'nav',
  // the usual one-field flip -- owner: going live to a lot of people soon) -- its section was
  // 'people' at the time (set from day one per the standing promotion rule), so this restricted
  // user's one visible panel showed up there instead of in Test Kitchen.
  // 2026-12-14: Time Off moved again, this time to section:'pinned' (owner request: pull it out
  // of People & HR into its own persistent top-level sidebar item, see panel-registry.js's own
  // comment on that id) -- updated here to match; still exactly one visible panel, nowhere in
  // Test Kitchen, just under a different section id now.
  it('the real registry consumers agree: only Time Off, in the pinned section, nowhere in Test Kitchen', () => {
    const u = fx.scenarios.restrictedUser;
    const sees = p => canSeePanel(p, ctx(u.id, u.role, fx.panelAccessOverrides));
    for (const s of SECTIONS) {
      const expected = s.id === 'pinned' ? ['time-off'] : [];
      expect(panelsForSection(s.id, sees, { includeTestKitchen: false }).map(p => p.id), s.id).toEqual(expected);
    }
    expect(testKitchenPanels(sees).map(p => p.id)).toEqual([]);
  });

  // ⚠️ CORRECTED 2026-12-10 (decision dec-panel-override-admin-bypass-2026-12-05, resolved on The
  // Pass) — this used to assert the deny rows hold even through a promotion to a level-1 role.
  // The owner was given two options (DENY wins even over admin/owner, vs. admin/owner stay
  // unconditionally un-restrictable) and picked the latter; canSeePanel's precedence was flipped
  // to match, so a promotion to a level-1 role now DELIBERATELY unlocks everything -- the one
  // named exception, not a regression. See the sibling assertion right after this one, which
  // still holds: the deny rows DO survive a promotion to any role below the admin/owner tier.
  it('a promotion to a level-1 role (admin/owner) deliberately unlocks everything -- the one named exception to the lockdown', () => {
    const u = fx.scenarios.restrictedUser;
    const sees = (roleId) => PANELS.filter(p => canSeePanel(p, ctx(u.id, roleId, fx.panelAccessOverrides))).map(p => p.id);
    expect(sees('owner')).toEqual(PANELS.map(p => p.id));
    expect(sees('admin')).toEqual(PANELS.map(p => p.id));
  });

  it('the deny rows DO hold through a promotion to any role below the admin/owner tier', () => {
    const u = fx.scenarios.restrictedUser;
    const sees = (roleId) => PANELS.filter(p => canSeePanel(p, ctx(u.id, roleId, fx.panelAccessOverrides))).map(p => p.id);
    for (const roleId of ['vp', 'do', 'om', 'area_supervisor', 'gm', 'sm_am_dm', 'manager']) {
      expect(sees(roleId), roleId).toEqual(['time-off']);
    }
  });

  it('the overrides are user-scoped: a same-role colleague at the same store is unaffected', () => {
    const colleague = fx.roles.storeStaff[fx.scenarios.restrictedUser.accessible_locs[0]][2];
    expect(colleague.role).toBe('manager');
    // manager = bundle B16 only (4 panels) since 2026-12-15 -- the colleague keeps those; the restricted user has 1
    expect(PANELS.filter(p => canSeePanel(p, ctx(colleague.id, colleague.role, fx.panelAccessOverrides))).length).toBe(4);
  });

  it('the systemwide kill switch still beats everything, including for the restricted user\'s one panel', () => {
    const u = fx.scenarios.restrictedUser;
    expect(PANELS.filter(p => canSeePanel(p, ctx(u.id, u.role, fx.panelAccessOverrides, ['time-off'])))).toEqual([]);
  });

  it('FINDING (CLOSED for roles on panel bundles, 2026-12-15): a panel added after the rows were written no longer leaks to the restricted user', () => {
    // Before the bundle model "Time Off only" was a DENY-LIST: the next panel anyone registered was
    // visible to every restricted user (one deny row per EXISTING panel was the only mechanism). A role
    // on bundles is OFF by default, so a brand-new panel is invisible to the restricted manager until
    // a bundle holds it. The residual gap is a role still on the legacy model (no enabledBundles).
    const u = fx.scenarios.restrictedUser;
    const brandNew = { id: 'some-future-panel', label: 'Future', perm: null, kind: 'nav', section: 'people' };
    expect(canSeePanel(brandNew, ctx(u.id, u.role, fx.panelAccessOverrides))).toBe(false);
    const legacyRoles = DEFAULT_ROLES.map(({ enabledBundles, ...r }) => r);
    expect(canSeePanel(brandNew, { roleId: u.role, userId: u.id, roles: legacyRoles, overrides: fx.panelAccessOverrides, globalList: [] })).toBe(true);
    expect(fx.panelAccessOverrides.length).toBe(PANELS.length); // (n-1) denies + 1 allow
  });
});

// ═════════════════════════════════════════════════════════════════════════════════════════════
// Drift guards -- the harness mirrors two things it cannot import; if either source changes, these
// fail and point here instead of the harness silently testing a stale copy.
describe('harness drift guards', () => {
  it('the fake backend\'s trigger model still matches enforce_time_off_balance() as written', () => {
    const sql = fs.readFileSync(path.join(REPO, 'supabase/schema-time-off.sql'), 'utf8');
    const fn = sql.slice(sql.indexOf('create or replace function public.enforce_time_off_balance()'), sql.indexOf('drop trigger if exists time_off_requests_balance_floor'));
    expect(fn).toContain("if NEW.bucket = 'unpaid' or NEW.paid = false or NEW.awarded_by is not null then");
    expect(fn).toContain('yr := extract(year from NEW.start_date);');
    expect(fn).toContain("if NEW.status = 'approved' and (TG_OP = 'INSERT' or OLD.status is distinct from 'approved') then");
    expect(fn).toContain("elsif TG_OP = 'UPDATE' and OLD.status = 'approved' and NEW.status <> 'approved' then");
    expect(fn).toContain('used_days = used_days - OLD.days_requested');
    // enforce_time_off_balance() itself is unchanged by the 2026-12-06 self-approval fix (it adds
    // a SEPARATE guard trigger instead, modeled by guardTimeOffRequestUpdateModel) -- if a later
    // migration ever edits this function's own body, this still fails and points here.
  });

  it('the fake backend\'s update guard still matches guard_time_off_request_update() as applied live (2026-12-06)', () => {
    // The self-approval fix landed the same session this harness was built in -- this guard makes
    // sure the fake model (guardTimeOffRequestUpdateModel) doesn't silently drift from the real,
    // now-live trigger if someone edits the SQL later without updating the JS model to match.
    const sql = fs.readFileSync(path.join(REPO, 'supabase/schema-fix-time-off-request-self-approval-2026-12-06.sql'), 'utf8');
    expect(sql).toContain('create or replace function public.guard_time_off_request_update()');
    expect(sql).toContain("if OLD.status = 'approved' and NEW.status = 'approved' and (");
    expect(sql).toContain("raise exception 'An approved time off request cannot be edited; cancel it and submit a new one';");
    expect(sql).toContain('if NEW.awarded_by is distinct from OLD.awarded_by and not public.is_time_off_admin() then');
    expect(sql).toContain("raise exception 'Only a Time Off Admin can award time off';");
    expect(sql).toContain('if NEW.person_id = auth.uid() and NEW.status is distinct from OLD.status');
    expect(sql).toContain("raise exception 'You cannot approve or deny your own time off request';");
  });

  it('RequestTab.submit() still runs the same submit -> resolve -> snapshot sequence submitAs() mirrors', () => {
    const src = fs.readFileSync(path.join(REPO, 'src/views/time-off.js'), 'utf8');
    const start = src.indexOf('async function submit()');
    expect(start).toBeGreaterThan(-1);
    const body = src.slice(start, src.indexOf('\n  }\n', start));
    const order = ['submitTimeOffRequest(', 'resolveApprovalChain(', 'saveTimeOffApprovalSteps('].map(s => body.indexOf(s));
    expect(order.every(i => i > -1)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
  });
});
