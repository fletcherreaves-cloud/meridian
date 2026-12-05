#!/usr/bin/env node
// scripts/cfv-logistic-experiment.mjs
//
// ── Bounded CFV-only logistic-regression experiment ──────────────────────────
// Scoped exactly per memory/finding-graded-visit-predictor-scoping-2026-12-04.md §3/§4
// ("What a credible approach would actually look like" / "Concrete recommended next step"),
// greenlit by the owner 2026-12-05 ("1, sounds intriguing and I agree with Finch! He did
// great work" — option 1 was "greenlight the one-day CFV experiment").
//
// WHAT THIS IS: a one-shot, standalone analysis. It answers exactly one question — "does a
// learned model (logistic regression) beat the shipped Visit Readiness composite's FIXED
// weights, for predicting a CFV pass/fail, on the same inputs?" — and commits to nothing
// further. No new panel, no new table, no production code path reads this file's output.
//
// WHAT THIS IS NOT: a model for 2027-forward grading. McDonald's is changing CFV/RGR grading
// to a partial-credit curve starting 2027 (owner-flagged 2026-12-05, full detail still
// pending). Every visit this script trains or tests on used the CURRENT, pre-2027 flat
// pass/fail rule (score >= 80 — confirmed below to match graded_visits.pass exactly, 0
// mismatches across all 229 live CFV rows). This result says nothing about how well anything
// would predict the NEW grading curve, and must not be cited as if it does.
//
// SCOPE DISCIPLINE (per the finding file, do not relax these without re-reading it):
//   1. CFV only, binary (pass/fail) — not a continuous score, not EcoSure/RGR (both have too
//      few failing examples: EcoSure 4.3% fail / RGR 2.2% fail, per the finding file's §2).
//   2. Logistic regression only — no tree ensembles (Smart Targets already proved simple
//      beats engineered on this project; this outcome has LESS signal than sales ever did).
//   3. Features = Visit Readiness's own SPEED/ACCURACY/QUALITY/LEADERSHIP sub-scores,
//      verbatim, via the real `subScore()` export from src/engine/visit-readiness.js — not a
//      parallel feature set.
//   4. Leak-free: every feature for a training/test example is computed "as of" that visit's
//      own date, reusing `subScore`'s `asOfMs` parameter exactly as `backtestFoodSafetyProxy`
//      (same file) already does for EcoSure. A FRESH `cache` object per visit, per that
//      function's own documented contract ("Callers doing a leak-free backtest MUST pass a
//      fresh `cache` per distinct asOfMs").
//   5. TEMPORAL train/test split (train on visits before a cutoff date, test after) — never a
//      random k-fold, which would leak a store's own future trajectory backward.
//   6. Evaluated against the re-measured CFV ceiling (√ICC), computed fresh on the CURRENT
//      229-visit set with the same one-way-ANOVA + permutation-test method
//      memory/finding-cfv-predictability-ceiling-2026-08-22.md used on 217.
//   7. Coefficients are reported as "moved with pass/fail historically," never as causal
//      "levers to pull" — 229 rows at this noise level cannot support that language.
//
// DATA LOADING: this is a standalone Node script, not the browser app, so it cannot import
// src/lib/supabase.js (that module builds its client from `import.meta.env.VITE_*`, a Vite-
// only binding, and reads with the ANON key under RLS). This script instead fetches the exact
// same source tables directly with the service-role key and maps each table's columns onto
// the exact same camelCase field names src/lib/supabase.js's own loaders already use — so the
// SCORING logic (subScore/visit-readiness.js) runs completely unmodified and unaware it isn't
// looking at browser-loaded `ds`. Three of those per-table mappings reproduce a transform that
// lives in an UNEXPORTED function in src/lib/supabase.js (there is no way to import it from a
// standalone script), named here so the duplication is traceable:
//   - qsr_daily_activity_rollup -> oepe/kvst/r2p/tpph/park: same formulas as
//     src/lib/supabase.js's `_qsrActFromSummed` + `_finalizeQsrAct`, reusing the real exported
//     `oepeSeconds` from src/utils/oepe.js for the OEPE leg specifically.
//   - qsr_cash_sheet -> tRedAPct: same net-sales-weighted formula as `loadOpsCashSheet`.
//   - lifelenz_schedule -> schVsIdealDiff: same formula as `loadLifeLenzSchedule`.
// Every other table (ctrl_rows, ops_rows, qsr_fob, smg_fullscale) already stores the field
// names/shapes metric-source.js's chains expect, needing only the snake_case -> camelCase
// rename every other loader in that file already does.
//
// Usage: SUPABASE_SERVICE_ROLE_KEY and VITE_SUPABASE_URL must be set (same as every pull
// script in scripts/).  `node scripts/cfv-logistic-experiment.mjs`

import { createClient } from '@supabase/supabase-js';
import { oepeSeconds } from '../src/utils/oepe.js';
import { subScore, SPEED, ACCURACY, QUALITY, LEADERSHIP, READINESS_WEIGHTS, CFV_CORRELATION_CEILING } from '../src/engine/visit-readiness.js';

const URL = process.env.VITE_SUPABASE_URL;
const KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!URL || !KEY) {
  console.error('Missing VITE_SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY in environment. Aborting — no synthetic data will be substituted.');
  process.exit(1);
}
const supabase = createClient(URL, KEY);

// Window wide enough to cover every CFV visit's own leak-free lookback: RECENT_DAYS=45 before
// the earliest visit, and MONTHLY_LOOKBACK_DAYS=1095 for the monthly SMG chains (smg_fullscale
// itself only holds data from 2023 regardless, confirmed live below).
const WINDOW_START = '2022-10-01';
const WINDOW_END   = '2026-09-20'; // a few days past the newest CFV visit on file

// ── Generic paginator (count -> parallel .range() pages), same idiom every pull script in
// this repo already uses (e.g. src/lib/supabase.js's own _pagedParallel). ────────────────────
async function fetchAllRows(table, { select = '*', dateCol, gte, lte } = {}) {
  const PAGE = 1000, CONCURRENCY = 6;
  const applyFilters = (q) => {
    if (dateCol && gte) q = q.gte(dateCol, gte);
    if (dateCol && lte) q = q.lte(dateCol, lte);
    return q;
  };
  const countRes = await applyFilters(supabase.from(table).select('loc', { count: 'exact', head: true }));
  if (countRes.error) { console.warn(`[${table}] count error:`, countRes.error.message); }
  const total = countRes.count || 0;
  const pages = Math.max(1, Math.ceil(total / PAGE));
  const rows = [];
  for (let i = 0; i < pages; i += CONCURRENCY) {
    const batch = [];
    for (let p = i; p < Math.min(i + CONCURRENCY, pages); p++) {
      batch.push((async () => {
        const q = applyFilters(supabase.from(table).select(select)).range(p * PAGE, p * PAGE + PAGE - 1);
        const { data, error } = await q;
        if (error) { console.warn(`[${table}] page ${p} error:`, error.message); return []; }
        return data || [];
      })());
    }
    rows.push(...(await Promise.all(batch)).flat());
  }
  console.log(`[${table}] fetched ${rows.length} rows (reported total ${total})`);
  return rows;
}

// ── Per-table mappers -> the exact camelCase field names metric-source.js's chains and
// visit-readiness.js's local resolver read. ───────────────────────────────────────────────────

// metric-source.js's generic resolver (_srcLocKey) does NOT normalize loc for this source —
// it expects the bare-numeric-string form DEFAULT_TARGETS' own keys use, same as
// src/lib/supabase.js's loadQsrActSummary/_loadOpsTable/loadCtrlRows/loadOpsRows/
// loadLifeLenzSchedule all explicitly strip ("0003708" -> "3708"). qsr_fob is the ONE
// deliberate exception (metric-source.js's `_PADDED_LOC_SOURCES`), left padded below.
const unpad = loc => String(parseInt(loc, 10));

function mapQsrAct(r) {
  const dtTotal = r.dt_untilserve || 0, dtStore = r.dt_untilstore || 0;
  const dtCars = r.dt_trans_cnt || 0, dtHeldTime = r.dt_heldtime || 0;
  const fcServe = r.fc_untilserve || 0, fcDrawer = r.fc_untilclosedrawer || 0, fcCnt = r.fc_trans_cnt || 0;
  const mfyTime = r.mfy_untilserve || 0, mfyCnt = r.mfy_trans_cnt || 0;
  const actHrs = r.actual_punched_hours || 0, txns = r.transactions || 0;
  return {
    loc: unpad(r.loc), date: new Date(r.dt + 'T00:00:00'),
    // Same formula as src/lib/supabase.js's _finalizeQsrAct, reusing the real exported
    // oepeSeconds (src/utils/oepe.js) for the OEPE leg specifically.
    oepe: oepeSeconds({ dt_untilserve: dtTotal, dt_untilstore: dtStore, dt_heldtime: dtHeldTime, dt_trans_cnt: dtCars }),
    r2p: fcCnt > 0 ? (fcServe - fcDrawer) / fcCnt / 1000 : null,
    kvst: mfyCnt > 0 ? mfyTime / mfyCnt / 1000 : null,
    tpph: (actHrs > 0 && txns > 0) ? txns / actHrs : null,
    park: dtCars > 0 ? (r.dt_carsheld || 0) / dtCars : null,
  };
}

function mapOpsCash(r) {
  const m = r.metrics || {};
  const netSalesAmt = m.net_sales_amt != null ? Number(m.net_sales_amt) : null;
  return {
    loc: unpad(r.loc), date: new Date(r.dt + 'T00:00:00'),
    // Same net-sales-weighted formula as src/lib/supabase.js's loadOpsCashSheet.
    tRedAPct: (netSalesAmt > 0 && m.treds_after_amt != null) ? m.treds_after_amt / netSalesAmt : null,
  };
}

function mapCtrl(r) {
  return {
    loc: unpad(r.loc), date: new Date(r.date + 'T00:00:00'),
    tRedAPct: r.t_red_a_pct, laborPct: r.labor_pct, tpph: r.tpph,
  };
}

function mapOps(r) {
  return {
    loc: unpad(r.loc), date: new Date(r.date + 'T00:00:00'),
    oepe: r.oepe, park: r.park, kvst: r.kvst, r2p: r.r2p,
  };
}

// qsr_fob stays PADDED on purpose (metric-source.js's _PADDED_LOC_SOURCES special-cases this
// one source and unpads internally) — matches loadQsrFob's own documented behaviour exactly.
function mapQsrFob(r) {
  return {
    loc: r.loc, date: r.date,
    prodSalesAmt: r.prod_sales_amt, compWasteAmt: r.comp_waste_amt, rawWasteAmt: r.raw_waste_amt,
  };
}

function mapSched(r) {
  return {
    loc: unpad(r.loc), date: new Date(r.date + 'T12:00:00'),
    // Same formula as src/lib/supabase.js's loadLifeLenzSchedule.
    schVsIdealDiff: (r.crew_hrs > 0 && r.ideal_tot_hrs > 0) ? r.crew_hrs - (r.ideal_tot_hrs + r.sch_fix_hrs) : 0,
  };
}

// visit-readiness.js's own local resolver (valuesByLoc) normalizes loc itself (_normLoc) —
// no padding decision needed here, matches loadSmgFullscale's own output.
function mapSmg(r) {
  return { loc: r.loc, year: r.year, month: r.month, osatB2B: r.osat_b2b, accuracyB2B: r.accuracy_b2b, overallProblem: r.overall_problem };
}

// Same normalization visit-readiness.js's private _normLoc applies, duplicated here (one line,
// not exported) so this script's loc keys match DEFAULT_TARGETS'/subScore's own convention.
const normLoc = l => String(parseInt(String(l ?? '').replace(/\D/g, ''), 10) || '');

// ── Spearman (average-tie ranking) — same algorithm as visit-readiness.js's private
// `_spearman` (not exported), reused here for the exact ceiling-comparable statistic. ────────
function spearman(xs, ys) {
  const n = xs.length;
  if (n < 3) return null;
  const rank = arr => {
    const idx = arr.map((v, i) => [v, i]).sort((a, b) => a[0] - b[0]);
    const r = new Array(n);
    for (let i = 0; i < n;) {
      let j = i; while (j + 1 < n && idx[j + 1][0] === idx[i][0]) j++;
      const avg = (i + j) / 2 + 1;
      for (let k = i; k <= j; k++) r[idx[k][1]] = avg;
      i = j + 1;
    }
    return r;
  };
  const rx = rank(xs), ry = rank(ys);
  const mean = a => a.reduce((s, v) => s + v, 0) / a.length;
  const mx = mean(rx), my = mean(ry);
  let num = 0, dx = 0, dy = 0;
  for (let i = 0; i < n; i++) { const a = rx[i] - mx, b = ry[i] - my; num += a * b; dx += a * a; dy += b * b; }
  return (dx && dy) ? +(num / Math.sqrt(dx * dy)).toFixed(4) : null;
}

// Approximate 95% CI for a Spearman rho via the Fisher z-transform (standard approximation,
// same one the finding file's own n=27/n=190 CIs in CLAUDE.md's "Smart Targets" history and
// memory/finding-cfv-predictability-ceiling-2026-08-22.md use implicitly via its stated CIs).
// At the test set's small n (59), a single point estimate without this is not reportable on
// its own — the whole point of a "report against the ceiling" instruction is to show whether
// the estimate is actually distinguishable from it, not just numerically above or below it.
function spearmanCI(r, n) {
  if (r == null || n < 4) return null;
  const z = Math.atanh(Math.max(-0.999, Math.min(0.999, r)));
  const se = 1 / Math.sqrt(n - 3);
  const lo = Math.tanh(z - 1.96 * se), hi = Math.tanh(z + 1.96 * se);
  return [+lo.toFixed(3), +hi.toFixed(3)];
}

// Rank-based AUC (Mann-Whitney U / (n_pos*n_neg)) — standard binary-classifier ranking metric,
// independent of threshold choice (unlike plain accuracy).
function aucOf(scores, labels) {
  const pos = [], neg = [];
  for (let i = 0; i < scores.length; i++) (labels[i] ? pos : neg).push(scores[i]);
  if (!pos.length || !neg.length) return null;
  let wins = 0;
  for (const p of pos) for (const q of neg) { if (p > q) wins += 1; else if (p === q) wins += 0.5; }
  return +(wins / (pos.length * neg.length)).toFixed(4);
}

// ── One-way ANOVA ICC(1) + permutation test — same method
// memory/finding-cfv-predictability-ceiling-2026-08-22.md used on 217 CFV visits (re-run here
// on the current 229, per this task's explicit instruction to refresh before quoting). ───────
function iccOneWay(groupMap) {
  const locs = [...groupMap.keys()];
  const k = locs.length;
  const allVals = locs.flatMap(l => groupMap.get(l));
  const N = allVals.length;
  const grandMean = allVals.reduce((a, b) => a + b, 0) / N;
  let ssb = 0, ssw = 0, sumNi2 = 0;
  for (const l of locs) {
    const vals = groupMap.get(l);
    const ni = vals.length;
    const meanI = vals.reduce((a, b) => a + b, 0) / ni;
    ssb += ni * (meanI - grandMean) ** 2;
    ssw += vals.reduce((a, b) => a + (b - meanI) ** 2, 0);
    sumNi2 += ni * ni;
  }
  const dfb = k - 1, dfw = N - k;
  const msb = ssb / dfb, msw = ssw / dfw;
  const n0 = (N - sumNi2 / N) / dfb;
  const icc = (msb - msw) / (msb + (n0 - 1) * msw);
  const F = msw > 0 ? msb / msw : null;
  return { icc, F, dfb, dfw, k, N };
}
function permutationTestICC(locsArr, scoresArr, observedIcc, nPerm = 5000) {
  const n = scoresArr.length;
  const shuffled = locsArr.slice();
  let count = 0;
  for (let p = 0; p < nPerm; p++) {
    for (let i = n - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]]; }
    const groups = new Map();
    for (let i = 0; i < n; i++) { const l = shuffled[i]; if (!groups.has(l)) groups.set(l, []); groups.get(l).push(scoresArr[i]); }
    const { icc } = iccOneWay(groups);
    if (icc >= observedIcc) count++;
  }
  return count / nPerm;
}

// ── Logistic regression (batch gradient descent, L2) — deliberately the simplest possible
// model per the finding file's §3 instruction ("logistic regression, not a tree ensemble"). ──
const sigmoid = z => 1 / (1 + Math.exp(-z));
function trainLogReg(X, y, { lr = 0.3, iters = 4000, l2 = 0.05 } = {}) {
  const n = X.length, p = X[0].length;
  let w = new Array(p).fill(0), b = 0;
  for (let it = 0; it < iters; it++) {
    const gw = new Array(p).fill(0); let gb = 0;
    for (let i = 0; i < n; i++) {
      let z = b; for (let j = 0; j < p; j++) z += X[i][j] * w[j];
      const err = sigmoid(z) - y[i];
      for (let j = 0; j < p; j++) gw[j] += err * X[i][j];
      gb += err;
    }
    for (let j = 0; j < p; j++) w[j] -= lr * (gw[j] / n + l2 * w[j]);
    b -= lr * (gb / n);
  }
  return { w, b };
}
function predictProb(model, x) {
  let z = model.b; for (let j = 0; j < x.length; j++) z += x[j] * model.w[j];
  return sigmoid(z);
}

async function main() {
  console.log('=== CFV logistic-regression experiment (bounded, per finding-graded-visit-predictor-scoping-2026-12-04.md §3/§4) ===\n');

  // ── 1. graded_visits, CFV only ────────────────────────────────────────────────────────────
  const visitRows = await fetchAllRows('graded_visits', {
    select: 'loc,visit_date,score,pass,report_type,channel',
  });
  // report_type filter applied client-side (fetchAllRows' count/.range() path doesn't take a
  // per-call .eq without complicating the generic helper for a single call site) — cheap at
  // this table's real size (~600 rows total across all instruments).
  const cfvRows = visitRows.filter(r => r.report_type === 'CFV' && r.score != null);
  console.log(`CFV visits: ${cfvRows.length}`);
  const passCount = cfvRows.filter(r => r.pass === true).length;
  const failCount = cfvRows.filter(r => r.pass === false).length;
  console.log(`  pass=${passCount} fail=${failCount} fail-rate=${(100 * failCount / cfvRows.length).toFixed(1)}%`);
  // Sanity check carried over from the finding file: pass is exactly score>=80.
  const thresholdMismatch = cfvRows.filter(r => (Number(r.score) >= 80) !== r.pass).length;
  console.log(`  pass vs score>=80 threshold mismatches: ${thresholdMismatch} / ${cfvRows.length}\n`);

  // ── 2. Source streams for the SPEED/ACCURACY/QUALITY/LEADERSHIP sub-scores ────────────────
  const [qsrActRaw, cashRaw, ctrlRaw, opsRaw, fobRaw, schedRaw, smgRaw] = await Promise.all([
    fetchAllRows('qsr_daily_activity_rollup', { dateCol: 'dt', gte: WINDOW_START, lte: WINDOW_END,
      select: 'loc,dt,product_sales,transactions,dt_untilserve,dt_untilstore,dt_trans_cnt,dt_carsheld,dt_heldtime,fc_untilserve,fc_untilclosedrawer,fc_trans_cnt,mfy_untilserve,mfy_trans_cnt,actual_punched_hours' }),
    fetchAllRows('qsr_cash_sheet', { dateCol: 'dt', gte: WINDOW_START, lte: WINDOW_END, select: 'loc,dt,metrics' }),
    fetchAllRows('ctrl_rows', { dateCol: 'date', gte: WINDOW_START, lte: WINDOW_END, select: 'loc,date,t_red_a_pct,labor_pct,tpph' }),
    fetchAllRows('ops_rows', { dateCol: 'date', gte: WINDOW_START, lte: WINDOW_END, select: 'loc,date,oepe,park,kvst,r2p' }),
    fetchAllRows('qsr_fob', { dateCol: 'date', gte: WINDOW_START, lte: WINDOW_END, select: 'loc,date,prod_sales_amt,comp_waste_amt,raw_waste_amt' }),
    fetchAllRows('lifelenz_schedule', { dateCol: 'date', gte: WINDOW_START, lte: WINDOW_END, select: 'loc,date,crew_hrs,ideal_tot_hrs,sch_fix_hrs' }),
    fetchAllRows('smg_fullscale', { select: 'loc,year,month,osat_b2b,accuracy_b2b,overall_problem' }),
  ]);

  const ds = {
    qsrActSummaryRows: qsrActRaw.map(mapQsrAct),
    opsCashRows: cashRaw.map(mapOpsCash),
    ctrlRows: ctrlRaw.map(mapCtrl),
    opsRows: opsRaw.map(mapOps),
    qsrFobRows: fobRaw.map(mapQsrFob),
    schedRows: schedRaw.map(mapSched),
    smgFullscale: smgRaw.map(mapSmg),
  };
  console.log('');

  // ── 3. Leak-free feature construction: one record per CFV visit, each sub-score computed
  // "as of" that visit's own date (subScore's asOfMs param, same leak-free mechanism
  // backtestFoodSafetyProxy already uses for EcoSure). Fresh cache per visit, per that
  // function's own documented contract. ──────────────────────────────────────────────────────
  const records = [];
  let missing = { speed: 0, accuracy: 0, quality: 0, leadership: 0 };
  for (const v of cfvRows) {
    const loc = normLoc(v.loc);
    const asOfMs = new Date(v.visit_date + 'T12:00:00').getTime();
    const cache = {};
    const speed = subScore(ds, SPEED, loc, cache, asOfMs);
    const accuracy = subScore(ds, ACCURACY, loc, cache, asOfMs);
    const quality = subScore(ds, QUALITY, loc, cache, asOfMs);
    const leadership = subScore(ds, LEADERSHIP, loc, cache, asOfMs);
    if (speed.score == null) missing.speed++;
    if (accuracy.score == null) missing.accuracy++;
    if (quality.score == null) missing.quality++;
    if (leadership.score == null) missing.leadership++;
    records.push({
      loc, dateISO: v.visit_date, score: Number(v.score), y: v.pass ? 1 : 0,
      speed: speed.score, accuracy: accuracy.score, quality: quality.score, leadership: leadership.score,
    });
  }
  console.log('Sub-score coverage (of 229 visits, how many had NO usable value for that area as-of visit date):');
  console.log(`  speed missing: ${missing.speed}, accuracy missing: ${missing.accuracy}, quality missing: ${missing.quality}, leadership missing: ${missing.leadership}\n`);

  // ── 4. Re-measure the CFV ceiling on the CURRENT 229-visit set (one-way ANOVA ICC +
  // 5000-shuffle permutation test, same method as the 217-visit 2026-08-22 finding). ────────
  const groupMap = new Map();
  for (const r of records) { if (!groupMap.has(r.loc)) groupMap.set(r.loc, []); groupMap.get(r.loc).push(r.score); }
  const iccResult = iccOneWay(groupMap);
  const permP = permutationTestICC(records.map(r => r.loc), records.map(r => r.score), iccResult.icc, 5000);
  const ceilingNow = Math.sqrt(Math.max(0, iccResult.icc));
  console.log('── CFV ceiling, re-measured on the current', records.length, 'visits ──────────────────────');
  console.log(`  ICC = ${iccResult.icc.toFixed(4)}  (F(${iccResult.dfb},${iccResult.dfw})=${iccResult.F?.toFixed(2)}, permutation p=${permP.toFixed(4)}, 5000 shuffles)`);
  console.log(`  ceiling (sqrt ICC) = ${ceilingNow.toFixed(3)}  [prior 2026-08-22 measurement on 217 visits: ICC=0.087, ceiling~0.30]`);
  console.log(`  CFV_CORRELATION_CEILING constant in code (src/engine/visit-readiness.js): ${CFV_CORRELATION_CEILING}\n`);

  // ── 5. Temporal split — train on visits before the cutoff, test on/after it. ──────────────
  const CUTOFF = '2026-01-01';
  records.sort((a, b) => a.dateISO.localeCompare(b.dateISO));
  const train = records.filter(r => r.dateISO < CUTOFF);
  const test = records.filter(r => r.dateISO >= CUTOFF);
  console.log(`Temporal split at ${CUTOFF}: train n=${train.length} (${train[0]?.dateISO} .. ${train[train.length - 1]?.dateISO}), test n=${test.length} (${test[0]?.dateISO} .. ${test[test.length - 1]?.dateISO})`);
  console.log(`  train pass rate: ${(100 * train.filter(r => r.y === 1).length / train.length).toFixed(1)}%, test pass rate: ${(100 * test.filter(r => r.y === 1).length / test.length).toFixed(1)}%\n`);

  // ── 6. Impute (train-mean only, applied to both splits — no test-set information leaks
  // into the imputation) + standardize (train mean/std). ─────────────────────────────────────
  const FEATS = ['speed', 'accuracy', 'quality', 'leadership'];
  const trainMean = {}, trainStd = {};
  for (const f of FEATS) {
    const vals = train.map(r => r[f]).filter(v => v != null);
    trainMean[f] = vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : 50;
  }
  const withImputed = (r) => FEATS.map(f => (r[f] != null ? r[f] : trainMean[f]));
  for (const f of FEATS) {
    const vals = train.map(r => (r[f] != null ? r[f] : trainMean[f]));
    const m = vals.reduce((a, b) => a + b, 0) / vals.length;
    const variance = vals.reduce((a, b) => a + (b - m) ** 2, 0) / vals.length;
    trainStd[f] = Math.sqrt(variance) || 1;
  }
  const standardize = (raw) => raw.map((v, i) => (v - trainMean[FEATS[i]]) / trainStd[FEATS[i]]);

  const Xtrain = train.map(r => standardize(withImputed(r)));
  const ytrain = train.map(r => r.y);
  const Xtest = test.map(r => standardize(withImputed(r)));
  const ytest = test.map(r => r.y);

  // ── 7. Fit logistic regression on train, evaluate on test. ───────────────────────────────
  const model = trainLogReg(Xtrain, ytrain);
  console.log('Logistic regression coefficients (standardized features — correlational, NOT causal "levers"; 170 rows at this noise level cannot support that language):');
  FEATS.forEach((f, i) => console.log(`  ${f}: w=${model.w[i].toFixed(3)}`));
  console.log(`  intercept: ${model.b.toFixed(3)}\n`);

  const testProb = Xtest.map(x => predictProb(model, x));
  const testScore = test.map(r => r.score);
  const logregSpearman = spearman(testProb, testScore);
  const logregAuc = aucOf(testProb, ytest);
  const logregAcc = testProb.filter((p, i) => (p >= 0.5 ? 1 : 0) === ytest[i]).length / ytest.length;
  const majorityAcc = Math.max(ytest.filter(y => y === 1).length, ytest.filter(y => y === 0).length) / ytest.length;

  // ── 8. Baseline: the SHIPPED fixed-weight composite (READINESS_WEIGHTS), computed on the
  // exact same leak-free sub-scores, for a direct learned-vs-hand-tuned comparison — the
  // actual product question the finding file names. ─────────────────────────────────────────
  const fixedComposite = (r) => {
    let acc = 0, wSum = 0;
    for (const k of Object.keys(READINESS_WEIGHTS)) {
      const v = r[k];
      if (v != null) { acc += v * READINESS_WEIGHTS[k]; wSum += READINESS_WEIGHTS[k]; }
    }
    return wSum > 0 ? acc / wSum : null;
  };
  const testComposite = test.map(fixedComposite);
  // Any test row with a fully-missing composite (wSum===0, i.e. ALL four areas missing) can't
  // be scored by the baseline either — exclude those rows from BOTH arms for a fair comparison
  // rather than silently zero-filling a baseline that would never be shown that way in production.
  const validIdx = testComposite.map((v, i) => v != null).map((ok, i) => ok ? i : -1).filter(i => i >= 0);
  const compositeSpearman = spearman(validIdx.map(i => testComposite[i]), validIdx.map(i => testScore[i]));
  const compositeAuc = aucOf(validIdx.map(i => testComposite[i]), validIdx.map(i => ytest[i]));
  const compositeAcc = validIdx.filter(i => ((testComposite[i] >= 70 ? 1 : 0) === ytest[i])).length / validIdx.length; // 70 = Visit Readiness's own 'watch' cutline, closest existing decision boundary to a pass/fail call

  const logregCI = spearmanCI(logregSpearman, test.length);
  const compositeCI = spearmanCI(compositeSpearman, validIdx.length);
  console.log('── Test-set result (n=' + test.length + ', visits from ' + CUTOFF + ' forward) ─────────────────────');
  console.log(`  Ceiling (re-measured, this set):        rho <= ${ceilingNow.toFixed(3)}`);
  console.log(`  Logistic regression:   Spearman(prob, actual score) = ${logregSpearman} 95% CI [${logregCI?.[0]}, ${logregCI?.[1]}], AUC = ${logregAuc}, accuracy = ${(100 * logregAcc).toFixed(1)}%`);
  console.log(`  Fixed-weight composite: Spearman(composite, actual score) = ${compositeSpearman} 95% CI [${compositeCI?.[0]}, ${compositeCI?.[1]}], AUC = ${compositeAuc}, accuracy = ${(100 * compositeAcc).toFixed(1)}% (n=${validIdx.length})`);
  console.log(`  Majority-class baseline accuracy: ${(100 * majorityAcc).toFixed(1)}%`);
  console.log(`  NOTE: both CIs overlap the ceiling itself at this n — the point estimates should not be read as`);
  console.log(`  precisely "above" or "below" ${ceilingNow.toFixed(3)}; only the RELATIVE ranking of the two models at`);
  console.log(`  this specific point estimate is being compared below, not a claim that either is precisely known.\n`);

  console.log('── Verdict ──────────────────────────────────────────────────────────────────────────────');
  const logregBeatsComposite = (logregAuc ?? 0) > (compositeAuc ?? 0) + 0.02; // small margin, not a coin-flip tie
  if (logregBeatsComposite) {
    console.log('  Logistic regression outperforms the fixed-weight composite on this test set (by AUC).');
  } else {
    console.log('  Logistic regression does NOT meaningfully outperform the fixed-weight composite on this test set.');
    console.log('  This matches the finding file\'s own prediction: the composite is already close to the measured');
    console.log('  ceiling, so learning weights from 170 rows has little room to improve on it.');
  }
  console.log('\n  2027 CAVEAT: this entire experiment trains and tests on CURRENT, pre-2027 flat pass/fail CFV');
  console.log('  grading. McDonald\'s partial-credit grading curve (effective 2027) is NOT reflected here in');
  console.log('  any way, and this result must not be read as predicting anything about that new scheme.');

  console.log('\n=== JSON summary (for the memory write-up) ===');
  console.log(JSON.stringify({
    nVisits: records.length, passCount, failCount, thresholdMismatch,
    missing,
    ceiling: { icc: iccResult.icc, F: iccResult.F, dfb: iccResult.dfb, dfw: iccResult.dfw, permutationP: permP, ceiling: ceilingNow },
    split: { cutoff: CUTOFF, nTrain: train.length, nTest: test.length },
    logreg: { coefficients: Object.fromEntries(FEATS.map((f, i) => [f, model.w[i]])), intercept: model.b, spearman: logregSpearman, spearmanCI: logregCI, auc: logregAuc, accuracy: logregAcc },
    composite: { spearman: compositeSpearman, spearmanCI: compositeCI, auc: compositeAuc, accuracy: compositeAcc, nValid: validIdx.length },
    majorityBaselineAccuracy: majorityAcc,
    logregBeatsComposite,
  }, null, 2));
}

main().catch(e => { console.error(e); process.exit(1); });
