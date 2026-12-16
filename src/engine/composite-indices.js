// @ts-nocheck
// ── Composite Indices Engine ───────────────────────────────────────────────────
// Two differentiators from memory/vision-and-roadmap.md's Workstream E ("Novel composite
// indices"), written 2026-07-21 and flagged by the 2026-12-04 strategic review as having
// quietly fallen through the cracks for ~4.5 months:
//
//   1. Profit-Leak Index       — waste + discount + cash over/short + overtime, in one number.
//   2. Operational Coherence   — speed + labor + accuracy alignment, in one number.
//
// DESIGN PRECEDENT: Visit Readiness (engine/visit-readiness.js) is the working model named in
// the dispatch — a TRANSPARENT weighted composite against real targets, with a per-store
// top-driver breakdown, never a black-box score. This file follows the same shape (and reuses
// its SPEED/ACCURACY metric specs + its `subScore` scoring engine directly for the Operational
// Coherence legs that already have a store-level target — no reason to re-derive scoring math
// that's already built, tested, and auto-first sourced through metric-source.js).
//
// WHERE THE TWO INDICES DIFFER FROM VISIT READINESS, DELIBERATELY:
//   - Visit Readiness predicts a graded-visit OUTCOME (CFV/RGRV), so its weights come from the
//     PACE standard's own point allocation (Speed 35/Accuracy 30/Quality 20/Leadership 15).
//     Neither Profit-Leak Index nor Operational Coherence predicts an external outcome, and no
//     correlation study has been run to justify an uneven weighting between their legs — per
//     the vision doc's own rule ("only build a target/signal when a correlation is established
//     or industry-proven"), this file does NOT invent one. Instead:
//       • Profit-Leak Index weights its 4 legs by each leg's OWN MEASURED SHARE of the store's
//         real $ leak over the window — a weight computed from the data itself, never asserted.
//       • Operational Coherence weights its 3 legs EQUALLY (1/3 each) — the only defensible
//         default with no correlation study behind an uneven split — and separately reports
//         whether the three areas actually move together (the "alignment" the name promises),
//         rather than baking an unproven alignment PENALTY into the score itself.
//
// WHICH METRICS ALREADY EXIST FOR EACH LEG (checked against metric-source.js / signal-registry.js
// before writing a single line of scoring here — no new ingestion, no fabricated proxy):
//   Profit-Leak:   waste    → fobRows.compWaste / .rawWaste (METRIC_SOURCES 'compWaste'/'rawWaste',
//                             auto-first, store's own DEFAULT_TARGETS.tCompWaste/.tRawWaste target)
//                  discount → METRIC_SOURCES 'discAmt' (opsCashRows auto-pulled, ctrlRows manual
//                             fallback) ÷ 'netSalesAmt' (opsCashRows)
//                  cash O/S → METRIC_SOURCES 'cashOSAmt' (opsCashRows/glimpseRows/cashRows/ctrlRows)
//                             ÷ 'netSalesAmt' — magnitude (|$|), not signed, see DOLLAR_LEGS below
//                  overtime → METRIC_SOURCES 'otDollar' (opsLaborRows auto-pulled, ctrlRows/
//                             laborRows manual fallback) ÷ 'netSalesAmt'
//   Coherence:     speed    → engine/visit-readiness.js's SPEED spec (oepe/kvst/park/r2p vs
//                             store's own targets) — reused verbatim, not re-derived.
//                  labor    → METRIC_SOURCES 'laborPct' vs DEFAULT_TARGETS.tCrewLabor
//                  accuracy → engine/visit-readiness.js's ACCURACY spec (SMG accuracy B2B +
//                             problem % [manual, monthly] + T-Reds after % [auto, daily]) —
//                             reused verbatim.
// None of these legs are new ingestion; every one already flows through metric-source.js's
// auto-first resolver or (for waste/speed/labor/accuracy) visit-readiness.js's already-tested
// scoreMetric/subScore machinery.
//
// Full formula writeup, weight rationale, and the known honesty caveats:
// memory/finding-composite-indices-2026-12-04.md

import { DEFAULT_TARGETS, activeStoreLocs } from '../constants.js';
import { metricSeries } from './metric-source.js';
import { SPEED, ACCURACY, subScore } from './visit-readiness.js';

const _normLoc = l => String(parseInt(String(l ?? '').replace(/\D/g, ''), 10) || '');
const clamp01 = x => Math.max(0, Math.min(1, x));

// ── Band-tolerance scorer for a DYNAMIC (non-DEFAULT_TARGETS) benchmark ────────────────────────
// Same "zero-at" tolerance-band shape as visit-readiness.js's scoreMetric (dir:'lower' branch) —
// deliberately NOT re-exported/imported from there, because that function's target resolution is
// tied to DEFAULT_TARGETS/a literal standard; the Profit-Leak Index's discount/cashOS/overtime
// legs compare against a DISTRICT BENCHMARK computed fresh from the loaded data each call (see
// districtDollarBenchmarks below), a different target SHAPE, not a different scoring rule. Both
// functions implement the identical "score 1.0 at/below target, 0 at target×(1+band)" tolerance.
function bandScoreLower(actual, target, band) {
  if (actual == null || target == null || !(target >= 0)) return null;
  const over = actual - target;
  if (over <= 0) return 1;
  const slack = target * band;
  if (!(slack > 0)) return 0; // benchmark is exactly 0 and this store leaks > 0 — as bad as it gets
  return clamp01(1 - over / slack);
}

// ── Profit-Leak Index ═══════════════════════════════════════════════════════════════════════

// Trailing window for the 3 daily $-ratio legs (discount/cashOS/overtime). 90 days — long
// enough that a handful of outlier days (a single bad OT week, a one-off cash-drawer error)
// doesn't swing the number, short enough to track the store's current operating reality. Same
// "trailing window, not all history" idea as visit-readiness.js's RECENT_DAYS (45), widened
// because these are $ SUMS (which need enough days to be a stable total) rather than a mean of
// daily %s.
export const LEAK_WINDOW_DAYS = 90;

// Tolerance band for scoring a leg against its benchmark: score hits 0 at benchmark × (1+band).
// 0.60 is not a new number — it is the SAME tolerance visit-readiness.js already uses for every
// same-shaped loss-prevention/waste %-of-sales metric (comp waste, raw waste, T-Reds after %),
// reused here for consistency rather than inventing a second convention for an identically
// shaped quantity.
export const LEAK_BAND = 0.60;

// Waste leg — mirrors visit-readiness.js's QUALITY[0:2] (comp + raw waste) exactly, intentionally
// duplicated as a 2-line spec (not exported from there) because QUALITY's 3rd metric (SMG OSAT)
// is a customer-satisfaction figure, not a $ leak, and doesn't belong in this index.
const WASTE_SPEC = [
  { key: 'comp', label: 'Comp Waste %', tgt: 'tCompWaste', dir: 'lower', band: 0.60, unit: 'pct', monthly: true },
  { key: 'raw',  label: 'Raw Waste %',  tgt: 'tRawWaste',  dir: 'lower', band: 0.60, unit: 'pct', monthly: true },
];

// The 3 legs resolved as a true Σ$ ÷ Σ$ ratio (never a mean of daily %s) against a district
// Σ$ ÷ Σ$ peer benchmark (never a mean of store %s) — both sides of CLAUDE.md's "dollar-weight
// aggregates, never average averages" rule, applied to a metric that has no owner-set target.
// `abs: true` on cashOS sums |$| per day rather than net $ — a store with one big "over" day and
// one big "short" day of equal size is NOT a well-controlled drawer (it's two separate control
// failures that happen to net to zero), and QSRSoft's own Controls reporting treats over/short
// the same way (a variance, not a one-directional metric) — see memory file for the full call.
export const DOLLAR_LEGS = [
  { key: 'discount', label: 'Discount', numKey: 'discAmt', denKey: 'netSalesAmt', abs: false },
  { key: 'cashOS',   label: 'Cash Over/Short', numKey: 'cashOSAmt', denKey: 'netSalesAmt', abs: true },
  { key: 'overtime', label: 'Overtime', numKey: 'otDollar', denKey: 'netSalesAmt', abs: false },
];

function _leakRange(windowDays, asOfMs) {
  return { s: new Date(asOfMs - windowDays * 864e5), e: new Date(asOfMs) };
}

// Σnum ÷ Σden over the range for one (loc, numKey, denKey) pair, counting only days where BOTH
// legs resolve (same discipline as metric-source.js's own metricSumRatio, generalized here for
// a numerator/denominator pair that isn't pre-declared as a `derive: {kind:'ratio'}` chain in
// METRIC_SOURCES — discAmt/cashOSAmt/otDollar are raw $ legs, netSalesAmt is their shared
// denominator, but no single METRIC_SOURCES entry ties THESE three specific pairs together).
export function sumRatioLeg(ds, loc, range, numKey, denKey, abs = false) {
  const numSeries = metricSeries(ds, loc, range, numKey);
  const denSeries = metricSeries(ds, loc, range, denKey);
  let numSum = 0, denSum = 0, n = 0;
  for (const dk in numSeries) {
    const v = numSeries[dk];
    const d = denSeries[dk];
    if (v == null || d == null || !(d > 0)) continue;
    numSum += abs ? Math.abs(v) : v;
    denSum += d;
    n++;
  }
  return { numSum, denSum, n, ratio: denSum > 0 ? numSum / denSum : null };
}

// Σ(every store's numSum) ÷ Σ(every store's denSum) per leg — the TRUE district-wide dollar-
// weighted ratio. NEVER an average of each store's own ratio (that would be exactly the
// mean-of-means CLAUDE.md's standing rule forbids, and would let one low-volume store with a
// noisy daily % swing the "benchmark" as much as a high-volume store whose number is dollar-
// backed by real weight).
export function districtDollarBenchmarks(ds, locs, range) {
  const acc = {}; // legKey -> { numSum, denSum }
  for (const leg of DOLLAR_LEGS) acc[leg.key] = { numSum: 0, denSum: 0 };
  const perStore = {}; // loc -> legKey -> sumRatioLeg result
  for (const loc of locs) {
    perStore[loc] = {};
    for (const leg of DOLLAR_LEGS) {
      const r = sumRatioLeg(ds, loc, range, leg.numKey, leg.denKey, leg.abs);
      perStore[loc][leg.key] = r;
      acc[leg.key].numSum += r.numSum;
      acc[leg.key].denSum += r.denSum;
    }
  }
  const benchmarkPer1000 = {};
  for (const leg of DOLLAR_LEGS) {
    const a = acc[leg.key];
    benchmarkPer1000[leg.key] = a.denSum > 0 ? (a.numSum / a.denSum) * 1000 : null;
  }
  return { perStore, acc, benchmarkPer1000 };
}

// Public: per-store Profit-Leak Index + district benchmark context.
// opts.windowDays (default LEAK_WINDOW_DAYS), opts.asOfMs (default now — a backtest/snapshot can
// pass an earlier instant), opts.locs (scope filter, same convention as computeVisitReadiness).
export function computeProfitLeakIndex(ds, opts = {}) {
  const windowDays = opts.windowDays || LEAK_WINDOW_DAYS;
  const asOfMs = opts.asOfMs || Date.now();
  const range = _leakRange(windowDays, asOfMs);
  let locs = activeStoreLocs(Object.keys(DEFAULT_TARGETS)).filter(l => /^\d+$/.test(l));
  if (Array.isArray(opts.locs) && opts.locs.length) {
    const want = new Set(opts.locs.map(_normLoc));
    locs = locs.filter(l => want.has(l));
  }
  const cache = {};
  const { perStore, acc, benchmarkPer1000 } = districtDollarBenchmarks(ds, locs, range);

  const stores = [];
  for (const loc of locs) {
    const legs = [];

    // Waste — scored against the STORE'S OWN target, via the exact same subScore/scoreMetric
    // machinery visit-readiness.js already uses (auto-first sourced, monthly-cadence aware).
    const wasteSub = subScore(ds, WASTE_SPEC, loc, cache);
    if (wasteSub.drivers.length) {
      const leakPer1000 = wasteSub.drivers.reduce((s, d) => s + d.actual, 0) * 1000;
      const benchmarkPer1000w = wasteSub.drivers.reduce((s, d) => s + d.target, 0) * 1000;
      legs.push({
        key: 'waste', label: 'Waste (comp + raw)', leakPer1000, benchmarkPer1000: benchmarkPer1000w,
        basis: { kind: 'store', label: "store's own target", ref: 'DEFAULT_TARGETS.tCompWaste + tRawWaste' },
        score: wasteSub.score, n: wasteSub.n, drivers: wasteSub.drivers, missing: wasteSub.missing,
      });
    } else {
      legs.push({ key: 'waste', label: 'Waste (comp + raw)', leakPer1000: null, benchmarkPer1000: null,
        basis: { kind: 'store', label: "store's own target" }, score: null, n: 0, missing: wasteSub.missing });
    }

    // Discount / Cash O/S / Overtime — scored against the district Σ$÷Σ$ benchmark.
    for (const leg of DOLLAR_LEGS) {
      const r = perStore[loc][leg.key];
      const bench = benchmarkPer1000[leg.key];
      if (r.ratio == null) {
        legs.push({ key: leg.key, label: leg.label, leakPer1000: null, benchmarkPer1000: bench,
          basis: { kind: 'peer', label: 'district benchmark (Σ$ ÷ Σ sales, same window)' }, score: null, n: 0 });
        continue;
      }
      const leakPer1000 = r.ratio * 1000;
      const score = bench != null ? +(bandScoreLower(leakPer1000, bench, LEAK_BAND) * 100).toFixed(1) : null;
      legs.push({
        key: leg.key, label: leg.label, leakPer1000, benchmarkPer1000: bench,
        basis: {
          kind: 'peer', label: 'district benchmark (Σ$ ÷ Σ sales, same window)',
          ref: `Σ$${acc[leg.key].numSum.toFixed(0)} / Σsales $${acc[leg.key].denSum.toFixed(0)} (${locs.length} stores)`,
        },
        score, n: r.n, numSum: r.numSum, denSum: r.denSum,
      });
    }

    const dataLegs = legs.filter(l => l.leakPer1000 != null && l.score != null);
    if (!dataLegs.length) continue;

    // Weight = each leg's OWN measured share of this store's total $ leak — a real, computed
    // dollar weight, not an editorial percentage. Falls back to equal weighting only in the
    // (good) edge case where total measured leak is exactly 0 (nothing to apportion).
    const sumLeak = dataLegs.reduce((s, l) => s + l.leakPer1000, 0);
    let wSum = 0, acc2 = 0;
    for (const l of dataLegs) {
      const w = sumLeak > 0 ? l.leakPer1000 / sumLeak : 1 / dataLegs.length;
      l.weight = w;
      acc2 += l.score * w; wSum += w;
    }
    const score = +(acc2 / wSum).toFixed(1);
    const coverage = +(dataLegs.length / legs.length).toFixed(2);
    legs.sort((a, b) => (b.weight || 0) - (a.weight || 0)); // biggest $ driver first

    stores.push({
      loc, score, coverage, totalLeakPer1000: +sumLeak.toFixed(2),
      band: score >= 85 ? 'low-leak' : score >= 70 ? 'watch' : 'high-leak',
      legs, topDriver: legs[0],
      missing: legs.filter(l => l.score == null).map(l => ({ key: l.key, label: l.label })),
    });
  }
  stores.sort((a, b) => a.score - b.score); // highest leak (worst) first

  return {
    stores, windowDays, asOfMs,
    district: {
      nStores: stores.length,
      legBenchmarks: DOLLAR_LEGS.map(leg => ({
        key: leg.key, label: leg.label, per1000: benchmarkPer1000[leg.key],
        numSum: acc[leg.key].numSum, denSum: acc[leg.key].denSum,
      })),
    },
  };
}

// "Say the number AND the decision" (CLAUDE.md standing UI rule) — the plain-language line a
// GM/operator reads first, next to the exact numbers, never replacing them.
export function leakVerdict(store) {
  const top = store?.topDriver;
  if (!top || top.score == null) return 'Not enough data to score this store\'s profit leak.';
  const basisLabel = top.basis?.kind === 'store' ? "the store's own target" : 'the district average';
  if (store.band === 'high-leak') {
    return `Address ${top.label} first — $${top.leakPer1000.toFixed(1)} per $1,000 sales ` +
      `(${(top.weight * 100).toFixed(0)}% of this store's measured leak), vs ${basisLabel} of ` +
      `$${top.benchmarkPer1000.toFixed(1)}.`;
  }
  if (store.band === 'watch') {
    return `Watch ${top.label} — the largest share of this store's leak (${(top.weight * 100).toFixed(0)}%), ` +
      `trending toward the threshold.`;
  }
  return 'Profit leak is under control — no single category stands out.';
}

// ── Operational Coherence Score ═══════════════════════════════════════════════════════════════

// Labor leg — mirrors visit-readiness.js's LEADERSHIP[1] (labor % vs tCrewLabor) exactly,
// intentionally duplicated as a 1-line spec rather than importing the whole LEADERSHIP group
// (which also carries TPPH and schedule-gap, neither of which is "labor" for this index's
// purposes).
const LABOR_SPEC = [
  { key: 'labor', label: 'Labor % of sales', tgt: 'tCrewLabor', dir: 'lower', band: 0.18, unit: 'pct' },
];

// Equal weighting — the only defensible default absent a correlation study backing an uneven
// split between speed/labor/accuracy for THIS index (unlike Visit Readiness, whose weights come
// from PACE's own published point allocation).
export const COHERENCE_AREAS = [
  { key: 'speed',    label: 'Speed',    specs: SPEED },
  { key: 'labor',    label: 'Labor',    specs: LABOR_SPEC },
  { key: 'accuracy', label: 'Accuracy', specs: ACCURACY },
];
export const COHERENCE_WEIGHTS = { speed: 1 / 3, labor: 1 / 3, accuracy: 1 / 3 };

// How many points apart the best and worst area must be before this store is flagged "not
// aligned" — i.e. doing well on one axis by sacrificing another, rather than genuinely coherent.
// 25 points mirrors the gap between visit-readiness.js's own band cuts (85/70/<70 — a 15-point
// step between adjacent bands; 25 is roughly "two band-steps apart", deliberately a bit wider
// than one band gap so ordinary day-to-day noise between areas doesn't trip the flag on its own).
// Not a measured/correlated threshold — flagged honestly in the memory file as a reasoned
// default, not a proven one, same spirit as visit-readiness.js's own OVERDUE_MULTIPLIER comment
// on not overstating a signal-to-noise choice as a service standard.
export const ALIGNMENT_GAP_THRESHOLD = 25;

// Public: per-store Operational Coherence Score.
export function computeOperationalCoherence(ds, opts = {}) {
  let locs = activeStoreLocs(Object.keys(DEFAULT_TARGETS)).filter(l => /^\d+$/.test(l));
  if (Array.isArray(opts.locs) && opts.locs.length) {
    const want = new Set(opts.locs.map(_normLoc));
    locs = locs.filter(l => want.has(l));
  }
  const cache = {};
  const stores = [];
  for (const loc of locs) {
    const areaScores = [];
    let wSum = 0, acc = 0;
    for (const area of COHERENCE_AREAS) {
      const sub = subScore(ds, area.specs, loc, cache);
      if (sub.score == null) continue;
      const w = COHERENCE_WEIGHTS[area.key];
      acc += sub.score * w; wSum += w;
      areaScores.push({ key: area.key, label: area.label, score: sub.score, weight: w,
        drivers: sub.drivers, missing: sub.missing, n: sub.n });
    }
    if (!wSum) continue;
    for (const a of areaScores) a.effWeight = a.weight / wSum;

    const score = +(acc / wSum).toFixed(1);
    const coverage = +(wSum / (COHERENCE_WEIGHTS.speed + COHERENCE_WEIGHTS.labor + COHERENCE_WEIGHTS.accuracy)).toFixed(2);
    const scoresOnly = areaScores.map(a => a.score);
    const spread = scoresOnly.length > 1 ? Math.max(...scoresOnly) - Math.min(...scoresOnly) : null;
    const aligned = spread == null ? null : spread <= ALIGNMENT_GAP_THRESHOLD;
    const sortedAreas = [...areaScores].sort((a, b) => a.score - b.score); // worst first
    const allDrivers = areaScores.flatMap(a => a.drivers).sort((a, b) => a.score - b.score).slice(0, 4);

    stores.push({
      loc, score, coverage,
      band: score >= 85 ? 'coherent' : score >= 70 ? 'watch' : 'incoherent',
      areas: sortedAreas, worstArea: sortedAreas[0],
      aligned, spread: spread == null ? null : +spread.toFixed(1),
      topDrivers: allDrivers,
      missing: COHERENCE_AREAS.filter(a => !areaScores.find(s => s.key === a.key)).map(a => ({ key: a.key, label: a.label })),
    });
  }
  stores.sort((a, b) => a.score - b.score); // least coherent first
  return { stores };
}

export function coherenceVerdict(store) {
  const w = store?.worstArea;
  if (!w) return 'Not enough data to score operational coherence for this store.';
  let base;
  if (store.band === 'incoherent') base = `Coach ${w.label} — it is dragging the operation out of alignment (score ${w.score.toFixed(0)}).`;
  else if (store.band === 'watch') base = `Watch ${w.label} — trending toward misalignment (score ${w.score.toFixed(0)}).`;
  else base = 'Speed, labor and accuracy are moving together — the operation is coherent.';
  if (store.aligned === false) base += ` Areas disagree by ${store.spread.toFixed(0)} pts — not a uniformly coherent operation.`;
  return base;
}
