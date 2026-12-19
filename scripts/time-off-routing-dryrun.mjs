#!/usr/bin/env node
// Time Off approval-routing dry run (S10, readiness audit 2026-12-19). READ-ONLY: GETs only.
// Runs the real resolveApprovalChain()/computeCoverageGaps() from src/engine/time-off.js against
// the live routing + staff_assignments tables for every active store and every above-store
// requester, then reports empty chains and approvers that cannot actually decide. Output is
// store numbers, counts and reason codes ONLY -- no names, no emails, no profile ids.
//   node scripts/time-off-routing-dryrun.mjs [--json]
import { getAll } from './lib/time-off-readonly.mjs';
import { resolveApprovalChain, computeCoverageGaps, approverAccessGap } from '../src/engine/time-off.js';
import { whoOversees } from '../src/engine/assignment-graph.js';
import { activeStoreLocs, unpadLoc } from '../src/constants.js';

const asOf = new Date();
const [routingRaw, saRaw, profiles, tempRaw, invites] = await Promise.all([
  getAll('time_off_approval_routing', 'select=*'),
  getAll('staff_assignments', 'select=person,role,target_type,target,start_date,end_date,is_primary'),
  getAll('profiles', 'select=id,role,person,accessible_locs'),
  getAll('time_off_temp_coverage', 'select=*'),
  getAll('pending_invites', 'select=role,accessible_locs&consumed_at=is.null'),
]);
// Same shapes the app's loaders (loadTimeOffApprovalRouting / loadStaffAssignments) hand the engine.
const routingRows = routingRaw.map(r => ({ id: r.id, loc: r.loc, personId: r.person_id, patch: r.patch, patchLocs: r.patch_locs || null, stepOrder: r.step_order, approverPersonId: r.approver_person_id, escalateAfterHours: r.escalate_after_hours }));
const staffAssignments = saRaw.map(r => ({ person: r.person, role: r.role, target_type: r.target_type, target: r.target, start: r.start_date, end: r.end_date, isPrimary: !!r.is_primary }));
const tempCoverageRows = tempRaw.map(r => ({ scopeType: r.scope_type, loc: r.loc, patch: r.patch, personId: r.person_id, coveringPersonId: r.covering_person_id, startDate: r.start_date, endDate: r.end_date }));
const profById = new Map(profiles.map(p => [p.id, p]));
const profByPerson = new Map(profiles.filter(p => p.person).map(p => [String(p.person).trim().toLowerCase(), p]));
const locs = [...activeStoreLocs()].map(unpadLoc).sort((a, b) => Number(a) - Number(b));

const coverage = computeCoverageGaps(locs, { routingRows, tempCoverageRows, patchByLoc: {}, asOfDate: asOf });
const covOf = Object.fromEntries(coverage.rows.map(r => [r.loc, r.status]));

function judge(chain, { loc, requesterId }) {
  const flags = [];
  if (!chain.length) return ['EMPTY_CHAIN'];
  chain.forEach((s, i) => {
    const tag = n => `${n}@step${s.stepOrder ?? i + 1}`;
    if (!s.approverPersonId && s.approverPersonKey) {
      const p = profByPerson.get(String(s.approverPersonKey).trim().toLowerCase());
      if (!p) flags.push(tag('GRAPH_OVERSEER_NO_LOGIN'));
      else if (requesterId && p.id === requesterId) flags.push(tag('SELF_APPROVER'));
      return;
    }
    if (!s.approverPersonId) { flags.push(tag('STEP_WITHOUT_APPROVER')); return; }
    const p = profById.get(s.approverPersonId);
    if (!p) { flags.push(tag('APPROVER_PROFILE_MISSING')); return; }
    if (requesterId && p.id === requesterId) flags.push(tag('SELF_APPROVER'));
    if (loc && approverAccessGap({ approverPersonId: p.id, storesInScope: [loc], accessibleLocsById: { [p.id]: p.accessible_locs } })) flags.push(tag('APPROVER_NO_ACCESS_TO_STORE'));
  });
  return flags;
}

// Who can actually DECIDE a request at each store on day one, per the live RLS (time_off_requests
// UPDATE/SELECT: my_locs() IS NULL, or the store is in my_locs(), or is_active_time_off_approver()).
// my_locs() is NULL only for admin/owner; any other role sees exactly its accessible_locs (no list = no
// stores). is_active_time_off_approver() matches STORE, PATCH or PERSON routing rows (step 1-2) and
// active temp coverage -- never the org-wide default row. Roles only, no people.
const real = l => (l || []).filter(x => x && x !== '__none__').map(unpadLoc);
const seesAll = r => r.role === 'admin' || r.role === 'owner';
const routedFor = loc => new Set(routingRows.filter(r => r.stepOrder <= 2 && !r.personId && ((r.loc && unpadLoc(r.loc) === loc) || (r.patch && (r.patchLocs || []).map(unpadLoc).includes(loc)))).map(r => r.approverPersonId));
function decidersAt(loc, withInvites) {
  const by = {};
  const add = role => { by[role] = (by[role] || 0) + 1; };
  for (const p of profiles) if (seesAll(p) || real(p.accessible_locs).includes(loc)) add(p.role);
  for (const id of routedFor(loc)) { const p = profById.get(id); if (p && !(seesAll(p) || real(p.accessible_locs).includes(loc))) add(p.role + '(routing-only)'); }
  if (withInvites) for (const i of invites) if (seesAll(i) || real(i.accessible_locs).includes(loc)) add(i.role + '(invited)');
  return by;
}

// A) Store-level requester (GM / SM-AM-DM / manager / office staff): chain depends only on loc.
const storeRows = locs.map(loc => {
  const chain = resolveApprovalChain({ personId: 'probe-requester', loc, routingRows, personKey: null, staffAssignments, patchByLoc: {}, tempCoverageRows, asOfDate: asOf });
  let overseers = [];
  try { overseers = whoOversees(loc, asOf, staffAssignments); } catch { overseers = []; }
  const intended = overseers.find(o => ['area_supervisor', 'om', 'do', 'vp'].includes(o.role));
  const intendedHasLogin = intended ? profByPerson.has(String(intended.person).trim().toLowerCase()) : false;
  const source = !chain.length ? 'none' : routingRows.some(r => !r.personId && r.loc && unpadLoc(r.loc) === loc) ? 'store_override' : 'org_default';
  const flags = judge(chain, { loc });
  const decidersNow = decidersAt(loc, false), decidersAfterInvites = decidersAt(loc, true);
  return { loc, deciderRolesNow: decidersNow, deciderRolesAfterInvites: decidersAfterInvites, nonAdminDecidersNow: Object.keys(decidersNow).filter(r => r !== 'admin' && r !== 'owner').reduce((n, r) => n + decidersNow[r], 0), coverage: covOf[loc], source, steps: chain.length, graphOverseerRoles: overseers.map(o => o.role).join('>') || 'none', graphOverseerHasLogin: intended ? intendedHasLogin : null, flags };
});

// B) Above-store requesters (loc null): resolve through the reports-to graph via personKey.
const people = new Map();
for (const r of staffAssignments) {
  const k = String(r.person || '').trim().toLowerCase(); if (!k) continue;
  if (!people.has(k)) people.set(k, { key: r.person, role: r.role });
}
const aboveRows = [...people.values()].map(p => {
  const prof = profByPerson.get(String(p.key).trim().toLowerCase());
  const chain = resolveApprovalChain({ personId: prof?.id || 'probe-requester', loc: null, routingRows, personKey: p.key, staffAssignments, patchByLoc: {}, tempCoverageRows, asOfDate: asOf });
  const viaGraph = chain[0]?.approverPersonKey ? 'reports_to_graph' : chain.length ? 'org_default' : 'none';
  return { role: p.role, hasLogin: !!prof, source: viaGraph, flags: judge(chain, { loc: null, requesterId: prof?.id }) };
});

const tally = (rows, f) => rows.reduce((m, r) => { const k = f(r); m[k] = (m[k] || 0) + 1; return m; }, {});
const flagTally = rows => rows.flatMap(r => r.flags).reduce((m, f) => { const k = f.replace(/@step\d+/, ''); m[k] = (m[k] || 0) + 1; return m; }, {});
const report = {
  asOf: asOf.toISOString().slice(0, 10),
  inputs: { routingRows: routingRows.length, orgDefaultRows: routingRows.filter(r => !r.personId && !r.loc && !r.patch).length, storeRows: routingRows.filter(r => r.loc).length, patchRows: routingRows.filter(r => r.patch).length, personRows: routingRows.filter(r => r.personId).length, staffAssignments: staffAssignments.length, tempCoverage: tempCoverageRows.length, profiles: profiles.length, activeStores: locs.length },
  storeLevelRequester: { bySource: tally(storeRows, r => r.source), byCoverage: tally(storeRows, r => r.coverage), flagTally: flagTally(storeRows),
    storesWithGraphOverseer: storeRows.filter(r => r.graphOverseerRoles !== 'none').map(r => r.loc),
    storesWithNoGraphOverseer: storeRows.filter(r => r.graphOverseerRoles === 'none').map(r => r.loc),
    storesWithOnlyAdminOwnerDecidersNow: storeRows.filter(r => !r.nonAdminDecidersNow).map(r => r.loc),
    storesWithOnlyAdminOwnerDecidersAfterInvites: storeRows.filter(r => Object.keys(r.deciderRolesAfterInvites).every(k => k === 'admin' || k === 'owner')).map(r => r.loc),
    storesGraphOverseerHasLogin: storeRows.filter(r => r.graphOverseerHasLogin).map(r => r.loc) },
  aboveStoreRequester: { count: aboveRows.length, byRoleAndSource: tally(aboveRows, r => `${r.role}/${r.source}/login=${r.hasLogin}`), flagTally: flagTally(aboveRows) },
  perStore: storeRows,
};
if (process.argv.includes('--json')) console.log(JSON.stringify(report, null, 1));
else {
  console.log(`# S10 routing dry run (${report.asOf}) -- inputs`, report.inputs);
  console.log('\nstore  coverage  source        steps  graph-overseer-rungs  overseer-has-login  flags');
  for (const r of storeRows) console.log(`${r.loc.padEnd(6)} ${String(r.coverage).padEnd(9)} ${r.source.padEnd(13)} ${String(r.steps).padEnd(6)} ${r.graphOverseerRoles.padEnd(21)} ${String(r.graphOverseerHasLogin).padEnd(19)} ${r.flags.join(',') || '-'}`);
  console.log('\nstore  deciders-now(by role)  |  after all staged invites are sent');
  for (const r of storeRows) console.log(`${r.loc.padEnd(6)} ${JSON.stringify(r.deciderRolesNow).padEnd(60)} | ${JSON.stringify(r.deciderRolesAfterInvites)}`);
  console.log('\nstore-level requester:', report.storeLevelRequester.bySource, report.storeLevelRequester.byCoverage, report.storeLevelRequester.flagTally);
  console.log('above-store requesters:', report.aboveStoreRequester);
}
