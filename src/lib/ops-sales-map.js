// @ts-nocheck
// ops_sales_daily row mapping -- ONE definition shared by the email-parse handler
// (scripts/qsrsoft-email-parse.mjs), the backfill script, and the client manual-upload save
// (supabase.js saveOpsSalesRows), so the three writers can never drift. Pure; its one import (constants.js's
// unpadLoc) is already loaded by every node consumer, since src/parsers/index.js imports constants.js too.
// See supabase/schema-ops-sales-daily.sql for the table and parseOpsSalesData (parsers/index.js) for the source fields.
import { unpadLoc } from '../constants.js';

export const OPS_SALES_TENANT = '00000000-0000-0000-0000-000000000001';
export const OPS_SALES_CHANNEL_KEYS = [['bf', 'bf'], ['dt', 'dt'], ['deliv', 'deliv'], ['eatIn', 'eat_in'], ['kiosk', 'kiosk'], ['inStore', 'in_store'], ['fc', 'fc'], ['mop', 'mop'], ['takeout', 'takeout']];

const _num = v => (v == null || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
const _ymd = d => { const x = d instanceof Date ? d : new Date(d); return isNaN(x) ? null : x.toISOString().slice(0, 10); };
const _loc = l => { const n = unpadLoc(l); return n === 'NaN' ? String(l || '').trim() : n; };

export function opsSalesRowToDb(r, source) {
  const out = {
    tenant_id: OPS_SALES_TENANT, loc: _loc(r.loc), date: _ymd(r.date),
    product_sales: _num(r.productSales), product_sales_ly: _num(r.productSalesLY),
    all_net_sales: _num(r.allNetSales), all_net_sales_ly: _num(r.allNetSalesLY),
    stw_gc: _num(r.stwGc), stw_gc_ly: _num(r.stwGcLY),
    avg_check: _num(r.avgCheck), avg_check_ly: _num(r.avgCheckLY),
  };
  for (const [k, c] of OPS_SALES_CHANNEL_KEYS) {
    out[c + '_sales'] = _num(r[k + 'Sales']); out[c + '_sales_ly'] = _num(r[k + 'SalesLY']);
    out[c + '_gc'] = _num(r[k + 'Gc']); out[c + '_gc_ly'] = _num(r[k + 'GcLY']);
  }
  out.source = source || null;
  out.updated_at = new Date().toISOString();
  return out;
}

// Inverse for the loader: DB row -> the camel shape the app reads (date as a local-midnight Date, loc unpadded).
export function opsSalesRowFromDb(r) {
  const o = {
    loc: _loc(r.loc), date: new Date(String(r.date).slice(0, 10) + 'T00:00:00'),
    productSales: r.product_sales, productSalesLY: r.product_sales_ly,
    allNetSales: r.all_net_sales, allNetSalesLY: r.all_net_sales_ly,
    stwGc: r.stw_gc, stwGcLY: r.stw_gc_ly, avgCheck: r.avg_check, avgCheckLY: r.avg_check_ly,
    // metric-source aliases: the shapes the sales/gc chains already read off other streams
    sales: r.product_sales, gc: r.stw_gc,
  };
  for (const [k, c] of OPS_SALES_CHANNEL_KEYS) {
    o[k + 'Sales'] = r[c + '_sales']; o[k + 'SalesLY'] = r[c + '_sales_ly'];
    o[k + 'Gc'] = r[c + '_gc']; o[k + 'GcLY'] = r[c + '_gc_ly'];
  }
  return o;
}
