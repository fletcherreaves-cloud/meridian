// @ts-nocheck
// ── Time Off at realistic scale (stress-test dispatch, 2026-12-06) ───────────────────────────────
// Same synthetic world as time-off-e2e-harness.test.js (src/test-utils/time-off-fixtures.js), sized
// up to a few hundred people and several hundred requests across all 27 real stores, to check that
// the real engine does not silently degrade or mis-aggregate at volume. The aggregation discipline
// is CLAUDE.md's ("never average averages", "dollar-weight aggregates") translated to Time Off:
// utilization % must be a ratio of day SUMS, never a mean of per-person/per-store percentages, and
// a district/patch-tier person (loc '') must land in exactly one bucket -- never in both a store
// row and the district row, never in a store-scoped report.
//
// Every expected figure below is recomputed INDEPENDENTLY from the raw rows -- never read back off
// the function under test -- so a wrong formula cannot agree with itself.
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { buildTimeOffFixture, toDbTables } from '../test-utils/time-off-fixtures.js';
import { createFakeTimeOffBackend } from '../test-utils/fake-time-off-supabase.js';
import {
  resolveApprovalChain, planEscalations, timeOffUtilizationReport, timeOffReportCsvRows, teamCalendarMonth,
  availableDays, buildEligibleRoster, detectSyncExceptions,
} from '../engine/time-off.js';
import { STORE_NAMES } from '../constants.js';

const H = vi.hoisted(() => ({ backend: null }));
vi.mock('@supabase/supabase-js', () => ({
  createClient: () => ({
    from: (...a) => H.backend.client.from(...a),
    rpc: (...a) => H.backend.client.rpc(...a),
    // onAuthStateChange forwarded too (dispatch 2026-12-09, auth.getUser() caching) -- this
    // harness's setUid() fires an auth event through it so src/lib/supabase.js's cached
    // resolver invalidates correctly on every actor switch; see fake-time-off-supabase.js.
    auth: {
      getUser: (...a) => H.backend.client.auth.getUser(...a),
      onAuthStateChange: (...a) => H.backend.client.auth.onAuthStateChange(...a),
    },
  }),
}));

const NOW = '2026-12-06T15:00:00.000Z';
const YEAR = 2026;
const fx = buildTimeOffFixture({ seed: 424242, now: NOW, staffPerStore: 8, requestsPerPerson: [1, 4] });
const sumOf = (xs, f) => xs.reduce((s, x) => s + f(x), 0);
const isDistrictBal = b => b.loc === '' || b.loc == null;
const grantedOf = b => b.grantedDays + b.carriedInDays + b.adjustedDays;
const yearRows = fx.balances.filter(b => b.year === YEAR && b.bucket !== 'unpaid');

describe('scale of the generated world', () => {
  it('is a realistic multi-store volume, not a toy', () => {
    // STORE_NAMES carries 28 locs today ("~27 stores" in CLAUDE.md -- Lindsay 18213 and its
    // relocated successor 44689 are both listed), so assert against the real list, not a number.
    expect(fx.profiles.length).toBeGreaterThan(200);
    expect(fx.requests.length).toBeGreaterThan(400);
    const perStore = new Map();
    for (const r of fx.requests) if (r.loc) perStore.set(r.loc, (perStore.get(r.loc) || 0) + 1);
    expect(perStore.size).toBe(Object.keys(STORE_NAMES).length);
  });
});

describe('utilization report at volume -- weighted correctly, nothing double counted', () => {
  const policies = { carryoverRule: 'capped_carryover', carryoverCapDays: 5 };
  const org = timeOffUtilizationReport({ balances: fx.balances, policies, year: YEAR });

  it('org totals equal an independent sum over the raw balance rows', () => {
    expect(org.totalGrantedDays).toBeCloseTo(sumOf(yearRows, grantedOf), 9);
    expect(org.totalUsedDays).toBeCloseTo(sumOf(yearRows, b => b.usedDays), 9);
    expect(org.peopleCount).toBe(new Set(yearRows.map(b => b.personId)).size);
  });

  it('utilization % is a ratio of day sums -- provably NOT the mean of per-store or per-person %', () => {
    const ratio = org.totalUsedDays / org.totalGrantedDays;
    expect(org.utilizationPct).toBeCloseTo(ratio, 12);
    const storeMean = sumOf(org.byStore, g => g.utilizationPct) / org.byStore.length;
    const byPerson = new Map();
    for (const b of yearRows) { const c = byPerson.get(b.personId) || [0, 0]; c[0] += b.usedDays; c[1] += grantedOf(b); byPerson.set(b.personId, c); }
    const personMean = sumOf([...byPerson.values()], ([u, g]) => u / g) / byPerson.size;
    // The world is uneven enough that a mean-of-means would be visibly wrong -- so this test can
    // actually tell the two formulas apart, rather than passing by coincidence.
    expect(Math.abs(storeMean - ratio)).toBeGreaterThan(1e-4);
    expect(Math.abs(personMean - ratio)).toBeGreaterThan(1e-4);
    for (const g of org.byStore) expect(g.utilizationPct).toBeCloseTo(g.used / g.granted, 12);
  });

  it('the by-store breakdown partitions the org exactly: Σ rows == totals, every person counted once', () => {
    expect(sumOf(org.byStore, g => g.granted)).toBeCloseTo(org.totalGrantedDays, 9);
    expect(sumOf(org.byStore, g => g.used)).toBeCloseTo(org.totalUsedDays, 9);
    expect(sumOf(org.byStore, g => g.peopleCount)).toBe(org.peopleCount);
    const district = org.byStore.filter(g => g.loc == null);
    expect(district).toHaveLength(1);
    expect(district[0].peopleCount).toBe(new Set(yearRows.filter(isDistrictBal).map(b => b.personId)).size);
    expect(org.byStore.filter(g => g.loc != null)).toHaveLength(Object.keys(STORE_NAMES).length);
  });

  it('State scopes (OK + FL) + the district row reconstruct the org total -- district people never leak into a state', () => {
    const states = fx.org.states.map(st => timeOffUtilizationReport({ balances: fx.balances, policies, year: YEAR, scopeLocs: st.locs }));
    const districtGranted = sumOf(yearRows.filter(isDistrictBal), grantedOf);
    expect(sumOf(states, r => r.totalGrantedDays) + districtGranted).toBeCloseTo(org.totalGrantedDays, 9);
    for (const r of states) expect(r.byStore.some(g => g.loc == null)).toBe(false);
  });

  it('every store-scoped report sums back to the org total (days), patch by patch too', () => {
    const storeReps = fx.org.stores.map(s => timeOffUtilizationReport({ balances: fx.balances, policies, year: YEAR, scopeLocs: [s.loc] }));
    const patchReps = fx.org.patches.map(p => timeOffUtilizationReport({ balances: fx.balances, policies, year: YEAR, scopeLocs: p.locs }));
    const nonDistrict = org.totalGrantedDays - sumOf(yearRows.filter(isDistrictBal), grantedOf);
    expect(sumOf(storeReps, r => r.totalGrantedDays)).toBeCloseTo(nonDistrict, 9);
    expect(sumOf(patchReps, r => r.totalGrantedDays)).toBeCloseTo(nonDistrict, 9);
    expect(sumOf(storeReps, r => r.totalUsedDays)).toBeCloseTo(sumOf(patchReps, r => r.totalUsedDays), 9);
  });

  it('FINDING: a person whose vacation and PTO rows sit at different stores is attributed to ONE store in "Utilization by store", but split across both in store-scoped reports', () => {
    // timeOffUtilizationReport() groups byStore by PERSON (first balance row's loc wins), while the
    // scope filter works per balance ROW. So for the transferred person, store B's bar on the org
    // view omits their PTO, yet picking store B in the scope selector includes it -- the two views
    // of "store B" disagree, and Σ peopleCount over store scopes over-counts them by one.
    const p = fx.scenarios.transferred;
    const [vac, pto] = ['vacation', 'pto'].map(k => fx.balances.find(b => b.personId === p.id && b.bucket === k && b.year === YEAR));
    expect(vac.loc).not.toBe(pto.loc);
    const orgRowB = org.byStore.find(g => g.loc === pto.loc);
    const scopedB = timeOffUtilizationReport({ balances: fx.balances, policies, year: YEAR, scopeLocs: [pto.loc] });
    expect(scopedB.totalGrantedDays - orgRowB.granted).toBeCloseTo(grantedOf(pto), 9);
    const storeReps = fx.org.stores.map(s => timeOffUtilizationReport({ balances: fx.balances, policies, year: YEAR, scopeLocs: [s.loc] }));
    const nonDistrictPeople = org.peopleCount - org.byStore.find(g => g.loc == null).peopleCount;
    expect(sumOf(storeReps, r => r.peopleCount)).toBe(nonDistrictPeople + 1);
  });

  it('at-risk is bounded by what each person actually has left, and ordered worst-first', () => {
    for (const p of org.atRisk) {
      const left = sumOf(yearRows.filter(b => b.personId === p.personId), availableDays);
      expect(p.atRiskDays).toBeCloseTo(Math.max(0, left - 5), 9);
    }
    for (let i = 1; i < org.atRisk.length; i++) expect(org.atRisk[i - 1].atRiskDays).toBeGreaterThanOrEqual(org.atRisk[i].atRiskDays);
    const csv = timeOffReportCsvRows(org);
    expect(csv.rows.find(r => r[0] === 'TOTAL')[1]).toBe(org.peopleCount);
  });

  it('stays fast: 50 full reports over the whole world in well under a second each', () => {
    const t0 = performance.now();
    for (let i = 0; i < 50; i++) timeOffUtilizationReport({ balances: fx.balances, policies, year: YEAR });
    expect((performance.now() - t0) / 50).toBeLessThan(50);
  });
});

describe('routing resolution at volume', () => {
  const eligible = fx.profiles.filter(p => p.role !== 'admin' && p.role !== 'owner');
  const chainOf = p => resolveApprovalChain({
    personId: p.id, loc: p.accessible_locs?.length === 1 ? p.accessible_locs[0] : null, routingRows: fx.routingRows,
    personKey: p.person, staffAssignments: fx.staffAssignments, asOfDate: NOW.slice(0, 10),
  });

  it('nobody resolves to an empty chain, and every chain is in step order', () => {
    for (const p of eligible) {
      const chain = chainOf(p);
      expect(chain.length, p.role).toBeGreaterThan(0);
      expect(chain.map(s => s.stepOrder)).toEqual([...chain.map(s => s.stepOrder)].sort((a, b) => a - b));
    }
  });

  it('FIXED 2026-12-19: nobody, the VP included, is routed to approve their own request', () => {
    // Nobody oversees the VP in staff_assignments, so resolveApprovalChain() falls back to the
    // org-wide default; any realistic org default names the most senior approver first, i.e. the
    // VP themself. Their step 1 then waits on an approver who can never act on it (ApprovalsTab
    // hides your own requests) until the 48h window escalates it -- though another unrestricted
    // overseer can still approve at the request level, which ignores the chain. Same root cause as the store-
    // override self-routing finding in time-off-e2e-harness.test.js: the engine never skips the
    // requester. Fix shape (skip the requester's own step, fall through if that empties the
    // chain) is a product call -- flagged, not changed.
    const selfRouted = eligible.filter(p => chainOf(p).some(s => s.approverPersonId === p.id)).map(p => p.role);
    expect(selfRouted).toEqual([]);
  });

  it('every Oklahoma store person routes to THEIR OWN patch\'s AS first; every Florida one to the org default', () => {
    for (const s of fx.org.stores) for (const p of fx.roles.storeStaff[s.loc]) {
      if (p.id === fx.scenarios.personOverrideGm.id) continue;
      const first = chainOf(p)[0].approverPersonId;
      expect(first).toBe(s.state === 'OK' ? fx.roles.asByPatch[s.patch].id : fx.roles.vp.id);
    }
  });

  it('planEscalations over every pending request is idempotent and only fires on elapsed windows', () => {
    const steps = [];
    let n = 0;
    const pending = fx.requests.filter(r => r.status === 'pending');
    const byId = Object.fromEntries(fx.profiles.map(p => [p.id, p]));
    for (const r of pending) {
      for (const s of chainOf(byId[r.personId])) steps.push({ id: `s${++n}`, requestId: r.id, stepOrder: s.stepOrder, escalateAfterHours: s.escalateAfterHours, decision: 'pending', decidedAt: null, escalatedAt: null });
    }
    expect(pending.length).toBeGreaterThan(100);
    const t0 = performance.now();
    const plan = planEscalations({ requests: pending, steps, now: new Date(NOW) });
    expect(performance.now() - t0).toBeLessThan(500);
    expect(plan.length).toBeGreaterThan(0);
    for (const a of plan) {
      const req = pending.find(r => r.id === a.requestId);
      const hours = steps.find(s => s.id === a.stepId).escalateAfterHours;
      expect(new Date(NOW) - new Date(req.createdAt)).toBeGreaterThanOrEqual(hours * 3600000);
    }
    // Apply the plan the way the job does, then re-plan at the same instant: no second escalation.
    for (const a of plan.filter(x => x.kind === 'escalate')) {
      steps.find(s => s.id === a.stepId).decision = 'escalated';
      steps.find(s => s.id === a.stepId).escalatedAt = NOW;
      pending.find(r => r.id === a.requestId).currentStep = a.toStep;
    }
    expect(planEscalations({ requests: pending, steps, now: new Date(NOW) }).filter(a => a.kind === 'escalate')).toEqual([]);
  });
});

describe('team calendar + sync exceptions at volume', () => {
  it('December\'s per-day "who is off" equals a brute-force count over every request', () => {
    const cal = teamCalendarMonth({ year: YEAR, month: 12, requests: fx.requests, blackouts: fx.blackouts });
    expect(cal.cells).toHaveLength(31);
    for (const c of cal.cells) {
      const brute = fx.requests.filter(r => ['approved', 'pending'].includes(r.status) && r.startDate <= c.dk && r.endDate >= c.dk).length;
      expect(c.people.length, c.dk).toBe(brute);
    }
  });

  it('sync-exception detection over the full roster is deterministic and catches the planted cases', () => {
    const roster = buildEligibleRoster({ profiles: fx.profiles, staffAssignments: fx.staffAssignments, lifelenzRoster: fx.lifelenzRoster, lifelenzContact: fx.lifelenzContact, asOfDate: '2026-12-06' });
    const a = detectSyncExceptions({ roster, statusChanges: fx.statusChanges, accountStatus: fx.accountStatus, dismissals: fx.dismissals });
    const b = detectSyncExceptions({ roster, statusChanges: fx.statusChanges, accountStatus: fx.accountStatus, dismissals: fx.dismissals });
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
    expect(a.flaggedInactive.map(r => r.personId)).toEqual([fx.scenarios.inactiveWithAccount.id]);
    expect(a.newOrEligible.map(r => r.personKey)).toEqual([fx.scenarios.newManagerKey]);
  });
});

// The whole world replayed through the REAL I/O layer: every request submitted with
// submitTimeOffRequest / awardTimeOff, then decided with decideTimeOffRequest, against the in-memory
// backend's model of the balance trigger -- and the balances that come back out of
// loadTimeOffBalances must equal the fixture's independently-derived bookings, row for row.
describe('full replay through src/lib/supabase.js at volume', () => {
  let lib;
  beforeAll(async () => {
    vi.stubEnv('VITE_SUPABASE_URL', 'https://fake.supabase.test');
    vi.stubEnv('VITE_SUPABASE_ANON_KEY', 'fake-anon-key');
    const tables = toDbTables(fx);
    tables.time_off_requests = [];
    tables.time_off_balances = tables.time_off_balances.map(b => ({ ...b, used_days: 0 }));
    H.backend = createFakeTimeOffBackend(tables, { now: () => NOW });
    lib = await import('../lib/supabase.js');
  });
  afterAll(() => vi.unstubAllEnvs());

  it('replays every request; booked balances match the fixture exactly; denials/cancels book nothing', async () => {
    let refused = 0;
    for (const r of fx.requests) {
      H.backend.setUid(r.awardedBy || r.personId);
      if (r.awardedBy) {
        const res = await lib.awardTimeOff({ personId: r.personId, loc: r.loc, bucket: r.bucket, startDate: r.startDate, endDate: r.endDate, daysRequested: r.daysRequested, paid: r.paid });
        expect(res.error).toBeNull();
        continue;
      }
      const { error, id } = await lib.submitTimeOffRequest({ personId: r.personId, loc: r.loc, bucket: r.bucket, startDate: r.startDate, endDate: r.endDate, daysRequested: r.daysRequested });
      expect(error).toBeNull();
      if (r.status === 'approved' || r.status === 'denied') {
        // The VP decides everyone's request EXCEPT their own -- a few of the fixture's 400+
        // requests belong to the VP themselves (finding #4, self-routing: the VP falls through to
        // the org default chain whose own step 1 is the VP). Use admin (an is_time_off_admin()
        // account, exempt from the new self-approval guard) for those so this volume replay
        // doesn't trip the exact hole 2026-12-06's fix was built to close.
        H.backend.setUid(r.personId === fx.roles.vp.id ? fx.roles.admin.id : fx.roles.vp.id);
        const res = await lib.decideTimeOffRequest({ id, status: r.status, comment: r.status === 'denied' ? 'Test deny reason' : undefined });
        if (res.error) refused++;
      } else if (r.status === 'cancelled') {
        await lib.cancelTimeOffRequest(id);
      }
    }
    expect(refused).toBe(0); // the fixture never generates an approval the floor would refuse
    const loaded = await lib.loadTimeOffBalances({ year: YEAR });
    expect(loaded).toHaveLength(fx.balances.filter(b => b.year === YEAR).length);
    for (const b of fx.balances.filter(x => x.year === YEAR)) {
      const got = loaded.find(x => x.personId === b.personId && x.bucket === b.bucket);
      expect(got.usedDays, `${b.personId}/${b.bucket}`).toBe(b.usedDays);
    }
    const reqs = await lib.loadTimeOffRequests();
    expect(reqs).toHaveLength(fx.requests.length);
    const audit = H.backend.table('time_off_audit_log');
    expect(audit.filter(a => a.action === 'request.submit')).toHaveLength(fx.requests.filter(r => !r.awardedBy).length);
    expect(audit.filter(a => a.action === 'request.award')).toHaveLength(fx.requests.filter(r => r.awardedBy).length);
    // Same report from the round-tripped balances as from the fixture's own.
    const policies = await lib.loadTimeOffPolicies();
    expect(JSON.stringify(timeOffUtilizationReport({ balances: loaded, policies, year: YEAR })))
      .toBe(JSON.stringify(timeOffUtilizationReport({ balances: fx.balances, policies, year: YEAR })));
  }, 60000); // ~2k real lib calls; generous so a loaded CI box can't flake it (measures well under this standalone)
});
