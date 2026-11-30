#!/usr/bin/env node
// scripts/eom-diagnose.mjs
// Headless reproduction of the EOM Dashboard's "🔬 Diagnose" report -- for checking any store's
// EOM status from the command line (or an agent session) without opening the app.
//
// Reuses the EXACT SAME engine code the UI calls (runDiagnosis/formatDiagnosisReport from
// src/engine/eom-diagnosis.js, fobSnapshotByStore from src/engine/eom-inventory.js,
// flagUnmatchedTransfers from src/engine/eom-parsers.js, fountainShortTotal/fountainBaseline
// from src/engine/fountain-yield.js) -- these are all plain, browser/React-free JS, confirmed
// import-clean into Node. src/lib/supabase.js is NOT imported here -- it uses
// `import.meta.env.VITE_SUPABASE_URL` (Vite-only, undefined under plain Node), so its loaders
// can't run headlessly. This script re-implements the SAME field mappings (snake_case->camelCase,
// loc padding conventions) directly against the real tables, verified line-by-line against
// src/lib/supabase.js's own loaders -- not reimplemented logic, just the data-fetch layer.
//
// Known gap: the "💵 Cash Controls" section (diagOptsFor's `controls`) is omitted -- it resolves
// through src/engine/metric-source.js's auto-first METRIC_SOURCES chains across several other
// cloud streams (Glimpse/cash-sheet/sales-ledger), a separate, heavier dependency chain not
// wired up here yet. Every other section of the report (count completeness, FOB narrative,
// variance drivers, systemic patterns, decision guide) is reproduced in full.
//
// Usage: node scripts/eom-diagnose.mjs --loc=03708 --period=2026-11 [--asof=2026-11-29] [--threshold=50]

import { createClient } from '@supabase/supabase-js';
import { readFileSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

import { runDiagnosis, DEFAULT_CHECKS, formatDiagnosisReport, fobComponentDeltas } from '../src/engine/eom-diagnosis.js';
import { fobSnapshotByStore, diagnoseIncompleteCount } from '../src/engine/eom-inventory.js';
import { flagUnmatchedTransfers } from '../src/engine/eom-parsers.js';
import { fountainShortTotal, fountainBaseline } from '../src/engine/fountain-yield.js';
import { DEFAULT_TARGETS, unpadLoc as unpad, STORE_NAMES } from '../src/constants.js';

const __dir = dirname(fileURLToPath(import.meta.url));
const ROOT  = join(__dir, '..');

try {
  const env = readFileSync(join(ROOT, '.env.local'), 'utf8');
  for (const line of env.split('\n')) {
    const m = line.match(/^([A-Z_][A-Z0-9_]*)=(.*)$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
} catch {}

const SUPABASE_URL = process.env.VITE_SUPABASE_URL;
const SERVICE_KEY  = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.VITE_SUPABASE_ANON_KEY;
if (!SUPABASE_URL || !SERVICE_KEY) {
  console.error('Missing VITE_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY');
  process.exit(1);
}
const sb = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false } });

const args = Object.fromEntries(process.argv.slice(2).map(a => {
  const m = a.match(/^--([^=]+)=(.*)$/);
  return m ? [m[1], m[2]] : [a.replace(/^--/, ''), true];
}));
const loc = args.loc;
const period = args.period;
if (!loc || !period) {
  console.error('Usage: node scripts/eom-diagnose.mjs --loc=03708 --period=2026-11 [--asof=2026-11-29] [--threshold=50]');
  process.exit(1);
}
const asOf = args.asof ? new Date(args.asof + 'T12:00:00') : new Date();
const threshold = args.threshold ? Number(args.threshold) : 50;

const pad7 = l => String(l).padStart(7, '0');
const un = l => String(parseInt(l, 10));
const fromISO = v => v == null ? null : new Date(String(v).slice(0, 10) + 'T00:00:00');
const locU = un(loc);
const locP = pad7(loc);

function periodBounds(p) {
  const [y, m] = p.split('-').map(Number);
  const start = `${y}-${String(m).padStart(2, '0')}-01`;
  const nextM = m === 12 ? 1 : m + 1, nextY = m === 12 ? y + 1 : y;
  const end = `${nextY}-${String(nextM).padStart(2, '0')}-01`;
  return { start, end };
}

function lastPeriods(p, n) {
  const [y, m] = p.split('-').map(Number);
  const out = [];
  let yy = y, mm = m;
  for (let i = 0; i < n; i++) {
    mm -= 1;
    if (mm < 1) { mm = 12; yy -= 1; }
    out.push(`${yy}-${mm}`);
  }
  return out;
}

async function fetchAllRows(table, build, pageSize = 1000) {
  let all = [], from = 0;
  while (true) {
    const { data, error } = await build(sb.from(table).select('*'), from, from + pageSize - 1);
    if (error) throw new Error(`${table}: ${error.message}`);
    all = all.concat(data || []);
    if (!data || data.length < pageSize) break;
    from += pageSize;
  }
  return all;
}

async function loadFobRows(locPadded, period) {
  const { start, end } = periodBounds(period);
  const rows = await fetchAllRows('qsr_fob', (q, from, to) =>
    q.eq('loc', locPadded).gte('date', start).lt('date', end).range(from, to));
  return rows.map(r => ({
    loc: r.loc, date: r.date,
    prodSalesAmt: r.prod_sales_amt, compWasteAmt: r.comp_waste_amt, rawWasteAmt: r.raw_waste_amt,
    condimentsAmt: r.condiments_amt, empMgrMealsAmt: r.emp_mgr_meals_amt,
    discountCouponsAmt: r.discount_coupons_amt, statVarianceAmt: r.stat_variance_amt,
    unexplainedAmt: r.unexplained_amt, totalBaseFood: r.total_base_food,
  }));
}

async function loadOnHand(locPadded, period) {
  const rows = await fetchAllRows('qsr_onhand', (q, from, to) =>
    q.eq('loc', locPadded).eq('period', period).range(from, to));
  return rows.map(r => ({
    loc: un(r.loc), period: r.period, wrin: r.wrin, descr: r.descr, cls: r.cls,
    cases: r.cases, packs: r.packs, loose: r.loose, totalUnits: r.total_units,
    unitPrice: r.unit_price, onHandAmt: r.on_hand_amt, active: r.active, recipeItem: r.recipe_item,
    lastCounted: fromISO(r.last_counted), lastSubmitted: fromISO(r.last_submitted), updatedAt: r.updated_at,
  }));
}

async function loadVariance(locPadded, period) {
  const rows = await fetchAllRows('qsr_variance_stat', (q, from, to) =>
    q.eq('loc', locPadded).eq('period', period).range(from, to));
  return rows.map(r => ({
    loc: un(r.loc), period: r.period, wrin: r.wrin, cls: r.cls, descr: r.descr,
    rawWaste: r.raw_waste, compWaste: r.comp_waste, expUsage: r.exp_usage, actUsage: r.act_usage,
    variance: r.variance, dolDiff: r.dol_diff, yield: r.yield_val, yieldLo: r.yield_lo, yieldHi: r.yield_hi,
    pctOfSales: r.pct_sales, rawItemId: r.raw_item_id, updatedAt: r.updated_at,
  }));
}

async function loadWaste(locPadded, period) {
  const rows = await fetchAllRows('qsr_waste', (q, from, to) =>
    q.eq('loc', locPadded).eq('period', period).range(from, to));
  return rows.map(r => ({
    loc: un(r.loc), period: r.period, eventId: r.event_id, dt: r.busn_dt, tm: r.busn_tm,
    type: r.wtype, amount: r.amount, manager: r.manager, source: r.wsource,
    edited: r.edited, reason: r.reason, updatedAt: r.updated_at,
  }));
}

async function loadTransfersForPeriod(period) {
  const rows = await fetchAllRows('qsr_transfers', (q, from, to) =>
    q.eq('period', period).range(from, to));
  return rows.map(r => ({
    loc: un(r.loc), period: r.period, transferId: r.transfer_id, wrin: r.wrin, dir: r.dir,
    counterpartyNsn: r.counterparty, dt: r.busn_dt, status: r.status, lineAmt: r.line_amt,
    transferTotal: r.transfer_amt, manager: r.manager, descr: r.descr, cls: r.cls, units: r.units,
    updatedAt: r.updated_at,
  }));
}

async function loadRawItems(locPadded, period) {
  const detail = await fetchAllRows('qsr_raw_item_detail', (q, from, to) =>
    q.eq('loc', locPadded).eq('period', period).range(from, to), 200);
  const info = await fetchAllRows('qsr_raw_item_info', (q, from, to) =>
    q.eq('loc', locPadded).range(from, to), 500);
  const infoByWrin = {};
  for (const r of info) infoByWrin[r.full_wrin] = { caseQty: r.case_qty != null ? Number(r.case_qty) : null };
  return detail.map(r => {
    const history = Array.isArray(r.history) ? r.history : [];
    const counts = history.filter(h => h.isCount);
    const caseSz = infoByWrin[r.wrin]?.caseQty ?? null;
    return { wrin: r.wrin, descr: r.descr, cls: r.item_class, history, counts, caseSz, uom: null };
  });
}

async function loadSelfServeTower() {
  const { data, error } = await sb.from('store_vlh_config').select('loc,in_store');
  if (error) throw new Error(`store_vlh_config: ${error.message}`);
  const norm = s => String(s || '').replace(/^0+/, '') || String(s || '');
  return new Set((data || []).filter(r => r.in_store === 'self_serve').map(r => norm(r.loc)));
}

async function loadMonthlyOverride(locUnpadded, period) {
  const [y, m] = period.split('-').map(Number);
  const { data, error } = await sb.from('monthly_targets').select('*').eq('year', y).eq('month', m);
  if (error) throw new Error(`monthly_targets: ${error.message}`);
  const strip = obj => { const out = {}; for (const k in obj) if (obj[k] != null) out[k] = obj[k]; return out; };
  for (const r of (data || [])) {
    if (un(r.loc) !== locUnpadded && String(r.loc) !== locUnpadded) continue;
    return strip({
      tProdSales: r.sales_proj, tCrewLabor: r.crew_labor_pct, tBonusLabor: r.bonus_crew_pct,
      tLabor: r.labor_pct, tTpph: r.tpph_target, tFOBBase: r.base_food_pct, tDiscCoupPct: r.disc_coup_pct,
      tCompWaste: r.comp_waste_pct, tRawWaste: r.raw_waste_pct, tCondiment: r.condiment_pct,
      tEmpFood: r.emp_food_pct, tStatLoss: r.stat_loss_pct, tUnex: r.unex_diff_pct,
      tFOBTarget: r.fob_target_pct, tFOBTotal: r.total_food_cost_pct, tPaperCost: r.paper_cost_pct,
      tOpSupply: r.op_supply_target, tFOBBonusBase: r.fob_bonus_base_pct,
    });
  }
  return null;
}

async function loadException(locUnpadded, period) {
  const { data, error } = await sb.from('eom_count_exceptions').select('*').eq('period', period);
  if (error) throw new Error(`eom_count_exceptions: ${error.message}`);
  for (const r of (data || [])) {
    if (String(r.loc) === locUnpadded || un(r.loc) === locUnpadded) {
      return { kind: r.kind, acceptedDate: r.accepted_date, approvedBy: r.approved_by, note: r.note, createdAt: r.created_at };
    }
  }
  return null;
}

async function main() {
  const fobRows = await loadFobRows(locP, period);
  const fobByStore = fobSnapshotByStore(fobRows, period);
  // fobSnapshotByStore keys its output by String(r.loc) verbatim -- qsr_fob stores loc PADDED
  // (loadQsrFob never strips it, same contract eom-dashboard.js relies on), so the lookup key
  // here must be the padded form, not unpadded.
  const components = fobByStore[locP] || {};

  const [onHand, variance, waste, allTransfers, rawItems, selfServeTowerSet, monthlyOverride, exception] = await Promise.all([
    loadOnHand(locP, period),
    loadVariance(locP, period),
    loadWaste(locP, period),
    loadTransfersForPeriod(period),
    loadRawItems(locP, period),
    loadSelfServeTower(),
    loadMonthlyOverride(locU, period),
    loadException(locU, period),
  ]);

  const storeTransfers = allTransfers.filter(t => t.loc === locU);
  const unmatchedTransfers = flagUnmatchedTransfers(allTransfers, [...new Set(allTransfers.map(t => t.loc))]);

  const priorPeriods = lastPeriods(period, 4).slice(0, 3);
  const priorVarianceByMonth = await Promise.all(priorPeriods.map(pp => loadVariance(locP, pp)));
  const fountainSeries = priorVarianceByMonth.map(rows => fountainShortTotal(rows));
  const fountainBase = fountainBaseline(fountainSeries);

  const targets = { ...(DEFAULT_TARGETS[locU] || {}), ...(monthlyOverride || {}) };
  const selfServeTower = selfServeTowerSet.has(locU);

  const storeName = STORE_NAMES[locU] || loc;

  const result = runDiagnosis({
    store: loc, storeName, period, asOf, checks: DEFAULT_CHECKS,
    data: {
      fob: components.sales ? {
        sales: components.sales, compWaste: components.comp, rawWaste: components.raw,
        condiments: components.cond, empMgrMeals: components.emp, statVariance: components.statv,
        unexplained: components.unex,
      } : null,
      targets, onHand, variance, waste, transfers: storeTransfers, unmatchedTransfers,
      selfServeTower, rawItems, fountainBaseline: fountainBase,
    },
  });

  const caseSzByWrin = {};
  for (const it of rawItems) if (it.caseSz > 0) caseSzByWrin[String(it.wrin)] = it.caseSz;

  const incomplete = diagnoseIncompleteCount(onHand, { period, asOf, acceptEarly: !!exception });

  const pct = components.fobPct != null ? components.fobPct : (components.sales ? components.fob / components.sales : null);
  const fobOpt = pct != null ? {
    pct, tgt: targets.tFOBTarget != null ? Number(targets.tFOBTarget) : null,
    dollars: components.fob ?? null, components: fobComponentDeltas(components, targets),
  } : null;

  const report = formatDiagnosisReport(result, {
    threshold, incomplete, caseSzByWrin, selfServeTower, mode: 'full', fob: fobOpt, link: '', asOf, exception, controls: null,
  });

  console.log(report);
}

main().catch(e => { console.error(e); process.exit(1); });
