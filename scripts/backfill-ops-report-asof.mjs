#!/usr/bin/env node
// One-off (2026-12-17): stamp report_asof_date on EXISTING ops_rows / ops_sales_daily / ctrl_rows rows from the stored Operations
// Report workbooks, so the newest-report-wins guard (src/engine/report-asof.js) protects rows written before the column existed.
// Values are NOT touched: only report_asof_date, only where it is currently NULL, only on rows that already exist. A row no stored
// workbook covers stays NULL (a NULL never blocks a later write).
//   node scripts/backfill-ops-report-asof.mjs            # DRY RUN
//   node scripts/backfill-ops-report-asof.mjs --apply
// Env (never printed): VITE_SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY (service role required).
import { createClient } from '@supabase/supabase-js';
import * as XLSX from 'xlsx';
import { parseOpsData, parseCtrlData, parseOpsSalesData, opsReportIsDaily, ensureParsersXLSXReady } from '../src/parsers/index.js';
import { mapOpsRows, mapCtrlRows, mapOpsSalesRows } from './qsrsoft-email-parse.mjs';
import { rowKey, groupByKeySet } from '../src/engine/report-asof.js';

const APPLY = process.argv.includes('--apply');
const URL_ = process.env.VITE_SUPABASE_URL, KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!URL_ || !KEY) { console.error('Missing VITE_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY (service role required)'); process.exit(1); }
const sb = createClient(URL_, KEY, { auth: { persistSession: false } });
const bucketFor = p => (p.source === 'manual' ? 'reports' : 'qsr-reports');
await ensureParsersXLSXReady();

const TABLES = {
  ops_rows:        { parse: (wb, fn) => parseOpsData(wb),               map: mapOpsRows,       onConflict: 'loc,date' },
  ctrl_rows:       { parse: (wb, fn) => parseCtrlData(wb, undefined, fn), map: mapCtrlRows,    onConflict: 'loc,date' },
  ops_sales_daily: { parse: (wb, fn) => parseOpsSalesData(wb),          map: mapOpsSalesRows,  onConflict: 'tenant_id,loc,date' },
};
const latest = { ops_rows: new Map(), ctrl_rows: new Map(), ops_sales_daily: new Map() };   // rowKey -> { asof, row identity }
const { data: pend, error } = await sb.from('pending_reports').select('filename,storage_path,source,uploaded_at').eq('report_type', 'ops_report').order('uploaded_at');
if (error) { console.error('pending_reports read failed:', error.message); process.exit(1); }
for (const p of pend || []) {
  const { data: blob, error: dl } = await sb.storage.from(bucketFor(p)).download(p.storage_path);
  if (dl || !blob) continue;
  let wb; try { wb = XLSX.read(Buffer.from(await blob.arrayBuffer()), { type: 'buffer' }); } catch { continue; }
  if (!opsReportIsDaily(wb)) continue;
  const asof = String(p.uploaded_at).slice(0, 10);
  for (const [t, def] of Object.entries(TABLES)) {
    let rows = []; try { rows = def.parse(wb, p.filename) || []; } catch { continue; }
    for (const r of rows) { const m = def.map(r); if (m.loc && m.date) latest[t].set(rowKey(m.loc, m.date), { loc: m.loc, date: m.date, asof }); }   // ascending upload order: later overwrites
  }
}
for (const [t, def] of Object.entries(TABLES)) {
  const stored = new Map();
  for (let from = 0; ; from += 1000) {
    const { data, error: e } = await sb.from(t).select('loc,date,report_asof_date').order('date').order('loc').range(from, from + 999);
    if (e) { console.error(t, 'read failed:', e.message); process.exit(1); }
    for (const r of data) stored.set(rowKey(r.loc, r.date), r);
    if (data.length < 1000) break;
  }
  const out = [];
  for (const [k, v] of latest[t]) {
    const s = stored.get(k);
    if (!s || s.report_asof_date) continue;                         // no such row, or already stamped
    const row = { loc: s.loc, date: String(s.date).slice(0, 10), report_asof_date: v.asof };
    if (t === 'ops_sales_daily') row.tenant_id = '00000000-0000-0000-0000-000000000001';
    out.push(row);
  }
  console.log(`${APPLY ? 'APPLY' : 'DRY'} ${t}: ${stored.size} stored rows, ${[...stored.values()].filter(r => r.report_asof_date).length} already stamped, ${out.length} to stamp`);
  if (!APPLY) continue;
  let n = 0;
  for (const g of groupByKeySet(out)) for (let i = 0; i < g.length; i += 500) {
    const { error: e } = await sb.from(t).upsert(g.slice(i, i + 500), { onConflict: def.onConflict });
    if (e) { console.error(t, 'upsert failed:', e.message); process.exit(1); }
    n += Math.min(500, g.length - i);
  }
  console.log(`  stamped ${n} row(s) in ${t}`);
}
