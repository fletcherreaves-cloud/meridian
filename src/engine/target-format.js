// @ts-nocheck
// Display formatting for target values, shared by the Yearly Targets grid and the targets upload
// preview (card req-1797483600001). secFmt / pct2Fmt / numFmt moved here unchanged from
// yearly-projections.js so both screens round the same way. DISPLAY ONLY: stored values are never touched.
import { PCT_FIELDS } from '../parsers/yearly-targets-2027.js';

export const secFmt = v => v == null ? '—' : Math.round(v) + 's';
export const pct2Fmt = v => v == null ? '—' : (v * 100).toFixed(2) + '%';
export const numFmt = (d) => v => v == null ? '—' : v.toFixed(d);

// Preview rule: the grid's percent rule (fraction x 100, 2 decimals) with trailing zeros dropped (0.16 -> 16%, 0.2175 -> 21.75%).
const pctTrim = v => pct2Fmt(v).replace(/\.?0+%$/, '%');
// Seconds: the grid's rule (Math.round), without the "s" suffix because column headers carry the unit.
const secRound = v => String(Math.round(v));
const money0 = v => Math.round(v).toLocaleString('en-US');

const SEC_FIELDS = new Set(['tOepe', 'tOepePk1', 'tOepePk2', 'tOepePk3', 'tOepeDay', 'tBonusOepe', 'tKvst', 'tKvstDay', 'tKvstPk1', 'tKvstPk2', 'tKvstPk3',
  'tR2p', 'tR2pDay', 'tR2pPk1', 'tR2pPk2', 'tR2pPk3', 'tMcdWait']);
const DEC2_FIELDS = new Set(['tTpph', 'tDigAppGCRD', 'tMcdGCRD', 'tMcdStars']);
const MONEY_FIELDS = new Set(['tYearSales', 'tYearGuests']);

// 'pct' | 'sec' | 'dec2' | 'money' | 'count' for a yearly field key.
export function yearlyFieldKind(field) {
  if (PCT_FIELDS.has(field)) return 'pct';
  if (SEC_FIELDS.has(field)) return 'sec';
  if (DEC2_FIELDS.has(field)) return 'dec2';
  if (MONEY_FIELDS.has(field)) return 'money';
  return 'count';
}
const MONTHLY_MONEY = new Set(['sales_proj', 'op_supply_target']);
// monthly_targets column -> kind. Every *_pct column and fob_target_pct is stored as a fraction.
export function monthlyColKind(col) {
  if (MONTHLY_MONEY.has(col)) return 'money';
  if (col === 'tpph_target') return 'dec2';
  return /_pct$/.test(col) ? 'pct' : 'dec2';
}
export function fmtByKind(kind, v) {
  if (v == null || !isFinite(v)) return '';
  switch (kind) {
    case 'pct': return pctTrim(v);
    case 'sec': return secRound(v);
    case 'money': return money0(v);
    case 'dec2': return String(+Number(v).toFixed(2));
    default: return String(+Number(v).toFixed(1));
  }
}
export const fmtYearlyValue = (field, v) => fmtByKind(yearlyFieldKind(field), v);
export const fmtMonthlyValue = (col, v) => fmtByKind(monthlyColKind(col), v);
