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
import { DEFAULT_TARGETS, unpadLoc } from '../constants.js';
import { QUARTER_MONTHS, H1_MONTHS, H2_MONTHS } from './review-engine.js';
import { fmtMoney } from '../utils/fmt.js';

export const RECAP_TOTAL_POINTS = 100;

// Month numbers the form's "Memorial Day/Thanksgiving/Christmas" style fixed-category rows don't
// apply here -- this file has nothing to do with the Time Off holiday bucket; shares nothing.

// 2 decimals on every percent (owner ask, 2026-12-12 -- "the percents out to 2 decimals please").
// secFmt is unchanged (already integer seconds, no decimals -- "no need for decimals on service
// level timing" was already true here; the visible-but-wrong values the owner was reconciling
// against were a SOURCING problem, not a formatting one -- see manualOpsAvgFor's own header below.
function pctFmt(v) { return v == null ? '—' : `${(v * 100).toFixed(2)}%`; }
function secFmt(v) { return v == null ? '—' : `${v.toFixed(0)}s`; }
// cents:'always' -- the recap's Cash +/- keeps its 2-decimal dollar format (pinned by
// dispatch-gm-monthly-recap-manual-override-2026-12-12.test.js); only commas + the minus-sign position change.
function dollarFmt(v) { return fmtMoney(v, { cents: 'always' }); }
function countFmt(v) { return v == null ? '—' : String(Math.round(v)); }

// ── Manual Operations Report / Controls override (owner ask, 2026-12-12) ───────────────────────
// Labor %/OEPE/KVS/Cash +/- are reconciled by the owner against the MANUAL Operations Report /
// Controls Excel upload specifically: "I would look to the manual operations report uploads for
// the data as this is the source being used to actually do this manually currently." This is a
// deliberate, SCOPED exception to this app's usual auto-first standing rule, verified against the
// owner's own reconciliation case (store 10034/Bonifay, November 2026) before being applied:
//   - Cash +/-: SUM(ctrl_rows.cash_os_amt) over the month = -2.99, an EXACT match to the owner's
//     figure.
//   - OEPE: plain day-mean of ops_rows.oepe = 188.03s vs the owner's 189 -- within 1s, consistent
//     with ordinary rounding.
//   - KVS: plain day-mean of ops_rows.kvst = 85.23s vs the owner's 86 -- same, within 1s.
// ✅ RESOLVED 2026-12-12 (same session, re-measured live against ctrl_rows for store 10034/
// November 2026 via service-role REST) -- Labor %'s 0.32pp gap was a dollar-weighting bug, not a
// sourcing/field problem. `ctrl_rows.labor_pct` is itself already PUNCHED labor % -- confirmed by
// reading `parseCtrlData` (the parser that populates this exact table): it reads
// `C.punchLabor`/`C.actLabor` and standardizes on Punched Labor % for every location, Actual as
// fallback only when a sheet has no Punched column, per the owner-verified 2026-08-03 correction
// documented in `memory/project-labor-pct-punched-vs-crew.md`. So the coordinator's "make sure
// you're mapped to punched labor%" clue is already satisfied by the existing field -- nothing to
// re-point there. The actual bug: a plain day-mean of a daily RATIO is "averaging averages"
// (CLAUDE.md's own standing rule), which silently weights a $2k-sales Tuesday the same as a
// $10k-sales Saturday. The first "sales-weighted variant" tried (comment used to read 24.09%,
// further from target) joined ctrl_rows against a DIFFERENT table's sales (DAR `qsr_daily_activity.
// product_sales`), and that table only has 17 of November's 30 days for this store (measured
// directly: `qsr_daily_activity` loc=0010034 Nov 2026 returns rows for 11-01..11-17 only, cnt=17)
// -- an incomplete-weight-base bug stacked on top of the averaging bug. Dollar-weighting instead
// with ctrl_rows' OWN per-row sales proxy (`spph` [sales per productive hour] * `actHrs`), which
// has full 30/30 coverage because it's the same manual-upload row as `labor_pct` itself, gives
// sum(labor_pct_i * spph_i * actHrs_i) / sum(spph_i * actHrs_i) = 22.9401% -- a 0.0099pp gap from
// the owner's hand-checked 22.95%, i.e. the same "within rounding" tier as OEPE/KVS/Cash above,
// not a residual discrepancy. (Cross-checked: summing `avgRate * actHrs` as an independent labor-
// dollar leg instead of `labor_pct * sales` gives 22.9405% -- the same answer to 3 decimals,
// confirming this isn't an artifact of which leg is used as the dollar numerator.)
//   - KVS Healthy Usage: see the `second_side` item's own note below -- still an OPEN, unresolved
//     gap; the other two candidate fields in this codebase were checked and neither reconciles
//     better than `ops_rows.kvsu`, so this one is reported, not forced.
// ROOT CAUSE for why the shared metric-source.js auto-first chains (laborPct/oepe/kvst/cashOSAmt)
// read differently: they resolve PER DAY from whichever cloud stream has data that day, and for
// store 10034/November 2026 the auto-pulled qsr_labor_summary stream only covered 17 of the
// month's 30 days -- metricSumRatio/metricRate happily compute a Sum/Sum or mean over just that
// PARTIAL subset and return it as if it were the whole month, which reads as a real number but
// isn't the same figure a GM's manual paper reconciliation produces from a complete 30-day upload.
// This does NOT touch metric-source.js's shared laborPct/oepe/kvst/cashOSAmt chains, which stay
// auto-first for every other consumer in the app (At A Glance, Labor Analytics, EOM Supervisor,
// etc.) -- this is a GM-Monthly-Recap-specific override, not a codebase-wide reordering of a
// standing rule that holds everywhere else for good reason.
// Falls back to the normal auto-first metricKey chain (autoResultFor's existing path) when the
// manual table has no rows at all for this loc/range -- a month nobody uploaded a manual Ops
// Report/Controls sheet for still gets the best available auto-pulled figure, not a blank.
// `weightFields`, when given, dollar-weights `field` by the product of those row fields (e.g.
// `['spph','actHrs']` reconstructs each day's sales$ from the SAME manual-upload row) instead of
// returning a plain unweighted day-mean -- see the Labor % resolution above for why this matters
// for any field that is itself a day-level RATIO (a %, not a $ or hrs total).
function manualOpsAvgFor(ds, loc, range, table, field, weightFields) {
  const rows = (table === 'ctrl' ? ds?.ctrlRows : ds?.opsRows) || [];
  const locKey = unpadLoc(loc);
  let sum = 0, n = 0, wsum = 0, wtot = 0;
  for (const r of rows) {
    if (unpadLoc(r.loc) !== locKey) continue;
    const dk = r.date instanceof Date ? r.date.toISOString().slice(0, 10) : String(r.date).slice(0, 10);
    if (dk < range.s || dk > range.e) continue;
    const v = r[field];
    if (v == null) continue;
    sum += v; n++;
    if (weightFields) {
      const w = weightFields.reduce((acc, f) => (acc == null || r[f] == null) ? null : acc * r[f], 1);
      if (w != null) { wsum += v * w; wtot += w; }
    }
  }
  if (!n) return null;
  const avg = (weightFields && wtot > 0) ? wsum / wtot : sum / n;
  return { sum, avg };
}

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
    manualSource: { table: 'ctrl', field: 'laborPct', weightFields: ['spph', 'actHrs'] },
    note: '"Hit 10pts / Miss 0" per the form -- a plain hit/miss against the store\'s own labor % target. Sourced from the manual Operations Report/Controls upload first (owner ask, 2026-12-12 -- see manualOpsAvgFor\'s own header for the full resolution), dollar-weighted by the SAME upload\'s own spph*actHrs sales proxy (not a plain day-mean -- a daily %  must be dollar-weighted across days of different sales volume, not averaged flat) -- confirmed within 0.01pp of the owner\'s hand-checked figure for store 10034/Nov 2026. Falls back to the auto-pulled cloud chain only when no manual upload covers this month.',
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
    // Scoring rule RESOLVED by owner declaration, 2026-12-12 (Phase 2 clarification, the one
    // explicit exception to the Phase-1 "manual Operations Report covers everything" ruling
    // below): "Goal being to Beat last month or better than last month and >=20% result" -- a
    // COMBINED test, both legs required, not an either/or. `result` is this month's plain
    // digital-%-of-sales (NOT a delta -- the delta framing from the first pass of this change is
    // superseded by this declaration); `target` is the 20% absolute floor; the "beat last month"
    // leg is computed separately in computeMonthlyRecap (below) as `prevResult` and passed into
    // this item's own score() as a 4th argument, since no other line item needs a second month's
    // value to grade itself.
    id: 'digital', label: 'Digital % Trans (vs Last Month, ≥20%)', maxPoints: 3, resultSource: 'auto', inputKind: 'percent', fmt: pctFmt,
    metricKey: 'digitalPctSales', vsLastMonth: true, fixedTarget: 0.20,
    note: 'Owner ask, 2026-12-12 -- "the percents out to 2 decimals as well", and scoring rule declared same day: "Goal being to Beat last month or better than last month and >=20% result." Full points only when BOTH hold: this month\'s digital % >= last month\'s, AND this month\'s digital % >= 20%. Sourced from daily_glimpse_daily (glimpseRows.digitalPctSales) only -- ds.digitalAppRows\' own pull stays PAUSED under the QSRSoft Operator Security Notice (CLAUDE.md) and is deliberately not used here. Null (never a guess) when either month has no Glimpse coverage for this store.',
    score: (result, target, max, { prevResult } = {}) => {
      if (result == null || prevResult == null) return null;
      return (result >= prevResult && result >= target) ? max : 0;
    },
  },
  {
    id: 'oepe', label: 'OEPE', maxPoints: 7, resultSource: 'auto', inputKind: 'seconds', fmt: secFmt,
    metricKey: 'oepe', targetField: 'tOepe', manualSource: { table: 'ops', field: 'oepe' },
    note: 'Sourced from the manual Operations Report upload first (owner ask, 2026-12-12 -- see manualOpsAvgFor\'s own header), falling back to the auto-pulled cloud chain (already the w/o-parked semantic -- see metric-source.js\'s own `oepe` entry) only when no manual upload covers this month.',
    score: (result, target, max) => hitMissLower(result, target, max),
  },
  {
    id: 'kvs', label: 'KVS', maxPoints: 5, resultSource: 'auto', inputKind: 'seconds', fmt: secFmt,
    metricKey: 'kvst', targetField: 'tKvst', manualSource: { table: 'ops', field: 'kvst' },
    note: 'Sourced from the manual Operations Report upload first (owner ask, 2026-12-12 -- see manualOpsAvgFor\'s own header), falling back to the auto-pulled cloud chain only when no manual upload covers this month.',
    score: (result, target, max) => hitMissLower(result, target, max),
  },
  {
    id: 'promo_refund', label: 'Cash Refund / Promo', maxPoints: 2, resultSource: 'auto', inputKind: 'percent', fmt: pctFmt,
    metricKey: 'promoPct', fixedTarget: 0.04, manualSource: { table: 'ctrl', field: 'promoPct' },
    note: 'Sourced from the manual Operations Report upload first (owner ask, 2026-12-12 -- see manualOpsAvgFor\'s own header; measured match for store 10034/Nov 2026: 3.56% day-mean vs owner-stated 3.53%, same partial-coverage story as Labor/OEPE/KVS/Cash -- qsr_cash_sheet only covers 17/30 days for this store-month, the manual upload covers all 30), falling back to the auto-pulled cloud chain only when no manual upload covers this month. The "cash refund 2/day" leg has no confident metric mapping yet and is folded into this same manual-adjustable score for now.',
    score: (result, target, max) => hitMissLower(result, target, max),
  },
  {
    // Renamed from "Cash Minus (month)" (owner ask, 2026-12-12 -- "poor wording on the original
    // form, you did right, i just don't like it"). `id` deliberately left unchanged -- it's the
    // persistence key a settled snapshot (buildRecapSnapshot/recapFromSnapshot, below) stores an
    // already-paid-out month under; renaming it would strand any existing settled "cash_minus"
    // snapshot as unresolved.
    id: 'cash_minus', label: 'Cash +/-', maxPoints: 2, resultSource: 'auto', inputKind: 'dollars', fmt: dollarFmt,
    metricKey: 'cashOSAmt', fixedTarget: -65, sumNotRate: true, manualSource: { table: 'ctrl', field: 'cashOSAmt' },
    note: 'Over $65 short for the month per the form -- summed across the month\'s daily cash-over/short dollars, not averaged. Sourced from the manual Operations Report/Controls upload first (owner ask, 2026-12-12 -- see manualOpsAvgFor\'s own header; this one matched the owner\'s reconciled figure EXACTLY), falling back to the auto-pulled cloud chain only when no manual upload covers this month.',
    score: (result, target, max) => (result == null ? null : (result >= target ? max : 0)), // target is -65; result >= -65 means not more than $65 short
  },
  {
    // Renamed from "Second Side % (above goal)" (owner ask, 2026-12-12 -- "Second Side %...is KVS
    // Healthy Usage. You can auto populate it"). `id` deliberately left unchanged, same settled-
    // snapshot-compatibility reason as cash_minus above.
    // SOURCING -- authoritative owner declaration, 2026-12-12 (Phase 1): "For everything I
    // identified to check in monthly recap, the Manual Operations Report covers it" (KVS Healthy
    // Usage named explicitly among the five). `ops_rows.kvsu` is the only field in either manual
    // table (ops_rows: oepe/park/kvst/kvsu/r2p; ctrl_rows: no healthy-usage-shaped field at all --
    // both checked directly) that matches "KVS Healthy Usage" -- wired here as the primary source,
    // same manualOpsAvgFor pattern as labor/oepe/kvs/cash/promo above, falling back to the
    // pre-existing auto `kvsHealthy` chain (glimpseRows/opsServiceRows/qsrActSummaryRows/
    // opsRows.kvsu) only when no manual upload covers the month.
    // ⚠️ MEASURED GAP, reported rather than forced (store 10034/November 2026): ops_rows.kvsu's
    // plain day-mean is 2.40% (29 of 30 days are exactly 0, two days ~0.36) vs the owner's stated
    // check figure of 3.72% -- a 1.3pp gap, the largest of the five Phase-1 items by far (Labor is
    // the next-largest, and was RESOLVED -- see manualOpsAvgFor's own header). This does NOT block
    // wiring it per the owner's explicit instruction to use whichever manual field carries it, but
    // the gap means `kvsu` may not actually be the field the owner has in mind for "Healthy Usage"
    // (its near-all-zero shape reads more like a rare exception flag than a usage %) -- worth the
    // owner double-checking against his own paper source before trusting this line on a real payout.
    // ✅ CHECKED, NOT SWAPPED (2026-12-12, same session) -- both other candidate fields this
    // codebase already claims represent the same real-world metric were pulled live for store
    // 10034/November 2026 (service-role REST) and NEITHER reconciles better than `ops_rows.kvsu`:
    //   - `daily_glimpse_daily.kvs_healthy` (glimpseRows.kvsHealthy): rows exist for all 30 days but
    //     `kvs_healthy` is NULL on every single one -- zero coverage, can't even be compared.
    //   - `qsr_mcp_service_time_stats.healthy_use_pct` (qsrMcpServiceTimeStatsRows.healthyUsePct):
    //     only 21/30 days covered (starts 11-10), nearly all 0 with one 0.3571 spike (11-25) --
    //     day-mean ~1.70% over its covered days, FURTHER from the owner's 3.72% than kvsu's 2.40%,
    //     not closer, and on a partial month besides.
    // So this is a real, unresolved discrepancy, not a wrong-field mapping this codebase already
    // has the fix for -- every candidate "healthy usage" field in the app reads near-zero for this
    // store/month, which argues either the owner's 3.72% check figure uses a 4th source/definition
    // entirely outside this codebase, or all three live fields undercapture the same real thing.
    // Flagged for the owner rather than guessed at a fourth time.
    // Target 90% carried over unchanged from the prior auto-chain version of this item -- matches
    // at-a-glance.js's own displayed figure (`tgt:.90`) but is NOT a confirmed workbook target
    // (performance-reviews.js's Hourly Manager Review treats this same metric as reference-only,
    // unscored) -- still a judgment call pending confirmation, independent of the sourcing gap above.
    id: 'second_side', label: 'KVS Healthy Usage', maxPoints: 2, resultSource: 'auto', inputKind: 'percent', fmt: pctFmt,
    metricKey: 'kvsHealthy', fixedTarget: 0.90, manualSource: { table: 'ops', field: 'kvsu' },
    note: 'Sourced from the manual Operations Report upload first (owner ask, 2026-12-12 -- see manualOpsAvgFor\'s own header; measured gap for store 10034/Nov 2026: 2.40% vs owner-stated 3.72%, flagged above for owner confirmation), falling back to the auto-pulled kvsHealthy chain only when no manual upload covers this month. Target shown is 90%, matching At A Glance\'s own displayed figure -- not a confirmed workbook target either.',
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

// The calendar month immediately before `range` (range.s is always "YYYY-MM-01" -- see
// computeMonthlyRecap's own range construction). Used only by the `vsLastMonth` item (digital %).
function lastMonthRange(range) {
  const [y, m] = range.s.split('-').map(Number);
  const py = m === 1 ? y - 1 : y;
  const pm = m === 1 ? 12 : m - 1;
  return { s: `${py}-${String(pm).padStart(2, '0')}-01`, e: new Date(Date.UTC(py, pm, 0)).toISOString().slice(0, 10) };
}

// Pulls one 'auto' line item's raw RESULT # for a store/month range, using the SAME metric-source
// helpers (metricRate) and DEFAULT_TARGETS every other panel in this app already reads through --
// never a bespoke query. Returns null (never a guess) when the metric genuinely has no data this
// range, or when the item isn't 'auto' at all.
export function autoResultFor(item, { ds, loc, range }) {
  if (item.resultSource !== 'auto' || !item.metricKey) return null; // smgField items resolve separately, below
  // manualSource (owner ask, 2026-12-12) -- see manualOpsAvgFor's own header for why this form
  // specifically prefers the manual Operations Report/Controls upload over the auto-first cloud
  // chain. Falls through to the normal auto path below when the manual table has nothing for this
  // loc/range at all (no upload that month), rather than returning null outright.
  if (item.manualSource) {
    const m = manualOpsAvgFor(ds, loc, range, item.manualSource.table, item.manualSource.field, item.manualSource.weightFields);
    if (m) return item.sumNotRate ? m.sum : m.avg;
  }
  // vsLastMonth (digital %) no longer changes what RESULT is -- superseded 2026-12-12 by the
  // owner's combined-test scoring declaration (see the `digital` item's own comment above).
  // `result` here is just this month's plain metricRate, same as any other auto item; the prior
  // month's own value is computed separately, in computeMonthlyRecap below, as `prevResult` and
  // passed to item.score() as a 4th argument -- the only item that needs a second month's number
  // to grade itself.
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

    // prevResult (Digital % Trans only, owner's combined-test declaration, 2026-12-12) -- the
    // immediately-prior month's own plain metricRate result, computed independently of `result`
    // above (never from an override -- the "beat last month" leg always grades against the
    // real prior month's auto-pulled figure, even when THIS month's result was hand-overridden).
    const prevResult = item.vsLastMonth ? metricRate(ds, loc, lastMonthRange(range), item.metricKey) : undefined;

    const points = item.score(result, target, item.maxPoints, { prevResult });
    return { ...item, result, target, prevResult, visitDate, points, isOverride: override != null };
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

// ── Settle snapshot (owner ask, 2026-12-12) ─────────────────────────────────────────────────────
// computeMonthlyRecap() is a pure function of whatever `ds` currently holds -- its auto/visit
// results were never frozen anywhere, so a later correction/backfill to any underlying stream
// would silently move an already-paid-out month's numbers the next time anyone opened it. These
// three functions are the freeze/thaw pair the "Settle" action (src/views/gm-monthly-recap.js)
// uses: buildRecapSnapshot compacts a live compute()'s lines down to the bare {id,result,target,
// points,visitDate} needed to reconstruct them later (dropping `fmt`/`score`/every other static
// RECAP_LINE_ITEMS field, which never changes and is re-merged back in on read); recapFromSnapshot
// rebuilds the exact same {lines,earnedPoints,scorePct,ratePct,unresolvedCount} shape
// computeMonthlyRecap() itself returns, purely from a frozen snapshot, so the view can render
// either one through the same code path. A line with no entry in the snapshot (shouldn't happen --
// every RECAP_LINE_ITEMS id is always written at settle time -- but see the Dev Rules' own "don't
// guess" standing rule) renders as unresolved (null result/points), never a crash.
export function buildRecapSnapshot(recap) {
  // prevResult (owner's combined digital-% test, 2026-12-12) is carried into the snapshot too --
  // `points` alone already freezes the payout-determining outcome, but a settled month's display
  // would otherwise silently lose the "vs last month" context it showed before settling.
  return (recap?.lines || []).map(l => ({ id: l.id, result: l.result, target: l.target, prevResult: l.prevResult ?? null, points: l.points, visitDate: l.visitDate ?? null }));
}

function applySnapshotToLines(snapshot) {
  const byId = new Map((snapshot || []).map(s => [s.id, s]));
  return RECAP_LINE_ITEMS.map(item => {
    const s = byId.get(item.id);
    return { ...item, result: s ? s.result : null, target: s ? s.target : null, prevResult: s ? (s.prevResult ?? null) : null, visitDate: s ? (s.visitDate ?? null) : null, points: s ? s.points : null, isOverride: false };
  });
}

export function recapFromSnapshot(snapshot, { year, month, loc } = {}) {
  const lines = applySnapshotToLines(snapshot);
  const earned = lines.reduce((s, l) => s + (l.points || 0), 0);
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
