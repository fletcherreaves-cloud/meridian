#!/usr/bin/env node
// Backfill ops_sales_daily from every Operations Report workbook already stored in pending_reports
// (report_type='ops_report'), and optionally from a local folder of exports.
//
//   node scripts/backfill-ops-sales-daily.mjs                       # DRY RUN (default): reads + parses, writes NOTHING
//   node scripts/backfill-ops-sales-daily.mjs --apply               # upserts into ops_sales_daily
//   node scripts/backfill-ops-sales-daily.mjs --dir=/path/to/xlsx   # also replay local Operations Report .xlsx files
//   node scripts/backfill-ops-sales-daily.mjs --since=2026-11-01    # only workbooks uploaded on/after this date
//
// Env (never printed): VITE_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY. Unlike qsrsoft-email-parse.mjs this script
// REQUIRES the service-role key (no anon fallback) -- a silent anon write would just be RLS-filtered to nothing.
// Daily workbooks only: a period-summary export (no Date column on the Sales sheet) parses to zero rows and is
// reported as "period-summary", never stored. Where two workbooks carry the same (loc,date) the one uploaded LAST wins
// (local files rank as newest, in filename order). Upserts key on (tenant_id, loc, date), so re-running is idempotent.
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createClient } from '@supabase/supabase-js';
import * as XLSX from 'xlsx';
import { parseOpsSalesData, ensureParsersXLSXReady } from '../src/parsers/index.js';
import { opsSalesRowToDb } from '../src/lib/ops-sales-map.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
try {                                                   // optional .env.local for local runs, same as the other scripts
  for (const line of readFileSync(join(ROOT, '.env.local'), 'utf8').split('\n')) {
    const m = line.match(/^([A-Z_][A-Z0-9_]*)=(.*)$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
} catch {}
const args = process.argv.slice(2);
const flag = n => { const a = args.find(x => x.startsWith('--' + n + '=')); return a ? a.split('=').slice(1).join('=') : null; };
const APPLY = args.includes('--apply'), DIR = flag('dir'), SINCE = flag('since');
const URL_ = process.env.VITE_SUPABASE_URL, KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!URL_ || !KEY) { console.error('Missing VITE_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY (service role required)'); process.exit(1); }
const sb = createClient(URL_, KEY, { auth: { persistSession: false } });
const bucketFor = p => (p.source === 'manual' ? 'reports' : 'qsr-reports');

await ensureParsersXLSXReady();
const sources = [];   // { label, rank, wb }
let missing = 0, unreadable = 0;

let q = sb.from('pending_reports').select('filename,storage_path,source,uploaded_at').eq('report_type', 'ops_report').order('uploaded_at');
if (SINCE) q = q.gte('uploaded_at', SINCE);
const { data: pend, error } = await q;
if (error) { console.error('pending_reports read failed:', error.message); process.exit(1); }
for (const p of pend || []) {
  const { data: blob, error: dl } = await sb.storage.from(bucketFor(p)).download(p.storage_path);
  if (dl || !blob) { missing++; console.log(`  - MISSING in storage: ${p.filename} (uploaded ${p.uploaded_at.slice(0, 10)})`); continue; }
  try { sources.push({ label: p.filename, rank: p.uploaded_at, wb: XLSX.read(Buffer.from(await blob.arrayBuffer()), { type: 'buffer' }) }); }
  catch (e) { unreadable++; console.log(`  - UNREADABLE: ${p.filename}: ${e.message}`); }
}
if (DIR) {
  if (!existsSync(DIR)) { console.error('--dir not found'); process.exit(1); }
  for (const f of readdirSync(DIR).filter(f => /operations.?report.*\.xlsx$/i.test(f)).sort()) {
    try { sources.push({ label: 'local:' + f, rank: '9999-' + f, wb: XLSX.read(readFileSync(join(DIR, f)), { type: 'buffer' }) }); }
    catch (e) { unreadable++; console.log(`  - UNREADABLE local: ${f}: ${e.message}`); }
  }
}

sources.sort((a, b) => (a.rank < b.rank ? -1 : 1));      // oldest first -> later workbooks overwrite earlier ones
const byKey = new Map(); let summary = 0, parsedFiles = 0;
for (const s of sources) {
  const sheetOk = (s.wb.SheetNames || []).some(n => /^sales(\s|$)/i.test(n) && s.wb.Sheets[n]);
  const rows = sheetOk ? parseOpsSalesData(s.wb) : [];
  if (!rows.length) { summary++; console.log(`  · ${s.label}: 0 daily rows (${sheetOk ? 'period-summary' : 'no readable Sales sheet'}) -- skipped`); continue; }
  parsedFiles++;
  const dates = rows.map(r => r.date.toISOString().slice(0, 10)).sort();
  console.log(`  ✓ ${s.label}: ${rows.length} daily rows, ${new Set(rows.map(r => r.loc)).size} stores, ${dates[0]} .. ${dates[dates.length - 1]}`);
  for (const r of rows) byKey.set(r.loc + '|' + r.date.toISOString().slice(0, 10), opsSalesRowToDb(r, 'backfill'));
}
const out = [...byKey.values()];
const days = [...new Set(out.map(r => r.date))].sort(), stores = new Set(out.map(r => r.loc));
console.log(`\n${APPLY ? 'APPLY' : 'DRY RUN'}: ${sources.length} workbook(s) read (${parsedFiles} daily, ${summary} skipped), ${missing} missing from storage, ${unreadable} unreadable`);
console.log(`unique store-days: ${out.length} across ${stores.size} stores, ${days[0] || '-'} .. ${days[days.length - 1] || '-'} (${days.length} distinct days)`);
if (!APPLY) { console.log('Dry run -- nothing written. Re-run with --apply to upsert.'); process.exit(0); }
let saved = 0;
for (let i = 0; i < out.length; i += 500) {
  const { error: e } = await sb.from('ops_sales_daily').upsert(out.slice(i, i + 500), { onConflict: 'tenant_id,loc,date' });
  if (e) { console.error('upsert failed:', e.message); process.exit(1); }
  saved += Math.min(500, out.length - i);
}
console.log(`upserted ${saved} row(s) into ops_sales_daily`);
