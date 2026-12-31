#!/usr/bin/env node
// scripts/qsrsoft-email-parse.mjs
// Server-side parse of the emailed QSRSoft CSV reports (Sales Ledger / Daily
// Glimpse / Cash Sheet) that are already ingested to the `qsr-reports` Supabase
// storage bucket by the Gmail poller + ingest-report Edge Function.
//
// WHY: these reports were previously parsed ONLY client-side on login, into
// device-local IndexedDB — so channel mix / 3PO / controls / OEPE / KVS were
// stale after time away and absent on other devices. This job parses them with
// the SAME src/parsers functions the client uses (zero drift) and upserts to
// sales_ledger_daily / daily_glimpse_daily / cash_sheet_daily so they are
// cloud-fresh on every device.
//
// Run:   node scripts/qsrsoft-email-parse.mjs [--days=4] [--debug]
// Env:   VITE_SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY (reads .env.local too)

import { createClient } from '@supabase/supabase-js';
import * as XLSX from 'xlsx';
import { readFileSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import { dropStaleRows, loadStoredAsof, groupByKeySet, newestReportRows, newestOnHandRows } from '../src/engine/report-asof.js';
import { opsSalesRowToDb } from '../src/lib/ops-sales-map.js';
import { replaceDarStoreDays } from '../src/lib/dar-replace.js';
import { parseSalesLedger, parseDailyGlimpse, parseCashSheet, parseLaborData, parseLaborExceptions, parseLaborExceptionsDetail, parseOpsData, parseOpsSalesData, parseCtrlData, opsReportIsDaily, parseRegisterAudit, parseDARData, parsePMixData, locFromFilename, lastDateFromFilename, ensureParsersXLSXReady } from '../src/parsers/index.js';
import { parseOnHandData, parseVarianceData, parseFobContributors, parsePurchaseLedger, parseInventoryData, ensureInventoryXLSXReady } from '../src/parsers/inventory-parse.js';
import { inventorySummaryDbRow, filterNotNewerWindow } from '../src/lib/inventory-summary-map.js';
import { parseTransfers, parseWasteDetail, parseWasteEntries, parseRawItemDetail, ensureManualInventoryXLSXReady } from '../src/parsers/manual-inventory-detail-parse.js';
import { mapTransfersManual, mapWastePeriodManual, mapWasteEntriesManual, writeTransfersManual, writeWastePeriodManual, writeWasteEntriesManual, writeRawItemManual } from '../src/lib/manual-inventory-write.js';
import { inCountWindow, inCtBusinessHours } from './lib/count-window.mjs';
// 2026-12-15 (dispatch, production data check): reused, not reimplemented — same precedent as
// weekly-cycle-digest-send.mjs/eom-notification-resend.mjs/spot-check-ruler-digest.mjs/
// eom-digest-send.mjs, which already cross-import from this module. See the 'onhand' handler's
// post-upsert block below for why.
import { deriveSessionRows, deriveItemHistoryRows } from './lib/eom-count-shared.mjs';
import { parseProductOutage, parseRfmPriceComparison } from '../src/parsers/outage-price-export-parse.js';
import { mapProductOutage, mapRfmPrice, writeProductOutage, writeRfmPrice } from '../src/lib/outage-price-write.js';

const __dir = dirname(fileURLToPath(import.meta.url));
const ROOT  = join(__dir, '..');

// Load .env.local (for local runs; GitHub Actions injects real env vars)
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

const args  = process.argv.slice(2);
const DEBUG = args.includes('--debug');
const DAYS  = (() => { const a = args.find(x => x.startsWith('--days=')); return a ? parseInt(a.split('=')[1], 10) : 4; })();

// --types=a,b limits a run to those report types (a targeted backfill / verification run; default = every handler).
// --only=a,b is the same flag under the name the workflow's `only` input passes (kept as an alias, not a second filter).
const ONLY_TYPES = (() => { const a = args.find(x => x.startsWith('--types=') || x.startsWith('--only=')); return a ? a.split('=')[1].split(',').filter(Boolean) : null; })();

const sb = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false } });
const BUCKET = 'qsr-reports';
// pending_reports.source === 'manual' (the in-app Data Manager drag-drop, uploadReportFile() in
// src/lib/supabase.js) uploads to a DIFFERENT bucket than the Gmail poller / local-watcher's
// ingest-report Edge Function. Found 2026-11-30 trying to parse the real Operations Report
// backlog: this script had always downloaded from BUCKET regardless of source, so every
// source:'manual' row -- not just ops_report; measured live across cash-sheet/daily-glimpse/
// labor/sales-ledger/ops_report, 10+ files back to 2026-07-03 -- 404'd silently (caught by the
// try/catch below, logged as a download error, never retried). See
// memory/finding-ops-report-two-row-header-and-manual-bucket-2026-11-30.md.
const MANUAL_BUCKET = 'reports';
export const bucketFor = (p) => (p.source === 'manual' ? MANUAL_BUCKET : BUCKET);

// Normalize loc to short numeric form (strip zero-padding) to match STORE_NAMES
// and qsr_daily_activity summary rows. e.g. '0003708' -> '3708'.
const normLoc = (loc) => { const n = parseInt(String(loc), 10); return Number.isFinite(n) ? String(n) : String(loc || '').trim(); };
// JS Date -> 'YYYY-MM-DD' (runner is UTC; parser builds dates at noon so no drift)
const ymd = (d) => { const dt = d instanceof Date ? d : new Date(d); return isNaN(dt) ? null : dt.toISOString().slice(0, 10); };
// Extract a YYYY-MM-DD hint from a filename/path (QSRSoft names embed the date)
const dateHintFrom = (s) => { const m = String(s || '').match(/(\d{4}-\d{2}-\d{2})/); return m ? new Date(m[1] + 'T12:00:00Z') : new Date(); };
// Product Mix's manual export (parsePMixData) carries no loc/date on its own rows at all (built
// for the client-side upload UI, which gets both from the upload context, not the file) -- these
// two pull them straight from the filename ("<loc>_Product Mix_<start>_to_<end>.xlsx"), same
// numeric-prefix convention _parseLocAndPeriod (inventory-parse.js) already uses for on-hand/
// variance. lastDateFrom takes the LAST date in the name, not the first -- same "as-of = the
// range's END date, not its start" rule parseFobContributors already established for a
// cumulative-range manual export; if start===end (a single-day export) it's a no-op either way.
// Moved into src/parsers/index.js (2026-12-03, locFromFilename/lastDateFromFilename) so the
// client-side Product Mix save-on-upload path can reuse the exact same convention instead of a
// second hand-copied regex that could silently drift from this one.
const locFrom = locFromFilename;
const lastDateFrom = lastDateFromFilename;
const num = (v) => (v === null || v === undefined || v === '' || Number.isNaN(v)) ? null : v;
// camelCase -> snake_case (ageOfReport -> age_of_report). Matches on a lowercase/digit followed
// by an uppercase letter, NOT on every uppercase letter — the latter (an earlier version of this
// function) split consecutive capitals apart (mopGC -> mop_g_c, actualGC -> actual_g_c), which
// don't match this table's real columns (mop_gc, actual_gc — see schema-labor-analysis-exceptions-
// email.sql) and made every upsert carrying one of those 9 "...GC" fields fail outright with a
// 42703 unknown-column error (caught by src/__tests__/labor-analysis-exceptions-ds-merge.test.js,
// which maps real schema column names back and checks the round trip — not caught by any earlier
// test because nothing had yet exercised this against the real column list). One field,
// salesVsLYPct, still can't resolve generically ("LY" is an acronym immediately followed by
// another capitalized word, "Pct") — handled with an explicit override below.
const _SNAKE_OVERRIDES = { salesVsLYPct: 'sales_vs_ly_pct' };
export const toSnake = (k) => _SNAKE_OVERRIDES[k] || k.replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase();
// Builds a DB row by snake-casing exactly `keys` from the parser's camelCase output — an
// explicit allow-list (not a blind spread) so an unexpected/renamed parser field is silently
// dropped rather than silently reaching a column that doesn't exist, while still avoiding the
// hand-transcription risk mapGlimpse's own comment warns about (a field present in the parser
// output but forgotten from a hand-written map silently never reaches Supabase).
function pickSnake(r, keys) {
  const out = {};
  for (const k of keys) out[toSnake(k)] = num(r[k] ?? null);
  return out;
}
export const LABOR_ANALYSIS_FIELDS = [
  'sales','allNetSales','projSales','gc','actualGC','oppCostPct','oppCostDollar','avgCheck',
  'tpph','spph','actVsNeed','punchLaborPct','crewLaborPct','totalLaborPct','otHrs','otDollar',
  'actHrs','avgRate','salaryMgrHrs','fixedContractHrs','fixedSchedHrs','variableNeeded',
  'floorMgmtNeeded','floorHrsSched','salesVsLYPct',
  'dtSales','dtGC','dtAvgChk','dtPctTotal','bfSales','bfGC','bfAvgChk','bfPctTotal',
  'delivSales','delivGC','delivAvgChk','delivPctTotal','mopSales','mopGC','mopAvgChk','mopPctTotal',
  'kioskSales','kioskGC','kioskAvgChk','kioskPctTotal','eatInSales','eatInGC',
  'inStoreSales','inStoreGC','inStorePctTotal','fcSales','fcGC','fcPctTotal',
];
export function mapLaborAnalysis(r) {
  return { loc: normLoc(r.loc), date: ymd(r.date), ...pickSnake(r, LABOR_ANALYSIS_FIELDS), updated_at: new Date().toISOString() };
}
export function mapLaborExceptions(r) {
  return {
    loc: normLoc(r.loc), date: ymd(r.date),
    total_exceptions: r.totalExceptions ?? 0, missed_breaks: r.missedBreaks ?? 0,
    early_out: r.earlyOut ?? 0, late_in: r.lateIn ?? 0,
    ot_exceptions: r.otExceptions ?? 0, minor_exceptions: r.minorExceptions ?? 0,
    updated_at: new Date().toISOString(),
  };
}
// act_start/act_end/sch_start/sch_end/shift_length are `numeric` columns on
// labor_exceptions_detail_daily, holding the RAW Excel time-of-day fraction (0-1, ×24 for hours)
// -- intentionally unformatted, per that table's own schema comment ("format at the display
// layer, same raw-passthrough convention parseRaw-based parsers use elsewhere"). Formatting to
// an "HH:MM" string here (an earlier version of this function did, via a now-removed
// xlTimeToHHMM helper) sent that string into a numeric column, which Postgres rejects outright
// (42... invalid input syntax for type numeric) -- upsertRows() logs and continues past a failed
// batch, so this silently dropped every detail row since the table shipped (v5.804, 2026-11-16)
// until caught live against production during unrelated testing (2026-11-28).
export function mapLaborExceptionsDetail(r) {
  return {
    loc: normLoc(r.loc), date: ymd(r.date), geid: r.geid, employee: r.employee || null,
    exception: r.exception, exception_time: r.exceptionTime ? new Date(r.exceptionTime).toISOString() : null,
    is_manager_authorized: r.isManagerAuthorized,
    act_start: num(r.actStart), act_end: num(r.actEnd),
    sch_start: num(r.schStart), sch_end: num(r.schEnd),
    shift_length: num(r.shiftLength),
    updated_at: new Date().toISOString(),
  };
}
// ops_rows / ctrl_rows -- mirrors saveOpsRows/saveCtrlRows in src/lib/supabase.js field-for-field
// (same mapping, reused verbatim rather than re-derived) so a manually-uploaded Operations
// Report lands in the SAME tables the (currently unused, since loc/date are the client's own
// upload path) client-side save would write to.
export function mapOpsRows(r) {
  return {
    loc: normLoc(r.loc), date: ymd(r.date),
    oepe: num(r.oepe), park: num(r.park), kvst: num(r.kvst), kvsu: num(r.kvsu), r2p: num(r.r2p),
    updated_at: new Date().toISOString(),
  };
}
// ops_sales_daily (the Operations Report SALES sheet) -- one shared mapping (src/lib/ops-sales-map.js).
export function mapOpsSalesRows(r, asof) { return { ...opsSalesRowToDb(r, 'ops_report_email'), ...(asof ? { report_asof_date: String(asof).slice(0, 10) } : {}) }; }
export function mapCtrlRows(r, asof) {
  return {
    loc: normLoc(r.loc), date: ymd(r.date),
    cash_os_pct: num(r.cashOSPct), cash_os_amt: num(r.cashOSAmt),
    t_red_a_pct: num(r.tRedAPct), t_red_a_cnt: num(r.tRedACnt),
    t_red_b_pct: num(r.tRedBPct), t_red_b_cnt: num(r.tRedBCnt),
    pos_over_cnt: num(r.posOverCnt), pos_over_amt: num(r.posOverAmt),
    ot_hrs: num(r.otHrs), ot_dollar: num(r.otDollar),
    labor_pct: num(r.laborPct), act_vs_need: num(r.actVsNeed),
    disc_pct: num(r.discPct), disc_amt: num(r.discAmt), disc_cnt: num(r.discCnt),
    promo_pct: num(r.promoPct), promo_amt: num(r.promoAmt), promo_cnt: num(r.promoCnt),
    cash_ref_cnt: num(r.cashRefCnt), cash_ref_amt: num(r.cashRefAmt),
    cashless_ref_cnt: num(r.cashlessRefCnt), cashless_ref_amt: num(r.cashlessRefAmt),
    manual_ref_amt: num(r.manualRefAmt), drawer_opens: num(r.drawerOpens),
    tpph: num(r.tpph), spph: num(r.spph), avg_rate: num(r.avgRate),
    emp_meal_amt: num(r.empMealAmt), mgr_meal_amt: num(r.mgrMealAmt),
    act_hrs: num(r.actHrs), crew_hrs: num(r.crewHrs), salary_mgr_hrs: num(r.salaryMgrHrs),
    petty_amt: num(r.pettyAmt), deposit_amt: num(r.depositAmt),
    // Added 2026-12-17: only when the sheet carried the column (num() of a missing value is null, and a null here would blank
    // a stored value on re-parse of an older-format file).
    ...(r.tRedAAmt != null ? { t_red_a_amt: num(r.tRedAAmt) } : {}),
    ...(r.tRedBAmt != null ? { t_red_b_amt: num(r.tRedBAmt) } : {}),
    ...(r.crewLaborDollar != null ? { crew_labor_dollars: num(r.crewLaborDollar) } : {}),
    ...(asof ? { report_asof_date: String(asof).slice(0, 10) } : {}),
    updated_at: new Date().toISOString(),
  };
}

// report_type (from pending_reports / ingest-report detectReportType) → handler
export const HANDLERS = {
  'sales-ledger':  { table: 'sales_ledger_daily',  parse: (wb, fn) => parseSalesLedger(wb, fn),              map: mapSalesLedger },
  'daily-glimpse': { table: 'daily_glimpse_daily',  parse: (wb, fn) => parseDailyGlimpse(wb, dateHintFrom(fn)), map: mapGlimpse },
  'cash-sheet':    { table: 'cash_sheet_daily',      parse: (wb, fn) => parseCashSheet(wb, fn),                 map: mapCashSheet },
  // Added 2026-11-16 (QSRSoft Operator Security Notice compliance triage) — these 2 report
  // types were already arriving (ingest-report's detectReportType already classified them) but
  // never parsed. See memory/finding-qsrsoft-security-notice-2026-11-16.md.
  'labor':            { table: 'labor_analysis_daily', parse: (wb, fn) => parseLaborData(wb, undefined, dateHintFrom(fn)), map: mapLaborAnalysis },
  'labor-exceptions': { table: 'labor_exceptions_daily', parse: (wb, fn) => parseLaborExceptions(wb, fn),     map: mapLaborExceptions },
  // Added 2026-11-28 (local-watcher monitored-folder automation, see memory/finding-onhand-
  // variance-manual-upload-2026-11-28.md "Open items" #1/#3) — the SAME parsers already built
  // and tested for the client-side manual-upload fallback (src/parsers/inventory-parse.js),
  // reused verbatim here so a file dropped in the watched folder becomes real Supabase rows
  // in qsr_onhand/qsr_variance_stat (cross-device, same table the automated pull writes),
  // instead of staying session-only on whichever device drag-dropped it.
  'onhand':   { table: 'qsr_onhand',        parse: (wb, fn) => parseOnHandData(wb, fn),   map: mapOnHandManual,   onConflict: 'loc,period,wrin', requireKeys: ['period', 'wrin'] },
  // Added 2026-12-17: the manual "Inventory Summary and Usage.xlsx" export had NO writer at all once
  // the QSRSoft login pull was retired (src/lib/supabase.js's saver had zero callers), so
  // qsr_inventory_summary froze at 2026-11-16. Same mapper as the in-app upload
  // (src/lib/inventory-summary-map.js): cases scaled to the table's natural unit, loc padded to 7,
  // blanks NULL, period/rng from the workbook's own title window, else this report's upload date
  // (pending_reports.uploaded_at, passed as parse()'s 3rd arg). enrich never lets an older window
  // overwrite a newer one already stored.
  'inventory': { table: 'qsr_inventory_summary',
    parse: (wb, fn, p) => parseInventoryData(wb, fn).map(r => ({ ...r, _fallbackDate: p && p.uploaded_at })),
    map: (r) => inventorySummaryDbRow(r, { fallbackDate: r._fallbackDate, source: 'manual' }),
    enrich: (rows) => filterNotNewerWindow(sb, rows.filter(r => r.loc).map(({ _periodSource, ...x }) => x)),
    onConflict: 'loc,period,wrin', requireKeys: ['period', 'wrin'] },
  'variance': { table: 'qsr_variance_stat', parse: (wb, fn) => parseVarianceData(wb, fn), map: mapVarianceManual, onConflict: 'loc,period,wrin', requireKeys: ['period', 'wrin'] },
  // Added 2026-11-30 (owner supplied a real "Contributors Current Month" sample, asking how to
  // feed the EOM Dashboard Diagnose report's FOB dollar layer during the same compliance pause
  // -- see memory/finding-fob-contributors-manual-upload-2026-11-30.md). qsr_fob has no
  // `prod_sales_amt` column in this report at all -- parseFobContributors deliberately leaves
  // it out of its own output rather than back-calculate it from the report's ROUNDED
  // percentages.
  //
  // ⚠️ 2026-12-01 CORRECTED: this handler previously had an `enrich` hook
  // (enrichFobContributorsWithSales, now REMOVED) that filled `prod_sales_amt` with
  // sales_ledger_daily's `all_net_sales` summed over the month -- a deliberate proxy, chosen
  // because the Contributors report has no sales column of its own. Measured wrong against
  // the owner's real November Operations Report (dispatch 2026-12-01): store 3708's true
  // "Prod Net Sales" was $335,882.86 (the Operations Report's own FOB sheet), but "All Net
  // Sales" was $340,599.34 -- a real, ~1.4% systematic overstatement, not rounding noise. A
  // column literally named `prod_sales_amt` silently holding "All Net Sales" corrupted every
  // downstream $/% that divides by it (eom-inventory.js's fobSnapshotByStore). There is no
  // currently-unpaused source for TRUE Product Sales (the real eBOS pull that has it is one
  // of the paused QSRSoft credential-login streams), so this handler now leaves
  // `prod_sales_amt` untouched (never writes a wrong proxy, per this repo's own "honest gap,
  // never fabricated" standing rule) -- computeStoreEOM's existing auto-first fallback chain
  // (src/views/eom-supervisor.js) already falls through to the manual Food-Over-Base/
  // Operations-Report upload's own correct Prod Net Sales when qsr_fob's isn't usable, so
  // removing the wrong proxy here just lets that already-correct fallback do its job.
  'fob-contributors': { table: 'qsr_fob', parse: (wb, fn) => parseFobContributors(wb, fn), map: mapFobContributorsManual },
  // Added 2026-11-30 -- real backlog of 11 Operations Report uploads (source:'manual', back to
  // 2026-07-02) sat in pending_reports forever: ingest-report's detectReportType already
  // classified them as 'ops_report', but this HANDLERS object had no entry for that type, so
  // the main loop's `if (!h) continue;` silently skipped every one, forever. The Service and
  // Controls sheets of the SAME file feed two different tables (ops_rows/ctrl_rows); the
  // ctrl_rows half is written by the special-case block in main() below (same pattern
  // labor-exceptions' detail write already uses), from the SAME downloaded workbook, no second
  // download. See memory/finding-ops-report-two-row-header-and-manual-bucket-2026-11-30.md.
  'ops_report': { table: 'ops_rows', parse: (wb) => parseOpsData(wb), map: mapOpsRows, newestReportWins: true },
  // Added 2026-12-01 (manual-pull-folder expansion, memory/plan-manual-pull-schedule-2026-11-16.md)
  // -- qsrsoft-register-audit-pull.mjs's own automated cron is paused (compliance), leaving
  // `audit_rows` stale. parseRegisterAudit (src/parsers/index.js) was already built against the
  // SAME column shape as audit_rows (field-for-field: drawerSales→drawer_sales, cashOSDollar→
  // cash_os_dollar, tRedBCnt→t_red_b_cnt, etc. -- verified directly against the live table's
  // schema, not assumed), so this is a clean drop-in, unlike DAR/Product Mix (see memory file
  // for why those two need a different shape). The manual "Register Audit" export has no
  // register_type column of its own -- it reports the cashier-drawer view only, matching
  // qsrsoft-register-audit-pull.mjs's own mapRow() default ('cashier'), so manual rows upsert
  // under that same register_type and get naturally superseded once the automated pull resumes.
  'register-audit': { table: 'audit_rows', parse: (wb) => parseRegisterAudit(wb), map: mapRegisterAuditManual, onConflict: 'loc,date,emp,register_type', requireKeys: ['date', 'emp'] },
  // Added 2026-12-01, same pass as register-audit -- writes into the DEDICATED qsr_dar_manual
  // table, NOT qsr_daily_activity (see that table's own schema.sql comment for why: raw
  // service-time components vs. this parser's already-computed ratios -- a real shape
  // mismatch, not a naming choice). parseDARData needs a dateHint since the manual export's
  // own sheet-name date fallback is unreliable for an arbitrary filename.
  'dar-manual': { table: 'qsr_dar_manual', parse: (wb, fn) => parseDARData(wb, dateHintFrom(fn)), map: mapDarManual, onConflict: 'loc,date,hour', requireKeys: ['date', 'hour'] },
  // Added 2026-12-01, same pass -- writes into the DEDICATED qsr_pmix_manual table, NOT
  // qsr_product_mix (see that table's own schema.sql comment: the real table's key includes
  // `price`, which parsePMixData never extracts -- sidesteps the uncertainty rather than
  // guessing). parsePMixData's own rows carry no loc/date at all (built for a client upload
  // flow that supplies both from context) -- locFrom/lastDateFrom pull them from the filename
  // instead, same convention _parseLocAndPeriod already uses for on-hand/variance.
  'pmix-manual': { table: 'qsr_pmix_manual', parse: (wb, fn) => (parsePMixData(wb).rows || []).map(r => ({ ...r, loc: locFrom(fn), date: lastDateFrom(fn) })), map: mapPmixManual, onConflict: 'loc,date,item', requireKeys: ['date', 'item'] },
  // Added 2026-12-15 -- QSRSoft "Purchase Ledger" manual export, feeding fob_rows.ops_supplies
  // (the ONLY qsr_ebos_daily category any panel/engine actually reads -- see _ebosSum() in
  // src/engine/fob-reference.js) during the same compliance pause that froze qsr_ebos_daily at
  // 2026-11-17. Deliberately writes into fob_rows (the MANUAL FOB Excel upload table), NOT
  // qsr_ebos_daily or qsr_fob -- fob_rows is the table _fobManualWindowAvg() already reads as
  // the Op Supply Target's manual fallback, and the real November fob_rows.ops_supplies rows
  // were measured at $0/null district-wide (the monthly FOB Excel template apparently never
  // actually captures this figure -- see this dispatch's memory file). mapPurchaseLedgerManual's
  // payload carries ONLY {loc, date, ops_supplies, updated_at} -- a deliberate field-level
  // upsert, never the other ~24 fob_rows columns, so an existing row's real FOB-Excel data
  // (sales, base_food_pct, raw_waste, ...) is never clobbered (same "never let a manual write
  // overwrite other real fields" discipline dispatch-223-autofirst-merge.test.js guards
  // elsewhere -- PostgREST's upsert only sets the columns present in the JSON payload).
  // ⚠️ fob_rows.loc is UNPADDED (measured live: '3708', not '0003708' -- the opposite of every
  // OTHER manual-upload table's convention in this file) -- mapPurchaseLedgerManual uses
  // normLoc(), not padStart(7,'0'), on purpose. Don't "fix" this to match the other mappers.
  // Added 2026-12-17 (card req-1797520000001) -- the retired login pulls' month-end inventory detail, as the owner's
  // own manual exports (one store per file). Each writes a PARALLEL *_manual table through its own `write` (replace
  // -as-a-set + newest-report-wins, src/lib/manual-inventory-write.js); the frozen qsr_transfers / qsr_waste /
  // qsr_raw_item_detail are never touched and the loaders in src/lib/supabase.js read both. See
  // memory/finding-manual-inventory-detail-2026-12-17.md for the per-stream table design.
  'transfers-manual':    { table: 'qsr_transfers_manual',       parse: (wb, fn) => parseTransfers(wb, fn),   map: r => r, write: (c, rows, p) => writeTransfersManual(c, rows.map(r => mapTransfersManual(r, p.filename))) },
  'waste-raw-manual':       { table: 'qsr_waste_period_manual', parse: (wb, fn) => parseWasteDetail(wb, fn), map: r => r, write: (c, rows, p) => writeWastePeriodManual(c, rows.map(r => mapWastePeriodManual(r, p.filename))) },
  'waste-completed-manual': { table: 'qsr_waste_period_manual', parse: (wb, fn) => parseWasteDetail(wb, fn), map: r => r, write: (c, rows, p) => writeWastePeriodManual(c, rows.map(r => mapWastePeriodManual(r, p.filename))) },
  // Added 2026-12-18 -- the Waste export grouped By Time: one row per ENTRY (day, time, who, type, source, $). Parallel table qsr_waste_entries_manual.
  'waste-entries-manual': { table: 'qsr_waste_entries_manual', parse: (wb, fn) => parseWasteEntries(wb, fn), map: r => r, write: (c, rows, p) => writeWasteEntriesManual(c, rows.map(r => mapWasteEntriesManual(r, p.filename))) },
  'raw-item-manual':     { table: 'qsr_raw_item_detail_manual', parse: (wb, fn) => parseRawItemDetail(wb, fn), map: r => r, write: (c, rows, p) => writeRawItemManual(c, rows, p.filename) },
  'purchase-ledger': { table: 'fob_rows', parse: (wb, fn) => parsePurchaseLedger(wb, fn), map: mapPurchaseLedgerManual, onConflict: 'loc,date', requireKeys: ['date'] },
  // Added 2026-12-17 (card req-1797520000011) -- the owner's manual all-stores exports replacing two retired login pulls. They write the SAME
  // tables and keys the pulls did (source='manual'), so the loaders and the Pricing Engine need no change.
  'product-outage-manual': { table: 'qsr_product_outage',          parse: (wb) => parseProductOutage(wb),             map: r => r, write: (c, rows) => writeProductOutage(c, rows.map(mapProductOutage)) },
  'rfm-price-manual':      { table: 'qsr_menu_price_comparison',   parse: (wb, fn) => parseRfmPriceComparison(wb, fn), map: r => r, write: (c, rows) => writeRfmPrice(c, rows.map(mapRfmPrice)) },
};

function mapSalesLedger(r) {
  return {
    loc: normLoc(r.loc), date: ymd(r.date),
    all_net_sales: num(r.allNetSales), all_net_sales_ly: num(r.allNetSalesLY), sales_vs_ly_pct: num(r.salesVsLYPct),
    gc: num(r.gc), avg_check: num(r.avgCheck),
    dt_sales: num(r.dtSales), dt_gc: num(r.dtGC), dt_avg_chk: num(r.dtAvgChk), dt_pct_total: num(r.dtPctTotal),
    bf_sales: num(r.bfSales), bf_gc: num(r.bfGC), bf_avg_chk: num(r.bfAvgChk), bf_pct_total: num(r.bfPctTotal),
    deliv_sales: num(r.delivSales), deliv_gc: num(r.delivGC), deliv_avg_chk: num(r.delivAvgChk), deliv_pct_total: num(r.delivPctTotal),
    mop_sales: num(r.mopSales), mop_gc: num(r.mopGC), mop_avg_chk: num(r.mopAvgChk), mop_pct_total: num(r.mopPctTotal),
    kiosk_sales: num(r.kioskSales), kiosk_gc: num(r.kioskGC), kiosk_avg_chk: num(r.kioskAvgChk), kiosk_pct_total: num(r.kioskPctTotal),
    fc_sales: num(r.fcSales), fc_gc: num(r.fcGC), fc_pct_total: num(r.fcPctTotal),
    in_store_sales: num(r.inStoreSales), in_store_gc: num(r.inStoreGC), in_store_pct_total: num(r.inStorePctTotal),
    eat_in_sales: num(r.eatInSales), eat_in_gc: num(r.eatInGC),
    updated_at: new Date().toISOString(),
  };
}

function mapGlimpse(r) {
  return {
    loc: normLoc(r.loc), date: ymd(r.date),
    all_net_sales: num(r.allNetSales), sales_vs_prior: num(r.salesVsPrior), sales_vs_prior_pct: num(r.salesVsPriorPct),
    dt_sales: num(r.dtSales), dt_gc: num(r.dtGC), dt_avg_check: num(r.dtAvgCheck),
    gc: num(r.gc), avg_check: num(r.avgCheck), labor_pct: num(r.laborPct),
    // Employee / manager meals (Notes 60). parseDailyGlimpse extracts these; without
    // them listed HERE the values are silently dropped on the way to Supabase, since
    // this map is an explicit column list rather than a passthrough. Manager meals come
    // from the Glimpse column labelled "Manager Discount Amt".
    emp_meal_amt: num(r.empMealAmt), mgr_meal_amt: num(r.mgrMealAmt),
    emp_meal_cnt: num(r.empMealCnt), mgr_meal_cnt: num(r.mgrMealCnt),
    promo_amt: num(r.promoAmt), promo_pct: num(r.promoPct),
    pos_over_cnt: num(r.posOverCnt), pos_over_amt: num(r.posOverAmt),
    cash_os: num(r.cashOS), cash_os_pct: num(r.cashOSPct),
    t_red_void_cnt: num(r.tRedVoidCnt), t_red_deleted_cnt: num(r.tRedDeletedCnt),
    oepe: num(r.oepe), oepe_full: num(r.oepeFull), parked_pct: num(r.parkedPct),
    kvst: num(r.kvst), kvs_items: num(r.kvsItems), kvs_healthy: num(r.kvsHealthy),
    brk_car_cnt: num(r.brkCarCnt), lu_car_cnt: num(r.luCarCnt), dn_car_cnt: num(r.dnCarCnt),
    digital_pct_sales: num(r.digitalPctSales), app_pct_sales: num(r.appPctSales),
    updated_at: new Date().toISOString(),
  };
}

function mapCashSheet(r) {
  return {
    loc: normLoc(r.loc), date: ymd(r.date),
    all_net_sales: num(r.allNetSales), gc: num(r.gc), avg_check: num(r.avgCheck),
    doordash_sales: num(r.doorDashSales), doordash_gc: num(r.doorDashGC),
    ubereats_sales: num(r.uberEatsSales), ubereats_gc: num(r.uberEatsGC),
    grubhub_sales: num(r.grubhubSales), grubhub_gc: num(r.grubhubGC),
    total_3po_sales: num(r.total3poSales), total_3po_gc: num(r.total3poGC),
    mop_eat_in: num(r.mopEatIn), mop_takeout: num(r.mopTakeout),
    kiosk_eat_in: num(r.kioskEatIn), kiosk_takeout: num(r.kioskTakeout),
    cash_os: num(r.cashOS), cash_os_pct: num(r.cashOSPct),
    cash_ref_cnt: num(r.cashRefCnt), cash_ref_amt: num(r.cashRefAmt),
    cashless_ref_cnt: num(r.cashlessRefCnt), cashless_ref_amt: num(r.cashlessRefAmt),
    pos_over_cnt: num(r.posOverCnt), pos_over_amt: num(r.posOverAmt),
    t_red_void_cnt: num(r.tRedVoidCnt), t_red_deleted_cnt: num(r.tRedDeletedCnt),
    updated_at: new Date().toISOString(),
  };
}

// loc is re-padded to 7 chars here to match the real qsr_onhand/qsr_variance_stat convention
// (the automated pull's own mapOnHandRow/upsert, scripts/qsrsoft-onhand-pull.mjs /
// qsrsoft-variance-pull.mjs) — parseOnHandData/parseVarianceData deliberately output the
// UN-padded loc that the client loaders (loadQsrOnHand/loadQsrVarianceStat) un-pad to, per
// CLAUDE.md's loc-zero-padding standing warning, so any DB-upsert mapper must re-pad.
export function mapOnHandManual(r) {
  return {
    loc: String(r.loc).padStart(7, '0'), period: r.period, wrin: r.wrin,
    descr: r.descr ?? null, cls: r.cls ?? null,
    cases: num(r.cases), packs: num(r.packs), loose: num(r.loose),
    total_units: num(r.totalUnits), unit_price: num(r.unitPrice), on_hand_amt: num(r.onHandAmt),
    active: r.active ?? null, recipe_item: r.recipeItem ?? null,
    last_counted: r.lastCounted ? ymd(r.lastCounted) : null,
    last_submitted: r.lastSubmitted ? ymd(r.lastSubmitted) : null,
    // 2026-12-01: this is a human-exported workbook dropped in the monitored folder, not the
    // real QSRSoft API pull -- tagged 'manual' same as the in-app Data Manager upload, so the
    // real automated pull (qsrsoft-onhand-pull.mjs, source:'auto') always wins when it resumes.
    source: 'manual',
    updated_at: new Date().toISOString(),
  };
}
export function mapVarianceManual(r) {
  return {
    loc: String(r.loc).padStart(7, '0'), period: r.period, wrin: r.wrin,
    cls: r.cls ?? null, descr: r.descr ?? null,
    raw_waste: num(r.rawWaste), comp_waste: num(r.compWaste),
    exp_usage: num(r.expUsage), act_usage: num(r.actUsage),
    variance: num(r.variance), dol_diff: num(r.dolDiff),
    yield_val: num(r.yield), pct_sales: num(r.pctOfSales),
    raw_item_id: r.rawItemId ?? null, yield_lo: r.yieldLo ?? null, yield_hi: r.yieldHi ?? null,
    // Same manual-vs-auto priority tag as mapOnHandManual above.
    source: 'manual',
    updated_at: new Date().toISOString(),
  };
}

// Same loc-padding convention as mapOnHandManual/mapVarianceManual above (qsr_fob, like
// qsr_onhand/qsr_variance_stat, stores the 7-char zero-padded loc; parseFobContributors
// deliberately outputs the un-padded form other client code expects).
export function mapFobContributorsManual(r) {
  return {
    loc: String(r.loc).padStart(7, '0'), date: r.date,
    comp_waste_amt: num(r.compWasteAmt), raw_waste_amt: num(r.rawWasteAmt), condiments_amt: num(r.condimentsAmt),
    emp_mgr_meals_amt: num(r.empMgrMealsAmt), stat_variance_amt: num(r.statVarianceAmt), unexplained_amt: num(r.unexplainedAmt),
    discount_coupons_amt: num(r.discountCouponsAmt), total_base_food: num(r.totalBaseFood),
    updated_at: new Date().toISOString(),
  };
}

// loc is re-padded here for the same reason as mapOnHandManual/mapVarianceManual/
// mapFobContributorsManual above -- parseRegisterAudit deliberately outputs the un-padded loc
// the client-side manual-upload UI expects, and audit_rows (like every qsr_* manual-upload
// target) stores the 7-char zero-padded form. register_type is fixed to 'cashier' (see HANDLERS
// comment above) since the manual export carries no register-type column of its own -- empId/
// empToken/manualRefCnt are left null, matching the real gaps parseRegisterAudit's own output
// already has for them (never fabricated).
export function mapRegisterAuditManual(r) {
  return {
    loc: String(r.loc).padStart(7, '0'), date: ymd(r.date), emp: r.emp, register_type: 'cashier',
    emp_id: null, emp_token: null,
    drawer_sales: num(r.drawerSales), avg_check: num(r.avgCheck),
    drawer_opens: num(r.drawerOpens), drawer_gc: num(r.drawerGC),
    emp_meal_disc: num(r.empMealDisc), emp_meal_ch: num(r.empMealCh),
    manual_ref_amt: num(r.manualRefAmt), manual_ref_cnt: null,
    refund_cnt: num(r.refundCnt), refund_cash: num(r.refundCash), refund_cashless: num(r.refundCashless),
    mgr_meal_amt: num(r.mgrMealAmt), mgr_meal_cnt: num(r.mgrMealCnt),
    cash_os_dollar: num(r.cashOSDollar), cash_os_pct: num(r.cashOSPct),
    pos_over_amt: num(r.posOverAmt), pos_over_cnt: num(r.posOverCnt),
    promo_amt: num(r.promoAmt), promo_cnt: num(r.promoCnt), promo_pct: num(r.promoPct),
    t_red_b_cnt: num(r.tRedBCnt), t_red_b_pct: num(r.tRedBPct), t_red_b_avg: num(r.tRedBAvg), t_red_b_dollar: num(r.tRedBDollar),
    t_red_a_cnt: num(r.tRedACnt), t_red_a_pct: num(r.tRedAPct), t_red_a_avg: num(r.tRedAAvg), t_red_a_dollar: num(r.tRedADollar),
    updated_at: new Date().toISOString(),
  };
}

// qsr_dar_manual's own columns (see schema.sql) -- loc re-padded same as every other manual
// mapper above; hour passed through unchanged (already the sheet's own end-time-slot string,
// e.g. '06:00', matching qsr_daily_activity's hour_slot convention).
export function mapDarManual(r) {
  return {
    loc: String(r.loc).padStart(7, '0'), date: ymd(r.date), hour: r.hour,
    oepe: num(r.oepe), oepe_pk: num(r.oepePk), r2p: num(r.r2p), ctp: num(r.ctp),
    sales: num(r.sales), gc: num(r.gc), check_avg: num(r.check),
    updated_at: new Date().toISOString(),
  };
}

// dar_rows (task #53, 2026-12-03) dual-write shape -- re-derives dar_rows' existing UNPADDED
// loc convention from mapDarManual()'s already-7-char-padded qsr_dar_manual payload. Exported
// for direct testing without a full main()/Supabase-mocked integration test. See main()'s own
// 'dar-manual' dual-write comment for the full rationale.
export function toDarRowsPayload(mappedRows) {
  return (mappedRows || []).map(r => ({ ...r, loc: String(parseInt(r.loc, 10)) }));
}

// dar-manual write (card req-1797374900001, 2026-12-16): a DAR file REPLACES every (loc,date) it
// contains, as a set, in BOTH qsr_dar_manual (7-char padded loc) and dar_rows (unpadded loc) --
// the generic per-key upsert let a quarter-hour file and an hourly file for one store-day stack
// (Dec 12-14 read ~1.75x) and let a fuller re-parse leave a partial day's extra slots behind.
// `client` is a supabase-js client (main() passes the service-role one); exported so the real
// write path is testable without a full main() run. Returns the row counts main() reports.
export async function writeDarManual(client, mappedRows) {
  mappedRows = (mappedRows || []).filter(r => r.date && r.hour); // same requireKeys the generic upsert applied
  const man = await replaceDarStoreDays(client, 'qsr_dar_manual', mappedRows);
  const dar = await replaceDarStoreDays(client, 'dar_rows', toDarRowsPayload(mappedRows));
  const errors = [...man.errors, ...dar.errors];
  for (const e of errors) console.error(`  ✗ ${e}`);
  return { manual: man.saved, dar: dar.saved, pruned: man.pruned + dar.pruned, errors };
}

// qsr_pmix_manual's own columns -- loc/date already extracted from the filename by the HANDLERS
// 'pmix-manual' parse step above (parsePMixData's own rows carry neither), so this mapper only
// re-pads loc and renames fields, same shape as every other manual mapper above.
export function mapPmixManual(r) {
  return {
    loc: String(r.loc).padStart(7, '0'), date: r.date, item: String(r.item),
    units: num(r.units), disc: num(r.disc), disc_amt: num(r.discAmt),
    desc_: r.desc || null, family_group: r.family || null,
    updated_at: new Date().toISOString(),
  };
}

// fob_rows field-level write -- see the 'purchase-ledger' HANDLERS comment above for why loc is
// NOT re-padded here (fob_rows' own live convention is unpadded, unlike every other manual
// mapper's target table in this file) and why this payload carries ONLY these 3 real columns.
export function mapPurchaseLedgerManual(r) {
  return {
    loc: normLoc(r.loc), date: r.date,
    ops_supplies: num(r.opsSupplies),
    updated_at: new Date().toISOString(),
  };
}

// enrichFobContributorsWithSales (REMOVED 2026-12-01) used to fill qsr_fob's `prod_sales_amt`
// with sales_ledger_daily's `all_net_sales` summed over the month -- measured wrong against a
// real Operations Report (~1.4% systematic overstatement: "All Net Sales" is not "Product
// Sales"). See the 'fob-contributors' HANDLERS entry above for the full writeup and why no
// replacement proxy was added -- the existing manual-upload fallback in
// src/views/eom-supervisor.js already covers this correctly.

// The extra tables one Operations Report workbook feeds BESIDE the 'ops_report' HANDLERS entry's own ops_rows (Service
// sheet): the Controls sheet -> ctrl_rows and the Sales sheet -> ops_sales_daily, both from the SAME downloaded workbook.
// An exported list (not inline in main()) so a test can run the real map against a real workbook. Both parsers are
// daily-aware: a period-summary workbook never reaches here (main() skips it via opsReportIsDaily first), and
// parseOpsSalesData additionally returns [] for a sheet with no Date column.
export const OPS_REPORT_SIDE_WRITES = [
  { table: 'ctrl_rows',       parse: (wb, fn) => parseCtrlData(wb, undefined, fn), map: (r, asof) => mapCtrlRows(r, asof), onConflict: 'loc,date', newestReportWins: true },
  { table: 'ops_sales_daily', parse: (wb)     => parseOpsSalesData(wb),            map: (r, asof) => mapOpsSalesRows(r, asof), onConflict: 'tenant_id,loc,date', newestReportWins: true },
];

async function upsertRows(table, rows, onConflict = 'loc,date', requireKeys = ['date']) {
  const clean = rows.filter(r => r.loc && requireKeys.every(k => r[k]));
  if (!clean.length) return 0;
  const BATCH = 500;
  let total = 0;
  // One bulk upsert per key set: a row that omits a column must not be batched beside rows that carry it (missing keys become NULL).
  for (const group of groupByKeySet(clean)) {
    for (let i = 0; i < group.length; i += BATCH) {
      const slice = group.slice(i, i + BATCH);
      const { error } = await sb.from(table).upsert(slice, { onConflict });
      if (error) { console.error(`  ✗ upsert ${table} batch ${i}: ${error.message}`); continue; }
      total += slice.length;
    }
  }
  return total;
}

// The dense */30 cron added 2026-11-29 (.github/workflows/qsrsoft-email-parse.yml) fires this
// job every 30 min, ALL day, every day -- deliberately unrestricted, same "fire broadly, let
// the script's own gate decide" pattern qsrsoft-onhand-pull.mjs used for its own (now-paused)
// EOM acceleration. github.event.schedule carries the literal cron string that triggered this
// particular run (unset for workflow_dispatch and for a local/CLI run), so this can tell that
// NEW dense tick apart from the two pre-existing, already-trusted baseline ticks (1pm/4pm CDT)
// without any DST-sensitive hour-matching of its own -- those two keep running exactly as
// before, unconditionally. Only a dense-cron tick outside the EOM count window (last 3 calendar
// days of the month, scripts/lib/count-window.mjs) and CT business hours is skipped.
export const DENSE_CRON = '*/30 * * * *';
export function shouldRunNow(env = process.env, now = new Date()) {
  if (env.SCHEDULE_CRON !== DENSE_CRON) return true;
  return inCountWindow(now) && inCtBusinessHours(now, 8, 22); // same 8a-10p CT bound onhand-pull.mjs used
}

async function main() {
  if (!shouldRunNow()) {
    console.log('Dense-cron tick outside the EOM count window — skipping (not an error).');
    return;
  }
  // Process a rolling recent window (idempotent upserts) rather than keying off
  // pending_reports.processed — the client parse sets that flag on login, and we
  // must not depend on a user having logged in.
  const cutoff = new Date(Date.now() - DAYS * 86400000).toISOString();
  const { data: pending, error } = await sb
    .from('pending_reports')
    .select('filename,storage_path,report_type,source,uploaded_at')
    .in('report_type', ONLY_TYPES ? ONLY_TYPES.filter(t => HANDLERS[t]) : Object.keys(HANDLERS))
    .gte('uploaded_at', cutoff)
    .order('uploaded_at', { ascending: true });
  if (error) { console.error('pending_reports query failed:', error.message); process.exit(1); }
  if (!pending || !pending.length) { console.log(`No sales-ledger/daily-glimpse/cash-sheet reports in the last ${DAYS} day(s).`); return; }

  console.log(`Found ${pending.length} report(s) to parse (last ${DAYS} day(s)).`);

  // src/parsers/index.js holds its OWN module-level `let XLSX = null`, populated only when a
  // caller awaits this. The script's own `import * as XLSX` (above) does NOT satisfy it -- that
  // binding is local to this file. Without this line every parser throws "Cannot read properties
  // of null (reading 'utils')" on its first XLSX.utils.sheet_to_json call, which is exactly what
  // took all three emailed streams down 2026-08-13 -> 08-20 (the lazy-load landed 2026-08-12 in
  // v5.006/#248, "lazy-load xlsx out of the eager entry graph"; this Node consumer of the same
  // parsers was never updated). Dates measured from the workflow's own run logs -- last good run
  // 08-12 18:48 upserted 108/135/297 rows, the 08-13 18:48 run failed all 15 files.
  await ensureParsersXLSXReady();
  await ensureInventoryXLSXReady();
  await ensureManualInventoryXLSXReady();

  const summary = {};
  let failed = 0;
  for (const p of pending) {
    const h = HANDLERS[p.report_type];
    if (!h) continue;
    // Daily Glimpse and Cash Sheet Extract both have no per-row date column
    // in their weekly/monthly rollup variant — one aggregated row per store,
    // dated from the FILENAME's week-start date. A weekly/monthly file for
    // either therefore collapses a whole week's totals onto one date and
    // overwrites the correct single-day row for that date (upsert onConflict
    // loc,date). Daily files already cover every date, so skip the rollups.
    // (Sales Ledger's weekly/monthly variant DOES carry a real per-row Date
    // column — confirmed live 2026-08-27, dispatch #172 — so it is NOT in
    // this list; each of its rows is correctly self-dated even from a weekly
    // file, and skipping it would just discard otherwise-fine data.)
    // Found live 2026-08-27 (dispatch #172): every `cash_sheet_extract_weekly_*`
    // file since the pipeline started (9 of them, one per week, 2026-06-24
    // through 2026-08-19) had silently overwritten that week's Monday row in
    // `cash_sheet_daily` for all 27 stores with the week's ~7-day TOTAL mislabeled
    // as a single day — the root cause of the near-total glimpseRows/cashRows
    // cash O/S mismatch against qsr_cash_sheet found in dispatch #165's audit.
    // See memory/finding-cash-handling-discrepancy-2026-08-27.md.
    // Added 2026-11-16 (same compliance triage): 'labor' and 'labor-exceptions' have the
    // SAME daily/weekly/monthly scheduling options as the 3 streams above (confirmed live —
    // the owner's own Scheduled Reports admin page lists all 5 report types with the same
    // frequency choices), and no real sample of their weekly/monthly variant has been checked
    // for a per-row date column. Skip preventively rather than risk the identical dispatch
    // #172 corruption (a week's total silently mislabeled as one day) — a skipped rollup just
    // waits for the next daily file to naturally fill that date; a wrongly-trusted one would
    // silently corrupt it. Narrow this once a real weekly/monthly sample is actually checked.
    if (['daily-glimpse', 'cash-sheet', 'labor', 'labor-exceptions'].includes(p.report_type) && /weekly|monthly/i.test(p.filename)) {
      if (DEBUG) console.log(`  · skip rollup ${p.filename} (${p.report_type} has no confirmed per-row date column)`);
      continue;
    }
    try {
      const { data: blob, error: dlErr } = await sb.storage.from(bucketFor(p)).download(p.storage_path);
      if (dlErr || !blob) { console.error(`  ✗ download ${p.storage_path}: ${dlErr?.message || 'no data'}`); continue; }
      const buf = Buffer.from(await blob.arrayBuffer());
      const wb  = XLSX.read(buf, { type: 'buffer' });
      // Operations Report: refuse a period-summary export (no Business Date column) the same
      // way the client-side Data Manager upload already does (opsReportIsDaily guard in
      // src/parsers/index.js) -- daily rows are the source of truth, a period figure is always
      // computed from them, never trusted directly.
      if (p.report_type === 'ops_report' && !opsReportIsDaily(wb)) {
        if (DEBUG) console.log(`  · skip ${p.filename} (ops_report: period-summary, no Business Date column)`);
        continue;
      }
      const parsed = h.parse(wb, p.filename, p) || [];
      let rows = parsed.map(h.map);
      if (h.enrich) rows = await h.enrich(rows);
      // ops_report -> ops_rows (Service sheet): newest report wins, same guard as ctrl_rows / ops_sales_daily (src/engine/report-asof.js).
      if (h.newestReportWins && rows.length) {
        const asofO = String(p.uploaded_at || '').slice(0, 10) || null;
        const { keep, skipped } = await newestReportRows(sb, h.table, rows, asofO);
        if (skipped.length && DEBUG) console.log(`  · ${p.filename} → ${h.table}: ${skipped.length} row(s) skipped, a newer report is already stored`);
        rows = keep;
      }
      // On Hand: each row carries its report's own upload time, and an older file replayed by this run never overwrites a newer count.
      if (p.report_type === 'onhand' && rows.length) {
        const { keep, skipped } = await newestOnHandRows(sb, rows, p.uploaded_at);
        if (skipped.length && DEBUG) console.log(`  · ${p.filename} → ${h.table}: ${skipped.length} row(s) skipped, a newer report is already stored`);
        rows = keep;
      }
      let darWrite = null;
      let customWrite = null;
      const n = h.write
        ? ((customWrite = await h.write(sb, rows, p)).saved)
        : p.report_type === 'dar-manual'
        ? (darWrite = await writeDarManual(sb, rows)).manual
        : await upsertRows(h.table, rows, h.onConflict || 'loc,date', h.requireKeys || ['date']);
      // A half-written DAR day (one table replaced, the other not) is a failed file, not a quiet success.
      if (darWrite && darWrite.errors.length) { failed++; process.exitCode = 1; console.error(`  ✗ ${p.filename}: dar-manual write incomplete (${darWrite.errors.length} error(s))`); }
      if (customWrite && customWrite.errors.length) { failed++; process.exitCode = 1; console.error(`  ✗ ${p.filename}: ${p.report_type} write incomplete (${customWrite.errors.length} error(s))`); }
      summary[h.table] = (summary[h.table] || 0) + n;
      if (DEBUG) console.log(`  ✓ ${p.filename} → ${h.table}: ${n} row(s)`);
      // labor-exceptions additionally writes the per-employee compliance detail (GEID,
      // manager-authorization flag, etc.) that the aggregate above necessarily discards —
      // from the SAME downloaded file, no second download.
      if (p.report_type === 'labor-exceptions') {
        const detailRows = (parseLaborExceptionsDetail(wb, p.filename) || []).map(mapLaborExceptionsDetail);
        const dn = await upsertRows('labor_exceptions_detail_daily', detailRows, 'loc,geid,date,exception,exception_time');
        summary.labor_exceptions_detail_daily = (summary.labor_exceptions_detail_daily || 0) + dn;
        if (DEBUG) console.log(`  ✓ ${p.filename} → labor_exceptions_detail_daily: ${dn} row(s)`);
      }
      // ops_report additionally writes the Controls sheet (cash/T-Red/labor/promo/meals) from
      // the SAME downloaded workbook into ctrl_rows -- no second download, mirrors the
      // labor-exceptions detail pattern above.
      if (p.report_type === 'ops_report') {
        for (const w of OPS_REPORT_SIDE_WRITES) {
          // The report's own date: when it was uploaded/received. Later uploads of an overlapping period carry punch corrections,
          // so ctrl_rows keeps the NEWEST report's values (src/engine/report-asof.js).
          const asof = String(p.uploaded_at || '').slice(0, 10) || null;
          let sideRows = (w.parse(wb, p.filename) || []).map(r => w.map(r, asof));
          if (w.newestReportWins && sideRows.length) {
            const { keep, skipped } = await newestReportRows(sb, w.table, sideRows, asof);
            if (skipped.length && DEBUG) console.log(`  · ${p.filename} → ${w.table}: ${skipped.length} row(s) skipped, a newer report is already stored`);
            sideRows = keep;
          }
          const sn = await upsertRows(w.table, sideRows, w.onConflict);
          summary[w.table] = (summary[w.table] || 0) + sn;
          if (DEBUG) console.log(`  ✓ ${p.filename} → ${w.table}: ${sn} row(s)`);
        }
      }
      // dar-manual additionally dual-writes the SAME rows into the pre-existing dar_rows table
      // (task #53, 2026-12-03): qsr_dar_manual and dar_rows turned out to be the identical
      // column shape (loc/date/hour/oepe/oepe_pk/r2p/ctp/sales/gc/check_avg), built in parallel
      // without anyone comparing the two — qsr_dar_manual only ever reaches metric-source.js's
      // darManualDailyRows fallback chain, while dar_rows is read directly by ~8 panels
      // (forecast.js, labor-tools.js, analytics.js, signals.js, curated-home.js, at-a-glance.js,
      // morning-brief.js, lifelenz.js). A straight retarget (write ONLY to dar_rows, drop
      // qsr_dar_manual) was considered and rejected: darManualDailyRows's lazy-fill loader reads
      // via loadDarManual()'s date-as-STRING shape, while dar_rows' own loader (loadDarRows)
      // returns date as a Date OBJECT -- swapping the fallback chain's read target would need a
      // matching change there too, for no real benefit (it already works). A plain dual-write
      // of the identical rows is lower-risk: zero change to any existing read path, and it's the
      // SAME mapDarManual() output already computed above, no second parse.
      //
      // One real difference that is NOT safe to copy verbatim: mapDarManual() zero-pads loc to
      // 7 chars ("0003708") for qsr_dar_manual (harmless there -- loadDarManual's own reader
      // re-strips it). dar_rows' existing convention (saveDarRows, the in-app client upload
      // path) is UNPADDED ("3708"), matching what parseDARData extracts raw off the sheet. Every
      // one of dar_rows' direct consumers reads `loc` as-is, with no normalization of their own
      // (unlike qsr_daily_activity's consumers, which already have to) -- writing a second,
      // zero-padded loc convention into the SAME table would silently double every store (one
      // row under "3708", a second under "0003708"), the exact trap CLAUDE.md's loc-padding
      // rule warns about. So this re-strips the padding back off before writing here, rather
      // than reusing `rows` as-is.
      if (p.report_type === 'dar-manual') {
        // Already written (replace-as-a-set) by writeDarManual() above, together with qsr_dar_manual.
        const dn = darWrite.dar;
        summary.dar_rows = (summary.dar_rows || 0) + dn;
        if (DEBUG) console.log(`  ✓ ${p.filename} → dar_rows: ${dn} row(s)`);
      }
      // 2026-12-15 (dispatch, production data check): confirmed live, inv_count_sessions and
      // qsr_onhand_item_history both froze at 2026-11-17 while qsr_onhand itself kept updating
      // daily through today — because deriveSessionRows()/deriveItemHistoryRows() only ever ran
      // inside qsrsoft-onhand-pull.mjs (one of the ~33 paused credential-login scripts), and this
      // handler's own manual-upload fallback (added 2026-11-28, see its own comment above) only
      // ever wrote the rolling-latest qsr_onhand table, never the two append-only history tables
      // those functions build. Weekly Count Status / CountFobPulseTile's cycleCompliance / the
      // Variance Trace drill-down all read those two history tables, so they went blind to real
      // counting activity the whole time the manual fallback carried qsr_onhand alone.
      //
      // Fix: reuse the SAME derivation the automated pull uses (imported above, not
      // reimplemented), fed from this (loc,period)'s FULL current qsr_onhand snapshot — not just
      // the rows in THIS upload — since deriveSessionRows' own class-coverage math needs the
      // complete universe for each class to compute `class_total`/`covered` correctly, exactly
      // the same input shape the automated pull feeds it.
      if (p.report_type === 'onhand' && rows.length) {
        const locPeriods = [...new Set(rows.map(r => `${r.loc}|${r.period}`))];
        let sessN = 0, histN = 0;
        for (const key of locPeriods) {
          const [loc, period] = key.split('|');
          const { data: full, error: fullErr } = await sb.from('qsr_onhand')
            .select('loc,period,wrin,descr,cls,cases,packs,loose,total_units,unit_price,on_hand_amt,last_counted')
            .eq('loc', loc).eq('period', period);
          if (fullErr) { console.warn(`  ⚠ qsr_onhand re-read failed for ${loc} ${period}: ${fullErr.message}`); continue; }
          if (!full || !full.length) continue;
          sessN += await upsertRows('inv_count_sessions', deriveSessionRows(loc, period, full), 'loc,count_date,cls', ['count_date', 'cls']);
          histN += await upsertRows('qsr_onhand_item_history', deriveItemHistoryRows(loc, period, full), 'loc,count_date,wrin', ['count_date', 'wrin']);
        }
        if (sessN) { summary.inv_count_sessions = (summary.inv_count_sessions || 0) + sessN; if (DEBUG) console.log(`  ✓ ${p.filename} → inv_count_sessions: ${sessN} row(s)`); }
        if (histN) { summary.qsr_onhand_item_history = (summary.qsr_onhand_item_history || 0) + histN; if (DEBUG) console.log(`  ✓ ${p.filename} → qsr_onhand_item_history: ${histN} row(s)`); }
      }
    } catch (e) {
      failed++;
      console.error(`  ✗ ${p.filename} (${p.report_type}): ${e.message}`);
    }
  }
  const upserted = Object.values(summary).reduce((a, b) => a + b, 0);
  console.log('Done. Upserted:', JSON.stringify(summary));

  // A run that parsed NOTHING is a quiet no-op, not a success. This job exited 0 on 15/15 failures
  // for eight days while every emailed stream went stale behind it -- sync-failure-watch.yml only
  // sees a red run, so a green no-op is invisible to it. Same failure shape the register-audit
  // pull's own "zero rows saved across N requested unit(s)" guard exists to catch.
  if (pending.length && !upserted) {
    console.error(`✗ ${failed} of ${pending.length} report(s) failed and NOTHING was upserted -- a quiet no-op, not a success.`);
    process.exit(1);
  }
  if (failed) console.warn(`⚠ ${failed} of ${pending.length} report(s) failed (partial run).`);
}

// Guarded (precedent: scripts/qsrsoft-security-events-pull.mjs and others) so toSnake/pickSnake/
// mapLaborAnalysis can be imported and unit-tested without running the real pull against
// Supabase — see src/__tests__/labor-analysis-exceptions-ds-merge.test.js's write-side mapping
// test, added alongside the toSnake GC/LY column-name fix above.
if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch(e => { console.error(e); process.exit(1); });
}
