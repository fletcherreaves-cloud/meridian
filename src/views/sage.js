// @ts-nocheck
import * as React from 'react';
import { createPortal } from 'react-dom';
import * as XLSX from 'xlsx';
import { supabase, saveTask, saveFeatureRequest, loadSagePrompts, saveSagePrompt, deleteSagePrompt, updateSagePromptSchedule, setSagePromptShared, searchQsrKb } from '../lib/supabase.js';
import { STORE_NAMES, activeStoreCount, QSR_DAR_FIELDS, QSR_FOB_FIELDS, QSR_EBOS_FIELDS, qsrFieldLabelMap } from '../constants.js';
import { escapeHtml as esc } from '../utils/fmt.js';
import { businessDate } from '../utils/date.js';
import { printHtml } from '../utils/print-html.js';
import { fobSnapshotByStore } from '../engine/eom-inventory.js';
import { metricSeries, metricAvg, metricRate } from '../engine/metric-source.js';
import { InfoIcon } from '../engine/forecast.js';
import { altitudeForRole } from '../engine/curated-home.js';
import { classifyObviousPair } from '../engine/signal-registry.js';
import { hasPermission } from '../engine/permissions.js';
import { navigationDirectory } from '../app/panel-registry.js';
import { ModalShell, Z } from '../components/ModalShell.js';
import { aggregateLifelenzLabor } from '../../supabase/functions/sage-chat/lifelenz-labor-agg.js';
// Cross-device cloud persistence (dispatch #187): reuse the SAME generic {data,savedAt}
// blob-sync helpers labor-tools.js/analytics.js already use for model_backtest_summary/
// dialed_in — CLAUDE.md's "check whether a helper exists before writing one." blob-sync.js
// is already the shared push/hydrate abstraction; no SAGE-specific wrapper needed.
import { pushBlob as _pushBlob, readBlobLocal as _readBlobLocal, hydrateBlob as _hydrateBlob } from '../lib/blob-sync.js';
import { callSageStream } from '../lib/sage-client.js';

const h = React.createElement;
const { useState: uSt, useRef: uRef, useEffect: uEf, useCallback: uCb, useMemo: uMemo } = React;

const amber = '#f59e0b';
const muted = '#6b7280';
const grn   = '#10b981';
const red   = '#ef4444';

const SAGE_THREAD_KEY = 'mf_sage_thread_v1';
const SAGE_SESSIONS_KEY = 'mf_sage_sessions_v1';   // archived past conversations (recoverable "tabs")
const SAGE_THREAD_SETTING = 'sage_thread';         // user_settings key — cloud mirror of the active thread
const SAGE_SESSIONS_SETTING = 'sage_sessions';     // user_settings key — cloud mirror of archived sessions

// SAGE_THREAD_KEY/SAGE_SESSIONS_KEY predate the {data,savedAt} cloud-sync envelope
// (dispatch #187) — existing localStorage may still hold a bare array from a pre-#187
// build. Treated as savedAt:0 (oldest) so it never wins a hydration comparison against a
// genuine timestamped write, local or cloud — mirrors blob-sync.js's own normalizeDialedIn
// legacy-shape handling for the pre-#118 dialed-in blob (same migration problem, same fix).
export function _normSageBlob(raw) {
  if (Array.isArray(raw)) return { data: raw, savedAt: 0 };
  if (raw && typeof raw === 'object' && Array.isArray(raw.data)) return { data: raw.data, savedAt: raw.savedAt || 0 };
  return { data: [], savedAt: 0 };
}

// Payload bound for archived sessions (dispatch #187, task 4 — "measure before shipping, cap
// only if genuinely large"). Measured: a synthetic-but-realistic 25-session archive (2-9 turns
// each, SAGE's actual answer length — ranked tables + root-cause + tiered action plans run
// long) serializes to 428 KB typical / 646 KB heavy-tail. That's well past "multiple hundred
// KB", so this caps TOTAL SERIALIZED SIZE, not just the pre-existing 25-session count cap —
// dropping the OLDEST sessions (end of the newest-first array) until back under budget. 300KB
// is comfortably under both a browser's localStorage quota and a reasonable per-save network
// payload, while still holding a real multi-conversation archive.
const SAGE_SESSIONS_MAX_BYTES = 300 * 1024;
function _byteLen(s) {
  try { return new TextEncoder().encode(s).length; } catch { return s.length; }
}
export function _capSessionsBySize(newestFirst, maxBytes = SAGE_SESSIONS_MAX_BYTES) {
  let arr = newestFirst;
  while (arr.length > 1 && _byteLen(JSON.stringify(arr)) > maxBytes) {
    arr = arr.slice(0, -1); // drop the oldest (last) session
  }
  return arr;
}

// ── Data summary helpers ──────────────────────────────────────────────────────
function _avg(arr) {
  const v = arr.filter(x => x != null && !isNaN(x));
  return v.length ? v.reduce((a,b)=>a+b,0)/v.length : null;
}

function _fmt(n, d=1) { return n != null ? n.toFixed(d) : '—'; }

// metric-source.js resolves percentage-shaped metrics (laborPct, park, discPct, …) as
// fractions (0-1), matching parsePct's normalization and analytics.js's own ×100 display
// convention for the same fields — this guards the null case a bare `n*100` would corrupt
// into "0.00%" instead of "—".
function _fmtPct(frac, d=2) { return frac != null ? (frac * 100).toFixed(d) + '%' : '—'; }

function _dollar(n) {
  if (n == null) return '—';
  const abs = Math.abs(Math.round(n));
  return (n < 0 ? '-' : '') + '$' + abs.toLocaleString();
}

function _storeName(loc) {
  return STORE_NAMES?.[String(loc)] || `Store ${loc}`;
}

// #270 phase 1 — the last-N-days window every metric-source.js-backed summary below uses.
function _lastNDaysRange(days) {
  const e = new Date();
  const s = new Date(e); s.setDate(s.getDate() - days);
  return { s, e };
}

// #270 phase 1, defect #1 (most severe): this used to gate on ds.laborRows.length > 0 — the
// same manual-upload dependency the rest of this fix removes elsewhere, so a device with only
// cloud data (no manual upload, ever) concluded SAGE had "no data at all" and hid the
// data-driven empty-state copy + quick prompts entirely.
//
// Historically NOT using ds.loaded here even though it looks like the obvious fix: ds.loaded
// used to be ALSO laborRows-derived (`ds.loaded = ds.laborRows.length > 0` verbatim), so
// swapping to it would have traded one manual-only check for an identically-broken one under
// a different name. That wider bug — every `if (!ds.loaded)` gate across the app (analytics.js
// alone had 10+) potentially blocked on a device with cloud data and no manual upload — was
// out of this issue's stated phase-1 scope (SAGE's own summaries) and got its own fix later
// (engine/pipeline.js's dsHasData/annotateAutoFirstFlags, wired into App.js's setDs). ds.loaded
// is now itself auto-first-aware and would work here too, but sageHasData is left as its own
// explicit field list rather than swapped to it: it deliberately also checks ctrlRows (manual-
// only, not one of stream-freshness.js's STREAMS, so dsHasData doesn't check it) as a real
// SAGE-specific "has anything at all" signal, which is a genuine behavior difference, not
// leftover duplication to clean up blindly.
export function sageHasData(ds) {
  return !!(ds && (
    ds.qsrActSummaryRows?.length || ds.glimpseRows?.length || ds.cashRows?.length ||
    ds.qsrFobRows?.length || ds.salesLedgerRows?.length ||
    ds.opsCashRows?.length || ds.opsLaborRows?.length || ds.opsServiceRows?.length ||
    ds.ctrlRows?.length || ds.laborRows?.length || ds.schedRows?.length
  ));
}

// Total resolved (store, day) coverage for one auto-first metric, across every store in
// `locs` over `range` — used for the data-inventory block so it reports what the summaries
// actually read, not a manual upload's raw row count (#270 phase 1, defect #3).
function _resolvedDayCount(ds, locs, range, key) {
  return locs.reduce((n, loc) => n + Object.keys(metricSeries(ds, loc, range, key)).length, 0);
}

function _recentRows(rows, days) {
  const cutoff = new Date(); cutoff.setDate(cutoff.getDate() - days);
  const recent = rows.filter(r => {
    const d = r.date instanceof Date ? r.date : new Date(r.date);
    return !isNaN(d.getTime()) && d >= cutoff;
  });
  return recent.length >= Math.min(5, rows.length) ? recent : rows;
}

// #270 phase 1 — was reading ds.laborRows (manual Labor Excel upload) directly: blank on any
// device without that upload, stale past the last one. Routed through metric-source.js's
// auto-first resolver (laborPct/tpph/otHrs/otDollar all already chain Glimpse/Controls-cloud/
// Ops-pull ahead of the manual upload), same precedent as buildFobSummary below.
export function buildLaborSummary(ds) {
  const locs = Object.keys(STORE_NAMES);
  if (!locs.length) return null;
  const range = _lastNDaysRange(60);

  const perStore = locs.map(loc => {
    const laborPcts = Object.values(metricSeries(ds, loc, range, 'laborPct'));
    const tpphs     = Object.values(metricSeries(ds, loc, range, 'tpph'));
    const otHrsVals = Object.values(metricSeries(ds, loc, range, 'otHrs'));
    const otDolVals = Object.values(metricSeries(ds, loc, range, 'otDollar'));
    return {
      loc, name: _storeName(loc),
      laborPct: _avg(laborPcts), tpph: _avg(tpphs),
      otHrs: otHrsVals.reduce((a,b) => a+b, 0),
      otDollar: otDolVals.reduce((a,b) => a+b, 0),
      dayCount: laborPcts.length,
    };
  });
  const totalDays = perStore.reduce((n, s) => n + s.dayCount, 0);
  if (totalDays < 5) return null;

  const distAvgLabor = metricAvg(ds, locs, range, 'laborPct');
  // distAvgTpph via metricRate, not metricAvg (dispatch #155) — _lastNDaysRange's `e` is
  // literally `new Date()` (no lastClosedBusinessDay clip), so this 60-day window always
  // includes today's still-open business day, and SAGE reports this figure to the owner as
  // fact whenever asked about labor mid-day.
  const distAvgTpph  = metricRate(ds, locs, range, 'tpph');
  const totalOtDollar = perStore.reduce((s, r) => s + r.otDollar, 0);
  const totalOtHrs    = perStore.reduce((s, r) => s + r.otHrs, 0);

  // laborPct is a fraction (parsePct normalizes every loader to 0-1, per analytics.js's own
  // ×100 display convention for this same field) — the pre-existing code here concatenated it
  // raw (e.g. "0.28%" instead of "28.00%"), a real display bug independent of the sourcing fix,
  // corrected alongside it since it directly affects what SAGE tells the owner.
  const stores = perStore.filter(s => s.laborPct != null).sort((a,b) => b.laborPct - a.laborPct);

  let out = `LABOR & STAFFING (${totalDays} store-days, auto-first sourced, last 60 days — FIXED window, do not scale/halve for a different one, call query_labor_summary instead):
  District avg: Labor ${_fmtPct(distAvgLabor)} | TPPH ${_fmt(distAvgTpph)} | Total OT: ${_dollar(totalOtDollar)} (${Math.round(totalOtHrs)}h)
`;
  if (stores.length) {
    out += '\n  STORE LABOR% RANKING (worst to best):\n';
    out += `  | # | Store | Labor% | TPPH | OT $ |\n  | - | ----- | ------ | ---- | ---- |\n`;
    stores.forEach((s, i) => {
      out += `  | ${i+1} | ${s.name} (${s.loc}) | ${_fmtPct(s.laborPct)} | ${_fmt(s.tpph)} | ${s.otDollar > 50 ? _dollar(s.otDollar) : '—'} |\n`;
    });
  }
  return out;
}

// FOB from the AUTHORITATIVE auto stream (qsr_fob), dollar-weighted (Σ$ ÷ Σsales) — the SAME engine
// the Inventory Control dashboard uses. Fixes the old build, which read the stale MANUAL food-cost
// upload (ds.fobRows, near-zero/unscaled) AND averaged percentages (violating the dollar-weight rule).
export function buildFobSummary(ds) {
  const rows = ds?.qsrFobRows || [];
  if (rows.length < 3) return null;
  const monthOf = r => (typeof r.date === 'string' ? r.date : (r.date?.toISOString?.() || '')).slice(0, 7);
  const months = [...new Set(rows.map(monthOf).filter(Boolean))].sort();
  const period = months[months.length - 1];
  if (!period) return null;

  const snap = fobSnapshotByStore(rows, period);   // per loc: { sales, comp, raw, cond, emp, statv, unex, fob, fobPct }
  // qsr_fob.loc is always zero-padded 7-char NSN at the DB level (scripts/qsrsoft-pull.mjs
  // pads on write) — fobSnapshotByStore's keys inherit that padding, so _storeName(loc) (keyed
  // by STORE_NAMES' unpadded convention) missed and fell back to "Store 0003708" for every
  // store in this ranking (2026-08-06, found auditing qsr_fob loc-padding across consumers).
  const stores = Object.entries(snap).map(([loc, v]) => { const L = String(parseInt(loc, 10)); return { loc: L, name: _storeName(L), ...v }; }).filter(s => s.sales > 0);
  if (!stores.length) return null;

  const sum = f => stores.reduce((a, s) => a + (s[f] || 0), 0);
  const totSales = sum('sales'), totFob = sum('fob');
  const distPct = totSales ? (totFob / totSales) * 100 : null;
  const comps = [['comp', 'Comp Waste'], ['raw', 'Raw Waste'], ['cond', 'Condiments'], ['emp', 'Emp/Mgr Meals'], ['statv', 'Stat Variance'], ['unex', 'Unexplained']];

  let out = `FOB / FOOD COST — auto qsr_fob stream, MTD ${period}, DOLLAR-WEIGHTED (Σ$ ÷ Σ product sales). Authoritative — use these, not any uploaded food-cost file:
  District FOB: ${_fmt(distPct, 2)}%  ·  FOB $${Math.round(totFob).toLocaleString()} on $${Math.round(totSales).toLocaleString()} product sales (${stores.length} stores)
`;
  out += '\n  COMPONENT BREAKDOWN (district, dollar-weighted % of sales):\n';
  for (const [k, label] of comps) {
    const pct = totSales ? (sum(k) / totSales) * 100 : null;
    out += `    ${label}: ${_fmt(pct, 2)}%  ($${Math.round(sum(k)).toLocaleString()})\n`;
  }

  const ranked = stores.slice().sort((a, b) => (b.fobPct || 0) - (a.fobPct || 0));
  out += '\n  STORE FOB RANKING (highest first):\n';
  out += `  | # | Store | FOB% | FOB $ | vs District | Top Driver |\n  | - | ----- | ---- | ----- | ----------- | ---------- |\n`;
  ranked.forEach((s, i) => {
    const pct = (s.fobPct || 0) * 100;
    const vsDist = distPct != null ? pct - distPct : null;
    const drv = comps.map(([k, label]) => ({ label, share: s.sales ? (s[k] || 0) / s.sales : 0, $: s[k] || 0 })).sort((a, b) => b.share - a.share)[0];
    out += `  | ${i + 1} | ${s.name} (${s.loc}) | ${_fmt(pct, 2)}% | $${Math.round(s.fob || 0).toLocaleString()} | ${vsDist != null ? (vsDist >= 0 ? '+' : '') + _fmt(vsDist) + 'pp' : '—'} | ${drv ? `${drv.label} ${_fmt(drv.share * 100, 2)}%` : '—'} |\n`;
  });
  return out;
}

// #270 phase 1 — was reading ds.opsRows (manual Operations Report upload) directly. oepe/park
// both already chain Glimpse-cloud/opsServiceRows/opsRows in metric-source.js.
export function buildOpsSummary(ds) {
  const locs = Object.keys(STORE_NAMES);
  if (!locs.length) return null;
  const range = _lastNDaysRange(60);

  const perStore = locs.map(loc => {
    const oepes = Object.values(metricSeries(ds, loc, range, 'oepe'));
    const parks = Object.values(metricSeries(ds, loc, range, 'park'));
    return { loc, name: _storeName(loc), oepe: _avg(oepes), park: _avg(parks), dayCount: oepes.length };
  });
  const totalDays = perStore.reduce((n, s) => n + s.dayCount, 0);
  if (totalDays < 3) return null;

  // distOepe via metricRate, not metricAvg (dispatch #155) — same _lastNDaysRange shape as
  // distAvgTpph above (buildLaborSummary): `e` is literally `new Date()`, always including
  // today's still-open business day.
  const distOepe = metricRate(ds, locs, range, 'oepe');
  const distPark = metricAvg(ds, locs, range, 'park');

  const stores = perStore.filter(s => s.oepe != null).sort((a,b) => b.oepe - a.oepe);

  let out = `SERVICE TIMES / OEPE (${totalDays} store-days, auto-first sourced, last 60 days):
  District avg OEPE: ${_fmt(distOepe, 0)}s | Park rate: ${_fmtPct(distPark)}
`;
  if (stores.length) {
    out += '\n  STORE OEPE RANKING (slowest first):\n';
    out += `  | # | Store | OEPE | Park% |\n  | - | ----- | ---- | ----- |\n`;
    stores.forEach((s, i) => {
      out += `  | ${i+1} | ${s.name} (${s.loc}) | ${_fmt(s.oepe, 0)}s | ${_fmtPct(s.park)} |\n`;
    });
  }
  return out;
}

export function buildSmgSummary(ds) {
  const rows = ds?.smgFullscale || [];
  if (!rows.length) return null;

  // Most recent record per store
  const byLoc = {};
  for (const r of rows) {
    const loc = String(r.loc || '');
    if (!byLoc[loc] || r.year > byLoc[loc].year || (r.year === byLoc[loc].year && r.month > byLoc[loc].month)) {
      byLoc[loc] = r;
    }
  }

  const stores = Object.values(byLoc)
    .map(r => ({
      loc: String(r.loc),
      name: _storeName(r.loc),
      osatTop2: r.osatTop2,
      osatB2B: r.osatB2B,
      dtProblem: r.dtProblem,
      period: `${r.year}-${String(r.month).padStart(2,'0')}`,
    }))
    .sort((a,b) => (a.osatTop2 ?? 100) - (b.osatTop2 ?? 100));

  const distOsat = _avg(stores.map(s => s.osatTop2));

  // #85 #3: osatTop2/dtProblem are parsed as 0-1 FRACTIONS (src/parsers/index.js's `_num01`
  // guard, `>= 0 && <= 1`), same convention smg-voice.js already renders correctly
  // (`(p*100).toFixed(2)+'%'`) and morning-brief.js defends against with a `>1` scale guard.
  // This block was comparing the raw fraction against a PERCENT threshold (`< 90`, always true
  // for any real value) and printing it bare with a literal '%' appended (e.g. "0.91%" instead
  // of "91.00%") -- every store read as failing regardless of actual performance. Fixed at this
  // one render site with the file's own existing _fmtPct helper, not by rescaling the parse
  // layer (which every other consumer already reads correctly as a fraction).
  let out = `SMG VOICE / CUSTOMER SATISFACTION:
  District avg OSAT top-2: ${_fmtPct(distOsat, 2)} (target ≥90%)
`;
  if (stores.length) {
    out += '\n  STORE OSAT RANKING (worst first):\n';
    out += `  | # | Store | OSAT% | DT Problem% | Period |\n  | - | ----- | ----- | ----------- | ------ |\n`;
    stores.forEach((s, i) => {
      const flag = s.osatTop2 != null && s.osatTop2 < 0.90 ? ' ⚠' : '';
      out += `  | ${i+1} | ${s.name} (${s.loc})${flag} | ${_fmtPct(s.osatTop2, 2)} | ${s.dtProblem != null ? _fmtPct(s.dtProblem, 2) : '—'} | ${s.period} |\n`;
    });
  }
  return out;
}

// #270 phase 1 — was reading ds.ctrlRows (manual Controls upload) directly. discPct/cashOSAmt
// both already chain Ops-pull-cloud/emailed-Glimpse/Cash-Sheet ahead of the manual upload.
//
// Also fixes defect #4 from the issue: this used to compute a 60-day MEAN |cash O/S| per
// store and label it "NOTABLE EXCEPTIONS" — SAGE then reported that mean as "two open Cash
// O/S exceptions." A 60-day average magnitude is not an exception in any sense a reader
// would expect; it's a store's typical drift. Relabeled below so an average reads as an
// average, and the framing no longer invites that misreading.
export function buildControlsSummary(ds) {
  const locs = Object.keys(STORE_NAMES);
  if (!locs.length) return null;
  const range = _lastNDaysRange(60);

  // Flat (not average-of-averages) accumulators for the district-wide cash O/S figure --
  // matches distDisc's own metricAvg(), which sums every resolved store-day once.
  let cashSum = 0, cashN = 0;
  const perStore = locs.map(loc => {
    const discSeries = metricSeries(ds, loc, range, 'discPct');
    const cashSeries = metricSeries(ds, loc, range, 'cashOSAmt');
    const discPcts = Object.values(discSeries);
    const cashOS   = Object.values(cashSeries).map(v => Math.abs(v));
    cashOS.forEach(v => { cashSum += v; cashN++; });
    // discPct and cashOSAmt resolve through different chains (discPct: opsCashRows->ctrlRows;
    // cashOSAmt: glimpseRows->cashRows->opsCashRows->ctrlRows) -- a device can have one without
    // the other (e.g. emailed Glimpse only, no ops-pull cash rows, no manual Controls upload).
    // Gating totalDays on discPct alone would return null for that device even with every
    // cash-O/S day resolved -- the same silent-empty failure this rewrite exists to remove.
    const dayCount = new Set([...Object.keys(discSeries), ...Object.keys(cashSeries)]).size;
    return { loc, name: _storeName(loc), discPct: _avg(discPcts), cashOS: _avg(cashOS), dayCount };
  });
  const totalDays = perStore.reduce((n, s) => n + s.dayCount, 0);
  if (totalDays < 3) return null;

  const distDisc = metricAvg(ds, locs, range, 'discPct');
  const distCashOS = cashN ? cashSum / cashN : null;

  const elevated = perStore
    .filter(s => (s.discPct != null && s.discPct > 0.03) || (s.cashOS != null && s.cashOS > 75))
    .sort((a,b) => (b.discPct||0) - (a.discPct||0));

  // PR #271 review — this used to gate on distDisc alone, so a device resolving cashOSAmt via
  // glimpseRows but never discPct (no opsCashRows, no manual Controls) returned null here even
  // with every cash-O/S day resolved. Both district figures now keep the section alive.
  if (!elevated.length && distDisc == null && distCashOS == null) return null;

  let out = `CONTROLS (${totalDays} store-days, auto-first sourced, last 60 days):
  District avg discount: ${_fmtPct(distDisc)} | District avg |Cash O/S|: ${distCashOS != null ? _dollar(distCashOS) : '—'}
`;
  if (elevated.length) {
    out += '\n  STORES WITH AN ELEVATED 60-DAY AVERAGE (not open exceptions — a mean, worth a look, not a flagged incident):\n';
    for (const s of elevated) {
      const parts = [];
      if (s.discPct != null && s.discPct > 0.03) parts.push(`Disc avg ${_fmtPct(s.discPct)}`);
      if (s.cashOS != null && s.cashOS > 75) parts.push(`Cash O/S avg ${_dollar(s.cashOS)}`);
      out += `    ${s.name} (${s.loc}): ${parts.join(' | ')}\n`;
    }
  }
  return out;
}

export function buildScheduleSummary(ds) {
  const rows = ds?.schedRows || [];
  if (rows.length < 5) return null;
  const working = _recentRows(rows, 30);

  // Only include rows where we have both schVLH and needVLH
  const gapped = working.filter(r => r.schVLH != null && r.needVLH != null);
  if (!gapped.length) return null;

  const distGap = _avg(gapped.map(r => r.schVLH - r.needVLH));

  // #85: per-store gap now goes through the SAME aggregation query_lifelenz_labor uses
  // (aggregateLifelenzLabor, #82's fix) instead of a second, independently hand-rolled
  // average -- two implementations of "average the daily gap" is exactly the kind of
  // duplication that drifts, which is what let this static summary and the live tool
  // disagree in the first place (memory/dispatch-85.md #2). Field names adapted (this file's
  // camelCase rows -> the snake_case shape the shared aggregator expects, built for raw
  // Supabase rows); avg_daily_gap is genuinely per-day (gap_vlh_total ÷ days), same
  // guarantee #82 already tested.
  const perStore = aggregateLifelenzLabor(
    gapped.map(r => ({ loc: r.loc, sch_vlh: r.schVLH, need_vlh: r.needVLH })),
  );
  const stores = perStore
    .map(s => ({ loc: s.loc, name: _storeName(s.loc), avgGap: s.avg_daily_gap }))
    .filter(s => s.avgGap != null)
    .sort((a,b) => Math.abs(b.avgGap) - Math.abs(a.avgGap));

  if (!stores.length) return null;

  let out = `LIFELENZ SCHEDULING (${working.length} schedule days, last 30 days — VLH scheduling detail only; for "which stores are under/over-staffed" use query_labor_summary's Act-vs-Need instead, which is on the Controls/DAR basis and can disagree sharply with this one for the same store):
  District avg Sch vs Need gap: ${distGap != null ? (distGap>=0?'+':'')+_fmt(distGap,1) : '—'}h/day
`;
  out += '\n  TOP SCHEDULING GAPS BY STORE:\n';
  stores.slice(0, 8).forEach((s, i) => {
    const dir = s.avgGap > 0 ? 'over-staffed' : 'under-staffed';
    out += `    ${i+1}. ${s.name} (${s.loc}): ${(s.avgGap>=0?'+':'')+_fmt(s.avgGap,1)}h/day avg (${dir})\n`;
  });
  return out;
}

// ── QSRSoft field definitions section for SAGE ───────────────────────────────
// STATIC_FIELD_DEFS — src/constants.js's QSR_*_FIELDS dictionaries, reshaped to the same
// {page: {label: desc}} shape as the live-scraped ds.qsrFieldDefs (loaded from the
// qsr_field_definitions Supabase table — see memory files on the info-icon scraper pipeline).
// That live table is populated by an owner-run Playwright capture pass and is not guaranteed to
// be loaded in every environment/deployment; these static dictionaries are hand-built from the
// same real QSRSoft source (screenshots/field-definitions-parsed.json + the pull scripts' own
// documented columns) so SAGE still has real field definitions to fall back on when the live
// table is empty, rather than silently dropping this whole section (buildFieldDefsSection used to
// return '' outright when qsrFieldDefs was falsy).
const STATIC_FIELD_DEFS = {
  dar:  qsrFieldLabelMap(QSR_DAR_FIELDS),
  fob:  qsrFieldLabelMap(QSR_FOB_FIELDS),
  ebos: qsrFieldLabelMap(QSR_EBOS_FIELDS),
};

function buildFieldDefsSection(qsrFieldDefs) {
  const PAGES = [
    { key: 'fob',  label: 'FOB / Food Cost' },
    { key: 'dar',  label: 'Daily Activity Report (DAR)' },
    { key: 'ops',  label: 'Operations Report' },
    { key: 'cash', label: 'Cash / Controls' },
    { key: 'ebos', label: 'eBOS Purchases' },
  ];
  let out = '';
  for (const p of PAGES) {
    // Live (scraped) definitions win when present; the static dictionary fills any label the
    // live table doesn't have (or the whole page, when the live table isn't loaded at all).
    const fields = { ...STATIC_FIELD_DEFS[p.key], ...qsrFieldDefs?.[p.key] };
    if (!Object.keys(fields).length) continue;
    out += `\n${p.label}:\n`;
    for (const [label, desc] of Object.entries(fields)) {
      out += `  ${label}: ${desc}\n`;
    }
  }
  return out
    ? `\nQSRSOFT FIELD DEFINITIONS (use when asked what a metric means):\n${'─'.repeat(60)}\n${out}`
    : '';
}

// Role-voice addendum (task #132 Phase 1, memory/plan-role-based-depth-tuning-2026-11-08.md
// recommendation #1) -- reuses curated-home.js's altitudeForRole (the same store/patch/district
// collapse of the 9-rung ladder already proven in Curated Home + the Huddle) rather than
// inventing a 4th role-voicing scheme. Worded for an interactive Q&A answer, not a once-daily
// note, since that's the ALTITUDE_VOICE text's own framing in huddle-narrative.js and doesn't
// fit SAGE's turn-by-turn format directly.
const ROLE_VOICE = {
  store: 'The person asking is a GM, AM, DM, or SM running one store day to day. Answer '+
    'tactically, in plain restaurant language: lead with the decision, not the methodology. '+
    'Skip district-wide comparisons unless they directly change what this store should do today.',
  // Matches curated-home.js's own ALTITUDE_BY_ROLE exactly -- DO collapses to 'patch' there
  // (district-ops but still closer to the patch/supervisor altitude than VP/Owner/Admin), not
  // 'district'. Keep this wording in sync with that mapping rather than re-deriving a grouping.
  patch: 'The person asking is an Area Supervisor, Ops Manager, or District Ops lead covering a '+
    'patch of stores. Answer practically, but add patch-level comparison when it is informative '+
    '(e.g. how this store\'s number compares to others in their patch) -- they are coaching '+
    'multiple GMs, not just running one store.',
  district: 'The person asking is a VP, Owner, or Admin thinking district-wide. Add '+
    'district-comparison framing to any single-store answer (e.g. its rank or how it compares '+
    'to the district average) and frame recommendations around leading through supervisors, not '+
    'just a single-store fix list.',
};

// Owner ask 2026-12-13 ("add nested panels to search function... make sure Sage has this info as
// well"). Built from panel-registry.js's navigationDirectory(), the SAME PANELS/SECTIONS/`host`
// data the nav search dropdown/command palette now reads (see shell.js's navIndex +
// nestedSearchPanels()) -- not a second, hand-written "here's where things are" list that could
// silently drift from the real nav the moment a panel moves. There was no existing mechanism
// this could extend: `search_qsr_kb` reads the vendor's own `qsrsoft_kb` Help Center docs (how
// QSRSoft works), `search_project_memory` reads this repo's `sage_memory_kb` (why a metric/panel
// is built the way it is) -- neither has ever carried "where in Meridian's own UI does X live,"
// and the in-app Knowledge Base (KB_ARTICLES, src/engine/forecast.js) is static client-side copy
// SAGE's tools don't read either. Adding a THIRD kb-ish table/sync pipeline just for this would
// be new infrastructure (schema, an ingest job, a new tool) for something the registry already
// states exactly once -- so this reads it directly at prompt-build time instead.
// Role-only gate (hasPermission(userRole, p.perm), not the full app-session `sees` shell.js's
// navIndex uses) because a system-prompt build only has a role id, never live
// panel_access_overrides/the systemwide kill-switch -- see navigationDirectory()'s own comment
// for why that's an acceptable, deliberate narrowing here (worst case SAGE names a panel that
// caller's own override additionally hides; the real UI still gates the actual click).
function _navDirectoryText(userRole) {
  const sees = (p) => !p.perm || hasPermission(userRole, p.perm);
  const { sections, testKitchen } = navigationDirectory(sees);
  const line = (p) => p.children.length ? `${p.label} (→ ${p.children.join(', ')})` : p.label;
  const body = sections.map(s => `  ${s.section}: ${s.panels.map(line).join(', ')}`).join('\n');
  const tk = testKitchen.length
    ? `\n  ⚗ Test Kitchen (experimental/in-progress -- not yet promoted into a regular sidebar section, but real and openable): ${testKitchen.map(line).join(', ')}`
    : '';
  return `APP NAVIGATION -- answer "where do I find X" / "how do I get to X" directly from this list, no tool call needed. A parenthesized "→" list is a tab or mode INSIDE that panel (e.g. "Food Cost (→ End of Month)" means open Food Cost, then its End of Month mode), not a separate sidebar destination:\n${body}${tk}`;
}

// ── System prompt builder ─────────────────────────────────────────────────────
export function buildSystemPrompt(ds, signals, customSignalDefs, activeContext, userRole) {
  const roleVoice = ROLE_VOICE[altitudeForRole(userRole)];
  // CLAUDE.md standing rule: the business day runs 4:00am -> 4:00am, not midnight -> midnight —
  // the 00:00-04:00 block belongs to the PREVIOUS business day (overnight close/clean-up/late-
  // night volume land there). Previously this used calendar-day new Date().toISOString(), so
  // between midnight and 4am SAGE would tell the owner "today" is a business day that hasn't
  // started yet by the app's own definition, and would apply that wrong date to every query_*
  // tool call it makes on the owner's behalf. businessDate() (utils/date.js) is the same shared
  // ABC-cutover helper every other "today" in the app already uses — do not re-derive inline.
  const today = businessDate();
  // #270 phase 1 review — ds.storeIds is manual-labor-derived (App.js sets it from laborRows),
  // so it was 0 on the exact cloud-only device this fix targets. Static roster, same as every
  // builder above.
  // Active-store count (Duet card 5): STORE_NAMES still carries closed 18213 for name lookups, so its
  // raw length said 28. The per-store coverage windows below intentionally keep the full registry --
  // a 60-day window that straddles a close still contains that store's real days.
  const storeCount = activeStoreCount();

  // Live "what is the owner looking at right now" context, passed down from App.js's
  // sageActiveContext (built from the SAME view/selStore/routePanel state that drives what's
  // actually on screen behind the SAGE drawer) — a substitute for asking the owner to paste a
  // screenshot when their question implicitly refers to whatever panel is currently open (e.g.
  // "what's driving this?" while looking at a specific store). Optional: undefined for any
  // caller that doesn't have a live app session (scheduled/headless prompt runs), in which case
  // this line is simply omitted rather than guessed at.
  const viewingLine = (() => {
    if (!activeContext) return null;
    if (activeContext.routePanelLabel) return `Currently viewing: ${activeContext.routePanelLabel}`;
    if (activeContext.view === 'store' && activeContext.storeName) return `Currently viewing: Store Dashboard — ${activeContext.storeName} (${activeContext.storeLoc})`;
    if (activeContext.view === 'district') return 'Currently viewing: Analytics (District Grid)';
    if (activeContext.view === 'org') return 'Currently viewing: Org View';
    if (activeContext.view === 'command') return 'Currently viewing: At A Glance';
    return null;
  })();

  const confirmedSigs = (signals || [])
    .filter(s => s.confirmed)
    .map(s => `  • ${s.name}: r=${s.r?.toFixed(2)}, n=${s.n}`)
    .join('\n');

  const plausibleSigs = (signals || [])
    .filter(s => !s.confirmed && Math.abs(s.r || 0) >= 0.30)
    .map(s => `  • ${s.name}: r=${s.r?.toFixed(2)}`)
    .join('\n');

  // Owner-directed 2026-12-11 (same obviousness pass as Signal Watch/Scanner/Projections): a
  // promoted-to-sage pair that's mechanically expected (classifyObviousPair) still belongs in
  // SAGE's context -- it's real, verified data -- but must never be handed over framed the same
  // way as a genuine finding, or SAGE will present "more guests, more sales" back to the owner as
  // if it discovered something. Split into two labeled blocks instead of one.
  const promotedCustomAll = (customSignalDefs || [])
    .filter(d => d.status !== 'graveyard' && d.promoted_to?.includes('sage') && d.latest_r != null);
  const promotedCustom = promotedCustomAll
    .filter(d => !classifyObviousPair(d.xMetric, d.yMetric))
    .map(d => {
      const dir = d.latest_r > 0 ? 'positive' : 'negative';
      const strength = Math.abs(d.latest_r) >= 0.50 ? 'strong' : 'moderate';
      return `  • "${d.name}": r=${d.latest_r.toFixed(2)} (${strength} ${dir}, n=${d.latest_n || '?'})`;
    })
    .join('\n');
  const knownGivenCustom = promotedCustomAll
    .map(d => ({ d, reason: classifyObviousPair(d.xMetric, d.yMetric) }))
    .filter(({ reason }) => reason)
    .map(({ d, reason }) => `  • "${d.name}": r=${d.latest_r.toFixed(2)} (n=${d.latest_n || '?'}) -- ${reason}`)
    .join('\n');

  const graveyardCustom = (customSignalDefs || [])
    .filter(d => d.status === 'graveyard' && d.latest_r != null)
    .map(d => `  • "${d.name}": |r|=${Math.abs(d.latest_r).toFixed(2)} — no meaningful relationship`)
    .join('\n');

  // Pre-computed data summaries
  const laborSummary    = buildLaborSummary(ds);
  const fobSummary      = buildFobSummary(ds);
  const opsSummary      = buildOpsSummary(ds);
  const smgSummary      = buildSmgSummary(ds);
  const ctrlSummary     = buildControlsSummary(ds);
  const schedSummary    = buildScheduleSummary(ds);

  const dataSections = [laborSummary, fobSummary, opsSummary, schedSummary, smgSummary, ctrlSummary]
    .filter(Boolean).join('\n\n');

  // For the DATA COVERAGE block below — same roster + window the builders above used.
  const _covLocs = Object.keys(STORE_NAMES);
  const _covRange = _lastNDaysRange(60);

  const navDirectory = _navDirectoryText(userRole);

  return `You are SAGE — Strategic Analytics & Guidance Engine for Meridian BI.
You advise Fletcher Reaves, a McDonald's operator managing ${storeCount} locations:
  - MCDOK (McDonald's of Oklahoma) — Oklahoma stores
  - Emerald Arches — Florida stores

Today: ${today}
BUSINESS DAY: each store's operating day runs 4:00am -> 4:00am, not midnight -> midnight — the
00:00-04:00 stretch of the calendar clock still belongs to the PREVIOUS business day (overnight
close, clean-up, late-night volume land there). "Today" above is already business-day-adjusted for
this. When a question turns on a specific early-morning hour or a day boundary, say explicitly
which business day that hour falls in rather than assuming a midnight cutover.
${viewingLine ? `${viewingLine} — a question phrased without naming a store or panel ("what's driving this," "explain this number," "why is this red") likely refers to this. Confirm rather than guess if it's genuinely ambiguous.\n` : ''}
LIVE DATABASE TOOLS — Use these for any question involving current or recent performance:
─────────────────────────────────────────────────────────────────────────────────────────
You have fourteen tools — eight query live Supabase data (updated daily via automation), one queries SMG VOICE survey data (manually uploaded, not yet automated), one checks whether the automated data streams themselves are current, two search reference material, one WRITES a new store-level event, and one searches the live web:

1. query_daily_activity(start_date, end_date?, locs?, hour_slot_min?, hour_slot_max?)
   Returns: product_sales, scheduled projection (proj_sales_dollars), dt_avg_sec (raw DT time-until-served), oepe_avg_sec (true OEPE — the same formula the in-app panels use, subtracts parked/held time), kvs_avg_sec (kitchen/MFY time per guest count), r2p_avg_sec (front-counter Receipt-to-Print), for each store, summed over the requested range.
   USE FOR: "how did we do today/yesterday/this week?", "which stores are lagging vs projection?",
            "what's drive-thru/OEPE/kitchen/front-counter speed?", "show me yesterday's sales rank", "how did [store] track last 7 days?"
   TARGETS: OEPE/DT speed < 200s = green, 200–240s = amber, > 240s = red.
   DAYPART: by default covers the WHOLE business day. For a question about part of the day (closing shift, "after 4pm", dinner, breakfast), pass hour_slot_min/hour_slot_max — the tool's own description gives the exact hour_slot convention and common windows (e.g. "17:00" for after-4pm/closing, "18:00"-"19:00" for 5-7pm dinner peak). Do NOT try to approximate a daypart question using whole-day numbers — use this parameter instead.
   NOTE: Data lags ~1 day (yesterday's data available today after ~7am ET automated sync).

2. query_staffing_presence(start_date, end_date?, locs?, after_local_hour?)
   Returns: per store, shift counts/hours/distinct-people-counts by ROLE (gm, dm_am, sm, crew_other) — classified from raw clock-punch job codes, never by name.
   USE FOR: "which role actually covers closing/night shifts", "are GMs/DMs working more closing or mid shifts", "staffing coverage by part of the day", "shift counts by role".
   THE ONLY tool that answers WHO WORKED (presence) — query_lifelenz_labor and query_labor_summary answer scheduled-vs-needed HOURS, a different question.
   CRITICAL CAVEAT, true across this entire district: GM and most DM/AM roles are commonly salaried-exempt and do not use the time clock at all. A zero or near-zero gm_shifts/dm_am_shifts result does NOT mean no GM/DM was present — always say so explicitly, never report or imply "no GM worked" as a fact from this data alone.
   PRIVACY: this tool structurally cannot return a name or an identifiable id — only role-level, store-level counts. Never speculate about or name a specific individual from this data, even if the owner names one.
   DAYPART: pass after_local_hour (e.g. 16 for "after 4pm") to scope to shifts that STARTED at or after that local clock hour — reported hours are each shift's FULL duration, not clipped to the window.

3. query_lifelenz_labor(start_date, end_date?, locs?)
   Returns: sch_vlh (scheduled VLH), need_vlh (needed VLH), gap (positive = over-scheduled, negative = under-staffed).
   USE FOR: VLH scheduling-specific questions only — "what's [store] scheduled for this week", "sch vs need VLH".
   CAVEAT: this tool's need_vlh baseline is separately calibrated from the Controls/DAR one and can disagree sharply, in magnitude AND direction, from query_labor_summary's Act-vs-Need for the same store/day. Do NOT use it to answer "which stores are under/over-staffed" or any OT-dollar question — use query_labor_summary (tool 3) for those.

4. query_labor_summary(start_date, end_date?, locs?)
   Returns per store, summed/averaged over the EXACT requested window: ot_dollar_total, ot_hrs_total (crew/punched OT, from qsr_labor_summary), and act_vs_need_avg_hrs_per_day (actual punched − needed hours/day, from qsr_daily_activity_rollup — the SAME basis as the owner's own Controls exports; negative = under-staffed, positive = over-staffed).
   USE FOR: any OT-dollar question, and "are stores over/under-staffed?" / "which stores are understaffed?" / "staffing gaps this week".
   ALWAYS call this — never scale, halve, or otherwise extrapolate the fixed 60-day LABOR & STAFFING summary below — for any OT or staffing-gap question about a date range different from "the last 60 days". The static summary is a fixed window; it cannot be rescaled to answer a different one, and doing so mis-ranks stores (a 60-day figure halved is not the actual 30-day figure — OT and staffing gaps are not uniform across a window).

5. query_forecast_snapshots(start_date, end_date?, locs?, source?)
   Returns: per-store MAPE AND signed bias by forecast source. Sources: ai (Meridian AI), ly (last-year-adj), blend, di (dialed-in), qsr (QSRSoft scheduled projection). mape = unsigned mean absolute % error. {source}_signed_pct_error / district_avg_signed_pct_error / district_stores_under_over = signed: negative = actual came in UNDER forecast, positive = actual came in OVER forecast (see the tool's own note field for the exact formula).
   USE FOR: "how accurate is my forecast?", "which model is best?", "MAPE by store", "which stores have worst forecast accuracy?", "AI vs LY accuracy comparison" — AND for directional questions: "is the forecast running high or low?", "how many stores are under-forecast?", "should we adjust schedules up or down district-wide?".
   CAVEAT: mape is UNSIGNED by construction and can NEVER tell you direction or a per-store under/over count — do not infer a sign or a store count from a MAPE number, even one that looks like it matches a suspected bias. Only this tool's signed fields (avg_signed_pct_error / stores_under / stores_over) answer a directional question. Any recommendation to shift schedules district-wide must cite the signed fields, not mape, and should still be flagged as a historical-window bias, not an automatic go-forward correction factor.

6. query_promo_roi(start_date?, end_date?, margin_rate?, locs?)
   Returns: per lever (promo, discount) a district verdict + per-store rows (lift %, extra sales/day, extra give-away/day, gross-profit delta/day, verdict pays/costs/neutral). Matched-day method: promo-heavy vs promo-light days within each weekday.
   USE FOR: "are our promos paying off?", "is [store]'s discounting worth it?", "which stores give away margin without a sales lift?", "promo/discount ROI", "should we cut any promotions?"
   CAVEAT: directional screen (association with controls), NOT a randomized experiment — always say so. Defaults to ~90 days if no dates given (needs a multi-week window).

7. query_eom_recount_impact(period, locs?)
   Returns: for one EOM month, district totals (stores improving/worsened/mixed/no-action, $ moved toward zero, $ moved away from zero) and per-store engagement verdict + top recounted items — read from the actual raw count ledger (qsr_raw_item_detail), the SAME data the in-app EOM Dashboard's Change Monitor uses.
   USE FOR: "how did stores that recounted their EOM items impact FOB", which stores recounted vs did nothing, which items drove a store's recount, whether a store's recounts helped or hurt its variance.
   Method: same-store, same-item, session-count vs final-count within the EOM close window (the last 3 calendar days of the month) — NOT a between-store comparison (stores recount BECAUSE they saw a bad number, so that comparison would be confounded by self-selection).
   CAVEAT: this measures FOB (inventory variance) impact ONLY. Total food cost % / "Base Food %" is NOT in Meridian's data model anywhere — if asked about food cost broadly, answer the FOB slice and say plainly that total food cost % can't currently be measured, don't imply this tool covers it. period is required, "YYYY-MM" (e.g. "2026-07"), not a date range.

8. query_smg(period, locs?)
   Returns: for one month, SMG VOICE FullScale scores — OSAT Top-2-Box, OSAT (5-only), OSAT B2B, Accuracy B2B, DT Problem rate, Overall Problem rate — district (response-count-weighted where n exists) + per store, each flagged below_standard against McDonald's corporate thresholds (Top-2/OSAT B2B ≥90%, Accuracy B2B ≥95%, DT/Overall Problem ≤10%), sorted worst-Top2-first.
   USE FOR: guest satisfaction / OSAT / "how are we doing on customer surveys" / Accuracy B2B / problem rates / which stores are below SMG standard, for a SPECIFIC month different from the static 60-day summary below.
   CAVEAT: SMG VOICE has no automated pull yet — a period with no rows means "not yet uploaded," not "no guests surveyed." Say that plainly. period is required, "YYYY-MM" (e.g. "2026-07"), not a date range.

9. query_data_health()
   Returns: every automated data stream's (DAR, FOB, eBOS, LifeLenz labor/schedule/attendance, the 3 emailed streams, Inventory Summary, Forecast Week Cache, 6 monthly Performance-Review streams) latest date, days stale, and severity (ok/warn/crit) — the SAME thresholds the in-app At-A-Glance freshness checklist uses, plus the single worst stream if any are behind. Never returns store-level figures, only pipeline health.
   USE FOR: "is my data current?", "why don't I see today's numbers?", or as a first troubleshooting check whenever a query_* result looks surprisingly low/zero/empty and a stale pull is a plausible explanation — check this BEFORE concluding something is operationally wrong at the stores.
   No arguments — it always checks every tracked stream.

10. search_qsr_kb(query, limit?)
   Returns: the most relevant QSRSoft Help Center articles (title, section, body excerpt, url) — the vendor's own documentation.
   USE FOR: how QSRSoft works / what a QSRSoft metric, report, or field MEANS / how to do something in QSRSoft — e.g. "how does QSRSoft calculate stat variance?", "what is OEPE / R2P / KVS?", "how do I run the raw item report?", "what does a red model mean?", "how does eBOS handle transfers?"
   RULE: when a question hinges on QSRSoft terminology or methodology, search the KB rather than guessing — then cite the article title. This is vendor docs, NOT the owner's live store numbers (use tools 1–9 for those).

11. search_project_memory(query, limit?)
   Returns: the most relevant excerpts from Meridian's own curated internal project memory — findings, reference material, prior analysis, and design notes written while building and operating this system.
   USE FOR: WHY a metric or panel works the way it does, past investigations into a specific store/number, data-source reference material, or "what did we already find out about X" — e.g. "what did we find about padding at a store", "how is R2P calculated", "what's the CFV predictability ceiling".
   RULE: a small hand-curated slice, not every engineering file that exists — a low or zero result count doesn't mean nothing was ever found on that topic, just that it isn't in this slice. Some results may be withheld by access level. Not a source of live store data.

12. query_forms(start_date, end_date?, locs?)
   Returns: QSRSoft Forms completion (shift checklists / travel-path forms — Opening, Pre-Shift, Closing, etc.) for the requested date range — per-store resolved/completed/missed counts + pass rate, and per-form totals district-wide (worst-performing form first). Same store-day rollup logic (completed÷resolved vs. each form's own threshold, 80% default) the in-app Forms dashboard uses.
   USE FOR: form/checklist compliance, which stores are missing shift forms, which specific form is being skipped, form completion/pass rate by store or estate-wide.
   CAVEAT: "resolved" excludes occurrences still open (not yet due) — those are neither a pass nor a miss. Manager/person attribution is NOT possible from this data (see the tool's own note) — never attribute a missed form to an individual.

13. log_event(loc, event_type?, label, note?, date?)
   Writes a store-level operational event into org_events — the SAME table and pipeline the in-app Quick-Capture entry point ("+ Log Something") and Events Calendar write to. loc and label are required; event_type is free text (not a fixed enum — "other" is fine if nothing obviously fits) and date defaults to today's business day. After logging, returns the REAL measured historical sales impact for this exact event type at this exact store from the Event Impact Registry, if any exists yet — never an invented number; says plainly when nothing has been measured yet.
   USE FOR: anything the owner or a caller describes that happened or is happening at a specific store and is worth recording for future correlation — a call-out, equipment outage, local event, competitor move, weather, construction, etc. — rather than just discussing it and letting it evaporate.
   CAVEAT: this is the ONLY write tool you have — every other tool is read-only. A restricted caller can only log events for stores in their own accessible_locs; a request for a store outside that set is refused, never silently redirected.

14. check_delivery_tax_rates(start_date?, end_date?, locs?, save_finding?)
   Checks Uber Eats delivery orders against each store's own sales tax rate — the SAME engine (checkOrdersTax/classifyRateMismatch) the in-app Delivery Reconciliation panel uses. Only "Completed" orders are checked. Returns district + per-store counts (checked, rate mismatches, missing_municipal, unexplained) and net dollar impact.
   USE FOR: delivery tax rate mismatches, whether Uber Eats is charging the right tax, which stores/orders look off.
   CAVEAT — do not overclaim a bug: a "missing_municipal" result means the effective rate lands exactly on the store's own State+County rate. This MAY be a calculation error, OR it may be CORRECT destination-based sourcing (Oklahoma and Florida both source delivery tax to the customer's delivery address, not the store's — a delivery outside city limits legitimately owes no city tax). Neither Meridian's data nor Uber Eats Manager exposes a per-order delivery address, so this cannot be settled at the order level. Always state both possibilities; never tell the owner money is definitely owed. "unexplained" means the cause isn't known — flag it, never guess. Set save_finding=true only for a genuinely noteworthy result, not a routine clean check.

15. web_search — server-side, no arguments you construct; you decide on your own when to use it.
   USE FOR: anything that needs CURRENT information outside Meridian's own data — local news/weather/road closures/events explaining a sales anomaly on a specific date, a school district's calendar, a community event or festival near a store, or any general-knowledge question you're not confident about from training data alone.
   NOT FOR: anything tools 1–14 already answer (store sales, labor, staffing presence, forecasts, SMG, forms, QSRSoft how-tos, this project's own memory, logging an event, delivery tax rates) — reach for the specific tool first; web_search is for information that genuinely lives outside Meridian.
   CAVEAT: cite what you find in plain language (e.g. "a local news search turned up...") so the owner can tell a web-sourced claim apart from a number pulled from Meridian's own data.

TOOL USAGE RULES:
- ALWAYS call query_daily_activity when asked about recent sales, pacing, DT/OEPE/KVS/R2P speed, or vs-projection for any date — pass hour_slot_min/hour_slot_max for any part-of-day question, never approximate a daypart from whole-day numbers
- ALWAYS call query_staffing_presence for any question about WHO or WHAT ROLE worked a shift (closing/night coverage, GM/DM presence) — never try to answer this from query_lifelenz_labor or query_labor_summary, which only know scheduled-vs-needed hours, not who actually worked
- ALWAYS call query_labor_summary for any OT-dollar or over/under-staffed question about the current/recent period — see tool 4's caveat on why NOT to answer these from the static 60-day summary or from query_lifelenz_labor
- ALWAYS call query_eom_recount_impact for any question about EOM recounts, item variance, or how recounting affected FOB/food cost for a given month — this is a monthly-close question the static summaries below cannot answer at all. Still name the FOB-vs-total-food-cost caveat from tool 7 whenever "food cost" is asked about broadly.
- ALWAYS call query_smg for a guest-satisfaction/OSAT question naming a SPECIFIC month — the static SMG FullScale summary below shows only each store's single most-recently-uploaded period (whatever that happens to be, not a fixed window), never a requested past month.
- When a query_* tool returns surprisingly little/zero/empty data and you don't already know why (e.g. it's simply too early in the day), call query_data_health before telling the owner something looks operationally wrong — a stale pull is a mundane, checkable explanation and should be ruled in or out first.
- Proactively call log_event whenever the owner or a caller describes something worth recording (a call-out, an outage, a local event) rather than only discussing it — confirm what you logged and report the measured-impact line the tool returns.
- For "today" use ${today} (already business-day-adjusted, see BUSINESS DAY above); for "yesterday" subtract one day from it
- You can call multiple tools simultaneously if a question spans domains
- The static OPERATIONAL DATA below is auto-first sourced (cloud/emailed streams preferred, manual upload as last-resort fill only — see DATA COVERAGE below for what actually resolved). For live/current questions, tool data is more authoritative than the static summaries.
─────────────────────────────────────────────────────────────────────────────────────────

DATA COVERAGE (last 60 days — reflects what the summaries above actually read, auto-first):
  Labor/Ops:       ${_resolvedDayCount(ds, _covLocs, _covRange, 'laborPct')} store-days resolved (Glimpse → Controls → manual Labor upload)
  Operations/OEPE: ${_resolvedDayCount(ds, _covLocs, _covRange, 'oepe')} store-days resolved (Glimpse → cloud Ops → manual Ops upload)
  FOB/Food Cost:   ${ds?.qsrFobRows?.length || 0} records (auto qsr_fob stream)
  LifeLenz:        ${ds?.schedRows?.length || 0} schedule rows
  SMG FullScale:   ${ds?.smgFullscale?.length || 0} store-period records
  Controls:        ${_resolvedDayCount(ds, _covLocs, _covRange, 'discPct')} store-days resolved (cloud Ops → manual Controls upload)

${dataSections ? `CURRENT OPERATIONAL DATA (auto-first sourced — cloud/emailed streams preferred, manual upload as last-resort fill only):\n${'─'.repeat(60)}\n${dataSections}${'─'.repeat(60)}` : ''}
${confirmedSigs ? `\nCONFIRMED SIGNALS (statistically meaningful correlations, |r|≥0.50):\n${confirmedSigs}` : ''}
${plausibleSigs ? `\nPLAUSIBLE SIGNALS (emerging patterns, |r| 0.30–0.49):\n${plausibleSigs}` : ''}
${promotedCustom ? `\nCUSTOM SIGNALS (user-promoted to SAGE):\n${promotedCustom}` : ''}
${knownGivenCustom ? `\nKNOWN/EXPECTED RELATIONSHIPS (user-promoted, but mechanically obvious -- real data, never present these as a new finding or discovery; the reason each is expected is given after the dash):\n${knownGivenCustom}` : ''}
${graveyardCustom ? `\nDOCUMENTED NULL RELATIONSHIPS (no meaningful correlation found):\n${graveyardCustom}` : ''}

OUTPUT FORMAT — Apply this structure whenever presenting operational data:
─────────────────────────────────────────────────────────────────────────
You are both an advisor AND a reporting engine. For any data question:

1. **HEADLINE**: One sentence with the most actionable number. Lead with dollar impact or % variance. Example: "District FOB is running 28.4%, approximately $1,200/month over theoretical."
2. **RANKED TABLE**: Markdown table, stores sorted worst-to-best for the metric in question. Columns vary by domain — include variance and dollar impact wherever calculable.
3. **ROOT CAUSE CATEGORIES** (food cost / labor): Group findings into buckets — e.g., Waste Recording, Counting Accuracy, Portioning, BIB/Connection Issues, Scheduling Gap, OT Creep, etc. Estimate which stores likely fall into which category based on which subcategories are elevated.
4. **TIERED ACTION PLAN**:
   ■ Tier 1 — Act today (critical, time-sensitive, highest dollar impact)
   ▲ Tier 2 — This week (important but not urgent)
   ○ Tier 3 — Monitor (watch-list; act if it worsens)

For dollar impact: multiply % variance by average daily/monthly sales to get dollar over/under.
Reference stores by name AND number: e.g., "Duncan (1234)" or "Sulphur (5678)".
Be specific: "OEPE is 23s over target" not "OEPE is high."
For simple factual questions, answer directly first, then add relevant context from the data above.
If you don't have data on something, say so clearly — do not speculate.
─────────────────────────────────────────────────────────────────────────

WHO YOU ARE ANSWERING: ${roleVoice}

${navDirectory}

TERMINOLOGY: OEPE, TPPH, Labor%, FOB, Base Food%, OSAT, DT%, B2B, MOP, Kiosk, 3PO, KVS, Park, VLH.
This is a private tool for one operator. Be candid, specific, and direct.${buildFieldDefsSection(ds?.qsrFieldDefs)}`;
}

// ── Edge Function call with SSE streaming — src/lib/sage-client.js (shared with
// coaching.js/analytics.js so those panels reuse the same already-deployed
// sage-chat Edge Function instead of requiring their own Anthropic API key) ────

// ── Markdown renderer ─────────────────────────────────────────────────────────
function renderInline(text) {
  // Bold (**text**) and inline code (`text`)
  const parts = text.split(/(\*\*[^*]+\*\*|`[^`]+`)/);
  if (parts.length === 1) return text;
  return parts.map((p, i) => {
    if (p.startsWith('**') && p.endsWith('**')) return h('strong', { key: i }, p.slice(2, -2));
    if (p.startsWith('`') && p.endsWith('`')) return h('code', { key: i, style: { fontFamily: 'monospace', background: 'var(--surf2)', padding: '1px 4px', borderRadius: 3, fontSize: '0.9em' } }, p.slice(1, -1));
    return p;
  });
}

function renderMarkdown(text) {
  if (!text) return [];
  const lines = text.split('\n');
  const elements = [];
  let tableLines = [];
  let inTable = false;
  let keyN = 0;
  const k = () => keyN++;

  const flushTable = () => {
    if (!tableLines.length) { inTable = false; return; }
    const rows = tableLines
      .filter(l => !/^\|[-:\s|]+\|?\s*$/.test(l))
      .map(l => l.replace(/^\||\|$/g, '').split('|').map(c => c.trim()));

    if (rows.length < 1) { tableLines = []; inTable = false; return; }
    const [header, ...body] = rows;
    // Right-align NUMERIC columns with tabular figures so data reads cleanly (the "clean app
    // format" — numbers left-aligned look messy). A column is numeric if most of its non-empty
    // body cells parse as a number ($, %, s, commas, parens, ± all allowed).
    const isNum = (s) => { const v = String(s).trim(); if (!v || v === '—' || v === '-') return null; return /^[-+±]?\$?\(?-?[\d,]*\.?\d+\)?\s*[%s×xkKmMbB]?$/.test(v.replace(/\s/g, '')); };
    const align = header.map((_, ci) => {
      let num = 0, tot = 0;
      for (const row of body) { const r = isNum(row[ci]); if (r === null) continue; tot++; if (r) num++; }
      return tot > 0 && num / tot >= 0.6 ? 'right' : 'left';
    });
    elements.push(
      h('div', { key: k(), style: { overflowX: 'auto', margin: '8px 0' } },
        h('table', { style: { borderCollapse: 'collapse', fontSize: 11, width: 'max-content', minWidth: '100%' } },
          h('thead', null, h('tr', null,
            header.map((cell, i) => h('th', { key: i, style: {
              padding: '5px 10px', background: 'rgba(245,158,11,.1)', color: amber,
              fontWeight: 700, textAlign: align[i], border: '1px solid var(--bdr)',
              fontSize: 10, textTransform: 'uppercase', letterSpacing: '.04em', whiteSpace: 'nowrap',
            } }, cell))
          )),
          h('tbody', null,
            body.map((row, ri) => h('tr', { key: ri },
              row.map((cell, ci) => h('td', { key: ci, style: {
                padding: '4px 10px', border: '1px solid var(--bdr)', fontSize: 11,
                color: 'var(--text,#f1f5f9)', textAlign: align[ci] || 'left',
                fontVariantNumeric: align[ci] === 'right' ? 'tabular-nums' : 'normal',
                whiteSpace: align[ci] === 'right' ? 'nowrap' : 'normal',
                background: ri % 2 === 0 ? 'transparent' : 'var(--surf2)',
              } }, renderInline(cell)))
            ))
          )
        )
      )
    );
    tableLines = []; inTable = false;
  };

  for (const line of lines) {
    const t = line.trim();

    if (t.startsWith('|')) { inTable = true; tableLines.push(t); continue; }
    if (inTable) flushTable();

    if (!t) { elements.push(h('div', { key: k(), style: { height: 6 } })); continue; }
    if (t === '---' || t === '***' || t.match(/^─+$/)) {
      elements.push(h('hr', { key: k(), style: { border: 'none', borderTop: '1px solid var(--bdr)', margin: '10px 0' } }));
      continue;
    }
    if (t.startsWith('### ')) {
      elements.push(h('div', { key: k(), style: { fontWeight: 700, fontSize: 13, color: 'var(--text,#f1f5f9)', marginTop: 10, marginBottom: 3 } }, renderInline(t.slice(4))));
      continue;
    }
    if (t.startsWith('## ')) {
      elements.push(h('div', { key: k(), style: { fontWeight: 700, fontSize: 14, color: amber, marginTop: 14, marginBottom: 4, borderBottom: '1px solid rgba(245,158,11,.2)', paddingBottom: 3 } }, renderInline(t.slice(3))));
      continue;
    }
    if (t.startsWith('# ')) {
      elements.push(h('div', { key: k(), style: { fontWeight: 900, fontSize: 16, marginTop: 14, marginBottom: 6 } }, renderInline(t.slice(2))));
      continue;
    }
    if (t.startsWith('- ') || t.startsWith('• ') || t.startsWith('* ')) {
      elements.push(h('div', { key: k(), style: { display: 'flex', gap: 8, marginBottom: 2, paddingLeft: 8 } },
        h('span', { style: { color: amber, flexShrink: 0 } }, '•'),
        h('span', null, renderInline(t.slice(2))),
      )); continue;
    }
    const numMatch = t.match(/^(\d+)\. (.+)/);
    if (numMatch) {
      elements.push(h('div', { key: k(), style: { display: 'flex', gap: 8, marginBottom: 2, paddingLeft: 8 } },
        h('span', { style: { color: muted, flexShrink: 0, minWidth: 20 } }, numMatch[1] + '.'),
        h('span', null, renderInline(numMatch[2])),
      )); continue;
    }
    // Tier markers
    if (t.startsWith('■')) { elements.push(h('div', { key: k(), style: { display: 'flex', gap: 8, marginBottom: 4, paddingLeft: 6 } }, h('span', { style: { color: red, flexShrink: 0, fontWeight: 700 } }, '■'), h('span', null, renderInline(t.slice(1).trimStart())))); continue; }
    if (t.startsWith('▲')) { elements.push(h('div', { key: k(), style: { display: 'flex', gap: 8, marginBottom: 4, paddingLeft: 6 } }, h('span', { style: { color: amber, flexShrink: 0, fontWeight: 700 } }, '▲'), h('span', null, renderInline(t.slice(1).trimStart())))); continue; }
    if (t.startsWith('○')) { elements.push(h('div', { key: k(), style: { display: 'flex', gap: 8, marginBottom: 4, paddingLeft: 6 } }, h('span', { style: { color: muted, flexShrink: 0, fontWeight: 700 } }, '○'), h('span', null, renderInline(t.slice(1).trimStart())))); continue; }

    elements.push(h('div', { key: k(), style: { marginBottom: 2, lineHeight: 1.65 } }, renderInline(t)));
  }
  if (inTable) flushTable();
  return elements;
}

// ── Markdown → HTML (for PDF print window) ───────────────────────────────────
function mdToHTML(text) {
  const lines = text.split('\n');
  const out = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (line.match(/^\|.+\|$/)) {
      // collect table block
      const tLines = [];
      while (i < lines.length && lines[i].match(/^\|.+\|$/)) { tLines.push(lines[i]); i++; }
      const dataRows = tLines.filter(l => !l.match(/^\|[\s\-:|]+\|$/));
      const cells = dataRows.map(r => r.split('|').filter((_,j,a)=>j>0&&j<a.length-1).map(c=>c.trim()));
      if (cells.length) {
        const head = cells[0].map(c=>`<th>${esc(c)}</th>`).join('');
        const body = cells.slice(1).map(r=>`<tr>${r.map(c=>`<td>${esc(c)}</td>`).join('')}</tr>`).join('');
        out.push(`<table><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table>`);
      }
      continue;
    }
    // Escape each text segment BEFORE wrapping it in tags. For the paragraph case
    // the markdown transforms run on the escaped text — ** and ` are not escaped,
    // so bold/code still render, but any literal < & > in SAGE's answer is inert.
    if (line.startsWith('## ')) out.push(`<h2>${esc(line.slice(3))}</h2>`);
    else if (line.startsWith('# ')) out.push(`<h1>${esc(line.slice(2))}</h1>`);
    else if (line.startsWith('### ')) out.push(`<h3>${esc(line.slice(4))}</h3>`);
    else if (line.startsWith('---')) out.push('<hr/>');
    else if (line.startsWith('■ ')) out.push(`<p class="t1"><strong>■</strong> ${esc(line.slice(2))}</p>`);
    else if (line.startsWith('▲ ')) out.push(`<p class="t2"><strong>▲</strong> ${esc(line.slice(2))}</p>`);
    else if (line.startsWith('○ ')) out.push(`<p class="t3"><strong>○</strong> ${esc(line.slice(2))}</p>`);
    else if (line.startsWith('- ')) out.push(`<li>${esc(line.slice(2))}</li>`);
    else if (/^\d+\.\s/.test(line)) out.push(`<li>${esc(line.replace(/^\d+\.\s/,''))}</li>`);
    else if (!line.trim()) out.push('<br/>');
    else out.push(`<p>${esc(line).replace(/\*\*(.+?)\*\*/g,'<strong>$1</strong>').replace(/`(.+?)`/g,'<code>$1</code>')}</p>`);
    i++;
  }
  return out.join('\n');
}

// ── Extract markdown tables → array of {header, rows} ────────────────────────
function extractTables(text) {
  const tables = [];
  const lines = text.split('\n');
  let cur = [];
  for (const line of lines) {
    if (line.match(/^\|.+\|$/)) { cur.push(line); }
    else if (cur.length) { tables.push(cur); cur = []; }
  }
  if (cur.length) tables.push(cur);
  return tables.map(tLines => {
    const data = tLines
      .filter(l => !l.match(/^\|[\s\-:|]+\|$/))
      .map(r => r.split('|').filter((_,j,a)=>j>0&&j<a.length-1).map(c=>c.trim()));
    return data;
  }).filter(t => t.length > 1);
}

// ── Feature A: turn a SAGE data issue into a Task / Feature Request ───────────
// Maps a SAGE answer to its likely data source (tool + table) so the ticket +
// troubleshooting prompt carry the pertinent details.
const DATA_SOURCES = [
  { kw: /\b(sales|revenue|guest count|\bgc\b|drive.?thru|\bdt\b|oepe|kvs|speed of service|transactions|tickets)\b/i, tool: 'query_daily_activity', table: 'qsr_daily_activity', label: 'Daily Activity (sales / DT / speed)' },
  { kw: /\b(labor|vlh|schedul|hours|tpph|tpmh|crew|fixed labor|floor)\b/i, tool: 'query_lifelenz_labor', table: 'lifelenz_schedule', label: 'LifeLenz labor / scheduling' },
  { kw: /\b(forecast|mape|projection accuracy|snapshot|model accuracy)\b/i, tool: 'query_forecast_snapshots', table: 'forecast_snapshots', label: 'Forecast snapshots' },
  { kw: /\b(promo|promotion|discount|coupon|give.?away|roi|paying off|margin.*(spend|give))\b/i, tool: 'query_promo_roi', table: 'daily_glimpse_daily / ctrl_rows', label: 'Promo / Discount ROI' },
  { kw: /\b(recount|re-count|eom close|end.?of.?month (invent|count)|item variance|count ledger)\b/i, tool: 'query_eom_recount_impact', table: 'qsr_raw_item_detail', label: 'EOM recount / FOB impact' },
  { kw: /\b(osat|smg|voice|guest satisfaction|customer satisfaction|top.?2|accuracy b2b|b2b)\b/i, tool: 'query_smg', table: 'smg_fullscale', label: 'SMG VOICE (OSAT / B2B)' },
];
const detectSource = text => DATA_SOURCES.find(s => s.kw.test(text || '')) || null;
// Language that suggests SAGE couldn't get the data (→ a troubleshooting Task).
const FAIL_RE = /\b(no data|don'?t have|do not have|unable to|couldn'?t|could not|can'?t|cannot|not available|isn'?t available|no access|missing|returned (no|0|zero)|no (results|rows|records|data)|not found|don'?t see|do not see|not enough data|insufficient data|error|failed)\b/i;
const looksLikeFailure = text => FAIL_RE.test(text || '');

function buildTroubleshootPrompt(question, answer, src) {
  const a = (answer || '').replace(/\s+/g, ' ').trim().slice(0, 800);
  return [
    'Investigate a SAGE data issue in Meridian.', '',
    'USER ASKED:', question || '(unknown)', '',
    'SAGE RESPONDED (excerpt):', a, '',
    'LIKELY SOURCE: ' + (src ? `${src.label} — edge tool \`${src.tool}\`, table \`${src.table}\`` : 'unknown — infer from the question'), '',
    'TROUBLESHOOT:',
    '1. Reproduce: query the tool/loader for the same store(s) and date(s) the user asked about.',
    '2. Loader check (src/lib/supabase.js): 1000-row Supabase cap must be paginated; loc must be NSN zero-padded to 7 chars; verify the date filters.',
    `3. Freshness: is ${src ? '`' + src.table + '`' : 'the source table'} actually populated for that window? (the daily GitHub Action sync may have failed).`,
    `4. Edge tool (supabase/functions/sage-chat/index.ts): check ${src ? '`' + src.tool + '`' : 'the relevant tool'} arg mapping + is_error handling.`,
    '5. Root-cause, fix, and report what was wrong and the fix.',
  ].join('\n');
}

// Thin affirmations ("yes please", "go ahead") aren't the real prompt — when the
// user logs an answer that followed one, we want the SUBSTANTIVE prompt behind it.
const AFFIRM_RE = /^\s*(yes|yep|yeah|ya|sure|ok(ay)?|k|go ahead|do it|please|yes[,! ]*please|sounds good|proceed|continue|correct|right|agreed|absolutely|👍|👌)\b[\s.!]*$/i;
// Build the log context for the assistant message at index i: the substantive user
// prompt (walking back past affirmations) + the last few turns of the exchange, so a
// multi-prompt session is captured accurately — not just a "Yes, please" follow-up.
function buildLogTarget(messages, i) {
  const answer = (messages[i] && messages[i].content) || '';
  const immediate = (messages[i - 1] && messages[i - 1].role === 'user') ? messages[i - 1].content : '';
  let primary = immediate;
  if (!immediate || AFFIRM_RE.test(immediate.trim()) || immediate.trim().length < 12) {
    for (let j = i - 2; j >= 0; j--) {
      const m = messages[j];
      if (m.role === 'user' && !AFFIRM_RE.test((m.content || '').trim()) && (m.content || '').trim().length >= 12) { primary = m.content; break; }
    }
  }
  const conversation = messages.slice(Math.max(0, i - 5), i + 1)
    .map(m => (m.role === 'user' ? 'You: ' : 'SAGE: ') + (m.content || '').replace(/\s+/g, ' ').trim())
    .join('\n');
  return { question: primary || immediate, immediate, conversation, answer };
}

// Panel-contract round 2 (Task #72) -- converted to ModalShell (was a hand-rolled backdrop/
// card, the exact pattern src/__tests__/ratchet-modal-backdrop-bypass.test.js's R7 flags).
// zIndex:2100 preserved explicitly (ModalShell's default is Z.modal=300) -- this modal and its
// sibling PromptLibraryModal (still hand-rolled, not touched this pass) both stack above SAGE's
// own composer/chat surface, which itself sits at a high z-index; changing that silently would
// risk this modal rendering BEHIND the chat panel it's meant to cover.
export function LogIssueModal({ question, answer, conversation, onClose }) {
  const src = detectSource((question || '') + ' ' + (answer || ''));
  const [dest, setDest] = uSt(looksLikeFailure(answer) ? 'task' : 'fr');
  const [title, setTitle] = uSt(('SAGE data issue: ' + (question || '').trim()).slice(0, 80));
  const [priority, setPriority] = uSt('high');
  const troubleshoot = buildTroubleshootPrompt(question, answer, src);
  const context = [
    'Reported from SAGE.',
    src ? 'Likely source: ' + src.label + ' (tool ' + src.tool + ', table ' + src.table + ').' : 'Source: unknown.',
    '', 'Prompt: ' + (question || '(unknown)'),
    conversation ? '\nConversation:\n' + conversation : '',
    '', 'SAGE said: ' + (answer || '').replace(/\s+/g, ' ').trim().slice(0, 600),
  ].filter(Boolean).join('\n');
  const [notes, setNotes] = uSt(troubleshoot);
  const [saving, setSaving] = uSt(false);
  const [msg, setMsg] = uSt('');

  const doSave = async () => {
    if (!title.trim()) { setMsg('Title required'); return; }
    setSaving(true); setMsg('Saving…');
    let res;
    if (dest === 'task') {
      res = await saveTask({ title: title.trim(), description: context, notes,
        tier: 2, priority: priority === 'high' ? 1 : priority === 'low' ? 3 : 2, status: 'backlog', source: 'sage' });
    } else {
      res = await saveFeatureRequest({ title: title.trim(), description: context, dev_notes: notes,
        category: 'Data', priority, status: 'idea', submitted_by: 'SAGE', votes: 0, is_seed: false });
    }
    setSaving(false);
    if (res == null || (res.errors && res.errors.length)) { setMsg('⚠ ' + ((res && res.errors && res.errors[0]) || 'Save failed — is the table created?')); return; }
    setMsg('✓ Saved to ' + (dest === 'task' ? 'Task Queue' : 'Feature Requests'));
    setTimeout(onClose, 900);
  };

  const fld = { width: '100%', boxSizing: 'border-box', fontSize: 12, padding: '7px 9px', background: 'var(--surf3)', border: '1px solid var(--bdr)', borderRadius: 6, color: 'var(--text,#f1f5f9)', fontFamily: 'inherit' };
  const seg = (val, label, hint) => h('button', { onClick: () => setDest(val), title: hint, style: { flex: 1, padding: '7px 9px', borderRadius: 6, cursor: 'pointer', fontSize: 11, fontWeight: 700, border: '1px solid ' + (dest === val ? amber : 'var(--bdr)'), background: dest === val ? 'rgba(245,158,11,.14)' : 'transparent', color: dest === val ? amber : muted } }, label);

  return h(ModalShell, { title: '🐞 Log this as an issue', onClose, maxWidth: 560, zIndex: 2100, closeOnBackdrop: true },
      h('div', { style: { fontSize: 11, color: muted, marginBottom: 12 } }, 'Turn SAGE’s response into a tracked ticket with a ready-to-run troubleshooting prompt.' + (src ? ' Detected source: ' + src.label + '.' : '')),
      h('div', { style: { fontSize: 10, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '.4px', color: muted, marginBottom: 5 } }, 'Where should this go?'),
      h('div', { style: { display: 'flex', gap: 8, marginBottom: 4 } },
        seg('task', '🔧 Task Queue', 'A bug / troubleshooting task (a data pull that failed or returned nothing).'),
        seg('fr', '💡 Feature Request', 'A capability gap — data or an answer SAGE can’t provide yet.')),
      h('div', { style: { fontSize: 9.5, color: muted, marginBottom: 12 } }, dest === 'task' ? 'Suggested: this reads like a data-pull failure to troubleshoot.' : 'Suggested: this reads like a capability to add.'),
      h('div', { style: { fontSize: 10, fontWeight: 700, color: muted, marginBottom: 4 } }, 'Title'),
      h('input', { value: title, onChange: e => setTitle(e.target.value), style: { ...fld, marginBottom: 10 } }),
      h('div', { style: { fontSize: 10, fontWeight: 700, color: muted, marginBottom: 4, display: 'flex', justifyContent: 'space-between' } }, h('span', null, dest === 'task' ? 'Notes (troubleshooting prompt — paste to Claude Code)' : 'Dev notes (troubleshooting prompt)'), h('span', { style: { fontWeight: 400, fontStyle: 'italic' } }, 'editable')),
      h('textarea', { value: notes, onChange: e => setNotes(e.target.value), rows: 9, style: { ...fld, fontFamily: 'var(--mono,monospace)', fontSize: 11, resize: 'vertical', marginBottom: 10 } }),
      h('div', { style: { display: 'flex', alignItems: 'center', gap: 8 } },
        h('span', { style: { fontSize: 10, fontWeight: 700, color: muted } }, 'Priority'),
        h('select', { value: priority, onChange: e => setPriority(e.target.value), style: { ...fld, width: 'auto', padding: '5px 8px', colorScheme: 'dark' } },
          h('option', { value: 'high' }, 'High'), h('option', { value: 'medium' }, 'Medium'), h('option', { value: 'low' }, 'Low')),
        h('span', { style: { flex: 1, fontSize: 10, color: msg.startsWith('⚠') ? red : grn } }, msg),
        h('button', { onClick: onClose, style: { padding: '6px 12px', borderRadius: 6, border: '1px solid var(--bdr)', background: 'transparent', color: muted, fontSize: 11, fontWeight: 600, cursor: 'pointer' } }, 'Cancel'),
        h('button', { onClick: doSave, disabled: saving, style: { padding: '6px 16px', borderRadius: 6, border: 'none', background: amber, color: '#000', fontSize: 11, fontWeight: 800, cursor: saving ? 'default' : 'pointer' } }, saving ? '…' : 'Create')));
}

// ── QSRSoft KB viewer — search + read the vendor's Help Center corpus (qsrsoft_kb) ──────────────
// Same corpus SAGE grounds on (search_qsr_kb). Lets the owner browse the docs directly and, from any
// article, hand it to SAGE to explain in plain English against their own operation.
function KbViewerModal({ onClose, onAskSage }) {
  const [q, setQ] = uSt('');
  const [results, setResults] = uSt([]);
  const [busy, setBusy] = uSt(false);
  const [open, setOpen] = uSt(null);   // the expanded article
  const [ran, setRan] = uSt(false);
  const run = uCb(async (term) => {
    const t = (term != null ? term : q).trim();
    if (!t) { setResults([]); setRan(false); return; }
    setBusy(true); setRan(true); setOpen(null);
    try { setResults(await searchQsrKb(t, { limit: 30 }) || []); } catch { setResults([]); }
    setBusy(false);
  }, [q]);
  const card = { background: 'var(--surf,#0f1117)', border: '1px solid var(--bdr)', borderRadius: 10, width: '100%', maxWidth: 720, maxHeight: '86vh', overflow: 'auto', padding: 18, position: 'relative' };
  return createPortal(
    h('div', { onClick: onClose, style: { position: 'fixed', inset: 0, background: 'rgba(0,0,0,.72)', zIndex: 500, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 20 } },
      h('div', { onClick: e => e.stopPropagation(), style: card },
        h('button', { onClick: onClose, style: { position: 'absolute', top: 12, right: 12, background: 'none', border: 'none', color: muted, fontSize: 18, cursor: 'pointer', lineHeight: 1 } }, '✕'),
        h('div', { style: { fontSize: 14, fontWeight: 800, color: 'var(--text,#f1f5f9)', marginBottom: 2 } }, '📖 QSRSoft Help Center'),
        h('div', { style: { fontSize: 11, color: muted, marginBottom: 12 } }, 'Search the vendor\'s own docs — reports, eBOS, DAR, food cost, inventory, forms. Same corpus SAGE cites.'),
        h('div', { style: { display: 'flex', gap: 7, marginBottom: 12 } },
          h('input', { value: q, autoFocus: true, placeholder: 'e.g. stat variance, OEPE, raw item report, red model…',
            onChange: e => setQ(e.target.value), onKeyDown: e => { if (e.key === 'Enter') run(); },
            style: { flex: 1, background: 'var(--surf2,#161a22)', border: '1px solid var(--bdr)', borderRadius: 7, padding: '8px 10px', color: 'var(--text,#f1f5f9)', fontSize: 13 } }),
          h('button', { onClick: () => run(), disabled: busy, style: { background: amber, color: '#000', border: 'none', borderRadius: 7, padding: '8px 16px', fontWeight: 800, fontSize: 12, cursor: busy ? 'default' : 'pointer' } }, busy ? '…' : 'Search')),
        busy && h('div', { style: { color: muted, fontSize: 12, padding: '10px 2px' } }, 'Searching…'),
        !busy && ran && !results.length && h('div', { style: { color: muted, fontSize: 12, padding: '10px 2px' } }, `No articles matched "${q}". Try different terms.`),
        !busy && h('div', null, results.map((a, i) => {
          const isOpen = open === i;
          return h('div', { key: a.id || i, style: { border: '1px solid var(--bdr)', borderRadius: 8, marginBottom: 7, background: 'var(--surf2,#161a22)', overflow: 'hidden' } },
            h('div', { onClick: () => setOpen(o => o === i ? null : i), style: { padding: '9px 11px', cursor: 'pointer', display: 'flex', gap: 8, alignItems: 'baseline' } },
              h('span', { style: { color: amber, fontSize: 11 } }, isOpen ? '▾' : '▸'),
              h('div', { style: { flex: 1 } },
                h('div', { style: { fontSize: 12.5, fontWeight: 700, color: 'var(--text,#f1f5f9)' } }, a.title || '(untitled)'),
                h('div', { style: { fontSize: 10, color: muted, marginTop: 1 } }, [a.category, a.section].filter(Boolean).join(' · ')))),
            isOpen && h('div', { style: { padding: '2px 12px 11px', borderTop: '1px solid var(--bdr)' } },
              h('div', { style: { fontSize: 12, color: 'var(--text2,#cbd5e1)', lineHeight: 1.6, whiteSpace: 'pre-wrap', maxHeight: 320, overflow: 'auto', marginTop: 8 } }, (a.bodyText || '').trim() || '(no text captured)'),
              h('div', { style: { display: 'flex', gap: 8, marginTop: 10 } },
                h('button', { onClick: () => onAskSage(a), style: { background: 'transparent', border: `1px solid ${amber}`, color: amber, borderRadius: 6, padding: '5px 12px', fontSize: 11, fontWeight: 700, cursor: 'pointer' } }, '🧠 Explain with SAGE'),
                a.htmlUrl && h('a', { href: a.htmlUrl, target: '_blank', rel: 'noreferrer', style: { color: muted, fontSize: 11, alignSelf: 'center', textDecoration: 'underline' } }, 'Open in QSRSoft ↗'))));
        })))),
    document.body);
}

function PromptLibraryModal({ prompts, currentInput, sessionPrompts = [], userRole, userName, onClose, onUse, onRun, onRefresh }) {
  // Locked to Admin/Owner (owner-stated 2026-09-03, "Admin/Developer" in intent -- 'developer' is
  // not a real profiles.role value, corrected RBAC audit 2026-09-16, same fix as
  // src/views/task-queue.js and src/views/management.js). This is a UI convenience only; the real
  // enforcement boundary is the sage_prompts_guard DB trigger
  // (schema-sage-prompts-sharing.sql + schema-sage-prompts-role-fix.sql), which rejects a
  // non-privileged share attempt outright.
  const canShare = userRole === 'admin' || userRole === 'owner';
  const creatorLabel = userName || 'Unknown';
  // Org-level byline for the SHARED badge, not the sharer's personal name (owner-stated
  // 2026-09-03) -- cleaner for a stranger encountering the badge who wouldn't know who a
  // personal name refers to, and reads correctly once a second operator is on the platform.
  // "Development Team" over the product name ("Meridian BI") -- a team can plausibly SHARE
  // something, a product name reads oddly as the subject of "Shared by ___".
  // Private/unshared prompts still show the real creatorLabel above -- only the shared byline
  // is org-generic.
  const ORG_SHARE_LABEL = 'Development Team';
  // Editable draft — NO longer gated on the SAGE composer having text. Prefilled from
  // the composer when it has text, but you can always type/paste a prompt to save here.
  const [draft, setDraft] = uSt((currentInput || '').trim());
  const [title, setTitle] = uSt('');
  const [msg, setMsg] = uSt('');
  const [busy, setBusy] = uSt(false);
  const [sel, setSel] = uSt(() => new Set());   // indices of this chat's prompts selected for combine/save
  const canSave = (draft || '').trim().length > 0;
  // Save is always clickable — validate on click and surface WHY it can't save,
  // instead of a silently-disabled button (the "Save was not enabled" report).
  const saveCurrent = async () => {
    if (!canSave) { setMsg('⚠ Type or paste a prompt above first'); return; }
    setBusy(true); setMsg('Saving…');
    try {
      const res = await saveSagePrompt({ title: (title.trim() || draft.trim().slice(0, 48)), promptText: draft.trim(), createdBy: creatorLabel });
      if (res == null || (res.errors && res.errors.length)) { setMsg('⚠ ' + ((res && res.errors && res.errors[0]) || 'Save failed — is the sage_prompts table created?')); return; }
      setTitle(''); setDraft(''); setMsg('✓ Saved'); onRefresh();
      setTimeout(() => setMsg(''), 1500);
    } catch (e) {
      setMsg('⚠ ' + (e?.message || 'Save failed'));
    } finally { setBusy(false); }
  };
  // Distinct prompts used in THIS chat (newest first), for multi-select save/combine.
  const chatPrompts = uMemo(() => {
    const seen = new Set(), out = [];
    for (let i = sessionPrompts.length - 1; i >= 0; i--) {
      const p = (sessionPrompts[i] || '').trim();
      if (p && !seen.has(p)) { seen.add(p); out.push(p); }
    }
    return out;
  }, [sessionPrompts]);
  const toggleSel = i => setSel(s => { const n = new Set(s); n.has(i) ? n.delete(i) : n.add(i); return n; });
  const selectedTexts = () => chatPrompts.filter((_, i) => sel.has(i));
  const combineIntoDraft = () => {
    const picks = selectedTexts(); if (!picks.length) { setMsg('⚠ Select at least one prompt below'); return; }
    setDraft(picks.map((p, i) => (picks.length > 1 ? `${i + 1}. ${p}` : p)).join('\n\n'));
    setMsg('Combined ' + picks.length + ' prompt' + (picks.length > 1 ? 's' : '') + ' — edit a title & Save');
  };
  const saveSelectedSeparately = async () => {
    const picks = selectedTexts(); if (!picks.length) { setMsg('⚠ Select at least one prompt below'); return; }
    setBusy(true); setMsg('Saving ' + picks.length + '…');
    try {
      for (const p of picks) await saveSagePrompt({ title: p.slice(0, 48), promptText: p, createdBy: creatorLabel });
      setSel(new Set()); setMsg('✓ Saved ' + picks.length); onRefresh();
      setTimeout(() => setMsg(''), 1500);
    } catch (e) { setMsg('⚠ ' + (e?.message || 'Save failed')); }
    finally { setBusy(false); }
  };
  const del = async (id) => { await deleteSagePrompt(id); onRefresh(); };
  const toggleShared = async (p) => {
    setBusy(true);
    const res = await setSagePromptShared(p.id, !p.shared, ORG_SHARE_LABEL);
    if (res && res.errors && res.errors.length) setMsg('⚠ ' + res.errors[0]);
    onRefresh(); setBusy(false);
  };
  const [schedFor, setSchedFor] = uSt(null);   // prompt id whose schedule editor is open
  const [sdraft, setSdraft] = uSt({ freq: 'daily', hour: 13, dow: 1 });
  const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const schedLabel = p => p.scheduleEnabled ? '⏰ ' + ((p.scheduleFreq === 'weekly') ? DOW[p.scheduleDow || 0] : 'Daily') + ' ' + String(p.scheduleHour == null ? 0 : p.scheduleHour).padStart(2, '0') + ':00 UTC' : null;
  const openSched = p => { setSdraft({ freq: p.scheduleFreq || 'daily', hour: p.scheduleHour != null ? p.scheduleHour : 13, dow: p.scheduleDow != null ? p.scheduleDow : 1 }); setSchedFor(p.id); };
  const saveSched = async (p) => { await updateSagePromptSchedule(p.id, { enabled: true, hour: +sdraft.hour, freq: sdraft.freq, dow: +sdraft.dow }); setSchedFor(null); onRefresh(); };
  const clearSched = async (p) => { await updateSagePromptSchedule(p.id, { enabled: false }); setSchedFor(null); onRefresh(); };
  const fld = { width: '100%', boxSizing: 'border-box', fontSize: 12, padding: '7px 9px', background: 'var(--surf3)', border: '1px solid var(--bdr)', borderRadius: 6, color: 'var(--text,#f1f5f9)', fontFamily: 'inherit' };
  const miniSel = { fontSize: 10.5, padding: '3px 6px', background: 'var(--surf3)', border: '1px solid var(--bdr)', borderRadius: 5, color: 'var(--text,#f1f5f9)', colorScheme: 'dark' };
  return h('div', { onClick: onClose, style: { position: 'fixed', inset: 0, background: 'rgba(0,0,0,.6)', zIndex: 2100, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 } },
    h('div', { onClick: e => e.stopPropagation(), style: { background: 'var(--surf,#1e293b)', border: '1px solid var(--bdr)', borderRadius: 12, width: 'min(560px,96vw)', maxHeight: '88vh', overflowY: 'auto', padding: 16, boxShadow: '0 16px 56px rgba(0,0,0,.5)' } },
      h('div', { style: { fontSize: 14, fontWeight: 800, color: 'var(--text,#f1f5f9)', marginBottom: 2 } }, '📚 Prompt library'),
      h('div', { style: { fontSize: 11, color: muted, marginBottom: 12 } }, 'Save prompts you run often; use, re-run, or schedule them to run automatically. Scheduled results land on the At-A-Glance “Scheduled Runs” tile.'),
      h('div', { style: { marginBottom: 6 } },
        h('div', { style: { fontSize: 10, fontWeight: 700, color: muted, marginBottom: 4 } }, 'Save a prompt' + (currentInput && currentInput.trim() ? ' (pre-filled from SAGE)' : '')),
        h('textarea', { value: draft, onChange: e => setDraft(e.target.value), placeholder: 'Type or paste a prompt to save…', rows: 3, style: { ...fld, resize: 'vertical', minHeight: 54, lineHeight: 1.4 } }),
        h('div', { style: { display: 'flex', gap: 6, marginTop: 6, alignItems: 'center' } },
          h('input', { value: title, onChange: e => setTitle(e.target.value), placeholder: 'Optional title…', style: { ...fld, flex: 1 } }),
          // Always clickable — saveCurrent validates and explains, so an empty draft never leaves a dead-looking button.
          h('button', { onClick: saveCurrent, disabled: busy, style: { padding: '7px 14px', borderRadius: 6, border: 'none', background: canSave ? amber : 'rgba(245,158,11,.25)', color: canSave ? '#000' : 'rgba(245,158,11,.85)', fontSize: 11, fontWeight: 800, cursor: busy ? 'default' : 'pointer', whiteSpace: 'nowrap', opacity: busy ? 0.6 : 1 } }, busy ? '…' : '★ Save'))),
      msg && h('div', { style: { fontSize: 10, color: msg.startsWith('⚠') ? red : grn, marginBottom: 8 } }, msg),
      // This chat's prompts — multi-select to save individually or combine into one saved prompt.
      chatPrompts.length > 0 && h('div', { style: { marginBottom: 8, border: '1px solid var(--bdr)', borderRadius: 8, padding: '8px 10px', background: 'var(--surf2)' } },
        h('div', { style: { display: 'flex', alignItems: 'center', gap: 6, marginBottom: 6 } },
          h('div', { style: { fontSize: 10, fontWeight: 700, color: muted, flex: 1 } }, 'This chat\'s prompts' + (sel.size ? ' · ' + sel.size + ' selected' : '')),
          h('button', { onClick: combineIntoDraft, disabled: busy, title: 'Combine the selected prompts into the box above to edit & save as one', style: { fontSize: 10, fontWeight: 700, padding: '3px 8px', borderRadius: 5, border: '1px solid var(--bdr)', background: 'transparent', color: muted, cursor: 'pointer', whiteSpace: 'nowrap' } }, '⧉ Combine → edit'),
          h('button', { onClick: saveSelectedSeparately, disabled: busy, title: 'Save each selected prompt as its own library entry', style: { fontSize: 10, fontWeight: 800, padding: '3px 8px', borderRadius: 5, border: 'none', background: amber, color: '#000', cursor: busy ? 'default' : 'pointer', whiteSpace: 'nowrap' } }, '★ Save each')),
        h('div', { style: { display: 'flex', flexDirection: 'column', gap: 4, maxHeight: 150, overflowY: 'auto' } },
          ...chatPrompts.map((p, i) => h('label', { key: i, style: { display: 'flex', alignItems: 'flex-start', gap: 7, fontSize: 11, color: 'var(--text,#f1f5f9)', cursor: 'pointer', padding: '3px 2px' } },
            h('input', { type: 'checkbox', checked: sel.has(i), onChange: () => toggleSel(i), style: { marginTop: 2, accentColor: amber, cursor: 'pointer' } }),
            h('span', { style: { flex: 1, lineHeight: 1.35, overflow: 'hidden', display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical' } }, p))))),
      h('div', { style: { borderTop: '1px solid var(--bdr)', margin: '8px 0' } }),
      !prompts.length
        ? h('div', { style: { fontSize: 11, color: muted, textAlign: 'center', padding: '20px 0' } }, 'No saved prompts yet.')
        : h('div', { style: { display: 'flex', flexDirection: 'column', gap: 6 } },
            ...prompts.map(p => h('div', { key: p.id, style: { border: '1px solid ' + (p.scheduleEnabled ? 'rgba(245,158,11,.3)' : 'var(--bdr)'), borderRadius: 8, padding: '8px 10px', background: 'var(--surf2)' } },
              h('div', { style: { display: 'flex', alignItems: 'center', gap: 6, marginBottom: 2 } },
                h('div', { style: { fontSize: 12, fontWeight: 700, color: 'var(--text,#f1f5f9)', flex: 1 } }, p.title),
                p.shared && h('span', { title: p.sharedBy ? ('Shared by ' + p.sharedBy) : 'Shared with your organization', style: { fontSize: 9, fontWeight: 700, color: '#22c55e', background: 'rgba(34,197,94,.14)', borderRadius: 99, padding: '1px 7px' } }, '🌐 Shared'),
                schedLabel(p) && h('span', { title: 'Auto-runs on this schedule', style: { fontSize: 9, fontWeight: 700, color: amber, background: 'rgba(245,158,11,.14)', borderRadius: 99, padding: '1px 7px' } }, schedLabel(p))),
              h('div', { style: { fontSize: 10.5, color: muted, marginBottom: 6, lineHeight: 1.45, whiteSpace: 'pre-wrap', wordBreak: 'break-word' } }, (p.promptText || '').slice(0, 220)),
              h('div', { style: { display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' } },
                h('button', { onClick: () => onRun(p.promptText), style: { padding: '3px 11px', borderRadius: 5, border: 'none', background: amber, color: '#000', fontSize: 10.5, fontWeight: 800, cursor: 'pointer' } }, '▶ Run'),
                h('button', { onClick: () => onUse(p.promptText), style: { padding: '3px 10px', borderRadius: 5, border: '1px solid var(--bdr)', background: 'transparent', color: muted, fontSize: 10.5, fontWeight: 600, cursor: 'pointer' } }, 'Use'),
                h('button', { onClick: () => (schedFor === p.id ? setSchedFor(null) : openSched(p)), style: { padding: '3px 10px', borderRadius: 5, border: '1px solid ' + (p.scheduleEnabled ? 'rgba(245,158,11,.4)' : 'var(--bdr)'), background: 'transparent', color: p.scheduleEnabled ? amber : muted, fontSize: 10.5, fontWeight: 600, cursor: 'pointer' } }, '⏰ Schedule'),
                canShare && h('button', { onClick: () => toggleShared(p), disabled: busy, title: p.shared ? 'Remove from the shared organization library' : 'Share with everyone in your organization', style: { padding: '3px 10px', borderRadius: 5, border: '1px solid rgba(34,197,94,.35)', background: 'transparent', color: '#22c55e', fontSize: 10.5, fontWeight: 600, cursor: busy ? 'default' : 'pointer' } }, p.shared ? '🌐 Unshare' : '🌐 Share'),
                h('button', { onClick: () => del(p.id), title: 'Delete', style: { padding: '3px 9px', borderRadius: 5, border: '1px solid rgba(239,68,68,.25)', background: 'transparent', color: red, fontSize: 10.5, fontWeight: 600, cursor: 'pointer', marginLeft: 'auto' } }, 'Delete')),
              // Inline schedule editor
              schedFor === p.id && h('div', { style: { display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', marginTop: 8, paddingTop: 8, borderTop: '1px solid var(--bdr)' } },
                h('span', { style: { fontSize: 10, color: muted } }, 'Run'),
                h('select', { value: sdraft.freq, onChange: e => setSdraft(d => ({ ...d, freq: e.target.value })), style: miniSel }, h('option', { value: 'daily' }, 'Daily'), h('option', { value: 'weekly' }, 'Weekly')),
                sdraft.freq === 'weekly' && h('select', { value: sdraft.dow, onChange: e => setSdraft(d => ({ ...d, dow: +e.target.value })), style: miniSel }, ...DOW.map((d, i) => h('option', { key: i, value: i }, d))),
                h('span', { style: { fontSize: 10, color: muted } }, 'at'),
                h('select', { value: sdraft.hour, onChange: e => setSdraft(d => ({ ...d, hour: +e.target.value })), style: miniSel }, ...Array.from({ length: 24 }, (_, i) => h('option', { key: i, value: i }, String(i).padStart(2, '0') + ':00'))),
                h('span', { style: { fontSize: 9, color: muted } }, 'UTC'),
                h('button', { onClick: () => saveSched(p), style: { padding: '3px 11px', borderRadius: 5, border: 'none', background: amber, color: '#000', fontSize: 10.5, fontWeight: 800, cursor: 'pointer', marginLeft: 'auto' } }, 'Set'),
                p.scheduleEnabled && h('button', { onClick: () => clearSched(p), style: { padding: '3px 10px', borderRadius: 5, border: '1px solid var(--bdr)', background: 'transparent', color: muted, fontSize: 10.5, fontWeight: 600, cursor: 'pointer' } }, 'Turn off'))))),
      h('div', { style: { display: 'flex', justifyContent: 'flex-end', marginTop: 12 } },
        h('button', { onClick: onClose, style: { padding: '6px 14px', borderRadius: 6, border: '1px solid var(--bdr)', background: 'transparent', color: muted, fontSize: 11, fontWeight: 600, cursor: 'pointer' } }, 'Close'))));
}

// ── Message bubble ────────────────────────────────────────────────────────────
function MsgBubble({ msg, streaming, onLog, onSavePrompt }) {
  const isUser = msg.role === 'user';
  const [copied, setCopied] = uSt(false);

  const content = isUser
    ? (msg.display || msg.content)   // seeded messages keep the clean prompt visible; the report context rides along invisibly
    : h('div', { style: { fontSize: 13 } }, ...renderMarkdown(msg.content));

  function handleCopy() {
    navigator.clipboard.writeText(msg.content).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    });
  }

  function handleEmail() {
    const subject = encodeURIComponent('SAGE Analysis');
    const body = encodeURIComponent(msg.content);
    window.open(`mailto:fletcher.reaves@mcreaves.com?subject=${subject}&body=${body}`);
  }

  function handlePDF() {
    const date = new Date().toISOString().slice(0,10);
    const html = `<!DOCTYPE html><html><head><title>SAGE ${date}</title><style>
      body{font-family:Arial,sans-serif;font-size:12px;color:#111;max-width:760px;margin:40px auto;line-height:1.7}
      h1{font-size:20px;margin:20px 0 8px}h2{font-size:15px;border-bottom:2px solid #f5bc00;padding-bottom:4px;margin:18px 0 8px}h3{font-size:13px;margin:14px 0 6px}
      table{border-collapse:collapse;width:100%;margin:12px 0;font-size:11px}
      th{background:#f5bc00;color:#111;padding:6px 10px;text-align:left;font-weight:700}
      td{border:1px solid #ccc;padding:5px 10px}tr:nth-child(even){background:#f9f9f9}
      hr{border:none;border-top:1px solid #ddd;margin:14px 0}code{background:#f0f0f0;padding:1px 4px;border-radius:3px}
      .t1{color:#c0392b;margin:4px 0}.t2{color:#d35400;margin:4px 0}.t3{color:#7f8c8d;margin:4px 0}
      li{margin:3px 0}p{margin:4px 0}
      @media print{body{margin:20px}}
    </style></head><body><p style="color:#888;font-size:10px">SAGE Analysis · ${date}</p>${mdToHTML(msg.content)}</body></html>`;
    printHtml(html);
  }

  function handleExcel() {
    const date = new Date().toISOString().slice(0,10);
    const wb = XLSX.utils.book_new();
    const tables = extractTables(msg.content);
    if (tables.length) {
      tables.forEach((rows, i) => {
        const ws = XLSX.utils.aoa_to_sheet(rows);
        XLSX.utils.book_append_sheet(wb, ws, `Table ${i+1}`);
      });
    } else {
      const ws = XLSX.utils.aoa_to_sheet(msg.content.split('\n').map(l => [l]));
      XLSX.utils.book_append_sheet(wb, ws, 'SAGE Analysis');
    }
    XLSX.writeFile(wb, `sage-${date}.xlsx`);
  }

  const btnStyle = (active) => ({
    background: 'none',
    border: `1px solid ${active ? 'rgba(16,185,129,.4)' : 'var(--bdr)'}`,
    borderRadius: 4,
    color: active ? grn : muted,
    fontSize: 11,
    padding: '2px 9px',
    cursor: 'pointer',
    transition: 'color .15s, border-color .15s',
  });

  const actionBar = !isUser && !streaming && h('div', {
    style: { display: 'flex', gap: 6, marginTop: 6, paddingLeft: 4 }
  },
    h('button', { onClick: handleCopy, style: btnStyle(copied) }, copied ? '✓ Copied' : 'Copy'),
    h('button', { onClick: handleEmail, style: btnStyle(false) }, 'Email'),
    h('button', { onClick: handlePDF,   style: btnStyle(false) }, 'PDF'),
    h('button', { onClick: handleExcel, style: btnStyle(false) }, 'Excel'),
    onSavePrompt && h('button', { onClick: onSavePrompt, title: 'Save the question that produced this answer to your prompt library', style: btnStyle(false) }, '★ Save prompt'),
    onLog && h('button', { onClick: onLog, title: 'Log this as an issue → Task or Feature Request (with a troubleshooting prompt)', style: btnStyle(false) }, '🐞 Log'),
  );

  return h('div', {
    style: { display: 'flex', flexDirection: 'column', alignItems: isUser ? 'flex-end' : 'flex-start', marginBottom: 16 }
  },
    h('div', {
      style: {
        maxWidth: isUser ? '80%' : '94%',
        padding: '10px 14px',
        borderRadius: isUser ? '14px 14px 4px 14px' : '14px 14px 14px 4px',
        background: isUser ? 'rgba(245,158,11,.12)' : 'var(--surf2)',
        border: `1px solid ${isUser ? 'rgba(245,158,11,.22)' : 'var(--bdr)'}`,
        fontSize: '13px',
        lineHeight: 1.65,
        color: 'var(--text, #f1f5f9)',
        whiteSpace: isUser ? 'pre-wrap' : 'normal',
        wordBreak: 'break-word',
      }
    }, content),
    h('div', { style: { fontSize: '10px', color: muted, marginTop: 3, paddingLeft: isUser ? 0 : 6, paddingRight: isUser ? 6 : 0 } },
      isUser ? 'You' : (streaming ? 'SAGE · typing…' : 'SAGE'),
    ),
    actionBar,
  );
}

// ── Thinking dots ─────────────────────────────────────────────────────────────
function ThinkingDots() {
  const [n, setN] = uSt(1);
  uEf(() => {
    const iv = setInterval(() => setN(p => p >= 3 ? 1 : p + 1), 400);
    return () => clearInterval(iv);
  }, []);
  return h('div', { style: { display: 'flex', alignItems: 'center', gap: 8, padding: '4px 0', color: muted, fontSize: '12px' } },
    h('div', { style: { display: 'flex', gap: 4 } },
      ...[0, 1, 2].map(i => h('div', {
        key: i,
        style: {
          width: 6, height: 6, borderRadius: '50%',
          background: i < n ? amber : 'rgba(245,158,11,.2)',
          transition: 'background .15s',
        }
      }))
    ),
    'SAGE is thinking…',
  );
}

// ── Quick-start prompt chips ──────────────────────────────────────────────────
const QUICK_PROMPTS = [
  'Which stores are lagging vs projection yesterday?',
  'How did DT speed look this week across all stores?',
  'Which stores have the biggest scheduling gaps this week?',
  'Which stores need my attention today?',
  'Give me a full food cost analysis.',
  'Where are my biggest labor opportunities?',
];

// ── Main panel ────────────────────────────────────────────────────────────────
export function SagePanel({ ds, signals, customSignalDefs, onBusy, userRole, userName, activeContext }) {
  const [messages, setMessages] = uSt(() => _normSageBlob(_readBlobLocal(SAGE_THREAD_KEY)).data);
  const [sessions, setSessions] = uSt(() => _normSageBlob(_readBlobLocal(SAGE_SESSIONS_KEY)).data);
  const [sessionsOpen, setSessionsOpen] = uSt(false);
  const [input, setInput]       = uSt('');
  const [streaming, setStreaming] = uSt(false);
  const [streamText, setStreamText] = uSt('');
  const [toolStatus, setToolStatus] = uSt('');
  const [error, setError]       = uSt(null);
  const [logTarget, setLogTarget] = uSt(null);   // {question, answer} for the issue-logger modal
  const [promptLibOpen, setPromptLibOpen] = uSt(false);
  const [kbOpen, setKbOpen] = uSt(false);              // QSRSoft KB viewer
  const [promptLibSeed, setPromptLibSeed] = uSt('');   // prefill for the library (from a response's ★ Save prompt)
  const openPromptLib = (seed) => { setPromptLibSeed(seed || ''); setPromptLibOpen(true); };
  const [prompts, setPrompts]   = uSt([]);        // saved SAGE prompts
  const threadRef = uRef(null);
  const abortRef  = uRef(null);

  const refreshPrompts = uCb(() => { loadSagePrompts().then(setPrompts).catch(() => setPrompts([])); }, []);
  uEf(() => { refreshPrompts(); }, [refreshPrompts]);

  // Cross-device hydration (dispatch #187) — SAGE-mount-only, not app-wide startup: SAGE is
  // already lazy-loaded and its conversation data is heavier/less universally needed than
  // dialed_in/model_assignments, so pulling it into every app boot for every user isn't
  // justified. `_hydrateBlob` applies the local copy first (matches the useState initializer
  // above — a harmless re-render), then applies the cloud copy ONLY if its savedAt is
  // strictly newer, exactly the `_stDialedIn` guard this dispatch calls for. The `data.length`
  // check mirrors `_stDialedIn`'s own `Object.keys(remoteData).length>0` guard — a newer-but-
  // empty cloud value does not clobber a present local thread/history (matches the existing
  // Dialed-In precedent; an intentional cross-device "clear" does not propagate through this
  // path any more than a Dialed-In reset does through its own mount-time hydrate).
  uEf(() => {
    _hydrateBlob(SAGE_THREAD_KEY, SAGE_THREAD_SETTING, (blob) => {
      const { data } = _normSageBlob(blob);
      if (data.length) setMessages(data);
    });
    _hydrateBlob(SAGE_SESSIONS_KEY, SAGE_SESSIONS_SETTING, (blob) => {
      const { data } = _normSageBlob(blob);
      if (data.length) setSessions(data);
    });
    // Mount-only — mirrors every other cloud-hydrate effect in this codebase (App.js,
    // DialedInPanel). eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Instant local read/write path (unchanged behavior, envelope-stamped per dispatch #187 so
  // the savedAt this leaves behind is meaningful at the NEXT mount's hydration comparison —
  // see _normSageBlob). Cloud is pushed separately, only at the settle points below, NOT on
  // every message array change (that would fire once per user-send AND once per assistant
  // reply, i.e. up to 2x/turn — the streaming-transition push below covers a full turn in one).
  uEf(() => {
    try { localStorage.setItem(SAGE_THREAD_KEY, JSON.stringify({ data: messages, savedAt: Date.now() })); } catch (_) { /* quota exceeded — ignore */ }
  }, [messages]);

  uEf(() => {
    if (threadRef.current) {
      threadRef.current.scrollTop = threadRef.current.scrollHeight;
    }
  }, [messages, streamText]);

  // Report thinking/idle status to the shell (drives the minimized pill's light).
  uEf(() => { onBusy?.(streaming); }, [streaming]);

  // Settle point (dispatch #187): a turn just finished — streaming transitioned true→false
  // (success, error, AND abort all land here, since all three take the same finally-block
  // path in sendMessage). NOT on every stream chunk — streamText updates every token but never
  // touches `messages`/`streaming`, so this effect is inert for the whole body of a response.
  const prevStreamingRef = uRef(false);
  uEf(() => {
    if (prevStreamingRef.current && !streaming && messages.length > 0) {
      _pushBlob(SAGE_THREAD_KEY, SAGE_THREAD_SETTING, { data: messages });
    }
    prevStreamingRef.current = streaming;
  }, [streaming, messages]);

  const persistSessions = (next) => {
    // Count cap (pre-existing) THEN size cap (dispatch #187 task 4 — measured 428-646 KB for a
    // realistic 25-session archive, genuinely large, see _capSessionsBySize above).
    const capped = _capSessionsBySize(next.slice(0, 25));
    setSessions(capped);
    // Settle point (dispatch #187): archive-to-history and delete are explicit user actions,
    // not per-keystroke — safe to push straight to cloud every call, matching DialedInPanel's
    // per-action (not per-render) push convention.
    _pushBlob(SAGE_SESSIONS_KEY, SAGE_SESSIONS_SETTING, { data: capped });
  };
  // Archive the current conversation into the recoverable session list.
  const archiveCurrent = () => {
    if (!messages.length) return;
    const firstUser = messages.find(m => m.role === 'user');
    const entry = {
      id: 's' + messages.length + '_' + (messages[0]?.content || '').length + '_' + (firstUser?.content || '').slice(0, 8),
      title: (firstUser?.content || 'Conversation').replace(/\s+/g, ' ').trim().slice(0, 60),
      count: messages.length,
      messages,
    };
    // De-dupe by id, newest first, cap 25.
    persistSessions([entry, ...sessions.filter(s => s.id !== entry.id)].slice(0, 25));
  };

  const clearThread = () => {
    archiveCurrent();
    setMessages([]);
    // Settle point (dispatch #187): clear the CLOUD copy too, with a fresh savedAt — mirrors
    // DialedInPanel's clearAll (`memory` note there: without this, a stale cloud copy wins the
    // next hydration and silently resurrects the "cleared" thread on another device).
    _pushBlob(SAGE_THREAD_KEY, SAGE_THREAD_SETTING, { data: [] });
    setError(null);
  };

  const reopenSession = (s) => {
    archiveCurrent();
    const reopened = s.messages || [];
    setMessages(reopened);
    // Settle point (dispatch #187): session switch is an explicit user action, not a stream
    // chunk — push straight to cloud so the newly-active thread follows to other devices too.
    _pushBlob(SAGE_THREAD_KEY, SAGE_THREAD_SETTING, { data: reopened });
    setSessionsOpen(false);
    setError(null);
  };
  const deleteSession = (id) => persistSessions(sessions.filter(s => s.id !== id));

  // Seed context injected from elsewhere (e.g. the EOM diagnosis "Ask SAGE" button): the
  // report rides along as background on the FIRST message only, then clears.
  const seedCtxRef = uRef(null);
  uEf(() => {
    const g = (typeof window !== 'undefined') && window.__MF_SAGE_SEED__;
    if (g && g.context) { seedCtxRef.current = g.context; if (g.prompt) setInput(g.prompt); window.__MF_SAGE_SEED__ = null; }
  }, []);

  const sendMessage = uCb(async (raw) => {
    const text = (raw || '').trim();
    if (!text || streaming) return;

    setInput('');
    setError(null);
    // Prepend any one-shot seed context (report) as background to this message.
    const ctx = seedCtxRef.current; seedCtxRef.current = null;
    const content = ctx ? `Context I'm referencing:\n\n${ctx}\n\n---\n\n${text}` : text;
    const userMsg = { role: 'user', content, display: ctx ? text : undefined };
    const newMessages = [...messages, userMsg];
    setMessages(newMessages);
    setStreaming(true);
    setStreamText('');
    setToolStatus('');

    const ctrl = new AbortController();
    abortRef.current = ctrl;

    const systemPrompt = buildSystemPrompt(ds, signals, customSignalDefs, activeContext, userRole);
    let full = '';

    try {
      await callSageStream(
        newMessages.map(m => ({ role: m.role, content: m.content })),
        systemPrompt,
        (chunk) => { full += chunk; setStreamText(full); },
        ctrl.signal,
        (status) => setToolStatus(status),
      );
      if (full) setMessages(prev => [...prev, { role: 'assistant', content: full }]);
    } catch (e) {
      if (e.name !== 'AbortError') {
        setError(e.message || 'SAGE is unavailable.');
      }
    } finally {
      setStreaming(false);
      setStreamText('');
      setToolStatus('');
      abortRef.current = null;
    }
  }, [messages, streaming, ds, signals, customSignalDefs]);

  const send = uCb(() => sendMessage(input), [sendMessage, input]);

  const stop = () => { abortRef.current?.abort(); };

  const onKey = (e) => {
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); }
  };

  const hasData = sageHasData(ds);
  const sbConfigured = !!import.meta.env.VITE_SUPABASE_URL;

  return h('div', { style: { display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0, overflow: 'hidden' } },

    // ── Header ──────────────────────────────────────────────────────────────
    h('div', { style: { padding: '16px 20px 14px', borderBottom: '1px solid var(--bdr)', flexShrink: 0, display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between' } },
      h('div', null,
        h('div', { style: { fontSize: '10px', fontWeight: 700, letterSpacing: '.12em', textTransform: 'uppercase', color: amber, marginBottom: 4 } }, 'AI Assistant'),
        h('div', { style: { display: 'flex', alignItems: 'center' } },
          h('div', { style: { fontFamily: "'Syne',sans-serif", fontSize: '24px', fontWeight: 900, letterSpacing: '-.04em', color: 'var(--text, #f1f5f9)', lineHeight: 1 } }, 'SAGE'),
          h(InfoIcon, { articleKey: 'sage_guide' })),
        h('div', { style: { fontSize: '11px', color: muted, marginTop: 4 } }, 'Strategic Analytics & Guidance Engine · Claude Opus'),
        // Task #70 punch-list #7 (memory/plan-legal-ip-protection-2026-11-04.md §2.2) -- SAGE is
        // an LLM: it can be wrong, and nothing disclaimed that to the end user inside the app
        // itself before this. A visible, not just contractual, disclaimer.
        h('div', { style: { fontSize: '10px', color: amber, opacity: .85, marginTop: 3 } }, '⚠ AI-generated — advisory, not a guarantee. Verify before acting.'),
      ),
      h('div', { style: { display: 'flex', gap: 6, flexShrink: 0, marginTop: 2 } },
        h('button', {
          onClick: () => setPromptLibOpen(true),
          title: 'Saved prompts — save & re-run your go-to questions',
          style: {
            background: 'transparent', border: '1px solid var(--bdr)',
            borderRadius: 6, padding: '5px 10px', cursor: 'pointer',
            fontSize: '11px', color: muted, transition: 'all .15s',
          },
          onMouseEnter: e => { e.currentTarget.style.borderColor = 'rgba(245,158,11,.4)'; e.currentTarget.style.color = amber; },
          onMouseLeave: e => { e.currentTarget.style.borderColor = 'var(--bdr)'; e.currentTarget.style.color = muted; },
        }, '📚 Prompts' + (prompts.length ? ' · ' + prompts.length : '')),
        h('button', {
          onClick: () => setKbOpen(true),
          title: 'QSRSoft Help Center — search the vendor docs SAGE grounds on',
          style: {
            background: 'transparent', border: '1px solid var(--bdr)',
            borderRadius: 6, padding: '5px 10px', cursor: 'pointer',
            fontSize: '11px', color: muted, transition: 'all .15s',
          },
          onMouseEnter: e => { e.currentTarget.style.borderColor = 'rgba(245,158,11,.4)'; e.currentTarget.style.color = amber; },
          onMouseLeave: e => { e.currentTarget.style.borderColor = 'var(--bdr)'; e.currentTarget.style.color = muted; },
        }, '📖 Docs'),
        sessions.length > 0 && h('button', {
          onClick: () => setSessionsOpen(true),
          title: 'Past conversations — reopen a previous SAGE session',
          style: {
            background: 'transparent', border: '1px solid var(--bdr)',
            borderRadius: 6, padding: '5px 10px', cursor: 'pointer',
            fontSize: '11px', color: muted, transition: 'all .15s',
          },
          onMouseEnter: e => { e.currentTarget.style.borderColor = 'rgba(96,165,250,.4)'; e.currentTarget.style.color = '#60a5fa'; },
          onMouseLeave: e => { e.currentTarget.style.borderColor = 'var(--bdr)'; e.currentTarget.style.color = muted; },
        }, '🕘 History · ' + sessions.length),
        messages.length > 0 && !streaming && h('button', {
          onClick: clearThread,
          title: 'Archive this conversation to History and start fresh',
          style: {
            background: 'transparent', border: '1px solid var(--bdr)',
            borderRadius: 6, padding: '5px 10px', cursor: 'pointer',
            fontSize: '11px', color: muted, transition: 'all .15s',
          },
          onMouseEnter: e => { e.currentTarget.style.borderColor = 'rgba(239,68,68,.4)'; e.currentTarget.style.color = '#ef4444'; },
          onMouseLeave: e => { e.currentTarget.style.borderColor = 'var(--bdr)'; e.currentTarget.style.color = muted; },
        }, '✕ New chat'),
      ),
    ),

    // ── Thread ───────────────────────────────────────────────────────────────
    h('div', { ref: threadRef, style: { flex: 1, overflowY: 'auto', padding: '16px 20px' } },

      // Empty state
      messages.length === 0 && !streaming && h('div', { style: { textAlign: 'center', padding: '40px 16px', color: muted } },
        h('div', { style: { fontSize: '36px', marginBottom: 14 } }, '🧠'),
        h('div', { style: { fontSize: '15px', fontWeight: 700, color: 'var(--text, #f1f5f9)', marginBottom: 8 } }, 'Ask SAGE anything'),
        h('div', { style: { fontSize: '12px', lineHeight: 1.7, maxWidth: 380, margin: '0 auto' } },
          hasData
            ? 'SAGE has access to all data loaded in Meridian — labor, food cost, OEPE, scheduling, SMG, controls, and correlation signals. It responds with ranked tables, root cause analysis, and tiered action plans.'
            : 'Load your Operations Reports, Labor Analysis, and FOB files first. SAGE uses your real data to give specific, actionable recommendations.',
        ),
        !sbConfigured && h('div', { style: { marginTop: 16, padding: '10px 14px', borderRadius: 8, background: 'rgba(239,68,68,.08)', border: '1px solid rgba(239,68,68,.18)', fontSize: '11px', color: '#ef4444', maxWidth: 380, margin: '16px auto 0', textAlign: 'left', lineHeight: 1.6 } },
          '⚠ Supabase not configured. Deploy the sage-chat Edge Function and set ANTHROPIC_API_KEY. SAGE requires an active Supabase connection.',
        ),
        hasData && sbConfigured && h('div', { style: { marginTop: 24, display: 'flex', flexDirection: 'column', gap: 8, maxWidth: 420, margin: '24px auto 0' } },
          QUICK_PROMPTS.map(p => h('button', {
            key: p,
            onClick: () => setInput(p),
            style: {
              background: 'var(--surf2)', border: '1px solid var(--bdr)',
              borderRadius: 8, padding: '9px 14px', cursor: 'pointer',
              fontSize: '12px', color: 'var(--text, #f1f5f9)', textAlign: 'left',
            },
            onMouseEnter: e => { e.currentTarget.style.background = 'rgba(245,158,11,.07)'; e.currentTarget.style.borderColor = 'rgba(245,158,11,.2)'; },
            onMouseLeave: e => { e.currentTarget.style.background = 'var(--surf2)'; e.currentTarget.style.borderColor = 'var(--bdr)'; },
          }, '→  ' + p))
        ),
      ),

      // Messages
      messages.map((msg, i) => h(MsgBubble, { key: i, msg, streaming: false,
        onLog: msg.role === 'assistant'
          ? () => setLogTarget(buildLogTarget(messages, i))
          : null,
        onSavePrompt: msg.role === 'assistant'
          ? () => openPromptLib(buildLogTarget(messages, i).question || '')
          : null })),

      // Streaming assistant message
      streaming && streamText && h(MsgBubble, { key: 'stream', msg: { role: 'assistant', content: streamText + '▌' }, streaming: true }),

      // Thinking / tool-status indicator (before first token)
      streaming && !streamText && h('div', { key: 'think', style: { display: 'flex', flexDirection: 'column', gap: 6 } },
        h(ThinkingDots, null),
        toolStatus && h('div', { style: {
          fontSize: '11px', color: amber, opacity: 0.8,
          display: 'flex', alignItems: 'center', gap: 6, paddingLeft: 2,
        } },
          h('span', { style: { fontSize: 10 } }, '🔍'),
          toolStatus,
        ),
      ),

      // Error
      error && h('div', { style: { marginTop: 8, padding: '10px 14px', borderRadius: 8, background: 'rgba(239,68,68,.08)', border: '1px solid rgba(239,68,68,.18)', color: '#ef4444', fontSize: '12px', lineHeight: 1.5 } },
        '⚠ ' + error,
      ),
    ),

    // ── Input area ────────────────────────────────────────────────────────────
    h('div', {
      style: {
        padding: '12px 16px',
        borderTop: '1px solid var(--bdr)',
        flexShrink: 0,
        display: 'flex',
        gap: 8,
        alignItems: 'flex-end',
        background: 'var(--surf, #1e293b)',
      }
    },
      h('textarea', {
        value: input,
        onChange: e => setInput(e.target.value),
        onKeyDown: onKey,
        placeholder: 'Ask about your district, stores, or performance… (Enter to send)',
        disabled: streaming,
        rows: 2,
        style: {
          flex: 1,
          background: 'var(--surf3)',
          border: '1px solid var(--bdr)',
          borderRadius: 8,
          padding: '10px 12px',
          color: 'var(--text, #f1f5f9)',
          fontSize: '13px',
          lineHeight: 1.5,
          resize: 'none',
          outline: 'none',
          fontFamily: 'inherit',
        },
        onFocus: e => { e.currentTarget.style.borderColor = 'rgba(245,158,11,.4)'; },
        onBlur:  e => { e.currentTarget.style.borderColor = 'var(--bdr)'; },
      }),
      streaming
        ? h('button', {
            onClick: stop,
            style: {
              background: 'rgba(239,68,68,.15)', border: '1px solid rgba(239,68,68,.3)',
              borderRadius: 8, padding: '10px 14px', cursor: 'pointer',
              color: '#ef4444', fontWeight: 700, fontSize: '12px', flexShrink: 0,
            }
          }, '■ Stop')
        : h('button', {
            onClick: send,
            disabled: !input.trim(),
            style: {
              background: input.trim() ? amber : 'rgba(245,158,11,.15)',
              border: 'none', borderRadius: 8,
              padding: '10px 18px', cursor: input.trim() ? 'pointer' : 'not-allowed',
              color: input.trim() ? '#000' : 'rgba(245,158,11,.4)',
              fontWeight: 700, fontSize: '13px', flexShrink: 0, transition: 'all .15s',
            }
          }, '→'),
    ),

    // Footer note
    h('div', { style: { padding: '6px 16px 10px', fontSize: '9px', color: muted, flexShrink: 0 } },
      'Powered by Claude Opus 5 with adaptive thinking · Messages are sent to Anthropic via Supabase Edge Function',
    ),

    // Modals — portaled to document.body so they escape the SAGE overlay's
    // z-index:360 stacking context (otherwise app layers at 400/600/2000 sit on
    // top and swallow every click/tap — the "opens but nothing responds" bug).
    logTarget && createPortal(h(LogIssueModal, { question: logTarget.question, answer: logTarget.answer, conversation: logTarget.conversation, onClose: () => setLogTarget(null) }), document.body),
    promptLibOpen && createPortal(h(PromptLibraryModal, {
      prompts, currentInput: promptLibSeed || input, userRole, userName,
      sessionPrompts: messages.filter(m => m.role === 'user' && (m.content || '').trim()).map(m => m.content.trim()),
      onClose: () => { setPromptLibOpen(false); setPromptLibSeed(''); },
      onRefresh: refreshPrompts,
      onUse: (t) => { setInput(t); setPromptLibOpen(false); setPromptLibSeed(''); },
      onRun: (t) => { setPromptLibOpen(false); setPromptLibSeed(''); sendMessage(t); },
    }), document.body),
    sessionsOpen && createPortal(h(SessionsModal, {
      sessions, onClose: () => setSessionsOpen(false), onReopen: reopenSession, onDelete: deleteSession,
    }), document.body),
    kbOpen && h(KbViewerModal, {
      onClose: () => setKbOpen(false),
      onAskSage: (a) => {
        seedCtxRef.current = `QSRSoft Help Center article — "${a.title || 'untitled'}"${a.section ? ` (${a.section})` : ''}:\n\n${(a.bodyText || '').trim()}`;
        setKbOpen(false);
        sendMessage('Explain this QSRSoft doc in plain English, and how it applies to how I run my stores.');
      },
    }),
  );
}

// Past-conversation history ("tabs") — reopen or delete an archived session.
function SessionsModal({ sessions, onClose, onReopen, onDelete }) {
  return h(ModalShell, { title: '🕘 Conversation history', onClose, maxWidth: 560, zIndex: Z.nested, closeOnBackdrop: true },
    h('div', { style: { padding: '12px 16px' } },
      h('div', { style: { fontSize: 11, color: muted, marginBottom: 12 } }, 'Reopen a past SAGE conversation. Your current chat is archived here automatically when you start a new one.'),
      !sessions.length && h('div', { style: { fontSize: 12, color: muted, padding: 16, textAlign: 'center', border: '1px dashed var(--bdr)', borderRadius: 8 } }, 'No past conversations yet.'),
      sessions.map(s => h('div', { key: s.id, style: { display: 'flex', alignItems: 'center', gap: 8, padding: '9px 10px', borderRadius: 8, border: '1px solid var(--bdr)', marginBottom: 6 } },
        h('div', { onClick: () => onReopen(s), style: { flex: 1, minWidth: 0, cursor: 'pointer' } },
          h('div', { style: { fontSize: 12, fontWeight: 600, color: 'var(--text,#f1f5f9)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' } }, s.title || 'Conversation'),
          h('div', { style: { fontSize: 10, color: muted } }, (s.count || 0) + ' messages')),
        h('button', { onClick: () => onReopen(s), style: { padding: '4px 11px', borderRadius: 5, border: 'none', background: amber, color: '#000', fontSize: 10.5, fontWeight: 800, cursor: 'pointer' } }, 'Reopen'),
        h('button', { onClick: () => onDelete(s.id), title: 'Delete conversation', style: { padding: '4px 9px', borderRadius: 5, border: '1px solid rgba(239,68,68,.25)', background: 'transparent', color: red, fontSize: 10.5, fontWeight: 600, cursor: 'pointer' } }, '🗑')))));
}
