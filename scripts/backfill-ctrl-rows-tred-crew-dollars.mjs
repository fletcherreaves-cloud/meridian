#!/usr/bin/env node
// One-off backfill (2026-12-17): re-parse every Operations Report workbook stored in pending_reports (report_type='ops_report')
// and write ONLY the three columns parseCtrlData did not read before -- ctrl_rows.t_red_a_amt, t_red_b_amt, crew_labor_dollars
// -- onto ctrl_rows rows that already exist. No other column is touched, and no new (loc,date) row is created.
//
//   node scripts/backfill-ctrl-rows-tred-crew-dollars.mjs            # DRY RUN: reads + parses, writes nothing
//   node scripts/backfill-ctrl-rows-tred-crew-dollars.mjs --apply    # upserts the three columns
//
// Env (never printed): VITE_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY (service role required). Where two workbooks carry the
// same (loc,date) the one uploaded LAST wins, same rule as the live handler. Daily workbooks only (period-summary workbooks parse
// to a single summary date and are skipped via opsReportIsDaily). Idempotent. A sheet with no such column writes nothing.
import { readFileSync } from 'node:fs';
import { createClient } from '@supabase/supabase-js';
import * as XLSX from 'xlsx';
import { parseCtrlData, opsReportIsDaily, ensureParsersXLSXReady } from '../src/parsers/index.js';
import { mapCtrlRows } from './qsrsoft-email-parse.mjs';
import { dropStaleRows, groupByKeySet } from '../src/engine/report-asof.js';

const APPLY = process.argv.includes('--apply');
const URL_ = process.env.VITE_SUPABASE_URL, KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!URL_ || !KEY) { console.error('Missing VITE_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY (service role required)'); process.exit(1); }
const sb = createClient(URL_, KEY, { auth: { persistSession: false } });
const bucketFor = p => (p.source === 'manual' ? 'reports' : 'qsr-reports');
await ensureParsersXLSXReady();

const { data: pend, error } = await sb.from('pending_reports').select('filename,storage_path,source,uploaded_at').eq('report_type', 'ops_report').order('uploaded_at');
if (error) { console.error('pending_reports read failed:', error.message); process.exit(1); }
const byKey = new Map(); let files = 0, daily = 0, noCols = 0, missing = 0;
for (const p of pend || []) {
  const { data: blob, error: dl } = await sb.storage.from(bucketFor(p)).download(p.storage_path);
  if (dl || !blob) { missing++; console.log(`  - MISSING in storage: ${p.filename}`); continue; }
  files++;
  let wb; try { wb = XLSX.read(Buffer.from(await blob.arrayBuffer()), { type: 'buffer' }); } catch (e) { console.log(`  - UNREADABLE: ${p.filename}`); continue; }
  if (!opsReportIsDaily(wb)) { console.log(`  · ${p.filename}: period-summary -- skipped`); continue; }
  let rows = []; try { rows = parseCtrlData(wb, undefined, p.filename) || []; } catch (e) { console.log(`  - parse failed ${p.filename}: ${e.message}`); continue; }
  const withCols = rows.filter(r => r.tRedAAmt != null || r.tRedBAmt != null || r.crewLaborDollar != null);
  if (!withCols.length) { noCols++; console.log(`  · ${p.filename}: ${rows.length} rows, none carry the new columns -- skipped`); continue; }
  daily++;
  console.log(`  ✓ ${p.filename}: ${withCols.length} rows with the new columns`);
  for (const r of withCols) {
    const asof = String(p.uploaded_at).slice(0, 10);
    const m = mapCtrlRows(r, asof);
    // Only the columns this report actually has (a null must never blank a stored value), plus the report's own date.
    const row = { loc: m.loc, date: m.date, report_asof_date: asof };
    for (const k of ['t_red_a_amt', 't_red_b_amt', 'crew_labor_dollars']) if (m[k] != null) row[k] = m[k];
    byKey.set(m.loc + '|' + m.date, row);
  }
}
// Only rows that already exist in ctrl_rows: never create a partial row.
const existing = new Map();
for (let from = 0; ; from += 1000) {
  const { data, error: e } = await sb.from('ctrl_rows').select('loc,date,report_asof_date').order('date').order('loc').range(from, from + 999);
  if (e) { console.error('ctrl_rows read failed:', e.message); process.exit(1); }
  for (const r of data) existing.set(r.loc + '|' + r.date, r.report_asof_date);
  if (data.length < 1000) break;
}
// Newest report wins: skip a row whose stored report_asof_date is NEWER than this workbook's (src/engine/report-asof.js).
const present = [...byKey.values()].filter(r => existing.has(r.loc + '|' + r.date));
const out = present.filter(r => !dropStaleRows([r], existing, r.report_asof_date).skipped.length);
console.log(`skipped ${present.length - out.length} row(s): a newer report is already stored`);
const dates = out.map(r => r.date).sort();
console.log(`\n${APPLY ? 'APPLY' : 'DRY RUN'}: ${files} workbook(s) read (${daily} with new columns, ${noCols} without), ${missing} missing from storage`);
console.log(`store-days parsed ${byKey.size}; matching an existing ctrl_rows row ${out.length} (${new Set(out.map(r => r.loc)).size} stores, ${dates[0] || '-'} .. ${dates[dates.length - 1] || '-'})`);
if (!APPLY) { console.log('Dry run -- nothing written. Re-run with --apply.'); process.exit(0); }
let saved = 0;
for (const group of groupByKeySet(out)) for (let i = 0; i < group.length; i += 500) {
  const { error: e } = await sb.from('ctrl_rows').upsert(group.slice(i, i + 500), { onConflict: 'loc,date' });
  if (e) { console.error('upsert failed:', e.message); process.exit(1); }
  saved += Math.min(500, group.length - i);
}
console.log(`updated ${saved} ctrl_rows row(s) (t_red_a_amt, t_red_b_amt, crew_labor_dollars only)`);
