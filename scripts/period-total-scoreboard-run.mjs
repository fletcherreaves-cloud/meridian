#!/usr/bin/env node
// scripts/period-total-scoreboard-run.mjs
// Headless re-run of the Period-Total Model Scoreboard (v4.534, `runPeriodTotalBacktest` in
// src/engine/backtest.js) against LIVE production data — owner-approved next step after the
// Saucier-station investigation that found `model_assignments` still carries the 2026-07-25/
// 2026-08-08 Scoreboard result (AE 23/27, EWMA 4/27) with zero fresher re-run and zero
// `periodTotal:true` entries despite ~4-5 more months of trading data landing since.
//
// Until this script existed, `runPeriodTotalBacktest` and `applyPeriodTotalWinners` were only
// ever reachable from the browser — `PeriodTotalScoreboard` in src/views/labor-tools.js, behind
// "📊 Period-Total Scoreboard" → "▶ Run Scoreboard" (two manual clicks, by a person, in a tab).
// This gives it a headless path, following this repo's own established pattern for exactly this
// shape of job (scripts/di-calibration-run.mjs, scripts/forecast-week-precompute.mjs) — but see
// "Why the data windows differ from di-calibration-run.mjs" below before assuming those two
// scripts' DAYS_BACK constants transfer unchanged; they don't.
//
// ── Two modes: default (read-only) and --apply (writes model_assignments) ───────────────────────
// Default invocation (`node scripts/period-total-scoreboard-run.mjs`) is READ-ONLY: computes a
// fresh Scoreboard result against current data (runPeriodTotalBacktest itself writes nothing —
// see its own header comment in backtest.js), writes ONLY to user_settings('model_period_
// scoreboard') (the Scoreboard's own result-storage slot — exactly what the browser's "▶ Run
// Scoreboard" button already writes via `_pushBlob(PT_SCORE_KEY,'model_period_scoreboard',
// {result,applied:null})`), and prints a PREVIEW of what applying would change, without applying.
//
// `--apply` is a SEPARATE, explicit, human-approved step (owner reviewed the 2026-12-04 read-only
// run's numbers via Mise and authorized applying them — see the real `applyScoreboardResult()`
// comment below for exactly what it writes and why `applyPeriodTotalWinners` itself, which reads/
// writes BROWSER localStorage, cannot be called headlessly as-is). It does NOT recompute the
// Scoreboard — it applies the result already sitting in `model_period_scoreboard` from the most
// recent read-only run, so what gets applied is exactly what was reviewed, not a fresh (possibly
// slightly different) recomputation.
//
// ── Why the data windows differ from di-calibration-run.mjs ─────────────────────────────────────
// di-calibration-run.mjs's LABOR_DAYS_BACK=400 / QSR_ACT_DAYS_BACK=60 are sized for calibrateStore
// (grid-search + recent 6W/4W/2W/1W trend display) and computeMAPEDrift (recent-only). This job's
// signature is different: runPeriodTotalBacktest(ds, settings, userEvents, onProgress, opts) rolls
// `folds` (default 6) contiguous `periodDays` (default 28) windows BACKWARD from each store's own
// last real row — i.e. it needs up to ~168 days of real, GAP-FREE daily history before that anchor
// just for the fold windows themselves, and on top of that, forecastAdaptiveEnsemble's LY-adjusted
// signal (sLY in forecast.js) reaches up to 454 days before whatever date it's forecasting — so the
// EARLIEST fold's EARLIEST day can need real sales data up to ~168+454 ≈ 622 days before the data's
// own last row. Measured live (2026-12-04): `labor_rows` (manual) is genuinely stale for every
// store — 26/28 stop at 2026-07-23, two newer ones later, none past 2026-11-17 — while
// `qsr_daily_activity_rollup` (the DAR auto-pull) carries every store through 2026-11-17 with no
// gap. A 60-day QSR_ACT_DAYS_BACK (di-calibration-run's number) would only backfill
// ~2026-10-05→2026-11-17 of that gap, leaving 2026-07-24→2026-10-04 with NO row at all for 26/28
// stores — which would silently starve all but the most recent 1-2 of the 6 folds
// (`minCoverageFrac`:0.6 would reject the rest as "sparse") and produce a result that is NOT
// comparable to the July run on the same terms. So this script:
//   - loads labor_rows WITHOUT a days-back cutoff (the whole table — measured 42,161 rows across
//     28 stores, back to 2022-01-01; small enough to load in full, and "data depth is never the
//     limiter" per CLAUDE.md's standing rule) so the AE sLY leg's deep lookback is never starved,
//   - loads qsr_daily_activity_rollup back QSR_ACT_DAYS_BACK=400 days (generous margin over the
//     measured ~134-day manual-to-DAR gap, not the 60 days di-calibration-run uses for its own,
//     narrower, recent-drift-only purpose) so the fold windows are built on a continuous,
//     gap-free combined series exactly as supplementLaborWithSched intends.
//
// ── Event Impact Registry — loaded for real (unlike di-calibration-run.mjs's setEventImpact({})) ─
// di-calibration-run.mjs deliberately simplifies by calling setEventImpact({}) (no measured
// per-store x event-type registry). This script instead mirrors forecast-week-precompute.mjs's
// fuller loader (event_impact table, 216 real rows measured live) so a tagged game day/holiday
// gets the same measured lift/dip the browser would apply — closer to what the July 25 run (run
// from the browser, with the registry loaded) actually saw.
//
// Required env vars: VITE_SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY

import { safeCreateClient } from './lib/safe-supabase-client.mjs';
import { supplementLaborWithSched } from '../src/engine/labor-supplement.js';
import { setEventImpact } from '../src/engine/forecast.js';
import { runPeriodTotalBacktest } from '../src/engine/backtest.js';
import { orgEventsToDayMap } from '../src/engine/events-import.js';
import { computeEventFactors } from '../src/utils/events.js';
import { STORE_NAMES, DEFAULT_MODEL_ASSIGNMENTS } from '../src/constants.js';

const STORE_LOCS = Object.keys(STORE_NAMES).filter(l => /^\d+$/.test(l));

// See the header comment "Why the data windows differ..." — these are NOT di-calibration-run's
// numbers, reused on purpose, scaled for THIS job's own (much deeper) lookback requirement.
const LABOR_DAYS_BACK   = null; // null = no cutoff, load the whole table (measured small enough)
const QSR_ACT_DAYS_BACK = 400;  // bridges the measured ~134-day manual→DAR gap with real margin

const PT_SETTING_KEY = 'model_period_scoreboard'; // same cloud key the browser's PeriodTotalScoreboard writes
const MODEL_ASSIGNMENTS_KEY = 'model_assignments'; // read-only here — loaded only to PREVIEW a diff, never written

// The one real account this single-tenant app has today — see di-calibration-run.mjs's header
// comment for the full reasoning (no auth.getUser() session in a headless run, confirmed live
// 2026-12-04 against user_settings: this is the only user_id on record for model_assignments/
// dialed_in).
const OWNER_USER_ID = 'c71d28f2-a210-42b3-8dfd-c872045010d5';

const DEBUG = process.env.PT_SCOREBOARD_DEBUG === '1';

const supabase = safeCreateClient(process.env.VITE_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY);

function fmtDate(d) { return d.toISOString().slice(0, 10); }
function addDays(d, n) { const r = new Date(d); r.setDate(r.getDate() + n); return r; }
function dKeyLocal(d) { return d instanceof Date ? d.toISOString().slice(0, 10) : String(d).slice(0, 10); }

// Same trivial date-keyed index every ds.laborIdx build site uses — not exported anywhere,
// reimplemented verbatim per the established convention (di-calibration-run.mjs, forecast-week-
// precompute.mjs both do the same).
function bIdx(rows) {
  const idx = {};
  for (const r of (rows || [])) {
    if (!r.loc || !r.date) continue;
    const k = r.loc + '_' + dKeyLocal(r.date);
    (idx[k] || (idx[k] = [])).push(r);
  }
  return idx;
}
function bLocIdx(rows) {
  const idx = {};
  for (const r of (rows || [])) {
    if (!r.loc) continue;
    (idx[r.loc] || (idx[r.loc] = [])).push(r);
  }
  return idx;
}

// ── Source loaders ───────────────────────────────────────────────────────────────────────────
async function loadLaborRows(daysBack) {
  const rows = [];
  const PAGE = 1000;
  for (let p = 0; ; p++) {
    let q = supabase.from('labor_rows').select('*').order('report_date', { ascending: false });
    if (daysBack != null) q = q.gte('report_date', fmtDate(addDays(new Date(), -daysBack)));
    const { data, error } = await q.range(p * PAGE, p * PAGE + PAGE - 1);
    if (error) throw new Error(`labor_rows page ${p} failed: ${error.message}`);
    rows.push(...(data || []));
    if (!data || data.length < PAGE) break;
  }
  return rows.map(r => ({
    loc: r.loc, date: new Date(r.report_date + 'T00:00:00'), sales: r.sales,
    laborPct: r.labor_pct, tpph: r.tpph, otHrs: r.ot_hrs, otDollar: r.ot_dollar,
  }));
}

async function loadQsrActSummaryRows(daysBack) {
  const cutoff = fmtDate(addDays(new Date(), -daysBack));
  const rows = [];
  const PAGE = 1000;
  for (let p = 0; ; p++) {
    const { data, error } = await supabase.from('qsr_daily_activity_rollup')
      .select('loc,dt,product_sales,transactions')
      .gte('dt', cutoff).order('dt', { ascending: false })
      .range(p * PAGE, p * PAGE + PAGE - 1);
    if (error) throw new Error(`qsr_daily_activity_rollup page ${p} failed: ${error.message}`);
    rows.push(...(data || []));
    if (!data || data.length < PAGE) break;
  }
  return rows.map(v => ({
    loc: String(parseInt(v.loc, 10)), date: new Date(v.dt + 'T00:00:00'),
    sales: v.product_sales || 0, gc: v.transactions || 0,
  }));
}

async function loadOrgEvents() {
  const rows = [];
  const PAGE = 1000;
  for (let p = 0; ; p++) {
    const { data, error } = await supabase.from('org_events').select('*')
      .order('date_start').range(p * PAGE, p * PAGE + PAGE - 1);
    if (error) throw new Error(`org_events page ${p} failed: ${error.message}`);
    rows.push(...(data || []));
    if (!data || data.length < PAGE) break;
  }
  return rows.map(r => ({
    id: r.id, loc: String(r.loc), dateStart: r.date_start, dateEnd: r.date_end, span: !!r.span,
    category: r.category, type: r.event_type, label: r.label,
    impact: { magnitude: r.impact_magnitude, daypart: r.impact_daypart, gameDay: !!r.impact_gameday, raw: r.impact_raw },
    opponent: r.opponent ?? null, kickoff: r.kickoff ?? null, status: r.status ?? null,
    expectedSalesDelta: r.expected_sales_delta, expectedGcDelta: r.expected_gc_delta,
    url: r.url, verification: r.verification, note: r.note,
    enteredBy: r.entered_by, enteredAt: r.entered_at, method: r.method,
    scope: r.scope ?? 'store', scopeState: r.scope_state ?? null, scopeLocs: r.scope_locs ?? null,
  }));
}

async function loadOrgEventExceptions() {
  const { data, error } = await supabase.from('org_event_exceptions').select('*');
  if (error) { console.warn(`[period-total-scoreboard-run] org_event_exceptions load failed (non-fatal, treated as no exceptions): ${error.message}`); return {}; }
  const map = {};
  for (const r of (data || [])) (map[r.event_id] = map[r.event_id] || {})[String(r.loc)] = { status: r.status, overrides: r.overrides || null };
  return map;
}

// Mirrors forecast-week-precompute.mjs's loadEventImpact + its App.js _stEventImpact transform.
async function loadEventImpact() {
  const rows = [];
  const PAGE = 1000;
  for (let p = 0; ; p++) {
    const { data, error } = await supabase.from('event_impact').select('*')
      .range(p * PAGE, p * PAGE + PAGE - 1);
    if (error) { console.warn(`[period-total-scoreboard-run] event_impact load failed (non-fatal, no measured registry this run): ${error.message}`); return []; }
    rows.push(...(data || []));
    if (!data || data.length < PAGE) break;
  }
  return rows.map(r => ({
    loc: String(r.loc), eventType: r.event_type,
    homeImpact: r.home_impact, awayImpact: r.away_impact,
  }));
}

async function loadDialedIn() {
  const { data, error } = await supabase.from('user_settings')
    .select('value').eq('user_id', OWNER_USER_ID).eq('key', 'dialed_in').maybeSingle();
  if (error) { console.warn(`[period-total-scoreboard-run] dialed_in load failed (non-fatal, DI excluded from this run): ${error.message}`); return {}; }
  const raw = data?.value;
  if (!raw || typeof raw !== 'object') return {};
  if (raw.data && typeof raw.data === 'object') return raw.data;
  return raw; // legacy flat-map shape
}

// Read-only — used only to PREVIEW what applyPeriodTotalWinners would change, never written back.
async function loadCurrentModelAssignments() {
  const { data, error } = await supabase.from('user_settings')
    .select('value,updated_at').eq('key', MODEL_ASSIGNMENTS_KEY)
    .order('updated_at', { ascending: false }).limit(1).maybeSingle();
  if (error) { console.warn(`[period-total-scoreboard-run] model_assignments load failed (non-fatal, preview diffs against DEFAULT_MODEL_ASSIGNMENTS only): ${error.message}`); return { value: {}, updatedAt: null }; }
  return { value: (data && data.value) || {}, updatedAt: data?.updated_at || null };
}

async function writeScoreboardResult(result) {
  const value = { result, applied: null, savedAt: Date.now() };
  const { error } = await supabase.from('user_settings')
    .upsert({ user_id: OWNER_USER_ID, key: PT_SETTING_KEY, value, updated_at: new Date().toISOString() },
            { onConflict: 'user_id,key' });
  if (error) throw new Error(`model_period_scoreboard write failed: ${error.message}`);
  return value;
}

// Reads back the Scoreboard result a prior (read-only) run of this script already wrote to
// user_settings('model_period_scoreboard') — --apply mode applies THIS, not a fresh recompute,
// so what gets written to model_assignments is exactly what was reviewed, not a possibly-slightly-
// different re-run.
async function loadStoredScoreboardResult() {
  const { data, error } = await supabase.from('user_settings')
    .select('value,updated_at').eq('user_id', OWNER_USER_ID).eq('key', PT_SETTING_KEY).maybeSingle();
  if (error) throw new Error(`model_period_scoreboard read failed: ${error.message}`);
  if (!data || !data.value || !data.value.result) throw new Error('no stored model_period_scoreboard result to apply — run this script WITHOUT --apply first');
  return { result: data.value.result, priorApplied: data.value.applied || null, updatedAt: data.updated_at };
}

// model_assignments's `value` column is the plain merged map itself, no {data,savedAt} wrapper —
// confirmed by reading src/views/labor-tools.js's own write path: `_pushModelAssignments()` calls
// `saveUserSetting('model_assignments', JSON.parse(localStorage.getItem(MODEL_ASSIGNMENT_KEY)||'{}'))`,
// i.e. saveUserSetting(key, <plain object>) — same shape loadCurrentModelAssignments above already
// reads back (confirmed live: Object.entries(value) gives [loc, {weekly,monthly,yearly}] directly,
// no .data nesting). Do NOT wrap this in {data,savedAt} the way dialed_in/model_period_scoreboard
// are — that's blob-sync.js's convention for a DIFFERENT table shape, not this one.
async function writeModelAssignments(merged) {
  const { error } = await supabase.from('user_settings')
    .upsert({ user_id: OWNER_USER_ID, key: MODEL_ASSIGNMENTS_KEY, value: merged, updated_at: new Date().toISOString() },
            { onConflict: 'user_id,key' });
  if (error) throw new Error(`model_assignments write failed: ${error.message}`);
}

// Updates model_period_scoreboard's own `applied` field from null to the real result — matching
// what the browser's "📌 Apply to Monthly + Yearly locks" button leaves behind: `applyWinners()`
// in labor-tools.js calls `_pushBlob(PT_SCORE_KEY,'model_period_scoreboard',{result, applied:res})`
// where `res` is applyPeriodTotalWinners's own return shape `{applied: <count>, changes: [...]}`.
// _pushBlob stamps `savedAt` itself (blob-sync.js's pushBlob: `{...obj, savedAt: Date.now()}`).
async function writeScoreboardApplied(result, appliedRes) {
  const value = { result, applied: appliedRes, savedAt: Date.now() };
  const { error } = await supabase.from('user_settings')
    .upsert({ user_id: OWNER_USER_ID, key: PT_SETTING_KEY, value, updated_at: new Date().toISOString() },
            { onConflict: 'user_id,key' });
  if (error) throw new Error(`model_period_scoreboard applied-update failed: ${error.message}`);
  return value;
}

async function buildDsAndSettings() {
  console.log('[period-total-scoreboard-run] loading source data...');
  const [laborRowsRaw, qsrActSummaryRows, orgEvents, orgEventExceptions, eventImpactRows, dialedIn] = await Promise.all([
    loadLaborRows(LABOR_DAYS_BACK),
    loadQsrActSummaryRows(QSR_ACT_DAYS_BACK),
    loadOrgEvents(),
    loadOrgEventExceptions(),
    loadEventImpact(),
    loadDialedIn(),
  ]);
  console.log(`[period-total-scoreboard-run] labor_rows=${laborRowsRaw.length} qsr_act_summary=${qsrActSummaryRows.length} org_events=${orgEvents.length} event_impact=${eventImpactRows.length} dialed_in stores=${Object.keys(dialedIn).length}`);

  const laborRows = supplementLaborWithSched(laborRowsRaw, qsrActSummaryRows);
  const ds = {
    loaded: true,
    laborRows,
    laborIdx: bIdx(laborRows),
    laborByLoc: bLocIdx(laborRows),
    qsrActSummaryRows,
    targets: {}, // forecastDay's own `tgt||ds.targets[loc]||DEFAULT_TARGETS[loc]||{}` fallback — matches every other headless ds builder in scripts/
  };

  const userEvents = orgEventsToDayMap(orgEvents, () => '', orgEventExceptions);
  const eventImpactMap = {};
  for (const r of eventImpactRows) {
    const k = String(r.loc).replace(/^0+/, '');
    (eventImpactMap[k] = eventImpactMap[k] || {})[r.eventType] = { home: r.homeImpact, away: r.awayImpact };
  }
  setEventImpact(eventImpactMap);
  const eventFactors = computeEventFactors(ds, userEvents);

  // No localStorage shim: unlike di-calibration-run.mjs/forecast-week-precompute.mjs,
  // runPeriodTotalBacktest NEVER calls getModelAssignment — it forces every model via
  // forecastDay's 8th-arg `forceModel` for each entry in its own MODELS_TO_TEST list (confirmed
  // by reading backtest.js: `forecastDay(loc, days[i], ds, btSettings, null, tgt, 'monthly',
  // model)`), and forecastDay's model dispatch short-circuits past getModelAssignment whenever
  // forceModel is set. The only other localStorage read reachable from these model paths
  // (forecastAdaptiveEnsemble's recalibrated `mf_ae_params`) is itself skipped whenever
  // `_aeStrictParams` is true — which runPeriodTotalBacktest always sets on btSettings. So no
  // globalThis.localStorage shim is needed here, and adding a fake one would be dead code.

  const settings = {
    useEventRegistry: true, _userEvents: userEvents, _eventFactors: eventFactors,
    dialedIn, dialedInEnabled: Object.keys(dialedIn || {}).length > 0,
  };
  return { ds, settings, userEvents };
}

function fmtPct(v) { return v == null ? '—' : v.toFixed(1) + '%'; }

// ── Read-only preview of what applyPeriodTotalWinners (backtest.js) WOULD change ───────────────
// Deliberately mirrors that function's own diff logic (same priorModel fallback chain: a current
// cloud entry's model, else DEFAULT_MODEL_ASSIGNMENTS[loc][hz].model, else 'dow'; same "a current
// entry with no backtestDate is a manual override, never touched" rule) but NEVER writes
// anything — pure, so it's testable without touching localStorage/Supabase, and it's intentionally
// a SEPARATE function from applyPeriodTotalWinners rather than a refactor of it, since this job
// must not import or exercise the real write path at all.
export function previewPeriodTotalWinners(result, currentAssignments, opts = {}) {
  if (!result || !result.perStore) return { wouldApply: 0, flips: [], unchanged: 0, manualOverridesPreserved: 0 };
  const horizons = opts.horizons || ['monthly', 'yearly'];
  const flips = [];
  let wouldApply = 0, unchanged = 0, manualOverridesPreserved = 0;
  for (const [loc, s] of Object.entries(result.perStore)) {
    if (!s || !s.winner) continue;
    const pm = s.perModel[s.winner];
    for (const hz of horizons) {
      const cur = currentAssignments[loc] && currentAssignments[loc][hz];
      if (cur && !cur.backtestDate) { manualOverridesPreserved++; continue; } // deliberate manual override — applyPeriodTotalWinners would skip this too
      const priorModel = (cur && cur.model)
        || (DEFAULT_MODEL_ASSIGNMENTS[loc] && DEFAULT_MODEL_ASSIGNMENTS[loc][hz] && DEFAULT_MODEL_ASSIGNMENTS[loc][hz].model)
        || 'dow';
      wouldApply++;
      if (priorModel !== s.winner) flips.push({ loc, storeName: s.storeName, hz, from: priorModel, to: s.winner, mape: pm ? pm.mape : null });
      else unchanged++;
    }
  }
  return { wouldApply, flips, unchanged, manualOverridesPreserved };
}

// ── APPLY — computes the new model_assignments map, but does not write anything ─────────────────
// Pure. Deliberately a SEPARATE function from backtest.js's own `applyPeriodTotalWinners`, not a
// refactor of it — that function reads/writes browser `localStorage` directly
// (`JSON.parse(localStorage.getItem(MODEL_ASSIGNMENT_KEY)...)` / `localStorage.setItem(...)`),
// which does not exist in a headless script, and shimming a fake localStorage just to satisfy it
// would mean relying on globalThis plumbing for a real production write — the one place that
// deserves a fully traced, from-scratch implementation rather than a shim. This mirrors its logic
// EXACTLY (same priorModel fallback chain, same manual-override preservation rule, same ref-string
// format via toFixed(2), same `periodTotal:true`/`backtestDate` fields) so the result is
// semantically identical to what clicking "📌 Apply to Monthly + Yearly locks" in the browser would
// produce — verified line-for-line against applyPeriodTotalWinners in src/engine/backtest.js.
// Returns the NEW merged map plus the same {applied,changes} shape applyPeriodTotalWinners itself
// returns (so writeScoreboardApplied below can store it identically) — never mutates its inputs.
export function computeAppliedModelAssignments(result, currentAssignments, opts = {}) {
  if (!result || !result.perStore) return { merged: { ...currentAssignments }, applied: 0, changes: [] };
  const horizons = opts.horizons || ['monthly', 'yearly'];
  const merged = { ...currentAssignments };
  const changes = [];
  let applied = 0;
  for (const [loc, s] of Object.entries(result.perStore)) {
    if (!s || !s.winner) continue;
    const pm = s.perModel[s.winner];
    for (const hz of horizons) {
      const cur = merged[loc] && merged[loc][hz];
      if (cur && !cur.backtestDate) continue; // preserve a deliberate manual override, untouched
      const priorModel = (cur && cur.model)
        || (DEFAULT_MODEL_ASSIGNMENTS[loc] && DEFAULT_MODEL_ASSIGNMENTS[loc][hz] && DEFAULT_MODEL_ASSIGNMENTS[loc][hz].model)
        || 'dow';
      merged[loc] = { ...(merged[loc] || {}) }; // copy this loc's object before mutating it below
      merged[loc][hz] = {
        model: s.winner, mape: pm ? pm.mape : null,
        ref: `📊 Period-total ${result.runDate}: ${String(s.winner).toUpperCase()} ${pm ? pm.mape.toFixed(2) : '?'}% (${result.folds}×${result.periodDays}d totals)`,
        backtestDate: result.runDate, periodTotal: true,
      };
      if (priorModel !== s.winner) changes.push({ loc, storeName: s.storeName, hz, from: priorModel, to: s.winner, mape: pm ? pm.mape : null });
      applied++;
    }
  }
  return { merged, applied, changes };
}

// Pure — compares a fresh winnerCounts/median tally against a named baseline (e.g. the 2026-07-25
// production run recorded in memory/simple-models-propagation.md: AE 23, EWMA 4, Simple/DOW/DI 0
// of 27 scored, median Simple ~4.5%, median best-engineered ~2.7-2.9%). Exported + pure so it's
// unit-testable without a live Supabase call.
export function compareToBaseline(result, baseline) {
  const out = { storesScoredDelta: result.storesScored - baseline.storesScored, winnerCounts: {}, };
  const models = new Set([...Object.keys(result.winnerCounts || {}), ...Object.keys(baseline.winnerCounts || {})]);
  for (const m of models) out.winnerCounts[m] = { now: result.winnerCounts[m] || 0, baseline: baseline.winnerCounts[m] || 0 };
  out.medianSimpleMape = { now: result.medianSimpleMape, baseline: baseline.medianSimpleMape };
  out.medianBestEngMape = { now: result.medianBestEngMape, baseline: baseline.medianBestEngMape };
  return out;
}

const JULY_BASELINE = {
  // memory/simple-models-propagation.md, v4.536/v4.539 — the production run this job re-validates.
  runDate: '2026-07-25', storesScored: 27,
  winnerCounts: { ae: 23, ewma: 4, simple: 0, dow: 0, di: 0 },
  medianSimpleMape: 4.5, medianBestEngMape: 2.7,
};

async function main() {
  if (!supabase) { console.error('[period-total-scoreboard-run] missing VITE_SUPABASE_URL/SUPABASE_SERVICE_ROLE_KEY — aborting'); process.exitCode = 1; return; }

  const t0 = Date.now();
  const { ds, settings } = await buildDsAndSettings();
  const { value: currentAssignments, updatedAt: assignmentsUpdatedAt } = await loadCurrentModelAssignments();

  console.log(`[period-total-scoreboard-run] running Scoreboard over ${STORE_LOCS.length} stores (default opts: periodDays=28, folds=6, minCoverageFrac=0.6)...`);
  let lastLoggedStore = null;
  const result = await runPeriodTotalBacktest(ds, settings, settings._userEvents, (info) => {
    if (!DEBUG) {
      if (info.status === 'done' || (info.status || '').startsWith('skip')) {
        if (info.storeName !== lastLoggedStore) {
          lastLoggedStore = info.storeName;
          console.log(`[period-total-scoreboard-run]   (${info.storesDone}/${info.storesTotal}) ${info.storeName}: ${info.status}`);
        }
      }
    } else {
      console.log('[period-total-scoreboard-run] progress', JSON.stringify(info));
    }
  }, {});

  const elapsedS = ((Date.now() - t0) / 1000).toFixed(1);
  if (!result) { console.error('[period-total-scoreboard-run] runPeriodTotalBacktest returned null (no laborRows loaded) — aborting, nothing written'); process.exitCode = 1; return; }

  console.log(`\n[period-total-scoreboard-run] done in ${elapsedS}s. runDate=${result.runDate} storesScored=${result.storesScored}/${STORE_LOCS.length}`);
  console.log(`[period-total-scoreboard-run] winnerCounts: ${JSON.stringify(result.winnerCounts)}`);
  console.log(`[period-total-scoreboard-run] medianSimpleMape=${fmtPct(result.medianSimpleMape)} medianBestEngMape=${fmtPct(result.medianBestEngMape)}`);

  console.log(`\n[period-total-scoreboard-run] ── vs. the 2026-07-25 production run (memory/simple-models-propagation.md) ──`);
  const cmp = compareToBaseline(result, JULY_BASELINE);
  console.log(`  stores scored: now ${result.storesScored} vs baseline ${JULY_BASELINE.storesScored} (Δ${cmp.storesScoredDelta >= 0 ? '+' : ''}${cmp.storesScoredDelta})`);
  for (const [m, v] of Object.entries(cmp.winnerCounts)) console.log(`  winner=${m}: now ${v.now} vs baseline ${v.baseline}`);
  console.log(`  median Simple MAPE: now ${fmtPct(cmp.medianSimpleMape.now)} vs baseline ${fmtPct(cmp.medianSimpleMape.baseline)}`);
  console.log(`  median best-engineered MAPE: now ${fmtPct(cmp.medianBestEngMape.now)} vs baseline ${fmtPct(cmp.medianBestEngMape.baseline)}`);

  console.log(`\n[period-total-scoreboard-run] ── per-store results ──`);
  for (const [loc, s] of Object.entries(result.perStore).sort((a, b) => a[1].storeName.localeCompare(b[1].storeName))) {
    const rankedStr = s.ranked.map(r => `${r.model}:${r.mape}%`).join(' ');
    console.log(`  ${loc} ${s.storeName.padEnd(28)} winner=${(s.winner || '—').padEnd(7)} folds=${s.folds}  [${rankedStr}]`);
  }
  const notScored = STORE_LOCS.filter(l => !result.perStore[l]);
  if (notScored.length) console.log(`\n[period-total-scoreboard-run] not scored (insufficient history for a ${result.periodDays}-day window): ${notScored.map(l => STORE_NAMES[l] || l).join(', ')}`);

  console.log(`\n[period-total-scoreboard-run] ── PREVIEW ONLY — what applyPeriodTotalWinners WOULD change (model_assignments last written ${assignmentsUpdatedAt || 'never'}; NOTHING applied by this run) ──`);
  const preview = previewPeriodTotalWinners(result, currentAssignments);
  console.log(`  would touch ${preview.wouldApply} (loc,horizon) entries: ${preview.flips.length} would flip, ${preview.unchanged} already match, ${preview.manualOverridesPreserved} manual overrides preserved untouched`);
  for (const f of preview.flips) console.log(`    ${f.loc} ${f.storeName.padEnd(28)} ${f.hz.padEnd(7)} ${f.from} → ${f.to} (${f.mape == null ? '—' : f.mape + '%'})`);

  const written = await writeScoreboardResult(result);
  console.log(`\n[period-total-scoreboard-run] wrote fresh result to user_settings('${PT_SETTING_KEY}') savedAt=${written.savedAt} — model_assignments NOT touched.`);
}

// ── --apply: writes model_assignments for real ───────────────────────────────────────────────────
// Owner-approved (2026-12-04, via Mise, after reviewing the read-only run's numbers). Applies the
// Scoreboard result ALREADY STORED in user_settings('model_period_scoreboard') by a prior
// read-only run of this script — does not recompute it, so what's written here is exactly what
// was reviewed. Independently re-reads model_assignments back from Supabase afterward and prints
// a real before/after check (updated_at moved, a sample of expected flips actually landed with
// periodTotal:true, weekly entries untouched) rather than assuming the write worked.
async function applyScoreboardResult() {
  if (!supabase) { console.error('[period-total-scoreboard-run] missing VITE_SUPABASE_URL/SUPABASE_SERVICE_ROLE_KEY — aborting'); process.exitCode = 1; return; }

  const { result, priorApplied, updatedAt: scoreboardUpdatedAt } = await loadStoredScoreboardResult();
  console.log(`[period-total-scoreboard-run] applying stored Scoreboard result: runDate=${result.runDate} storesScored=${result.storesScored} (written ${scoreboardUpdatedAt})`);
  if (priorApplied) console.warn(`[period-total-scoreboard-run] WARNING: this result was already marked applied once (${JSON.stringify(priorApplied).slice(0, 200)}...) — re-applying is idempotent (same winners, same ref string) but re-check this is intentional.`);

  const before = await loadCurrentModelAssignments();
  console.log(`[period-total-scoreboard-run] current model_assignments: ${Object.keys(before.value).length} stores, last written ${before.updatedAt}`);

  const { merged, applied, changes } = computeAppliedModelAssignments(result, before.value);
  if (!applied) { console.error('[period-total-scoreboard-run] computeAppliedModelAssignments produced 0 applied entries — aborting, nothing written. Investigate before retrying.'); process.exitCode = 1; return; }
  console.log(`[period-total-scoreboard-run] computed ${applied} (loc,horizon) entries, ${changes.length} of which change the model:`);
  for (const c of changes) console.log(`    ${c.loc} ${c.storeName.padEnd(28)} ${c.hz.padEnd(7)} ${c.from} → ${c.to} (${c.mape == null ? '—' : c.mape + '%'})`);

  // Sanity gate before the real write: weekly must never appear (default horizons is
  // ['monthly','yearly'] and computeAppliedModelAssignments never touches a key outside what it's
  // told to), and every store touched must still carry its OWN loc's weekly entry unchanged.
  const weeklyTouched = changes.some(c => c.hz === 'weekly');
  const weeklyPreserved = Object.entries(before.value).every(([loc, v]) => !v || !v.weekly || (merged[loc] && JSON.stringify(merged[loc].weekly) === JSON.stringify(v.weekly)));
  if (weeklyTouched || !weeklyPreserved) { console.error(`[period-total-scoreboard-run] SANITY GATE FAILED — weeklyTouched=${weeklyTouched} weeklyPreserved=${weeklyPreserved}. Aborting, nothing written.`); process.exitCode = 1; return; }
  console.log('[period-total-scoreboard-run] sanity gate passed: weekly untouched for every store.');

  await writeModelAssignments(merged);
  const appliedRes = { applied, changes };
  await writeScoreboardApplied(result, appliedRes);
  console.log(`[period-total-scoreboard-run] wrote model_assignments (${Object.keys(merged).length} stores) and updated model_period_scoreboard.applied.`);

  // Independent re-read — never trust the write without reading it back.
  const after = await loadCurrentModelAssignments();
  console.log(`\n[period-total-scoreboard-run] ── VERIFICATION (independent re-read) ──`);
  console.log(`  updated_at moved: ${before.updatedAt} → ${after.updatedAt} (${after.updatedAt !== before.updatedAt ? 'OK, moved' : 'FAILED, unchanged'})`);
  let flipsConfirmed = 0, flipsMismatched = 0;
  for (const c of changes) {
    const entry = after.value[c.loc] && after.value[c.loc][c.hz];
    const ok = entry && entry.model === c.to && entry.periodTotal === true && entry.backtestDate === result.runDate;
    if (ok) flipsConfirmed++; else { flipsMismatched++; console.error(`  MISMATCH: ${c.loc} ${c.hz} expected model=${c.to} periodTotal=true, got ${JSON.stringify(entry)}`); }
  }
  console.log(`  flips confirmed in the re-read: ${flipsConfirmed}/${changes.length} (${flipsMismatched} mismatched)`);
  let weeklyOk = true;
  for (const [loc, v] of Object.entries(before.value)) {
    if (v && v.weekly) { const same = after.value[loc] && JSON.stringify(after.value[loc].weekly) === JSON.stringify(v.weekly); if (!same) { weeklyOk = false; console.error(`  WEEKLY CHANGED for ${loc} — before=${JSON.stringify(v.weekly)} after=${JSON.stringify(after.value[loc] && after.value[loc].weekly)}`); } }
  }
  console.log(`  weekly entries untouched: ${weeklyOk ? 'OK' : 'FAILED — see above'}`);
  let manualOk = true;
  for (const [loc, v] of Object.entries(before.value)) {
    for (const hz of ['monthly', 'yearly']) {
      if (v && v[hz] && !v[hz].backtestDate) { // was a manual override before the write
        const same = after.value[loc] && JSON.stringify(after.value[loc][hz]) === JSON.stringify(v[hz]);
        if (!same) { manualOk = false; console.error(`  MANUAL OVERRIDE CHANGED for ${loc} ${hz} — before=${JSON.stringify(v[hz])} after=${JSON.stringify(after.value[loc] && after.value[loc][hz])}`); }
      }
    }
  }
  console.log(`  manual overrides untouched: ${manualOk ? 'OK (none existed to disturb)' : 'FAILED — see above'}`);
  if (after.updatedAt === before.updatedAt || flipsMismatched > 0 || !weeklyOk || !manualOk) { console.error('\n[period-total-scoreboard-run] VERIFICATION FAILED — see errors above.'); process.exitCode = 1; return; }
  console.log('\n[period-total-scoreboard-run] VERIFICATION PASSED — model_assignments is live with the fresh Period-Total Scoreboard winners.');
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const run = process.argv.includes('--apply') ? applyScoreboardResult : main;
  run().catch(err => { console.error('[period-total-scoreboard-run] fatal:', err); process.exit(1); });
}
