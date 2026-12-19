// Pure planner behind scripts/time-off-staged-grants-dryrun.mjs (B4, readiness audit 2026-12-19).
// For each UNCONSUMED pending_invites row, computes the balance the person would get for
// `asOfYear` by running the real engine (computeAutoGrantEntitlement, same call Apply Auto
// Grants and the invite modal's stagedGrant use) and resolves the store the balance row needs
// (time_off_balances.loc is NOT NULL). No I/O here, and the output carries reason codes and
// counts only -- the caller never needs to print an email or a name.
import { computeAutoGrantEntitlement, jobCodeTableFromTiers, roleTableFromTiers, eligibilityAnchorDate } from '../../src/engine/time-off-grants.js';

const norm = s => String(s || '').trim().toLowerCase();
const unpad = l => String(l || '').replace(/^0+/, '') || String(l || '');
const NONE = '__none__';

// Store resolution, most trustworthy first:
//   scope_single  - the invite's own accessible_locs names exactly one real store
//   roster        - the LifeLenz contact/roster row for that email (one distinct store)
//   scope_first   - multi-store scope and nothing better: first listed store (flagged -- an admin
//                   should confirm; above-store people have no single home store by design)
function resolveStore(invite, contactRows) {
  const real = (invite.accessible_locs || []).filter(l => l && l !== NONE).map(unpad);
  if (real.length === 1) return { loc: real[0], source: 'scope_single' };
  const rosterLocs = [...new Set(contactRows.map(c => unpad(c.loc)))];
  if (rosterLocs.length === 1) return { loc: rosterLocs[0], source: 'roster' };
  if (rosterLocs.length > 1) {
    const inScope = rosterLocs.filter(l => real.includes(l));
    if (inScope.length === 1) return { loc: inScope[0], source: 'roster' };
    return { loc: null, source: null, reason: 'AMBIGUOUS_STORE' };
  }
  if (real.length > 1) return { loc: real[0], source: 'scope_first' };
  return { loc: null, source: null, reason: 'NO_STORE' };
}

export function planStagedGrants({ invites = [], contacts = [], roster = [], tiers = [], policies = null, asOfYear = 2027 } = {}) {
  const jobCodeTable = jobCodeTableFromTiers(tiers);
  const roleTable = roleTableFromTiers(tiers);
  const fallback = { vacationDaysPerYear: policies?.vacation_days_per_year, ptoDaysPerYear: policies?.pto_days_per_year };
  const contactsByEmail = new Map();
  for (const c of contacts) if (c.email) { const k = norm(c.email); (contactsByEmail.get(k) || contactsByEmail.set(k, []).get(k)).push(c); }
  const rosterByKey = new Map(roster.map(r => [`${unpad(r.loc)}|${norm(r.person_key)}`, r]));

  const results = invites.map(inv => {
    const cs = contactsByEmail.get(norm(inv.email)) || [];
    // The roster row to read job title / hire date from: every contact row's (loc, person_key),
    // preferring an active one; several distinct people behind one email is its own reason code.
    const rrows = cs.map(c => rosterByKey.get(`${unpad(c.loc)}|${norm(c.person_key)}`)).filter(Boolean);
    const active = rrows.filter(r => norm(r.status) !== 'inactive' && norm(r.status) !== 'terminated');
    const rr = (active.length ? active : rrows)[0] || null;
    const distinctPeople = new Set(cs.map(c => norm(c.person_key))).size;
    const warnings = [];
    if (distinctPeople > 1) warnings.push('MULTIPLE_ROSTER_PEOPLE_FOR_EMAIL');
    if (rr && (norm(rr.status) === 'inactive' || norm(rr.status) === 'terminated')) warnings.push('ROSTER_INACTIVE');

    const store = resolveStore(inv, cs);
    const ent = computeAutoGrantEntitlement({
      jobTitleCode: rr?.job_title_code, hireDate: eligibilityAnchorDate({ hireDate: rr?.hire_date }),
      asOfYear, fallback, jobCodeTable, role: inv.role, roleTable,
    });

    // Every missing facet is its own reason code (an invite can lack a store AND a hire date), so
    // fixing one does not hide the next. Entitlement facets only matter when the person is not
    // matched by role (an above-store role needs no job title or hire date -- owner, 2026-12-11).
    const problems = [];
    if (!store.loc) problems.push(store.reason);
    let outcome;
    if (ent.matchedByRole) outcome = 'resolved_by_role';
    else if (!cs.length) problems.push('NO_ROSTER_CONTACT_FOR_EMAIL');
    else if (!rr) problems.push('NO_ROSTER_ROW');
    else if (!rr.job_title_code) problems.push('NO_JOB_TITLE');
    else if (ent.reason === 'unmapped_job_code') { if (ent.usedFallback) warnings.push('UNMAPPED_JOB_CODE_USED_ORG_DEFAULT'); else problems.push('UNMAPPED_JOB_CODE'); }
    else if (ent.reason === 'no_hire_date') problems.push('NO_HIRE_DATE');
    if (!outcome) outcome = problems.length ? 'unresolved' : ent.reason === 'not_yet_eligible' ? 'resolved_zero' : ent.usedFallback ? 'resolved_org_default' : 'resolved_by_job_code';
    if (outcome === 'resolved_by_role' && problems.length) outcome = 'unresolved';
    if (outcome === 'resolved_zero') warnings.push('NOT_YET_ELIGIBLE_FOR_YEAR_NO_BALANCE');
    if (store.source === 'scope_first') warnings.push('STORE_FROM_MULTI_STORE_SCOPE_FIRST');
    const reason = problems[0] || null;

    const resolved = outcome.startsWith('resolved') && store.loc;
    return {
      outcome, reason, problems, role: inv.role || 'none', warnings, storeSource: store.source, loc: store.loc,
      grant: resolved ? { year: asOfYear, vacationDays: ent.vacationDays, ptoDays: ent.ptoDaysPerYear, holidayDays: ent.holidaysPerYear || 0 } : null,
      tier: ent.label || null,
    };
  });

  const tally = f => results.reduce((m, r) => { for (const k of [].concat(f(r))) if (k != null) m[k] = (m[k] || 0) + 1; return m; }, {});
  return {
    asOfYear, total: results.length, results,
    summary: {
      byOutcome: tally(r => r.outcome),
      unresolvedByReasonCode: tally(r => r.outcome === 'unresolved' ? r.problems : null),
      unresolvedByRole: tally(r => r.outcome === 'unresolved' ? r.role : null),
      unresolvedInvites: results.filter(r => r.outcome === 'unresolved').length,
      warnings: tally(r => r.warnings),
      byStoreSource: tally(r => r.storeSource || 'none'),
      byTier: tally(r => r.tier || 'none'),
      balanceRowsWouldBeCreated: results.reduce((n, r) => n + (r.grant ? (r.grant.vacationDays != null ? 1 : 0) + (r.grant.ptoDays != null ? 1 : 0) + (r.grant.holidayDays > 0 ? 1 : 0) : 0), 0),
      distinctStores: new Set(results.filter(r => r.loc).map(r => r.loc)).size,
    },
  };
}
