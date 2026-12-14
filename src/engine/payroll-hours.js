// @ts-nocheck
// ============================================================================
// Payroll Entry List -- 4-pay-period trailing average hours/day (owner ask, 2026-12-14)
// Pure math + pure wiring only -- no Supabase I/O (same engine/lib split as every other file in
// src/engine/). See memory/plan-payroll-hours-trailing-average-2026-12-14.md for the full ask and
// the three owner-locked decisions this implements, and the identity-bridge measurement
// (qsr_employee_pay_period_history is geid-keyed; Time Off profiles are not) that this feature
// depends on -- scripts/qsrsoft-employee-roster-pull.mjs's geid-link backfill
// (scripts/lib/geid-match.mjs) is what makes a personId -> geid lookup possible at all.
//
// Owner's verbatim ask: "...do a four pay period look back to determine their average hours
// worked per week and calculate that down to average hours per day based off of the weekly
// average based off of a five day work week. That will match how they get awarded the equivalent
// of days off and pay per policy."
//
// Scope (decision #3, owner-locked 2026-12-14): this real, measured figure is wired into the
// Payroll Entry List ONLY (src/views/time-off.js's AdminPayrollEntryTab). Balances/Detail Report
// keep the flat admin-set hoursPerDay conversion unchanged.
// ============================================================================

import { classifyPayBasis } from './time-off-grants.js';

// ── The math (spec, 2026-12-14) ───────────────────────────────────────────────────────────────
// `rows`: qsr_employee_pay_period_history rows for ONE geid (src/lib/supabase.js's
// loadQsrPayPeriodHistoryForGeids), shape { geid, payType, periodStart, periodEnd, totalHours,
// isFinal }. Regular and Overtime are separate rows for the SAME period
// (schema-qsr-employee-pay-history.sql) -- summed together per period, since "average hours
// worked" is meant to include OT, not just straight time (the ask never carves OT out, and
// excluding it would understate what the policy is meant to replicate).
//
// "Closed" = isFinal !== false -- true OR null/undefined both count as closed; only an EXPLICIT
// false (a period QSRSoft itself still has open) is excluded. Decision #2 (owner-locked,
// 2026-12-14): a new hire with fewer than 4 closed periods on file averages whatever exists
// (1, 2, or 3) rather than returning nothing -- never block on a fixed period count.
//
// Week-span per period is the REAL span -- (period_end - period_start + 1) / 7 -- never an
// assumed-biweekly constant (the spec's own explicit instruction). period_end is nullable (an
// in-progress period per that table's own schema header); a period with no end has no real
// week-span to divide by, so it's dropped from the average entirely rather than guessed at. In
// practice this should rarely matter once the isFinal!==false filter has already run, but the
// two signals are independent (QSRSoft could in principle mark a period final before stamping an
// end date) and this function never assumes one implies the other.
export function trailingAvgHoursForPeriods(rows = [], { periods = 4 } = {}) {
  const byPeriod = new Map(); // periodStart -> { periodStart, periodEnd, totalHours }
  for (const r of (rows || [])) {
    if (!r || r.isFinal === false) continue;
    if (!r.periodStart) continue;
    const hours = Number(r.totalHours) || 0;
    const cur = byPeriod.get(r.periodStart) || { periodStart: r.periodStart, periodEnd: r.periodEnd || null, totalHours: 0 };
    cur.totalHours += hours;
    if (!cur.periodEnd && r.periodEnd) cur.periodEnd = r.periodEnd;
    byPeriod.set(r.periodStart, cur);
  }
  const usable = [...byPeriod.values()]
    .filter(p => !!p.periodEnd) // no real end -> no real week-span -> can't use it
    .sort((a, b) => b.periodStart.localeCompare(a.periodStart))
    .slice(0, periods);
  if (!usable.length) return null;

  let totalHours = 0, totalWeeks = 0;
  for (const p of usable) {
    totalHours += p.totalHours;
    const start = new Date(`${p.periodStart}T00:00:00Z`);
    const end = new Date(`${p.periodEnd}T00:00:00Z`);
    const days = Math.round((end - start) / 86400000) + 1;
    if (days > 0) totalWeeks += days / 7;
  }
  if (!totalWeeks) return null;
  const avgHoursPerWeek = totalHours / totalWeeks;
  return {
    avgHoursPerWeek,
    avgHoursPerDay: avgHoursPerWeek / 5, // explicit five-day-week basis, per the ask
    periodsUsed: usable.length,
    totalHours, totalWeeks,
  };
}

// Groups a geid-mixed read (loadQsrPayPeriodHistoryForGeids returns rows for every geid the
// caller asked for in one request) by geid and runs trailingAvgHoursForPeriods() for each --
// the one entry point a real caller actually uses, since it never has to pre-split the read
// itself. Returns Map(geid -> trailingAvgHoursForPeriods() result); a geid with no usable closed
// periods is simply absent from the map (never a zero -- "no data" and "a real 0 hrs/day" must
// never look the same to a caller).
export function avgHoursPerDayByGeid(rows = [], { periods = 4 } = {}) {
  const byGeid = new Map();
  for (const r of (rows || [])) {
    if (!r?.geid) continue;
    if (!byGeid.has(r.geid)) byGeid.set(r.geid, []);
    byGeid.get(r.geid).push(r);
  }
  const out = new Map();
  for (const [geid, geidRows] of byGeid) {
    const res = trailingAvgHoursForPeriods(geidRows, { periods });
    if (res) out.set(geid, res);
  }
  return out;
}

// ── Wiring into the Payroll Entry List's existing fmtDaysCount/toDisplayAmount formatters ───────
// Reuses those two formatters UNCHANGED (per the dispatch's own instruction) by cloning the
// relevant bucket's policies.unitsByBucket[bucket] object with hoursPerDay overridden to the real
// computed average, for HOURLY people only (decision #1) with a usable average (decision #2 --
// 1-3 periods is still usable; a brand-new hire with ZERO closed periods, or no geid resolved at
// all, has no override to offer and falls through to the flat org-wide number unchanged -- never
// a blank or a fabricated figure).
//
// `avgHoursPerDayByPersonId`: Map(personId -> avgHoursPerDay), already resolved by the caller from
// (geid link -> avgHoursPerDayByGeid) -- this function never resolves a geid itself, so it stays
// testable with plain personId-keyed fixtures and has no knowledge of the identity-bridge table.
//
// Returns { policies, basis, source, avgHoursPerDay } -- `policies` is what the caller passes into
// fmtDaysCount/toDisplayAmount (identical to the input `policies` whenever no override applies,
// per this repo's own "never override case" reuse shape); `source` is 'trailing_avg' only when a
// real measured average was actually substituted, so a caller can flag that cell visibly rather
// than letting a data-driven number look indistinguishable from the flat default (this app's own
// standing rule: a newly-automated figure must name its basis, never silently apply it).
export function classifyAndAverage({
  personId = null, bucket = null, jobTitleCode = null, payBasisOverrides = null, jobCodeTable = undefined,
  avgHoursPerDayByPersonId = null, policies = null,
} = {}) {
  const basis = classifyPayBasis({ personId, jobTitleCode, payBasisOverrides, ...(jobCodeTable !== undefined ? { jobCodeTable } : {}) });
  if (basis !== 'hourly') return { policies, basis, source: 'flat', avgHoursPerDay: null };
  const avg = personId ? avgHoursPerDayByPersonId?.get(personId) : null;
  if (!(avg > 0)) return { policies, basis, source: 'flat_no_history', avgHoursPerDay: null };
  const effective = {
    ...(policies || {}),
    unitsByBucket: {
      ...(policies?.unitsByBucket || {}),
      [bucket]: { ...(policies?.unitsByBucket?.[bucket] || {}), hoursPerDay: avg },
    },
  };
  return { policies: effective, basis, source: 'trailing_avg', avgHoursPerDay: avg };
}
