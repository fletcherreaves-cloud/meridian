// @ts-nocheck
// ── GM Monthly Recap (owner ask, 2026-12-08) ─────────────────────────────────────────────────────
// Digitizes the real paper "2026 Monthly Recaps" form (photo supplied by the owner) that GMs are
// actually scored and bonus-paid against today -- NOT a replacement for the existing semi-annual
// Performance Reviews system (src/views/performance-reviews.js's `reviews`/`customize` tabs,
// src/engine/review-engine.js), which stays fully intact. Per the owner's own framing ("make this
// primary, with other in a library of options or similar"), this becomes the default/first tab;
// the existing review system is unchanged underneath it.
//
// Owner's own timing context, load-bearing for this file's design:
//   - "PAC will be manually uploaded once it arrives, usually 2-3 weeks after eom completes."
//     PAC is therefore ALWAYS manual and ALWAYS late -- a recap is "in progress, PAC pending" for
//     most of its own first 2-3 weeks, by design, not a bug.
//   - "payed [sic] out to managers generally ~3 weeks after eom" -- so a recap's real lifecycle is
//     the month itself (ongoing tracking), then a 2-3wk settle window waiting on PAC, then payout.
//   - Handwritten on the form: "GOAL TO SEND 3RD WK OF MONTH" -- read as the goal for finalizing
//     and sending the PRIOR month's recap (consistent with the PAC delay above), not a mid-month
//     deadline for the current one.
//
// Each line item below is tagged with where its RESULT # comes from:
//   'auto'    -- read live from a real Meridian data source via src/engine/metric-source.js's
//                metricRate() (the repo's own standard "auto-first, period-rate" accessor --
//                see that file's own header for why this beats a flat mean-of-daily for an
//                in-progress month) or src/constants.js's DEFAULT_TARGETS for the store's own
//                goal. Still shown with an "Auto" badge and always editable -- a store manager
//                can override an auto value if the underlying data is known to be wrong, same
//                "admin override always wins" convention time-off-grants.js and applyAutoGrant
//                already establish elsewhere in this app.
//   'visit'   -- read from ds.gradedVisits (the SAME graded_visits table/pipeline Visit Readiness
//                already uses for CFV/EcoSure) when a qualifying visit exists in or near the
//                recap's month; falls back to manual entry when none is on file yet.
//   'manual'  -- no live Meridian data source exists for this line today. Each one says WHY, so
//                this isn't mistaken for an oversight:
//                  - PAC %: explicitly manual per the owner (see above).
//                  - SUP/GM Clean Walk, Weekly GM Sheet: no QSRSoft Forms wiring confirmed for
//                    these specific checklist names yet.
//                  - Food Safety Walk (Squadle): Squadle is a third-party app with no pull script
//                    in this repo at all.
//                  - 800# Complaints: src/engine/targets-vs-actual.js's own header already
//                    establishes DEFAULT_TARGETS' t1800Contacts is a TARGET with no live actual
//                    counterpart wired anywhere in the app -- re-confirmed here, not re-guessed.
//                  - Digital % Trans: ds.digitalAppRows exists but its pull
//                    (src/engine/stream-freshness.js's STREAMS entry) is PAUSED under the
//                    QSRSoft Operator Security Notice (CLAUDE.md) -- real data, just not current.
//                  - Crew accounts (reds), cash refund (the "2 day" leg), second side % above
//                    goal: no matching metric found in metric-source.js/signal-registry.js under
//                    a name confident enough to wire blind. T-Reds (tRedBPct/tRedAPct) are a
//                    DIFFERENT, already-live loss-prevention concept (register overrides) --
//                    deliberately NOT conflated with "crew accounts" here without the owner
//                    confirming they're the same thing.
//
// Every numeric threshold below (the hit/miss cutoffs, the $65 and 4% figures, the GM Score->Rate
// table's 50/60/70/80 breakpoints) is a literal reading of the photographed form. The form itself
// carries a handwritten, unresolved annotation -- "ADD THIS YEAR 65-60%" circled next to the 60%
// row -- that may mean the 60% breakpoint is being raised to 65% this year; implemented AS WRITTEN
// (60%) rather than guessed, flagged here and in the UI for the owner to confirm.
import { metricRate, metricSeries } from './metric-source.js';
import { DEFAULT_TARGETS } from '../constants.js';
import { QUARTER_MONTHS, H1_MONTHS, H2_MONTHS } from './review-engine.js';

export const RECAP_TOTAL_POINTS = 100;

// Month numbers the form's "Memorial Day/Thanksgiving/Christmas" style fixed-category rows don't
// apply here -- this file has nothing to do with the Time Off holiday bucket; shares nothing.

function pctFmt(v) { return v == null ? '—' : `${(v * 100).toFixed(1)}%`; }
function secFmt(v) { return v == null ? '—' : `${v.toFixed(0)}s`; }
function dollarFmt(v) { return v == null ? '—' : `$${v.toFixed(2)}`; }
function countFmt(v) { return v == null ? '—' : String(Math.round(v)); }

// `better:'lower'` metrics (OEPE/KVS/Labor%/FOB%) score full points when the result is AT OR
// BELOW the target, 0 otherwise -- a plain hit/miss, matching the form's own "HIT 10PTS / MISS 0"
// annotation on the Labor % row (applied to every lower-is-better auto row for consistency, since
// the form gives no separate partial-credit scale for any of them).
function hitMissLower(result, target, maxPoints) {
  if (result == null || target == null) return null;
  return result <= target ? maxPoints : 0;
}
function hitMissHigher(result, target, maxPoints) {
  if (result == null || target == null) return null;
  return result >= target ? maxPoints : 0;
}

export const RECAP_LINE_ITEMS = [
  {
    id: 'pac', label: 'PAC %', maxPoints: 10, resultSource: 'manual', inputKind: 'points', fmt: v => v,
    note: 'Arrives 2-3 weeks after EOM (owner-stated), always entered by hand. "If hit level 1, get 10 / 0 otherwise" per the form -- the exact PAC level-1 threshold isn\'t known here, so this is a direct points entry (0 or 10, admin\'s own judgment) rather than a guessed %-based formula.',
    score: (points, _t, max) => (points == null ? null : Math.max(0, Math.min(max, points))),
  },
  {
    id: 'labor', label: 'Labor %', maxPoints: 10, resultSource: 'auto', inputKind: 'percent', fmt: pctFmt,
    metricKey: 'laborPct', targetField: 'tLabor',
    note: '"Hit 10pts / Miss 0" per the form -- a plain hit/miss against the store\'s own labor % target.',
    score: (result, target, max) => hitMissLower(result, target, max),
  },
  {
    id: 'fob', label: 'Food Over Base %', maxPoints: 5, resultSource: 'auto', inputKind: 'percent', fmt: pctFmt,
    metricKey: 'fobPct', targetField: 'tFOBBonusBase',
    score: (result, target, max) => hitMissLower(result, target, max),
  },
  {
    id: 'clean_walk', label: 'SUP/GM Clean Walk (Thur)', maxPoints: 5, resultSource: 'manual', inputKind: 'passfail', fmt: v => v,
    note: '1x/month, AS/DO-led per the form\'s own margin note -- no QSRSoft Forms wiring confirmed for this specific checklist yet. Pass/Fail, entered by hand.',
    score: (pass, _t, max) => (pass == null ? null : (pass ? max : 0)),
  },
  {
    id: 'food_safety_walk', label: 'Food Safety Walk Thru (Sup)', maxPoints: 5, resultSource: 'manual', inputKind: 'passfail', fmt: v => v,
    note: 'Squadle (third-party app) -- no pull script exists in this repo. Pass/Fail, entered by hand.',
    score: (pass, _t, max) => (pass == null ? null : (pass ? max : 0)),
  },
  {
    id: 'op_excellence', label: 'Operational Excellence (Sup Pass)', maxPoints: 5, resultSource: 'visit', visitType: 'CFV', inputKind: 'passfail', fmt: v => v,
    note: 'Pass/Fail off the most recent CFV graded visit (same graded_visits data Visit Readiness already uses). Falls back to manual entry when no CFV is on file for this window.',
    score: (pass, _t, max) => (pass == null ? null : (pass ? max : 0)),
  },
  {
    id: 'weekly_gm_sheet', label: 'Weekly GM Sheet Completed', maxPoints: 12, resultSource: 'manual', inputKind: 'weeks', fmt: v => v,
    note: '3 pts/week, max 12 (4 weeks) -- no QSRSoft Forms wiring confirmed for this checklist name yet. Enter weeks completed (0-4).',
    score: (weeks, _t, max) => (weeks == null ? null : Math.max(0, Math.min(max, Math.round(weeks) * 3))),
  },
  {
    id: 'voice', label: 'Voice Score (Month)', maxPoints: 10, resultSource: 'auto', inputKind: 'percent', fmt: pctFmt,
    smgField: 'osatTop2',
    note: '"Better than flyover" -- compared against the district-wide average across all stores for the same month, from the same SMG FullScale upload the SMG VOICE panel reads.',
    score: (result, districtAvg, max) => hitMissHigher(result, districtAvg, max),
  },
  {
    id: 'b2b', label: 'B2B', maxPoints: 10, resultSource: 'auto', inputKind: 'percent', fmt: pctFmt,
    smgField: 'osatB2B',
    note: '"Better than flyover" -- same district-average comparison as Voice Score, above.',
    score: (result, districtAvg, max) => hitMissHigher(result, districtAvg, max),
  },
  {
    id: 'contacts_800', label: '800# Complaints', maxPoints: 0, resultSource: 'manual', inputKind: 'count', fmt: countFmt, penalty: true,
    note: '-1 point per complaint -- DEFAULT_TARGETS carries a t1800Contacts TARGET but no live actual counterpart is wired anywhere in the app (src/engine/targets-vs-actual.js\'s own header confirms this directly). Enter the complaint count.',
    score: (count) => (count == null ? null : -Math.max(0, count)),
  },
  {
    id: 'crew_accounts', label: 'Crew Accounts (reds)', maxPoints: 7, resultSource: 'manual', inputKind: 'count', fmt: countFmt,
    note: 'No red = 7pts, 2 reds = 3pts (per the form, with a handwritten correction from "1" to "2") -- otherwise 0. Deliberately NOT mapped to the existing T-Reds (tRedBPct/tRedAPct) loss-prevention metric, which is a different concept -- confirm with the owner whether these are meant to be the same thing.',
    score: (reds, _t, max) => (reds == null ? null : reds === 0 ? max : reds <= 2 ? 3 : 0),
  },
  {
    id: 'ecosure', label: 'EcoSure / MCD PACE Visit', maxPoints: 5, resultSource: 'visit', visitType: 'EcoSure', inputKind: 'passfail', fmt: v => v, bonus: true,
    note: 'Bonus 5pts for a PASS -- off the same real EcoSure result Visit Readiness already tracks (graded_visits, report_type=\'EcoSure\'). Falls back to manual entry when no EcoSure visit is on file for this window.',
    score: (pass, _t, max) => (pass == null ? null : (pass ? max : 0)),
  },
  {
    id: 'digital', label: 'Digital % Trans (vs last month)', maxPoints: 3, resultSource: 'manual', inputKind: 'points', fmt: v => v,
    note: '20% goal, vs last month, per the form. ds.digitalAppRows exists but its pull is PAUSED under the QSRSoft Operator Security Notice (CLAUDE.md) -- real data, just not current -- and the exact "vs last month / 20% goal" formula is ambiguous (a growth target vs an absolute threshold), so this is a direct points entry for now.',
    score: (points, _t, max) => (points == null ? null : Math.max(0, Math.min(max, points))),
  },
  {
    id: 'oepe', label: 'OEPE', maxPoints: 7, resultSource: 'auto', inputKind: 'seconds', fmt: secFmt,
    metricKey: 'oepe', targetField: 'tOepe',
    score: (result, target, max) => hitMissLower(result, target, max),
  },
  {
    id: 'kvs', label: 'KVS', maxPoints: 5, resultSource: 'auto', inputKind: 'seconds', fmt: secFmt,
    metricKey: 'kvst', targetField: 'tKvst',
    score: (result, target, max) => hitMissLower(result, target, max),
  },
  {
    id: 'promo_refund', label: 'Cash Refund / Promo', maxPoints: 2, resultSource: 'auto', inputKind: 'percent', fmt: pctFmt,
    metricKey: 'promoPct', fixedTarget: 0.04,
    note: 'Promo daily average over 4% leg is auto-pulled; the "cash refund 2/day" leg has no confident metric mapping yet and is folded into this same manual-adjustable score for now.',
    score: (result, target, max) => hitMissLower(result, target, max),
  },
  {
    id: 'cash_minus', label: 'Cash Minus (month)', maxPoints: 2, resultSource: 'auto', inputKind: 'dollars', fmt: dollarFmt,
    metricKey: 'cashOSAmt', fixedTarget: -65, sumNotRate: true,
    note: 'Over $65 short for the month per the form -- summed across the month\'s daily cash-over/short dollars, not averaged.',
    score: (result, target, max) => (result == null ? null : (result >= target ? max : 0)), // target is -65; result >= -65 means not more than $65 short
  },
  {
    id: 'second_side', label: 'Second Side % (above goal)', maxPoints: 2, resultSource: 'manual', inputKind: 'percent', fixedTarget: 0.60, fmt: pctFmt,
    note: 'Handwritten goal ">=60%" per the form -- no matching metric found under a confident name, so the result is entered by hand, but the 60% threshold itself is real and applied here.',
    score: (result, target, max) => hitMissHigher(result, target, max),
  },
];

// GM Score % -> Rate % (the owner-payout lookup, read verbatim off the bottom of the form).
// The handwritten margin note "ADD THIS YEAR 65-60%" (circled) is NOT applied here -- it reads as
// an open question (is the 60% breakpoint becoming 65%? a new tier?), not a confirmed change.
export const RECAP_RATE_TABLE = [
  { minScorePct: 0.80, ratePct: 0.05 },
  { minScorePct: 0.70, ratePct: 0.04 },
  { minScorePct: 0.60, ratePct: 0.03 },
  { minScorePct: 0, ratePct: 0 },
];

export function rateForScore(scorePct) {
  if (scorePct == null) return null;
  for (const tier of RECAP_RATE_TABLE) if (scorePct >= tier.minScorePct) return tier.ratePct;
  return 0;
}

// Pulls one 'auto' line item's raw RESULT # for a store/month range, using the SAME metric-source
// helpers (metricRate) and DEFAULT_TARGETS every other panel in this app already reads through --
// never a bespoke query. Returns null (never a guess) when the metric genuinely has no data this
// range, or when the item isn't 'auto' at all.
export function autoResultFor(item, { ds, loc, range }) {
  if (item.resultSource !== 'auto' || !item.metricKey) return null; // smgField items resolve separately, below
  if (item.sumNotRate) {
    const series = metricSeries(ds, loc, range, item.metricKey);
    const vals = Object.values(series);
    return vals.length ? vals.reduce((a, b) => a + b, 0) : null;
  }
  return metricRate(ds, loc, range, item.metricKey);
}

export function autoTargetFor(item, loc) {
  if (item.fixedTarget != null) return item.fixedTarget;
  if (item.targetField) return DEFAULT_TARGETS[loc]?.[item.targetField] ?? null;
  return null;
}

// District-wide monthly average for an SMG field (Voice/B2B's own "better than flyover" basis) --
// response-count-weighted, same convention CLAUDE.md documents SMG district totals already use.
export function districtSmgAverage(smgRows, field, year, month) {
  const rows = (smgRows || []).filter(r => r.year === year && r.month === month && r[field] != null);
  if (!rows.length) return null;
  let wsum = 0, wtot = 0;
  for (const r of rows) {
    const w = Number(r.responses) > 0 ? Number(r.responses) : 1;
    wsum += r[field] * w; wtot += w;
  }
  return wtot > 0 ? wsum / wtot : null;
}

// Most recent qualifying graded visit (CFV or EcoSure) for a store, within a window ending at the
// recap month's own last day -- "most recent on file," not strictly inside the month, since a
// visit doesn't necessarily land in the exact calendar month being recapped (same convention
// Visit Readiness's own lastVisit/lastEcoSureByLoc tracking already uses).
export function mostRecentVisit(gradedVisits, loc, visitType, asOfDate) {
  const rows = (gradedVisits || []).filter(v => v && v.loc === loc && (v.reportType || 'CFV') === visitType
    && v.score != null && (!asOfDate || v.dateISO <= asOfDate));
  if (!rows.length) return null;
  return rows.reduce((best, v) => (!best || v.dateISO > best.dateISO ? v : best), null);
}

// Full per-item result/points computation for one store/month. `manualInputs` is a plain
// {itemId: rawValue} map (from gm_monthly_recaps.manual_inputs) -- an 'auto'/'visit' item's own
// computed value is used UNLESS manualInputs also carries an override for it (admin override
// always wins, same convention as applyAutoGrant elsewhere in this app).
export function computeMonthlyRecap({ ds, loc, year, month, manualInputs = {}, smgRows = [], gradedVisits = [] }) {
  const range = { s: `${year}-${String(month).padStart(2, '0')}-01`, e: new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10) };
  const lines = RECAP_LINE_ITEMS.map(item => {
    const override = manualInputs[item.id];
    // target is independent of whether an override exists -- it's the GOAL being measured
    // against, shown for context even when the result itself was entered by hand.
    const target = item.smgField ? districtSmgAverage(smgRows, item.smgField, year, month) : autoTargetFor(item, loc);
    let result = override != null ? override : null;
    let visitDate = null;

    if (result == null && item.resultSource === 'auto') {
      result = item.smgField
        ? ((smgRows || []).find(r => r.loc === loc && r.year === year && r.month === month)?.[item.smgField] ?? null)
        : autoResultFor(item, { ds, loc, range });
    }
    if (result == null && item.resultSource === 'visit') {
      const v = mostRecentVisit(gradedVisits, loc, item.visitType, range.e);
      result = v ? !!v.pass : null;
      visitDate = v ? v.dateISO : null;
    }

    const points = item.score(result, target, item.maxPoints);
    return { ...item, result, target, visitDate, points, isOverride: override != null };
  });

  const earned = lines.reduce((s, l) => s + (l.points || 0), 0);
  // No upper clamp at 100% -- EcoSure's own 5pts are a real BONUS on top of the 100-point base
  // (the form's own wording), so a near-perfect base score plus the bonus can and should cross
  // 100%, same as any real bonus-point structure. Only floored at 0 (a 1800#-complaints penalty
  // can't drive the score negative).
  const scorePct = Math.max(0, earned / RECAP_TOTAL_POINTS);
  const unresolvedCount = lines.filter(l => l.points == null).length;
  return { lines, earnedPoints: earned, scorePct, ratePct: rateForScore(scorePct), unresolvedCount, year, month, loc };
}

// ── Year rollups: Quarterly / Half-Year / Full-Year, across Store / Patch / OM / DM / Operator ──
// (owner ask, same conversation as the base build, 2026-12-08) -- aggregates the SAME per-store,
// per-month computeMonthlyRecap() results this file already produces into longer windows, and
// across the store-grouping dimensions the rest of this app already maintains live
// (src/constants.js's supervisorGroups()/omGroups()/doGroups()/operatorGroups() -- "DM" in the
// owner's own words maps to doGroups()/the `do` role id, District Ops per CLAUDE.md's RBAC table;
// "patch" maps to supervisorGroups()/area_supervisor).
//
// Correct-math note (CLAUDE.md's standing "never average averages, dollar-weight aggregates"
// rule): a period's score is (sum of each included month's earned points) / (RECAP_TOTAL_POINTS
// * months included), never the average of each month's own percentage -- summing numerators and
// denominators once avoids the distortion of averaging percentages computed over different bases.
// A group's score is the same sum-then-divide over its member stores' own earned/possible totals,
// never an average of each store's percentage -- every store-month counts equally (this is a GM
// evaluation/payout scale, not a sales metric, so there is no dollar-weighting basis here).
export const RECAP_PERIODS = [
  { key: 'q1', label: 'Q1', months: QUARTER_MONTHS.q1 },
  { key: 'q2', label: 'Q2', months: QUARTER_MONTHS.q2 },
  { key: 'q3', label: 'Q3', months: QUARTER_MONTHS.q3 },
  { key: 'q4', label: 'Q4', months: QUARTER_MONTHS.q4 },
  { key: 'h1', label: 'H1', months: H1_MONTHS },
  { key: 'h2', label: 'H2', months: H2_MONTHS },
  { key: 'year', label: 'Full Year', months: [...H1_MONTHS, ...H2_MONTHS] },
];
export function recapPeriodByKey(key) {
  return RECAP_PERIODS.find(p => p.key === key) || RECAP_PERIODS[RECAP_PERIODS.length - 1];
}

// One store's rollup over a period's months. `monthRecapsByMonth` is a {month: computeMonthlyRecap()
// result} map the caller already built (one real compute per month -- this function loads nothing
// itself, same "pure engine, caller owns I/O" split every function above follows). `asOfYear`/
// `asOfMonth`, when given, exclude months that haven't happened yet -- a future month has no data
// by definition, and counting it as an earned-0 month would unfairly drag the period's score down
// rather than simply leaving it (correctly) incomplete.
export function rollupStorePeriod(monthRecapsByMonth, months, { year, asOfYear, asOfMonth } = {}) {
  const list = months || [];
  const eligible = list.filter(m => {
    if (asOfYear == null || year == null) return true;
    if (year < asOfYear) return true;
    if (year > asOfYear) return false;
    return m <= asOfMonth;
  });
  const included = eligible.filter(m => monthRecapsByMonth && monthRecapsByMonth[m] != null);
  let earned = 0, unresolved = 0;
  for (const m of included) { earned += monthRecapsByMonth[m].earnedPoints; unresolved += monthRecapsByMonth[m].unresolvedCount; }
  const possible = RECAP_TOTAL_POINTS * included.length;
  const scorePct = included.length ? Math.max(0, earned / possible) : null;
  return {
    scorePct, ratePct: rateForScore(scorePct), earnedPoints: earned, possiblePoints: possible,
    monthsIncluded: included.length, monthsEligible: eligible.length, monthsTotal: list.length, unresolvedCount: unresolved,
  };
}

// A group (patch/OM/DM/operator) of stores' rollup for the same period -- sums each store's own
// earned/possible totals (never averages each store's percentage; see the header note above).
export function rollupGroupPeriod(storeRollups) {
  const withData = (storeRollups || []).filter(r => r && r.monthsIncluded > 0);
  let earned = 0, possible = 0, unresolved = 0;
  for (const r of withData) { earned += r.earnedPoints; possible += r.possiblePoints; unresolved += r.unresolvedCount; }
  const scorePct = possible > 0 ? Math.max(0, earned / possible) : null;
  return {
    scorePct, ratePct: rateForScore(scorePct), earnedPoints: earned, possiblePoints: possible,
    storesIncluded: withData.length, storesTotal: (storeRollups || []).length, unresolvedCount: unresolved,
  };
}
