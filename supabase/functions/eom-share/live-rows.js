// @ts-nocheck
// Pure half of the eom-share `refresh` action, kept out of index.ts so vitest can import it.
// Shapes the month-end files the owner uploads (Waste, Transfers, Raw Item, Operations Report) for ONE store into what the
// share page's builder (src/engine/eom-share-live.js) reads. The retired pulls froze qsr_waste / qsr_transfers /
// qsr_raw_item_detail in November 2026, so without these a December link shows no waste and no transfers.
import { manualTransfersToLines, dropEmployeeIds } from '../../../src/engine/manual-inventory-detail.js';
import { flagUnmatchedTransfers } from '../../../src/engine/eom-parsers.js';

const unpad = (l) => String(parseInt(l, 10));

// Last calendar day of 'YYYY-MM'. A fixed '-31' is an invalid date in a shorter month, and Postgres refuses the whole query.
export function periodRange(period) {
  const [y, m] = String(period).split('-').map(Number);
  return { start: `${period}-01`, end: `${period}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, '0')}` };
}

export const wasteEntryRows = (rows) => (rows || []).map((r) => ({
  loc: unpad(r.loc), enteredAt: r.entered_at, dt: r.busn_dt, type: r.wtype, submittedBy: dropEmployeeIds(r.submitted_by) || null,
  source: r.source || null, amount: Number(r.amount) || 0, periodStart: r.period_start || null, periodEnd: r.period_end || null,
}));

// `rows` = every uploaded transfer line for this store and the stores it traded with. Only this store's lines are returned; the
// others are read solely to tell whether the sister store logged the matching side.
export function transferRows(loc, rows) {
  const all = manualTransfersToLines(rows);
  const me = unpad(loc);
  const unmatched = flagUnmatchedTransfers(all, [...new Set(all.map((l) => l.loc))]);
  return {
    lines: all.filter((l) => l.loc === me).map((l) => ({ ...l, manager: dropEmployeeIds(l.manager) })),
    unmatched: [...unmatched].filter((k) => k.startsWith(`${me}|`)),
  };
}

export const rawItemRows = (rows) => (rows || []).map((r) => ({
  loc: unpad(r.loc), period: r.period, wrin: r.wrin, descr: r.descr, itemClass: r.item_class, history: Array.isArray(r.history) ? r.history : [], updatedAt: r.updated_at,
}));

// Operations Report FOB sheet (fob_rows), the fields fob-current.js reads. `date` stays an ISO day; the page turns it into a Date.
export const reportFobRows = (rows) => (rows || []).map((r) => ({
  loc: unpad(r.loc), date: r.date, sales: r.sales, baseFoodPct: r.base_food_pct, fobPct: r.fob_pct, compWaste: r.comp_waste, rawWaste: r.raw_waste,
  condiment: r.condiment, empMeal: r.emp_meal, statVar: r.stat_var, unexplained: r.unexplained, discCoupon: r.disc_coupon, fobDollar: r.fob_dollar,
  asOfDate: r.as_of_date || null, reportFrom: r.report_from || null, reportTo: r.report_to || null, source: r.source || null,
  uploadedAt: r.uploaded_at || null, updatedAt: r.updated_at || null,
}));

export const reportSalesRows = (rows) => (rows || []).map((r) => ({ loc: unpad(r.loc), date: r.date, productSales: r.product_sales }));
