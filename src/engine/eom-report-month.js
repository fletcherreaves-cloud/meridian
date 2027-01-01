// @ts-nocheck
// One store's month from the Operations Report's own daily rows, for the EOM Supervisor Summary: overtime, punched labor %, product sales
// and the days with no bank deposit entered. Controls sheet = ds.ctrlRows, Sales sheet = ds.opsSalesRows.
import { metricSeries } from './metric-source.js';
import { unpadLoc } from '../constants.js';

const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

export function reportMonth(ds, loc, ym, range) {
  const mine = (r) => unpadLoc(r.loc) === loc && r.date instanceof Date && iso(r.date).startsWith(ym);
  const ctrl = (ds.ctrlRows || []).filter(mine);

  // Overtime: the report first, day by day; a day it does not cover comes from the shared chain. The retired pull's last day (Nov 17 2026)
  // holds 0.75 overtime hours for all stores against the report's 201.70. null = no source at all; 0 = a real zero.
  const total = (key) => {
    const days = { ...metricSeries(ds, loc, range, key) };
    for (const r of ctrl) if (r[key] != null) days[iso(r.date)] = r[key];
    const vals = Object.values(days);
    return vals.length ? vals.reduce((a, v) => a + (Number(v) || 0), 0) : null;
  };

  // Punched Labor $ over Product Sales, every day the report has both rows for, zeros included: a closing store has labor with no sales, and
  // on 44689's first two days the crew still clocked in under 18213. null unless it covers the days labor is known for, so the caller falls back.
  const labor = new Map(ctrl.filter(r => r.crewLaborDollar != null).map(r => [iso(r.date), r.crewLaborDollar]));
  let num = 0, den = 0, n = 0, sales = 0;
  for (const r of ds.opsSalesRows || []) {
    if (!mine(r) || r.productSales == null) continue;
    sales += r.productSales;
    const d = labor.get(iso(r.date));
    if (d != null) { num += d; den += r.productSales; if (d > 0 || r.productSales > 0) n++; }
  }
  const known = Object.keys(metricSeries(ds, loc, range, 'laborPct')).length;

  // Days that read short only because no bank deposit is entered yet. They stay in the total, which has to match the Operations Report and
  // must never hide a missing deposit; the screen names the days. A store whose report carries no deposits at all is never flagged.
  const noDeposit = ctrl.some(r => r.depositAmt > 0)
    ? ctrl.filter(r => r.depositAmt === 0 && r.cashOSAmt < -5).map(r => ({ day: iso(r.date), amt: r.cashOSAmt })).sort((a, b) => (a.day < b.day ? -1 : 1))
    : [];

  return { otHrs: total('otHrs'), otDollar: total('otDollar'), laborPct: den > 0 && n >= known * 0.95 ? num / den : null, sales: sales > 0 ? sales : null, noDeposit };
}
