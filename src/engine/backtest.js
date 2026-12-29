// @ts-nocheck
import { addD, dKey, dowOf } from '../utils/date.js';
import { isHoliday, getHolidayAdj } from '../utils/holidays.js';
import { DEFAULT_TARGETS, DEFAULT_MODEL_ASSIGNMENTS, DEF_SETTINGS, MODEL_ASSIGNMENT_KEY, STORE_NAMES, activeStoreLocs } from '../constants.js';
import { forecastDay, getModelAssignment, saveModelOverride, compute6wk, calcOpsF, getDOWTrend,
  effectivePlusUp, fetchLY, getStoreOrg, getDOWSpecificTrend, getWxAdj, _masgnInvalidate } from '../engine/forecast.js';
import { TH } from '../utils/fmt.js';
import { metricSeries } from './metric-source.js';
import { businessDate } from './swing-feed.js';
import { median, mad } from './smart-targets.js';

// Measured anomaly test (v4.924) — replaces "is this day tagged?" with "does this day's actual
// sales look like an outlier for its own day-of-week," per owner directive: tagging an event is
// informational, never itself a reason to drop a day from calibration/grading — only a genuinely
// anomalous sales day should be excluded. Same median ± k·MAD test used throughout this codebase
// (robustBaseline, fetchLY) for the identical purpose, computed once per store from its own
// history so every consumer below (grid search, model-assignment eligibility, displayed period
// MAPE) shares one measured test instead of three separate tag lookups.
function _buildDowAnomalyBands(rows, k = 3) {
  const groups = {};
  for (const r of (rows || [])) { if (!(r.sales > 0)) continue; const d = dowOf(r.date); (groups[d] = groups[d] || []).push(r.sales); }
  const bands = {};
  for (const d of Object.keys(groups)) {
    const vals = groups[d]; const med = median(vals), md = mad(vals, med);
    bands[d] = md > 0 ? { med, thr: 1.4826 * md * k } : null;
  }
  return bands;
}
function _isMeasuredSalesAnomaly(bands, r) {
  const band = bands[dowOf(r.date)];
  return !!band && r.sales > 0 && Math.abs(r.sales - band.med) > band.thr;
}

// CALIBRATE STORE — Per-store grid search for optimal forecast params
// v4.195 rewrite: previously the grid search's evaluation formula was a
// simplified standalone reimplementation that omitted holiday adjustment,
// DOW-specific trend blending, event registry impact, and the plus-up
// factor — all of which the REAL forecastDay pipeline applies. This meant
// "lowest MAPE found by calibration" was never actually lowest MAPE against
// what the app produces in practice; a parameter combo could win the
// simplified search and then score WORSE once routed through the real
// pipeline (this is what surfaced the bug: Dialed-In scored worst of all
// models once the Forecast Accuracy Report started honestly backtesting it
// through forecastDay instead of reading a stale settings snapshot).
// Fix: extend the once-per-row precompute to also capture the missing
// parameter-independent pieces (they don't depend on lyW/opsMult/t2/t6, so
// precomputing them once is still cheap — same strategy as before, just
// more complete), then use one shared evalForecast() for both the grid
// search AND the post-search period-MAPE display (previously a SECOND,
// separately-hand-written formula with its own bug: lyW was applied as
// ly*lyW + ly*(1-lyW), using `ly` on both sides instead of `ly` and
// `distDOWAvg` — making lyW completely inert in the displayed 6W/4W/2W/1W
// numbers. Sharing one formula closes that bug for free.)
// Grid: 30,976 combos (was 540) — empirically benchmarked at 540, ~22K,
// and 446K combos on a representative store; best MAPE converged to the
// SAME value (~7.3-7.9%) at every grid size tested. That's evidence the
// formula fix above drives the accuracy gain, not grid density, so the
// final size favors speed: ~13x denser than the original 540 at near-zero
// added cost (~6s for the full 27-store district, vs ~93s measured at the
// aggressive 446K tier that was tested and rejected). Row thresholds raised
// 45→60 / 40→50 anyway as cheap insurance (no proof this was a real risk on
// synthetic testing, but negligible cost either way).
// detectCleanDataStart (v4.195) — generic, automatic detection of where a
// store's "bad early data" period ends, for stores flagged recentOnly:true
// in DEFAULT_MODEL_ASSIGNMENTS (currently Elgin, Mossy Head, Tishomingo,
// Ponce de Leon). Built because a fixed-day buffer approach was tried first
// and found to be wrong: it conflated "days since history began" with "days
// since bad data ended," producing an incorrect boundary that still left
// contaminated LY-lookback comparisons inside the eval window (confirmed via
// direct testing — see session notes). This generic version works for any
// current or future recentOnly-flagged store with no per-store hardcoded
// date, satisfying the original ask that future anomalous/new locations get
// the same treatment automatically.
//
// Combines two complementary signals, since neither alone is sufficient:
//   1. Within-week coefficient of variation (CV) — catches CHAOTIC bad data
//      (random/wild day-to-day swings unrelated to real DOW patterns).
//   2. Level-shift vs. the presumed-clean recent half's mean — catches
//      SYSTEMATIC bias (smoothly wrong but consistently so, e.g. a different
//      POS system under-reporting by a fixed percentage — confirmed via
//      testing that signal #1 alone completely misses this failure mode).
// Both were individually validated against realistic seasonal+holiday
// volatility (30% sinusoidal swing + periodic spike weeks) to confirm
// neither false-positives on normal retail patterns and incorrectly
// declares healthy data "bad." Returns null — meaning NO restriction is
// applied — whenever detection isn't confident, by design: a missed
// detection just means a recentOnly-flagged store gets the same treatment
// as before (no worse than today), while a false positive could needlessly
// discard genuinely good calibration data. Caller should always treat null
// as "do nothing," never as an error.
function detectCleanDataStart(rows, opts={}){
  const minStableWeeks = opts.minStableWeeks ?? 8; // ~2 months sustained stability required
  const cvThresholdMult = opts.cvThresholdMult ?? 2.5;
  const levelShiftThreshold = opts.levelShiftThreshold ?? 0.35; // 35% off reference mean
  if(!rows||rows.length<minStableWeeks*7*2) return null; // not enough data to assess confidently

  const buckets=[];
  for(let i=0;i+7<=rows.length;i+=7){
    const chunk=rows.slice(i,i+7).map(r=>r.sales);
    const mean=chunk.reduce((a,b)=>a+b,0)/chunk.length;
    const variance=chunk.reduce((a,b)=>a+(b-mean)**2,0)/chunk.length;
    const cv=mean>0?Math.sqrt(variance)/mean:Infinity;
    buckets.push({startIdx:i,startDate:rows[i].date,cv,mean});
  }
  const allCVs=buckets.map(b=>b.cv).filter(v=>isFinite(v)).sort((a,b)=>a-b);
  if(!allCVs.length) return null;
  const medianCV=allCVs[Math.floor(allCVs.length/2)];
  const cvOk=medianCV*cvThresholdMult;

  // Reference mean drawn from the LATER half of history — matches the
  // documented pattern for all currently-flagged stores (bad early, clean
  // recent), not a generic "anomaly anywhere" detector.
  const refBuckets=buckets.slice(Math.floor(buckets.length/2));
  const refMean=refBuckets.length?refBuckets.reduce((a,b)=>a+b.mean,0)/refBuckets.length:0;

  for(let i=0;i<=buckets.length-minStableWeeks;i++){
    const window=buckets.slice(i,i+minStableWeeks);
    const cvPass=window.every(b=>b.cv<=cvOk);
    const levelPass=window.every(b=>refMean>0&&Math.abs(b.mean-refMean)/refMean<=levelShiftThreshold);
    if(cvPass&&levelPass) return {cleanStart:buckets[i].startDate,medianCV,cvOk,refMean,bucketIdx:i};
  }
  return null; // no confident stable point found — apply no restriction
}

// ════════════════════════════════════════════════════════════════════════════════
// MODEL ASSIGNMENT BACKTEST ENGINE  (v4.196)
// ════════════════════════════════════════════════════════════════════════════════
// Standalone, re-runnable function that determines the optimal forecast model
// (DOW, AE, EWMA, DI) for every store × horizon (weekly / monthly / yearly)
// using the live forecastDay pipeline with its 8th-arg forceModel override.
//
// Writing results to MODEL_ASSIGNMENT_KEY (same localStorage key as manual
// overrides). Existing entries with no .backtestDate are treated as user-made
// manual overrides and are left untouched — the user's deliberate choice is
// always preserved over an automated result.
//
// Windows:
//   weekly  = last 12 weeks of actuals   (minN ≥ 14 valid rows)
//   monthly = last 26 weeks of actuals   (minN ≥ 28 valid rows)
//   yearly  = full history, capped at    (minN ≥ 80 valid rows)
//             400 most-recent rows
//
// Exclusions (mirrors calibrateStore): holidays, userEvent-tagged days,
// last 14 days (too recent for clean LY-lookback), zero/negative sales,
// future dates. recentOnly stores get their _windowStart guard applied.
//
// MAPE is a trimmed mean (v4.204) — the worst ~5% of individual-day errors
// are excluded before averaging (min sample guards apply). A single
// contaminated day (data-entry error, unflagged closure, a bad-data period
// recentOnly didn't fully exclude) otherwise blows the average into
// nonsensical territory for every model equally, which isn't a model
// failure and shouldn't decide the winner. Trimming is surfaced in the
// evidence ref whenever it fires — never hidden.
//
// onProgress(info) fires at each yield point:
//   {storesDone, storesTotal, storeName, hz, model, status}
// ─────────────────────────────────────────────────────────────────────────────
// `locs` (RBAC audit finding, 2026-12-05): the caller's own RLS/View-As-Role-scoped store list
// (labor-tools.js's ModelAssignmentPanel derives it from its `stores` prop). Without this param
// the backtest defaulted to every store in the company regardless of who triggered it -- a
// Patch-tier Area Supervisor or District-tier OM (both have analytics.forecasting) could run a
// bulk backtest that overwrote live model-assignment winners for stores entirely outside their
// own scope. Defaults to the full company only when no `locs` is passed, so any other hypothetical
// caller keeps today's behavior rather than silently losing results.
async function runModelAssignmentBacktest(ds, settings, userEvents, onProgress, locs) {
  if (!ds || !ds.laborRows || !ds.laborRows.length) return null;

  const LOCS = (locs && locs.length ? locs : activeStoreLocs())
    .sort((a,b)=>(STORE_NAMES[a]||a).localeCompare(STORE_NAMES[b]||b));
  const HORIZONS = [
    {id:'weekly',  lookbackWeeks:12,  minN:14,  label:'Weekly'},
    {id:'monthly', lookbackWeeks:26,  minN:28,  label:'Monthly'},
    {id:'yearly',  lookbackWeeks:null,minN:80,  label:'Yearly'},
  ];
  // 'simple' (v4.532): the trailing-average family that won the Smart Targets
  // period-total backtest, now competing per store/horizon on held-out daily
  // actuals through the identical forecastDay pipeline. Engineered models stay in
  // the pool — nothing is removed; the winner is whatever the data picks.
  const MODELS_TO_TEST = ['dow','ae','ewma','di','simple'];

  const now        = new Date();
  const cutoff14   = new Date(now.getTime() - 14*864e5);
  const runDateStr = now.toISOString().slice(0,10);

  const allResults = {}; // {loc → {hz → result}}
  const changes    = [];
  let storesDone   = 0;

  for (const loc of LOCS) {
    const storeName = STORE_NAMES[loc] || loc;
    allResults[loc] = {};

    // ── Deduplicated, date-sorted rows for this store ─────────────────────
    const seen = new Set();
    const storeRows = (ds.laborRows||[]).filter(r => {
      if (String(r.loc) !== String(loc) || r.sales <= 0) return false;
      const k = dKey(r.date); if (seen.has(k)) return false; seen.add(k); return true;
    });
    storeRows.sort((a,b) => a.date - b.date);

    const tgt            = (ds.targets && ds.targets[loc]) || DEFAULT_TARGETS[loc] || {};
    const settingsUev    = {...settings, _userEvents: userEvents||{}};
    const hasDI          = !!(settings.dialedInEnabled && settings.dialedIn && settings.dialedIn[loc]);
    const _dowBands      = _buildDowAnomalyBands(storeRows);

    // ── recentOnly window guard (mirrors calibrateStore exactly) ──────────
    const _mAssign    = DEFAULT_MODEL_ASSIGNMENTS[loc];
    const _recentOnly = !!(_mAssign && _mAssign.recentOnly);
    let   _windowStart = null;
    if (_recentOnly && storeRows.length) {
      const _det = detectCleanDataStart(storeRows);
      // Same 385+14-day margin as calibrateStore: keeps LY-lookbacks from any
      // eval row landing in the contaminated early-data zone.
      if (_det) _windowStart = addD(_det.cleanStart, 399);
    }

    for (const hz of HORIZONS) {
      // ── Build date window ───────────────────────────────────────────────
      const windowFloor = hz.lookbackWeeks
        ? new Date(now.getTime() - hz.lookbackWeeks * 7 * 864e5)
        : (storeRows.length ? storeRows[0].date : new Date(now.getTime() - 5*365*864e5));

      const eligibleRows = storeRows.filter(r => {
        if (r.date < windowFloor)            return false;
        if (r.date >= cutoff14)              return false; // too recent for clean LY
        if (isHoliday(r.date))              return false;
        if (_isMeasuredSalesAnomaly(_dowBands, r)) return false; // measured, not tagged
        if (_windowStart && r.date < _windowStart) return false;
        return true;
      });
      // Yearly: cap at 400 most-recent (same as calibrateStore)
      const evalRows = hz.id === 'yearly' ? eligibleRows.slice(-400) : eligibleRows;

      if (evalRows.length < hz.minN) {
        if (onProgress) onProgress({
          storesDone, storesTotal:LOCS.length, storeName,
          hz:hz.id, model:'—', status:`skip (${evalRows.length}<${hz.minN} rows)`
        });
        continue;
      }

      // ── Test each model via forecastDay forceModel ─────────────────────
      const modelMapes = {};
      const modelNs    = {};
      const modelTrims = {};

      for (const model of MODELS_TO_TEST) {
        if (model === 'di' && !hasDI) continue; // DI not calibrated for this store

        if (onProgress) onProgress({
          storesDone, storesTotal:LOCS.length, storeName,
          hz:hz.id, model, status:'running'
        });

        // Collect individual APE values rather than a running sum — needed
        // to trim outliers before averaging. MAPE is well-known to be
        // sensitive to single catastrophic days (data-entry errors,
        // unflagged closures, a contaminated period that recentOnly's
        // detectCleanDataStart didn't fully exclude). A raw mean lets one
        // bad day blow the result into nonsensical territory (300%+) even
        // when every other day is well-forecasted — that's a data-quality
        // artifact, not a model failure, and shouldn't decide the winner.
        const apes = [];

        for (let i = 0; i < evalRows.length; i++) {
          const row = evalRows[i];
          try {
            // forecastDay's 8th arg (forceModel) bypasses getModelAssignment entirely,
            // running the named model through the IDENTICAL pipeline every production
            // forecast uses — no duplicated math that could silently drift over time.
            const fc = forecastDay(loc, row.date, ds, settingsUev, null, tgt, hz.id, model);
            if (fc && fc.forecast > 0 && row.sales > 0) {
              apes.push(Math.abs(row.sales - fc.forecast) / row.sales * 100);
            }
          } catch(e) { /* skip rows where model can't produce a number */ }

          // Yield every 80 rows so the UI stays responsive
          if (i % 80 === 79) await new Promise(r => setTimeout(r, 0));
        }

        const cnt = apes.length;
        // Trim only the worst (highest-error) days — asymmetric on purpose,
        // since legitimate forecast noise on the low end shouldn't be
        // discarded, only catastrophic single-day misses. Minimum sample
        // guards keep small windows (e.g. yearly for a new store) from
        // being trimmed into meaninglessness.
        let trimmedN = 0;
        if (cnt > 0) {
          apes.sort((a,b)=>a-b);
          trimmedN = cnt>=20 ? Math.ceil(cnt*0.05) : (cnt>=10 ? 1 : 0);
        }
        const keptApes = trimmedN>0 ? apes.slice(0, cnt-trimmedN) : apes;
        const sumAPE = keptApes.reduce((a,b)=>a+b,0);

        // Require at least 40 % of minN to have produced valid forecasts
        const minValid = Math.max(6, Math.ceil(hz.minN * 0.40));
        if (cnt >= minValid) {
          modelMapes[model] = +(sumAPE / keptApes.length).toFixed(2);
          modelNs[model]    = cnt;
          modelTrims[model] = trimmedN;
        }

        await new Promise(r => setTimeout(r, 0)); // yield between models
      }

      // ── Pick winner ─────────────────────────────────────────────────────
      const validModels = Object.keys(modelMapes);
      if (!validModels.length) continue;

      const winner     = validModels.reduce((best,m) => modelMapes[m] < modelMapes[best] ? m : best);
      const winnerMape = modelMapes[winner];
      const winnerN    = modelNs[winner];
      const winnerTrim = modelTrims[winner]||0;

      // Human-readable evidence string (top 3 models by MAPE)
      const ranked   = [...validModels].sort((a,b) => modelMapes[a] - modelMapes[b]);
      const refParts = ranked.slice(0,3).map(m => `${m.toUpperCase()} ${modelMapes[m]}%`);
      // Surface trimming transparently — never hide that outlier days were
      // excluded, since a high trim count is itself a data-quality signal
      // worth a human noticing, not something to quietly smooth over.
      const trimNote = winnerTrim>0 ? ` (${winnerTrim} outlier day${winnerTrim!==1?'s':''} excluded)` : '';
      const ref      = `🔄 BT ${runDateStr}: ${refParts.join(' · ')} (n=${winnerN})${trimNote}`;

      allResults[loc][hz.id] = {
        model: winner, mape: winnerMape, ref, n: winnerN, trimmed: winnerTrim,
        modelMapes, backtestDate: runDateStr,
      };
    }

    storesDone++;
    await new Promise(r => setTimeout(r, 0));
    if (onProgress) onProgress({
      storesDone, storesTotal:LOCS.length, storeName,
      hz:'done', model:'—', status:'done'
    });
  }

  // ── Persist results → MODEL_ASSIGNMENT_KEY ─────────────────────────────
  // Rules:
  //   • Entries with no .backtestDate = manual user override → skip (preserve)
  //   • Entries with    .backtestDate = prior backtest result → overwrite
  //   • Entries absent from localStorage = default assignment  → write result
  const existing = (()=>{try{return JSON.parse(localStorage.getItem(MODEL_ASSIGNMENT_KEY)||'{}')}catch{return{}}})();
  const merged   = {...existing};
  let changedCount = 0;

  for (const loc of LOCS) {
    if (!allResults[loc]) continue;
    for (const hz of HORIZONS) {
      const newResult = allResults[loc][hz.id];
      if (!newResult) continue;

      const existingEntry = merged[loc] && merged[loc][hz.id];

      // Preserve deliberate manual overrides (written by saveModelOverride, no backtestDate)
      if (existingEntry && !existingEntry.backtestDate) continue;
      // Preserve Period-Total Scoreboard applications on the Monthly/Yearly locks:
      // those are judged on the TOTAL (the right metric for a lock), so a later
      // daily-graded re-run must NOT silently clobber them back to daily-optimal.
      // Re-applying the Scoreboard (or a manual override / reset) still updates them.
      if (existingEntry && existingEntry.periodTotal && hz.id !== 'weekly') continue;

      // Track assignment changes for the summary card
      const priorModel =
        (existingEntry && existingEntry.model) ||
        (DEFAULT_MODEL_ASSIGNMENTS[loc] && DEFAULT_MODEL_ASSIGNMENTS[loc][hz.id] && DEFAULT_MODEL_ASSIGNMENTS[loc][hz.id].model) ||
        'dow';
      if (priorModel !== newResult.model) {
        changes.push({
          loc, storeName: STORE_NAMES[loc]||loc,
          hz: hz.id, from: priorModel, to: newResult.model,
          mape: newResult.mape,
        });
        changedCount++;
      }

      if (!merged[loc]) merged[loc] = {};
      merged[loc][hz.id] = newResult;
    }
  }

  // Persist, then invalidate forecast.js's in-memory assignment cache so
  // getModelAssignment re-reads the fresh winners immediately. (Previously this
  // did `_masgnCache=merged`, but _masgnCache is module-private to forecast.js and
  // not imported here — in an ES module that assignment throws a ReferenceError
  // that the try/catch silently swallowed, leaving the whole app serving STALE /
  // DEFAULT assignments until a full page reload. That's why a backtest could
  // report "65 → SIMPLE" while the table and every live forecast still showed AE.)
  try { localStorage.setItem(MODEL_ASSIGNMENT_KEY, JSON.stringify(merged)); } catch(e) {}
  _masgnInvalidate();

  return { results:allResults, changes, changedCount, runDate:runDateStr };
}

async function calibrateStore(loc, ds, settings, onProgress) {
  try{
  // Phase 1: Gather deduplicated rows
  //
  // DELIBERATELY ds.laborRows, NOT the metric-source resolver. v4.904 changed this to
  // metricSeries('sales') to fix the Dialed-In 1W/2W trend columns and BROKE CALIBRATION FOR
  // ALL 27 STORES ("precomputed<35 (21/195 rows had valid LY)"). Reverted in v4.906.
  //
  // The reason is structural, not a tuning problem: this row set feeds THREE things that all
  // assume a single coherent history — the grid search, detectCleanDataStart (which derives a
  // store's clean-data boundary from row shape, and produced absurd late boundaries when the
  // row set changed: Mossy Head's window started 2026-07-25, leaving 0 eval rows), and the
  // fetchLY precompute, which resolves LY against ds.laborIdx. Feeding rows from one universe
  // while LY resolves against another silently invalidates the pairing.
  //
  // The staleness problem this was trying to solve is REAL — labor_rows had nothing newer than
  // 2026-07-23 on 2026-08-08 — but it belongs in _computePeriodMape, which is the only part
  // that actually needs recent days. See the auto-first note there.
  const seen=new Set();
  const rows=ds.laborRows.filter(r=>{
    if(r.loc!==loc||r.sales<=0)return false;
    const k=dKey(r.date);if(seen.has(k))return false;seen.add(k);return true;
  });
  // CRITICAL FIX (v4.195): rows was never sorted by date before .slice(-400)
  // below — meaning "last 400 rows" actually meant "whatever 400 rows happen
  // to be last in ds.laborRows's array order," which depends on upload order
  // across potentially multiple files, NOT calendar recency. If a store's
  // data was ever uploaded out of chronological order (e.g. a recent month's
  // file loaded before an older historical file), the eval window could
  // silently include old/bad data instead of truly recent data. This is the
  // most likely real explanation for stores showing wildly inflated "Full"
  // MAPE (175%+, 350%+) while their recency-windowed 6W/4W/2W/1W MAPEs look
  // healthy — not that those stores have some special data-quality problem,
  // but that the "recent" window wasn't actually recent. Sorting here fixes
  // every downstream consumer of `rows` in this function, not just the one
  // slice below.
  rows.sort((a,b)=>a.date-b.date);
  if(rows.length<60)return{_why:'rows<60 ('+rows.length+' deduped rows for loc '+loc+' — store needs more history)'};
  const cutoff=new Date(Date.now()-14*864e5);
  // Hoist to outer scope so all inner functions can access it. Measured, not tagged (v4.924) —
  // see _buildDowAnomalyBands above.
  const _dowBands=_buildDowAnomalyBands(rows);

  // recentOnly handling (v4.195) — for stores flagged recentOnly:true in
  // DEFAULT_MODEL_ASSIGNMENTS (currently Elgin, Mossy Head, Tishomingo, Ponce
  // de Leon — documented historical data anomalies or brand-new locations
  // with insufficient clean history), restrict the window calibration draws
  // from to start well after the earliest available row. This is NOT the
  // same as just taking the most recent 400 rows (the date-sort fix above):
  // LY lookups inside the eval loop reach back ~364 days from each eval row,
  // so even a "recent" row can pull a bad-period value as its LY comparison.
  // _windowStart pushes the window start far enough past the DETECTED clean-
  // data boundary that LY lookbacks from ANY row in the window land after
  // that boundary too.
  //
  // Uses detectCleanDataStart (defined above calibrateStore) rather than a
  // fixed day-count buffer from the start of history — an earlier version
  // used firstRowDate+399 days, but testing showed this conflates "days
  // since history began" with "days since bad data actually ended," and
  // for a 100-day bad period that left LY-lookback contamination still
  // inside the eval window (confirmed: fetchLY at the computed boundary
  // still returned a bad-period value). Auto-detection works for any
  // current or future recentOnly-flagged store with no per-store hardcoded
  // date; falls back to no restriction if it isn't confident, by design.
  // ── Not-yet-eligible check: a store younger than its own LY lookback ──────────
  // Dialed-In is an LY-based model — fetchLY resolves ~364 days back and every eval row
  // without a real LY value is dropped. A store that has not been open a full year therefore
  // has ZERO eligible rows, no matter how much recent data it has. This is arithmetic, not a
  // data problem, and it cannot be fixed by widening a window.
  //
  // It used to surface as a red failure row identical to a genuine error — Ponce de Leon
  // (43701, opened 2026-03-13) reported "recentOnly window starts 2027-04-16", which reads
  // like a corrupted date rather than "this store is five months old". Verified 2026-08-08:
  // 43701 has 133 rows spanning 2026-03-13 -> 2026-07-23 and ZERO rows before 2026, so its
  // earliest possible LY lookup (2025-03-14) lands in a period when the store did not exist.
  //
  // Detected here, before the expensive work, so the panel can say so plainly.
  const _firstRowDate = rows.length ? rows[0].date : null;   // rows are sorted ascending above
  if(_firstRowDate){
    const _lyReadyFrom = addD(_firstRowDate, 364);           // first day that can have a real LY
    if(_lyReadyFrom > cutoff){
      return {
        _why:'not yet eligible — store opened '+dKey(_firstRowDate)+', needs a full year of '
            +'history for LY-based calibration (eligible from '+dKey(_lyReadyFrom)+')',
        _notYetEligible:true,
        _openedOn:dKey(_firstRowDate),
        _eligibleFrom:dKey(_lyReadyFrom),
        _historyDays:Math.round((rows[rows.length-1].date-_firstRowDate)/864e5),
      };
    }
  }

  const _modelAssign = DEFAULT_MODEL_ASSIGNMENTS[loc];
  const _isRecentOnly = !!(_modelAssign&&_modelAssign.recentOnly);
  let _windowStart = null;
  let _cleanDataDetection = null;
  if(_isRecentOnly && rows.length){
    _cleanDataDetection = detectCleanDataStart(rows);
    if(_cleanDataDetection){
      // Same 385(widest fetchLY fallback)+14(buffer) day margin as before,
      // now correctly anchored to the DETECTED clean-data start rather than
      // the start of all available history.
      _windowStart = addD(_cleanDataDetection.cleanStart, 385+14);
    }
    // If detection isn't confident (null), _windowStart stays null — no
    // restriction applied, same as a non-recentOnly store. This is the
    // intended fallback, not a bug: a missed detection is far less costly
    // than a false positive that discards good data.
  }

  // Cap at 400 most-recent rows for performance
  const allEvalRows=rows.filter(r=>{
    if(r.date>=cutoff||!r.sales||r.sales<=0) return false;
    if(isHoliday(r.date)) return false;
    if(_windowStart&&r.date<_windowStart) return false;
    if(_isMeasuredSalesAnomaly(_dowBands,r)) return false; // measured, not tagged
    return true;
  });
  const evalRows=allEvalRows.slice(-400);
  if(evalRows.length<50)return{_why:'evalRows<50 ('+evalRows.length+' after cutoff/cap'+(_windowStart?'; recentOnly window starts '+dKey(_windowStart):(_isRecentOnly?'; recentOnly flagged but no confident clean-data boundary detected':''))+')'};

  const eDt=cutoff;
  const baseOpsF=calcOpsF(compute6wk(loc,ds,settings.weeksBack||6),
    ds.targets&&ds.targets[loc]?ds.targets[loc]:DEFAULT_TARGETS[loc]||{},
    settings.opsMults||DEF_SETTINGS.opsMults);
  const _plusFrac=effectivePlusUp(loc,settings)/100; // parameter-independent, same for every row

  // Precompute every parameter-INDEPENDENT piece once per row — extended
  // (v4.195) to cover what forecastDay's real pipeline applies but the old
  // formula omitted. Only lyW/opsMult/t2/t6 vary per grid combo; everything
  // here is identical across all 446K combos for a given row, so computing
  // it once and reusing it preserves the original "precompute once, evaluate
  // cheaply many times" performance strategy.
  const precomputed=evalRows.map(row=>{
    const lyRaw=fetchLY(ds.laborIdx,ds.laborRows,loc,row.date,settings._userEvents)||0;
    if(lyRaw<=0)return null;
    const _dow=row.date.getDay();
    const _calOrg=getStoreOrg(loc);
    const _distRows=(ds.laborRows||[]).filter(r=>r.loc!==loc&&r.sales>0&&dowOf(r.date)===_dow&&Math.abs(r.date-addD(row.date,-364))<30*864e5&&getStoreOrg(r.loc)===_calOrg);
    const distDOWAvg=_distRows.length?_distRows.reduce((a,r)=>a+r.sales,0)/_distRows.length:lyRaw;
    // DOW-specific trend (was entirely missing from the old formula)
    const dowSpecific=getDOWSpecificTrend(ds.laborIdx,loc,_dow,eDt,settings.weeksBack||6,settings._userEvents);
    // Holiday LY adjustment (was entirely missing)
    const holidayInfo=isHoliday(row.date);
    const _ly364=addD(row.date,-364);
    const _ly364IsHoliday=!!isHoliday(_ly364);
    const _ly364IsExcluded=_ly364IsHoliday||!!(settings._userEvents&&settings._userEvents[loc]&&settings._userEvents[loc][dKey(_ly364)]);
    const lyHolidayInfo=_ly364IsExcluded?null:isHoliday(_ly364);
    const holidayLyAdj=(()=>{
      if(holidayInfo&&lyHolidayInfo&&holidayInfo.label===lyHolidayInfo.label) return 1;
      if(holidayInfo&&!lyHolidayInfo) return getHolidayAdj(row.date,loc,ds&&ds.laborRows);
      if(!holidayInfo&&lyHolidayInfo) return 1/Math.max(0.3,getHolidayAdj(addD(row.date,-364),loc,ds&&ds.laborRows));
      return 1;
    })();
    // Event registry impact (was entirely missing)
    const _dk=dKey(row.date);
    const _evTag=settings._userEvents&&settings._userEvents[loc]&&settings._userEvents[loc][_dk];
    const evFactor=(()=>{
      if(!_evTag||!settings.useEventRegistry) return 0;
      const factors=settings._eventFactors&&settings._eventFactors[loc];
      if(!factors) return 0;
      const types=(_evTag.tags&&_evTag.tags.length)?_evTag.tags.map(tg=>tg.type):[_evTag.type||'other'];
      const impacts=types.map(tg=>factors[tg]??0).filter(v=>v!==0);
      return impacts.length?impacts.reduce((a,b)=>a+b,0)/impacts.length:0;
    })();
    return {
      actual:row.sales,lyRaw,distDOWAvg,dowSpecific,holidayLyAdj,evFactor,
      t2v:getDOWTrend(ds.laborIdx,loc,row.date,eDt,1,2,settings._userEvents),
      t4v:getDOWTrend(ds.laborIdx,loc,row.date,eDt,3,4,settings._userEvents),
      t6v:getDOWTrend(ds.laborIdx,loc,row.date,eDt,5,6,settings._userEvents),
      wAdj:1+(getWxAdj(ds.weatherIdx,loc,row.date,settings.weather,settings.empiricalWeather,ds)||0),
      opsF:baseOpsF,
    };
  }).filter(Boolean);
  if(precomputed.length<35){
    // DIAGNOSTIC, not a guess. "0/146 rows had valid LY" says the lookups failed but not why,
    // and three separate hypotheses for it have now been wrong. Report what is actually in the
    // index at the exact keys fetchLY asks for, so one re-run settles it.
    const _lIdx=ds.laborIdx||{};
    const _locKeys=Object.keys(_lIdx).filter(k=>k.startsWith(loc+'_')).map(k=>k.slice(loc.length+1)).sort();
    const _dateTypes={};
    for(const r of (ds.laborRows||[])){
      if(String(r.loc)!==String(loc)) continue;
      const t=r.date instanceof Date?'Date':typeof r.date;
      _dateTypes[t]=(_dateTypes[t]||0)+1;
    }
    // Walk fetchLY's OWN candidate chain and record why each candidate was rejected.
    // The previous version only reported whether the index key existed — it did (HIT), and the
    // rows demonstrably carry real sales in Supabase, so "HIT" was true and useless. fetchLY
    // rejects a candidate for exactly three reasons; this reports which one fires.
    const _cands=[-364,-357,-371,-378,-350,-385,-343];
    const _samples=evalRows.slice(-2).map(row=>{
      const tDow=dowOf(row.date);
      const trail=_cands.map(off=>{
        const dt=addD(row.date,off);
        const dk=dKey(dt);
        const rows=_lIdx[loc+'_'+dk];
        const sales=rows&&rows.length?(rows.find(r=>!r.isPeriodSummary)||rows[0]).sales:null;
        return off+':'+dk
          +(dowOf(dt)!==tDow?' DOW':'')
          +(isHoliday(dt)?' HOL':'')
          +(sales>0&&_isMeasuredSalesAnomaly(_dowBands,{date:dt,sales})?' ANOM':'')
          +(!rows||!rows.length?' NOROW':' sales='+sales);
      });
      return {row:dKey(row.date), chain:trail};
    });
    // How many rows measure as a DOW anomaly (v4.924: measured, not tagged) — if fetchLY is
    // being starved by exclusions rather than by missing data, this is where it shows.
    const _anomCount=evalRows.filter(r=>_isMeasuredSalesAnomaly(_dowBands,r)).length;
    return {
      _why:'precomputed<35 ('+precomputed.length+'/'+evalRows.length+' rows had valid LY)',
      _diag:{
        locIdxKeys:_locKeys.length,
        idxSpan:_locKeys.length?(_locKeys[0]+'..'+_locKeys[_locKeys.length-1]):'(none)',
        laborRowDateTypes:_dateTypes,
        measuredAnomalyDays:_anomCount,
        evalSpan:evalRows.length?(dKey(evalRows[0].date)+'..'+dKey(evalRows[evalRows.length-1].date)):'(none)',
        lySamples:_samples,
      },
    };
  }

  // Shared evaluation formula (v4.195) — used by BOTH the grid search below
  // and _computePeriodMape further down, so there is exactly one place that
  // can drift from forecastDay's real math, not two. Mirrors forecastDay's
  // actual forecast computation: lyAdjH × opsFactor × (1+wAdj-1) ×
  // (1+trendFactor) × (1+evFactor) × (1+plusFrac), with wTrend blending
  // 65% global / 35% DOW-specific exactly as forecastDay does.
  const evalForecast=(p,lyW,opsMult,t2,t4,t6)=>{
    const globalTrend=p.t2v*t2+p.t4v*t4+p.t6v*t6;
    const wTrend=p.dowSpecific!==null?globalTrend*0.65+p.dowSpecific*0.35:globalTrend;
    const lyAdj=p.lyRaw*lyW+p.distDOWAvg*(1-lyW);
    const lyAdjH=lyAdj*p.holidayLyAdj;
    const opsF=1+((p.opsF-1)*opsMult);
    const trendFactor=Math.max(-0.15,Math.min(0.15,wTrend*0.30));
    // NOTE: p.wAdj is stored PRE-incremented (1+rawAdjustment, see precompute
    // above) so it's used here as a flat multiplier, not (1+p.wAdj). This is
    // mathematically identical to forecastDay's own (1+wAdj) where ITS local
    // wAdj is the raw, non-incremented value from getWxAdj — just a
    // confusing naming inconsistency inherited from the original code, not
    // a bug. Verified during this rewrite; flagging so it doesn't look like
    // a double-application error on a future read.
    return lyAdjH*opsF*p.wAdj*(1+trendFactor)*(1+p.evFactor)*(1+_plusFrac);
  };

  // Grid search: 30,976 raw combos (was 540) — Fletcher's call after seeing
  // real benchmark data: a synthetic test showed IDENTICAL best-MAPE
  // convergence (~7.3-7.9%) across grid sizes from 540 all the way to
  // 445,935 combos, on a single representative store. That's evidence the
  // FORMULA correction above (holiday/event/DOW-specific/plus-up, previously
  // entirely missing) is what actually drives the accuracy improvement —
  // not grid density. This tier still gives ~13x denser coverage than the
  // original 540 (closer step sizes on lyW/opsMult/t2/t6) at near-zero
  // added cost (~6s for the full 27-store district vs ~93s at the
  // aggressive 446K tier, which was tested and rejected as not worth the
  // wait given the flat convergence finding).
  const lyWs=Array.from({length:11},(_,i)=>+(0.50+i*0.05).toFixed(2));      // 0.50–1.00 step .05
  const opsMults=Array.from({length:11},(_,i)=>+(0+i*0.15).toFixed(2));     // 0–1.50 step .15
  const t2s=Array.from({length:16},(_,i)=>+(0+i*0.05).toFixed(3));         // 0–0.75 step .05
  const t6s=Array.from({length:16},(_,i)=>+(0+i*0.05).toFixed(3));         // 0–0.75 step .05
  let bestMape=Infinity,bestParams=null;
  let combo=0;
  const totalCombo=lyWs.length*opsMults.length*t2s.length*t6s.length;
  for(const lyW of lyWs){
    for(const opsMult of opsMults){
      for(const t2 of t2s){
        for(const t6 of t6s){
          if(t2+t6>=0.95){combo++;continue;}
          const t4=+(1-t2-t6).toFixed(3);
          let pSum=0,pCnt=0;
          for(const p of precomputed){
            const fc=evalForecast(p,lyW,opsMult,t2,t4,t6);
            if(fc>0&&p.actual>0){pSum+=Math.abs(p.actual-fc)/p.actual*100;pCnt++;}
          }
          const mape=pCnt?pSum/pCnt:Infinity;
          if(mape<bestMape){bestMape=mape;bestParams={lyW,opsMult,t2,t4,t6};}
          combo++;
          // Yield more often given the much larger combo count, so the UI
          // (progress bar) stays responsive across the ~80s run instead of
          // freezing the tab.
          if(combo%500===0){
            if(onProgress) onProgress(combo,totalCombo);
            await new Promise(r=>setTimeout(r,0));
          }
        }
      }
    }
  }
  if(!bestParams)return{_why:'grid found no best params (all MAPE=NaN, check forecastDay computation)'};

  // Post-hoc MAPE trimming (v4.382) — mirrors runModelAssignmentBacktest v4.204.
  // The grid search found bestParams using raw MAPE (cheap inner loop). Now we
  // recompute bestMape in one extra pass over precomputed rows, trimming the
  // worst 5% of per-day errors. A single unflagged or untagged bad day (closure
  // with partial sales, storm, anomaly) can push raw MAPE from ~10% to 170%+
  // even when every other day is well-forecasted — a data-quality artifact,
  // not a model failure. Trimming is the same defensive measure already
  // applied in the model-assignment backtest; calibrateStore now matches.
  let _trimmedN=0;
  {
    const allApes=precomputed.map(p=>{
      const fc=evalForecast(p,bestParams.lyW,bestParams.opsMult,bestParams.t2,bestParams.t4,bestParams.t6);
      return(fc>0&&p.actual>0)?Math.abs(p.actual-fc)/p.actual*100:null;
    }).filter(v=>v!==null);
    allApes.sort((a,b)=>a-b);
    _trimmedN=allApes.length>=20?Math.ceil(allApes.length*0.05):allApes.length>=10?1:0;
    const kept=_trimmedN>0?allApes.slice(0,allApes.length-_trimmedN):allApes;
    if(kept.length) bestMape=kept.reduce((a,b)=>a+b,0)/kept.length;
  }

  // Compute period MAPEs (6W, 4W, 2W, 1W) — now uses the SAME evalForecast
  // shared with the grid search above, fixing the lyW-inert typo that
  // existed here previously (old code did ly*lyW + ly*(1-lyW), using `ly`
  // on both sides instead of `ly` and `distDOWAvg` — lyW had zero effect on
  // these displayed numbers regardless of what the grid search found).
  // AUTO-FIRST, but scoped to the trend windows only (v4.906).
  //
  // These 6W/4W/2W/1W numbers are the ONLY part of calibration that needs recent days, and
  // they were rendering "—" because `rows` comes from ds.laborRows, whose table had nothing
  // newer than 2026-07-23 on 2026-08-08 — so the 1W filter matched zero rows and returned null.
  //
  // v4.904 tried to fix that by re-sourcing `rows` itself and broke calibration for all 27
  // stores, because `rows` also feeds the grid search, detectCleanDataStart and the fetchLY
  // precompute. Scoping the auto-first read to HERE fixes the reported symptom without touching
  // any of that: the chosen parameters, the eval window and the Full MAPE are bit-identical.
  //
  // LY still resolves against ds.laborIdx below, which is correct — laborRows holds multi-year
  // history (back to 2022-01-01), so a recent day's -364 lookup lands in real data even though
  // the recent END of that table is stale.
  // Excludes the still-open business day (see businessDate() in swing-feed.js) — otherwise a
  // day that has only rung its sales SO FAR gets compared against a whole-day forecast, the
  // same defect v4.917 fixed for the Biggest Miss table, just reached here through a separate
  // function that read straight off Date.now() instead.
  const _openDay=businessDate();
  const _periodSeries=metricSeries(ds,loc,{s:new Date(Date.now()-6*7*864e5),e:new Date()},'sales');
  const _periodRowsAll=Object.entries(_periodSeries)
    .filter(([dk])=>dk<_openDay)
    .map(([dk,v])=>({loc,date:new Date(dk+'T00:00:00'),sales:v}))
    .sort((a,b)=>a.date-b.date);

  const _computePeriodMape=(weeks)=>{
    const cut=new Date(Date.now()-weeks*7*864e5);
    // Same recentOnly window restriction as the main eval window above —
    // for consistency, and to correctly handle brand-new stores where even
    // a 6-week-back cut could still overlap the LY-lookback-contamination
    // zone near the very start of available history.
    const periodRows=_periodRowsAll.filter(r=>r.date>=cut&&r.sales>0&&!_isMeasuredSalesAnomaly(_dowBands,r)&&(!_windowStart||r.date>=_windowStart));
    if(!periodRows.length||!bestParams) return null;
    const apes=[];
    for(const row of periodRows){
      const lyRaw=fetchLY(ds.laborIdx,ds.laborRows,loc,row.date,settings._userEvents)||0;
      if(lyRaw<=0) continue;
      const _dow=row.date.getDay();
      const _calOrg=getStoreOrg(loc);
      const _distRows=(ds.laborRows||[]).filter(r=>r.loc!==loc&&r.sales>0&&dowOf(r.date)===_dow&&Math.abs(r.date-addD(row.date,-364))<30*864e5&&getStoreOrg(r.loc)===_calOrg);
      const distDOWAvg=_distRows.length?_distRows.reduce((a,r)=>a+r.sales,0)/_distRows.length:lyRaw;
      const dowSpecific=getDOWSpecificTrend(ds.laborIdx,loc,_dow,cutoff,settings.weeksBack||6,settings._userEvents);
      const holidayInfo=isHoliday(row.date);
      const _ly364=addD(row.date,-364);
      const _ly364IsHoliday=!!isHoliday(_ly364);
      const _ly364IsExcluded=_ly364IsHoliday||!!(settings._userEvents&&settings._userEvents[loc]&&settings._userEvents[loc][dKey(_ly364)]);
      const lyHolidayInfo=_ly364IsExcluded?null:isHoliday(_ly364);
      const holidayLyAdj=(()=>{
        if(holidayInfo&&lyHolidayInfo&&holidayInfo.label===lyHolidayInfo.label) return 1;
        if(holidayInfo&&!lyHolidayInfo) return getHolidayAdj(row.date,loc,ds&&ds.laborRows);
        if(!holidayInfo&&lyHolidayInfo) return 1/Math.max(0.3,getHolidayAdj(addD(row.date,-364),loc,ds&&ds.laborRows));
        return 1;
      })();
      const _dk=dKey(row.date);
      const _evTag=settings._userEvents&&settings._userEvents[loc]&&settings._userEvents[loc][_dk];
      const evFactor=(()=>{
        if(!_evTag||!settings.useEventRegistry) return 0;
        const factors=settings._eventFactors&&settings._eventFactors[loc];
        if(!factors) return 0;
        const types=(_evTag.tags&&_evTag.tags.length)?_evTag.tags.map(tg=>tg.type):[_evTag.type||'other'];
        const impacts=types.map(tg=>factors[tg]??0).filter(v=>v!==0);
        return impacts.length?impacts.reduce((a,b)=>a+b,0)/impacts.length:0;
      })();
      const p={lyRaw,distDOWAvg,dowSpecific,holidayLyAdj,evFactor,
        t2v:getDOWTrend(ds.laborIdx,loc,row.date,cutoff,1,2,settings._userEvents),
        t4v:getDOWTrend(ds.laborIdx,loc,row.date,cutoff,3,4,settings._userEvents),
        t6v:getDOWTrend(ds.laborIdx,loc,row.date,cutoff,5,6,settings._userEvents),
        wAdj:1+(getWxAdj(ds.weatherIdx,loc,row.date,settings.weather,settings.empiricalWeather,ds)||0),
        opsF:baseOpsF};
      const fc=evalForecast(p,bestParams.lyW,bestParams.opsMult,bestParams.t2,bestParams.t4,bestParams.t6);
      if(fc>0&&row.sales>0) apes.push(Math.abs(row.sales-fc)/row.sales*100);
    }
    if(!apes.length) return null;
    apes.sort((a,b)=>a-b);
    const _ptrim=apes.length>=20?Math.ceil(apes.length*0.05):apes.length>=10?1:0;
    const keptApes=_ptrim>0?apes.slice(0,apes.length-_ptrim):apes;
    return +(keptApes.reduce((a,b)=>a+b,0)/keptApes.length).toFixed(2);
  };

  const mape6w=_computePeriodMape(6);
  const mape4w=_computePeriodMape(4);
  const mape2w=_computePeriodMape(2);
  const mape1w=_computePeriodMape(1);

  // DIAGNOSTIC for the blank 6W/4W/2W/1W columns. These are null for EVERY store in the app
  // while computing fine in an offline harness, so the difference is in the data the app holds,
  // not the arithmetic. _computePeriodMape can return null two ways — no rows in the window, or
  // rows present but every LY lookup failing — and the displayed "—" cannot tell them apart.
  const _trendDiag=(()=>{
    const cut6=new Date(Date.now()-6*7*864e5);
    const inWin=_periodRowsAll.filter(r=>r.date>=cut6);
    let lyOk=0;
    for(const row of inWin) if((fetchLY(ds.laborIdx,ds.laborRows,loc,row.date,settings._userEvents)||0)>0) lyOk++;
    return {
      seriesDays:Object.keys(_periodSeries).length,   // what metricSeries returned for 6 weeks
      inWindow:inWin.length,                          // after the window + event filters
      lyResolved:lyOk,                                // how many of those had a real LY
      span:inWin.length?(dKey(inWin[0].date)+'..'+dKey(inWin[inWin.length-1].date)):'(none)',
      windowStart:_windowStart?dKey(_windowStart):null,
    };
  })();
  const _settingsFp=JSON.stringify({lyOutlierThreshold:settings.lyOutlierThreshold,opsNorm:settings.opsNorm});

  return{...bestParams,mape:+bestMape.toFixed(2),trimmedN:_trimmedN,mape6w,mape4w,mape2w,mape1w,_trendDiag,
    samples:precomputed.length,runDate:new Date().toISOString().slice(0,10),
    settingsFp:_settingsFp,
    // recentOnly detection transparency (v4.195) — visible in results so
    // it's not an invisible internal decision. windowApplied:false for any
    // non-recentOnly store (the vast majority), or for a recentOnly store
    // where detection wasn't confident enough to restrict anything.
    recentOnlyFlag:_isRecentOnly,
    windowApplied:!!_windowStart,
    windowStart:_windowStart?dKey(_windowStart):null,
    cleanDataDetected:_cleanDataDetection?dKey(_cleanDataDetection.cleanStart):null};
  } catch(e) {
    const _em=e.message||String(e);
    console.warn('[McForecast] calibrateStore THROW for',loc,'—',_em);
    return{_why:'thrown: '+_em};
  }
}

// ── Period-Total Model Scoreboard (v4.534) ──────────────────────────────────
// Re-validates the Smart-Targets discovery (v4.483: the simple trailing family —
// T3M/T6W/T3W — beat every engineered model for MONTHLY store-sales TOTALS, ~5%
// MAPE vs 8–14%) on the exact metric it was found on: the 28-day PERIOD TOTAL,
// but now routed through the live forecastDay pipeline so any drift shows.
//
// Why this exists: runModelAssignmentBacktest (and the Forecast Accuracy panel)
// grade per-DAY MAPE — a different, harder question where day-level noise and
// exact DOW placement dominate, and where the engineered models (DOW/DI/AE) were
// purpose-built to win. The discovery graded the SUM, where day-level errors
// cancel. This function grades the SUM too, so "does Simple still sweep?" can be
// answered on like-for-like terms. For each store it rolls `folds` contiguous
// 28-day windows, sums each model's leak-free daily forecasts over the window's
// data-covered days, and compares to the actual total for those same days.
//
// Read-only: unlike runModelAssignmentBacktest this writes NOTHING — model
// assignments and localStorage are untouched. It is purely a diagnostic.
//
// Leak-free: forced into Back Test mode so eDt=date for the engineered models
// (otherwise their trend windows anchor at the latest actual and would peek past
// the window); 'simple' is already strictly asOf=start-of-day inside
// forecastSimple, so if anything it is held to a stricter standard here.
// `locs` (same RBAC-scoping fix as runModelAssignmentBacktest above, missed here in the 2026-12-05
// dispatch -- labor-tools.js's PeriodTotalScoreboard is a sibling of ModelAssignmentPanel's own
// backtest but never received the `stores` prop, so it always computed over -- and its own
// "Apply to Monthly + Yearly locks" button (applyPeriodTotalWinners) always WROTE -- every store in
// the company, regardless of the caller's own scope. Closed 2026-12-13. Defaults to the full
// company only when no `locs` is passed, matching runModelAssignmentBacktest's own convention.
async function runPeriodTotalBacktest(ds, settings, userEvents, onProgress, opts={}) {
  if (!ds || !ds.laborRows || !ds.laborRows.length) return null;
  const { periodDays = 28, folds = 6, minCoverageFrac = 0.6, cancelRef = null, locs = null } = opts;

  const LOCS = (locs && locs.length ? locs : activeStoreLocs()).sort((a,b)=>(STORE_NAMES[a]||a).localeCompare(STORE_NAMES[b]||b));
  // Same competitor set as the daily backtest — simple first for display order.
  const MODELS_TO_TEST = ['simple','dow','ae','ewma','di'];
  // _aeStrictParams: grade AE on its STATIC default blend params, not the
  // localStorage params grid-fit on full history — so AE carries no in-sample
  // lookahead. Makes an AE win here airtight (v4.537).
  const btSettings = {...settings, mode:'Back Test', _userEvents: userEvents||{}, _aeStrictParams: true};
  const runDateStr = new Date().toISOString().slice(0,10);

  const perStore = {};        // loc → {storeName, winner, perModel, ranked, folds}
  const winnerCounts = {};    // model → # stores where it had the lowest period-total MAPE
  let storesDone = 0;

  for (const loc of LOCS) {
    if (cancelRef && cancelRef.current) break;
    const storeName = STORE_NAMES[loc] || loc;

    // Deduped, date-sorted rows with real sales
    const seen = new Set();
    const storeRows = (ds.laborRows||[]).filter(r => {
      if (String(r.loc) !== String(loc) || !(r.sales > 0)) return false;
      const k = dKey(r.date); if (seen.has(k)) return false; seen.add(k); return true;
    }).sort((a,b) => a.date - b.date);

    if (storeRows.length < periodDays) {
      storesDone++;
      if (onProgress) onProgress({storesDone, storesTotal:LOCS.length, storeName, status:`skip (${storeRows.length}<${periodDays} days)`});
      continue;
    }

    const tgt   = (ds.targets && ds.targets[loc]) || DEFAULT_TARGETS[loc] || {};
    const hasDI = !!(settings.dialedInEnabled && settings.dialedIn && settings.dialedIn[loc]);
    const actByIso = new Map();
    for (const r of storeRows) actByIso.set(dKey(r.date), r.sales);

    // Anchor: day AFTER the latest row (exclusive end), roll windows backward.
    const anchor = addD(storeRows[storeRows.length-1].date, 1);

    const errs = {}; MODELS_TO_TEST.forEach(m => errs[m] = []);
    let usedFolds = 0;

    for (let f = 0; f < folds; f++) {
      if (cancelRef && cancelRef.current) break;
      const end   = addD(anchor, -f * periodDays);   // exclusive
      const start = addD(end, -periodDays);          // inclusive

      // Days in this window that actually have data — grade forecast and actual
      // over the SAME day set so the totals are strictly comparable.
      const days = [];
      for (let d = new Date(start); d < end; d = addD(d, 1)) {
        if (actByIso.get(dKey(d)) > 0) days.push(new Date(d));
      }
      if (days.length < periodDays * minCoverageFrac) continue; // sparse window → skip
      const actTotal = days.reduce((a,d) => a + actByIso.get(dKey(d)), 0);
      if (!(actTotal > 0)) continue;
      usedFolds++;

      for (const model of MODELS_TO_TEST) {
        if (model === 'di' && !hasDI) continue; // DI not calibrated for this store
        if (onProgress) onProgress({storesDone, storesTotal:LOCS.length, storeName, model, fold:f+1, folds, status:'running'});

        let fcTotal = 0, valid = 0;
        for (let i = 0; i < days.length; i++) {
          try {
            const fc = forecastDay(loc, days[i], ds, btSettings, null, tgt, 'monthly', model);
            if (fc && fc.forecast > 0) { fcTotal += fc.forecast; valid++; }
          } catch(e) { /* skip a day the model can't forecast */ }
          if (i % 14 === 13) await new Promise(r => setTimeout(r, 0)); // keep UI responsive
        }
        // Only score the window if the model covered ~all its days — otherwise a
        // half-covered forecast total would look artificially low vs the actual.
        if (fcTotal > 0 && valid >= days.length * 0.9) {
          errs[model].push(Math.abs(fcTotal - actTotal) / actTotal * 100);
        }
      }
    }

    // Aggregate per model
    const perModel = {};
    for (const m of MODELS_TO_TEST) {
      if (errs[m].length) {
        const mean = errs[m].reduce((a,v) => a+v, 0) / errs[m].length;
        perModel[m] = { mape:+mean.toFixed(1), n:errs[m].length, accuracy:+Math.max(0,100-mean).toFixed(1) };
      }
    }
    const ranked = Object.entries(perModel).sort((a,b) => a[1].mape - b[1].mape).map(([m,v]) => ({model:m, ...v}));
    const winner = ranked.length ? ranked[0].model : null;
    if (winner) winnerCounts[winner] = (winnerCounts[winner]||0) + 1;

    perStore[loc] = { storeName, winner, perModel, ranked, folds:usedFolds };

    storesDone++;
    await new Promise(r => setTimeout(r, 0));
    if (onProgress) onProgress({storesDone, storesTotal:LOCS.length, storeName, status:'done'});
  }

  const scored = Object.values(perStore).filter(s => s.winner);
  const storesScored = scored.length;
  const simpleWins = winnerCounts.simple || 0;
  // District-level medians for the headline verdict (median = robust to a couple
  // of odd stores, same spirit as the Smart-Targets median-of-simple rule).
  const _median = arr => { if(!arr.length) return null; const s=[...arr].sort((a,b)=>a-b); const m=Math.floor(s.length/2); return s.length%2 ? s[m] : +( (s[m-1]+s[m])/2 ).toFixed(1); };
  const simpleMapes = scored.map(s => s.perModel.simple && s.perModel.simple.mape).filter(v => v!=null);
  const bestEngMapes = scored.map(s => {
    const eng = Object.entries(s.perModel).filter(([m]) => m!=='simple').map(([,v]) => v.mape);
    return eng.length ? Math.min(...eng) : null;
  }).filter(v => v!=null);

  return {
    perStore, winnerCounts, storesScored, simpleWins,
    medianSimpleMape: _median(simpleMapes),
    medianBestEngMape: _median(bestEngMapes),
    periodDays, folds, models:MODELS_TO_TEST, runDate:runDateStr,
  };
}

// Apply the Period-Total Scoreboard's per-store winners to the given horizon
// assignments — default Monthly + Yearly, the locks whose accuracy is judged on
// the TOTAL, not day-level MAPE. This is how the v4.483/v4.537 finding (AE beats
// Simple on 28-day totals) reaches the monthly/yearly projections: they route
// through getModelAssignment(loc, horizon), so writing the totals-winner there
// makes the lock use it. Per-store (AE where AE wins, EWMA where it wins, …).
// Preserves manual overrides; overwrites prior AUTO (daily-backtest) entries,
// since for a monthly lock the totals-graded winner supersedes the daily-graded
// one. Weekly is deliberately left alone (daily accuracy is right for it).
function applyPeriodTotalWinners(result, opts = {}) {
  if (!result || !result.perStore) return { applied: 0, changes: [] };
  const horizons = opts.horizons || ['monthly', 'yearly'];
  const existing = (()=>{try{return JSON.parse(localStorage.getItem(MODEL_ASSIGNMENT_KEY)||'{}')}catch{return{}}})();
  const merged = {...existing};
  const changes = [];
  let applied = 0;
  for (const [loc, s] of Object.entries(result.perStore)) {
    if (!s || !s.winner) continue;
    const pm = s.perModel[s.winner];
    for (const hz of horizons) {
      const cur = merged[loc] && merged[loc][hz];
      if (cur && !cur.backtestDate) continue; // preserve a deliberate manual override
      const priorModel = (cur && cur.model)
        || (DEFAULT_MODEL_ASSIGNMENTS[loc] && DEFAULT_MODEL_ASSIGNMENTS[loc][hz] && DEFAULT_MODEL_ASSIGNMENTS[loc][hz].model)
        || 'dow';
      if (!merged[loc]) merged[loc] = {};
      merged[loc][hz] = {
        model: s.winner, mape: pm ? pm.mape : null,
        ref: `📊 Period-total ${result.runDate}: ${String(s.winner).toUpperCase()} ${pm ? pm.mape.toFixed(2) : '?'}% (${result.folds}×${result.periodDays}d totals)`,
        backtestDate: result.runDate, periodTotal: true,
      };
      if (priorModel !== s.winner) changes.push({ loc, storeName: s.storeName, hz, from: priorModel, to: s.winner, mape: pm ? pm.mape : null });
      applied++;
    }
  }
  try { localStorage.setItem(MODEL_ASSIGNMENT_KEY, JSON.stringify(merged)); } catch(e) {}
  _masgnInvalidate();
  return { applied, changes };
}

export { detectCleanDataStart, runModelAssignmentBacktest, runPeriodTotalBacktest, applyPeriodTotalWinners, calibrateStore };
