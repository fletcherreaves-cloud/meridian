// @ts-nocheck
// Targets upload: preview-before-save plumbing (cards ...001 and ...007, 2026-12-16).
//
// An upload of the yearly or monthly targets workbook used to parse and write to Supabase in the
// same breath. Now pipeline.js only STAGES what it parsed here; the app shows a preview; nothing is
// persisted until the person approves it. Pure functions + one module-level slot, no Supabase import
// (the preview component does the loading/saving) so this is testable on its own.
import { YEARLY_FIELD_LABELS } from '../parsers/yearly-targets-2027.js';

let _staged = null;
export function stageTargetsUpload(x) { _staged = x; }
export function takeStagedTargetsUpload() { const s = _staged; _staged = null; return s; }

// ── Yearly ───────────────────────────────────────────────────────────────────
// Store x metric matrix + every blank/skipped cell. `detail` is parseYearlyTargets's `_meta`
// (absent for the older workbook layout, which has no per-cell skip information).
export function buildYearlyPreview({ year, targets, detail, filename }) {
  const locs = Object.keys(targets || {}).sort((a, b) => +a - +b);
  let columns;
  if (detail && detail.columns) columns = detail.columns.map(({ field, label }) => ({ field, label }));
  else {
    const seen = new Set();
    for (const l of locs) for (const k of Object.keys(targets[l])) if (!k.startsWith('_')) seen.add(k);
    columns = [...seen].map((field) => ({ field, label: YEARLY_FIELD_LABELS[field] || field }));
  }
  return {
    kind: 'yearly',
    year,
    filename: filename || '',
    targets,
    columns,
    rows: locs.map((loc) => ({ loc, values: targets[loc] })),
    skipped: (detail && detail.skipped) || [],
    excluded: (detail && detail.excluded) || [],
    unmapped: (detail && detail.unmapped) || [],
  };
}

// ── Monthly ──────────────────────────────────────────────────────────────────
// parsed field -> monthly_targets column (same map saveMonthlyTargets always used).
export const MONTHLY_FIELD_COLS = {
  tProdSales: 'sales_proj', tCrewLabor: 'crew_labor_pct', tBonusLabor: 'bonus_crew_pct', tLabor: 'labor_pct',
  tTpph: 'tpph_target', tFOBBase: 'base_food_pct', tDiscCoupPct: 'disc_coup_pct', tCompWaste: 'comp_waste_pct',
  tRawWaste: 'raw_waste_pct', tCondiment: 'condiment_pct', tEmpFood: 'emp_food_pct', tStatLoss: 'stat_loss_pct',
  tUnex: 'unex_diff_pct', tFOBTarget: 'fob_target_pct', tFOBTotal: 'total_food_cost_pct', tPaperCost: 'paper_cost_pct',
  tOpSupply: 'op_supply_target', tFOBBonusBase: 'fob_bonus_base_pct',
};
export const MONTHLY_COL_LABELS = {
  sales_proj: 'Sales projection', crew_labor_pct: 'Crew labor %', bonus_crew_pct: 'Bonus crew labor %', labor_pct: 'Combined labor %',
  tpph_target: 'TPPH', base_food_pct: 'Base food %', disc_coup_pct: 'Disc coupon %', comp_waste_pct: 'Comp waste %',
  raw_waste_pct: 'Raw waste %', condiment_pct: 'Condiment %', emp_food_pct: 'Employee food %', stat_loss_pct: 'Stat loss %',
  unex_diff_pct: 'Unexplained diff %', fob_target_pct: 'FOB target', total_food_cost_pct: 'Total food cost %',
  paper_cost_pct: 'Paper cost %', op_supply_target: 'Op supply $', fob_bonus_base_pct: 'Bonus food over base',
};
const same = (a, b) => Math.abs(Number(a) - Number(b)) < 1e-9;

// existing: { loc: { source, cols: { column: value } } } as read from monthly_targets (may be {}).
// Returns what the upload would do, cell by cell. A row whose source is 'smart_targets' was written by
// Smart Targets; a cell in it that the upload would change is listed under `smartReplacements` and is NOT
// written unless the person approves replacing it.
export function diffMonthly(targets, existing) {
  const out = { newStores: [], changes: [], smartReplacements: [], unchanged: 0 };
  for (const loc of Object.keys(targets || {})) {
    const ex = existing && existing[loc];
    if (!ex) { out.newStores.push(loc); }
    for (const [field, col] of Object.entries(MONTHLY_FIELD_COLS)) {
      const to = targets[loc][field];
      if (to == null || !isFinite(to)) continue;
      const from = ex ? ex.cols[col] : null;
      if (from != null && same(from, to)) { out.unchanged++; continue; }
      const cell = { loc, col, label: MONTHLY_COL_LABELS[col], from: from == null ? null : Number(from), to: Number(to) };
      if (ex && from != null && ex.source === 'smart_targets') out.smartReplacements.push(cell);
      else out.changes.push(cell);
    }
  }
  return out;
}

// -> [{ loc, cols:{column:value}, replacesSmart:boolean }]; empty when nothing changed (a no-op upload).
export function planMonthlyWrites(diff, replaceSmart) {
  const byLoc = {};
  for (const c of diff.changes) (byLoc[c.loc] = byLoc[c.loc] || { loc: c.loc, cols: {}, replacesSmart: false }).cols[c.col] = c.to;
  if (replaceSmart) {
    for (const c of diff.smartReplacements) {
      const w = (byLoc[c.loc] = byLoc[c.loc] || { loc: c.loc, cols: {}, replacesSmart: false });
      w.cols[c.col] = c.to; w.replacesSmart = true;
    }
  }
  return Object.values(byLoc);
}
