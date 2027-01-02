#!/usr/bin/env node
// scripts/qsrsoft-mcp-pull.mjs
// QSRSoft Native MCP Server pull — Time Slice Summary + Service Time Statistics.
//
// WHY THIS EXISTS: QSRSoft's 2026-11 Operator Security Notice Letter asked operators not to
// connect third-party AI tools via credential login, and named three sanctioned alternatives,
// one of which is this MCP server. This script is the first migration slice: it pulls the 2
// report types the MCP server exposes today via a proper OAuth2 connection (reports:read scope),
// NOT a username/password login. See memory/finding-qsrsoft-security-notice-2026-11-16.md for
// the full compliance context and why this is additive, not a replacement, for the existing
// ~33 credential-login pull scripts (none of which are touched or disabled by this change).
//
// Auth: scripts/lib/qsrsoft-mcp-auth.mjs mints a fresh access token per run via OAuth
// refresh_token grant (rotating refresh token cached in Supabase qsr_mcp_token_cache — no
// username/password anywhere in this pull). There is deliberately no Playwright/second-path
// fallback here, unlike the scraping scripts: there is nothing to scrape as a fallback for a
// sanctioned API client, and if this connection breaks the existing scraping pipeline still
// covers the same metrics in parallel, so there's no new coverage gap introduced by a hard
// failure here.
//
// Both reports are "completed days only" per the server's own report descriptions — no intraday
// equivalent exists yet. Pulled once daily, segmentBy=summary (one row per store per whole
// business day), for all 27 stores, over a trailing window (so a transient failure self-heals on
// the next run without needing a manual backfill).
//
// ⚠️ EMPTY-DAY TRAP (found + fixed 2026-12-15, memory/finding-qsrsoft-mcp-empty-day-2026-12-14.md):
// MyQSRSoft can return a real HTTP 200 + a well-formed CSV row for a store/day whose report
// simply isn't ready yet — every numeric field zero/null, not an error, not a missing row. A run
// that upserts that blindly plants a permanent "zero drive-thru cars, no OEPE" placeholder that
// looks exactly like a real slow day and never gets corrected, because DAYS_BACK's trailing
// window used to be short enough (4 days) that by the time the real data landed upstream, this
// script had already stopped re-checking that date. Measured live 2026-12-15: Dec 14 upserted as
// 25 placeholder rows (2 stores — 43701/44689 — missing outright) while Dec 12-13 were correct;
// re-querying the same report for Dec 14 the next day returned real, non-zero data for all 27
// stores. Fix, two parts: (1) isEmptyReportRow() below skips persisting any store/day whose
// drive-thru transaction count is 0/null — the one field both reports carry and the one that
// was zero on every bad row — so a not-yet-ready day is left unwritten instead of planted as a
// zero; (2) DAYS_BACK widened from 4 to 7 so a day that was genuinely unavailable on one run gets
// re-pulled and upserted for real on a later run instead of aging out of the window forever.
// checkStaleness() below additionally logs (and fails the run) if the newest dt in either table
// falls behind the normal day-after-yesterday cadence, so a stream that stops advancing is
// caught here rather than only via a downstream panel going blank.
//
// Required env vars: VITE_SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY (same service-role key every
// other qsrsoft-*.mjs pull already uses — no new secret needed beyond the one-time
// qsr_mcp_token_cache seed).
// Optional: QSRSOFT_MCP_DAYS_BACK (default 7 — a trailing window wide enough that a day which
// comes back empty on one run gets retried and backfilled on a later one instead of aging out;
// see the empty-day trap note above), QSRSOFT_MCP_DEBUG=1.

import { safeCreateClient } from './lib/safe-supabase-client.mjs';
import { makeOutcomeTracker } from './lib/pull-outcome.mjs';
import { getFreshAccessToken } from './lib/qsrsoft-mcp-auth.mjs';
import { callTool } from './lib/qsrsoft-mcp-client.mjs';
import { loadPullScheduleConfig, isDueToRun } from './lib/pull-schedule-config.mjs';
import { isOn as speedPickOn, lateRushStores, pullRushes, savePicks } from './lib/speed-rush-pull.mjs';
import { centralBusinessDateISO, centralLastClosedBusinessDateISO } from './lib/count-window.mjs';

const STORE_NSNS = [
  3708, 5183, 5985, 6178, 6838, 6972, 10034, 10422, 10915, 11657, 13113, 18213,
  20475, 24471, 29760, 31357, 32525, 33109, 33222, 33704, 34222, 35064, 35242,
  37566, 38609, 43380, 43701, 44689,
];
const DAYS_BACK = parseInt(process.env.QSRSOFT_MCP_DAYS_BACK || '7', 10);
// Once a week the run also reads further back (2027-01-02). QSRSoft sometimes corrects a day after the 7-day window has passed it:
// four of December's 810 store-days were left on the old number that way (44689 Dec 3-4, 43701 Dec 23-24).
export const WIDE_DAYS_BACK = 35;
const RUSH_WEEKS = parseInt(process.env.QSRSOFT_MCP_RUSH_WEEKS || '2', 10); // full weeks of rushes to ask for; raise it once to backfill
// A day that genuinely hasn't happened yet for a long-tenured McDonald's drive-thru is not a
// real outcome — a 0/null drive-thru transaction count on a report row is the signal MyQSRSoft
// gives when that store/day's report isn't ready yet (see header "EMPTY-DAY TRAP" note). Both
// TIME_SLICE_FIELDS and SERVICE_TIME_FIELDS carry total_dt_transactions, so this check applies
// uniformly to both reports.
export function isEmptyReportRow(row) {
  return !row || row.total_dt_transactions == null || row.total_dt_transactions === 0;
}
const DEBUG = process.env.QSRSOFT_MCP_DEBUG === '1';

// safeCreateClient (scripts/lib/safe-supabase-client.mjs) rather than createClient() directly —
// CI's qsrsoft-mcp-pull.test.js imports this file's pure parseReportCsv() for unit testing
// (2026-11-16) without either env var set, and an unguarded createClient(undefined, undefined)
// throws at module-load time, failing that import before any test can even run. Resolves to
// null instead when the env vars are missing; the real scheduled pull always has both set, so
// production behavior is unchanged.
const supabase = safeCreateClient(process.env.VITE_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY);

const nsn7 = n => String(n).padStart(7, '0');
const num = v => (v == null || v === '' || v === 'null' || isNaN(Number(v))) ? null : Number(v);
const toISO = d => d.toISOString().slice(0, 10);
const addDays = (d, n) => { const r = new Date(d); r.setUTCDate(r.getUTCDate() + n); return r; };

// IMPORTANT: post_queryReport's structuredContent carries only column METADATA (name/type),
// never the row values — the actual data is only in content[0].text, as a CSV block whose
// header uses the report's vendor DISPLAY LABELS (e.g. "STW GC", "DT GCs"), not the camelCase
// API field keys used to request them, and in a server-chosen column order that does NOT match
// the order the `fields` param was requested in (measured live, 2026-11-16 — do not assume
// structuredContent.grids[x].rows exists; it doesn't). So each entry here carries three things:
// [snake_case column, API field key for the `fields` request param, exact display label for
// parsing the CSV header]. Labels are the ACTUAL CSV header text observed from a live query —
// do not guess or fuzzy-match them from post_getReportDetail's availableColumns text, which can
// differ from what the server actually renders: availableColumns describes dtTransactions as
// "DT GCs", but a live query (2026-12-04) shows the real column header is "DT Where Ordered
// GCs" (the server disambiguates it from totalDriveThruTransactions's own "DT GCs" column by
// prefixing it with the row-group name it sits in). A prior version of this file guessed "DT
// GC" (singular) for this column, which matches no real header, so dt_transactions silently
// stayed NULL on every one of 642 rows until this was caught (memory/finding-qsrsoft-mcp-
// dt-transactions-label-fix-2026-12-04.md) and re-verified against a live query before fixing.
// *CompAmt vs-LY-delta fields are deliberately excluded — see schema file header (Meridian
// computes its own vs-LY via vs-ly.js).
const TIME_SLICE_FIELDS = [
  ['stw_gc', 'transactions', 'STW GC'],
  ['all_net_sales', 'allNetSales', 'All Net Sales'],
  ['avg_check', 'avgCheck', 'Average Check'],
  ['product_sales', 'productSales', 'Product Sales'],
  ['oepe', 'OEPE', 'OEPE'],
  ['oepe_no_park', 'OEPENoPark', 'OEPE W/O Parked'],
  ['r2p', 'R2P', 'R2P'],
  ['kvs_time_per_tran', 'KVSTimePerTran', 'KVS Time Per GC'],
  ['total_dt_sales', 'totalDriveThruSales', 'DT Sales'],
  ['total_dt_transactions', 'totalDriveThruTransactions', 'DT GCs'],
  ['dt_avg_check', 'dtAvgCheck', 'DT Where Ordered Avg Chk'],
  ['total_instore_sales', 'totalInStoreSales', 'All In Store Sales'],
  ['total_instore_transactions', 'totalInStoreTransactions', 'All In Store GCs'],
  ['kiosk_all_net_sales', 'kioskAllNetSales', 'Kiosk All Net Sales'],
  ['kiosk_avg_check', 'kioskAvgCheck', 'Kiosk Average Check'],
  ['delivery_all_net_sales', 'deliveryAllNetSales', '3PO McDelivery Net Sales'],
  ['delivery_avg_check', 'deliveryAvgCheck', '3PO McDelivery Average Check'],
  ['mop_all_net_sales', 'mopAllNetSales', 'MOP Sales'],
  ['fc_all_net_sales', 'fcAllNetSales', 'FC All Net Sales'],
  ['dt_all_net_sales', 'dtAllNetSales', 'DT Where Ordered Sales'],
  ['dt_transactions', 'dtTransactions', 'DT Where Ordered GCs'],
  ['instore_all_net_sales', 'instoreAllNetSales', 'In-Store All Net Sales'],
  ['instore_transactions', 'instoreTransactions', 'In-Store GC'],
];

const SERVICE_TIME_FIELDS = [
  ['total_dt_transactions', 'totalDriveThruTransactions', 'DT GCs'],
  ['ctp', 'CTP', 'Avg CTP'],
  ['oepe', 'OEPE', 'OEPE'],
  ['oepe_no_park', 'OEPENoPark', 'OEPE W/O Parked'],
  ['dt_ttl', 'dtTTL', 'Avg DT TTL'],
  ['dt_order_time', 'dtOrderTime', 'DT Order Time'],
  ['dt_line_time', 'dtLineTime', 'DT Line Time'],
  ['dt_win1_time', 'dtWin1Time', 'DT Win1 Time'],
  ['dt_win2_time', 'dtWin2Time', 'DT Win2 Time'],
  ['dt_parked_car_time', 'dtParkedCarTime', 'DT Parked Time'],
  ['dt_parked_trans', 'dtParkedTrans', 'DT Parked Count'],
  ['dt_pct_pull_forward', 'dtPctPullForward', 'DT Parked %'],
  ['exp_transactions', 'expTransactions', 'Expeditor GC'],
  ['r2p', 'R2P', 'R2P'],
  ['kiosk_r2p', 'kioskR2P', 'Kiosk R2P'],
  ['fc_r2p', 'fcR2P', 'FC R2P'],
  ['exp_order_time', 'expOrderTime', 'FC Order Time'],
  ['exp_ttl', 'expTTL', 'FC Total Time'],
  ['kvs_transactions', 'KVSTransactions', 'KVS GC'],
  ['kvs_items', 'KVSItems', 'KVS Item'],
  ['kvs_items_per_tran', 'KVSItemsPerTran', 'KVS Items / GC'],
  ['kvs_time_per_tran', 'KVSTimePerTran', 'KVS Time Per GC'],
  ['kvs_time_per_item', 'KVSTimePerItem', 'KVS Time Per Item'],
  ['healthy_use_pct', 'healthyUsePct', 'KVS Healthy Usage'],
  ['mfy1_transactions', 'MFY1Transactions', 'MFY1 GC'],
  ['mfy1_items', 'MFY1Items', 'MFY1 Item'],
  ['mfy1_items_per_order', 'MFY1ItemsPerOrder', 'MFY1 Item/Order'],
  ['mfy1_time_per_order', 'MFY1TimePerOrder', 'MFY1 Order/Time'],
  ['mfy1_time_per_item', 'MFY1TimePerItem', 'MFY1 Item Time'],
  ['mfy2_transactions', 'MFY2Transactions', 'MFY2 GC'],
  ['mfy2_items', 'MFY2Items', 'MFY2 Item'],
  ['mfy2_items_per_order', 'MFY2ItemsPerOrder', 'MFY2 Item/Order'],
  ['mfy2_time_per_order', 'MFY2TimePerOrder', 'MFY2 Order/Time'],
  ['mfy2_time_per_item', 'MFY2TimePerItem', 'MFY2 Item Time'],
  ['bev_trans', 'bevTrans', 'Beverage GC'],
  ['bev_order_time', 'bevOrderTime', 'Beverage Order Time'],
  ['bev_run_time', 'bevRunTime', 'Beverage Run Time'],
  ['bev_ttl', 'bevTTL', 'Beverage Total Time'],
];

function parseCsvLine(line) {
  return line.split(',').map(c => c.trim());
}

/** Parses the post_queryReport text-CSV block (summary line, blank line, header, rows) into
 *  { loc: { snake_case: numberOrNull } } using fieldSpecs' [col, apiField, label] triples to
 *  match the CSV header's display labels (NOT the requested field order — see header comment). */
export function parseReportCsv(resultText, fieldSpecs) {
  const lines = String(resultText || '').split('\n').map(l => l.trimEnd());
  const headerIdx = lines.findIndex(l => /^Loc,/.test(l));
  if (headerIdx < 0) return {};
  const headerCells = parseCsvLine(lines[headerIdx]);
  const labelToCol = new Map(fieldSpecs.map(([col, , label]) => [label, col]));
  const colIdxByCol = {};
  headerCells.forEach((label, i) => {
    const col = labelToCol.get(label);
    if (col) colIdxByCol[col] = i;
  });
  const out = {};
  for (let i = headerIdx + 1; i < lines.length; i++) {
    if (!lines[i]) continue;
    const cells = parseCsvLine(lines[i]);
    const loc = cells[0];
    if (!loc) continue;
    const row = {};
    for (const [col] of fieldSpecs) {
      const idx = colIdxByCol[col];
      row[col] = idx != null ? num(cells[idx]) : null;
    }
    out[nsn7(loc)] = row;
  }
  return out;
}

async function pullOneDay(accessToken, reportId, dateStr, fieldSpecs) {
  const result = await callTool(accessToken, 'post_queryReport', {
    reportId,
    startDate: dateStr,
    endDate: dateStr,
    segmentBy: 'summary',
    fields: fieldSpecs.map(([, apiField]) => apiField).join(','),
  });
  const text = result?.content?.[0]?.text ?? result?.text ?? '';
  return parseReportCsv(text, fieldSpecs);
}

async function upsertRows(table, rows) {
  if (!rows.length) return 0;
  const payload = rows.map(r => ({ tenant_id: '00000000-0000-0000-0000-000000000001', updated_at: new Date().toISOString(), ...r }));
  const { error } = await supabase.from(table).upsert(payload, { onConflict: 'loc,dt' });
  if (error) { console.warn(`[supabase] upsert error for ${table}:`, error.message); return 0; }
  return payload.length;
}

// No getLatest*() freshness read exists here (unlike the LifeLenz Data Explorer pulls) --
// this script always re-pulls a fixed trailing window (DAYS_BACK) and upserts idempotently
// rather than tracking a single "latest date" watermark. So the gate's "when did this last
// run" input comes from the newer of the two target tables' own updated_at, the same real
// write-timestamp the rows themselves carry, not a separate run-log.
async function getLastRunAt() {
  let latest = null;
  for (const table of ['qsr_mcp_time_slice_summary', 'qsr_mcp_service_time_stats']) {
    const { data, error } = await supabase.from(table).select('updated_at').order('updated_at', { ascending: false }).limit(1);
    if (error) { console.warn(`[freshness] could not read latest updated_at from ${table}:`, error.message); continue; }
    const ts = data?.[0]?.updated_at ? new Date(data[0].updated_at) : null;
    if (ts && (!latest || ts > latest)) latest = ts;
  }
  return latest;
}

// opts.yesterdayMissing (2026-12-16): when either table lacks the last closed Central business
// day, the run is due whatever the 24h cadence says. Measured 2026-12-15/16: the cadence clock
// starts at the last WRITE, and this workflow's GitHub cron fired 18 hours late (10:54 PM CT),
// found the morning's write under 24h old and skipped, leaving Dec 15 out of the speed table
// until a hand-run. A pause in pull_schedule_config still wins.
//
// opts.lateStores (2026-12-23): the date can be there while one store is not. 31357's Dec 21 row was not ready when the
// morning pull ran, and nothing looked again until the next day. A late store makes the run due at every hourly tick
// (owner, 2026-12-23: "you can do it more often. It is permitted" -- this is QSRSoft's own MCP connector). Such a run asks
// for the one late day only: 2 report requests, not the 14 of the full week. The next morning's pull still covers the week.
// 45 minutes, not 60: the last write lands a minute or so after the tick, so 60 would skip every other hour.
export const LATE_STORE_RETRY_MINUTES = 45;
export async function shouldSkipRun(supabaseClient, lastRunAt, { yesterdayMissing = false, lateStores = [], now = new Date() } = {}) {
  const schedConfig = (await loadPullScheduleConfig(supabaseClient))['qsrsoft-mcp-pull.yml'];
  const gate = isDueToRun(schedConfig, 1440, lastRunAt);
  if (gate.reason !== 'paused' && yesterdayMissing) return { skip: false, reason: 'yesterday-missing', pausedReason: null };
  if (gate.reason !== 'paused' && !gate.due && lateStores.length && lastRunAt && now - lastRunAt >= LATE_STORE_RETRY_MINUTES * 60e3) {
    return { skip: false, reason: 'late-stores', pausedReason: null };
  }
  return { skip: !gate.due, reason: gate.reason, pausedReason: gate.pausedReason };
}

// Pure: stores that reported the day before the last closed day but not on it, in either table. Comparing with the day
// before, not a fixed list, means a store that closes for good is only chased for one day.
export function lateStoresPure(tables) {
  const late = new Set();
  for (const { last, prior } of tables) for (const loc of prior) if (!last.includes(loc)) late.add(loc);
  return [...late].sort();
}
async function readLateStores(lastClosedISO) {
  const priorISO = pullDatesPure(lastClosedISO, 2)[1];
  const tables = [];
  for (const table of ['qsr_mcp_time_slice_summary', 'qsr_mcp_service_time_stats']) {
    const { data, error } = await supabase.from(table).select('loc, dt').in('dt', [lastClosedISO, priorISO]);
    if (error) { console.warn(`[freshness] could not read stores from ${table}:`, error.message); continue; }
    const on = d => (data || []).filter(r => r.dt === d).map(r => r.loc);
    tables.push({ last: on(lastClosedISO), prior: on(priorISO) });
  }
  return lateStoresPure(tables);
}

async function readLateRushes(lastClosedISO, now) {
  const { data, error } = await supabase.from('qsr_mcp_service_time_stats').select('loc').eq('dt', lastClosedISO);
  return error ? [] : lateRushStores(supabase, lastClosedISO, data.map(r => r.loc), now);
}

// Pure: true when either table's newest dt is missing or older than the last closed business date
// (newestDts: { [table]: 'YYYY-MM-DD' | null }).
export function yesterdayMissingPure(newestDts, lastClosedISO) {
  return Object.values(newestDts).some(dt => !dt || dt < lastClosedISO);
}

// The trailing window of completed business days to pull: lastClosedISO and the days before it.
export function pullDatesPure(lastClosedISO, daysBack) {
  const out = [];
  for (let i = 0; i < daysBack; i++) out.push(toISO(addDays(new Date(`${lastClosedISO}T00:00:00Z`), -i)));
  return out;
}

// Pure: the older days to read again, or none. Sundays only, and only once the day's own pull has the last closed day: then the
// later hourly ticks are skipped, so the wide read happens once. A late-store run asks for one day and never goes wide.
export function wideDatesPure({ todayISO, lastClosedISO, reason, covered, daysBack = DAYS_BACK }) {
  if (new Date(`${todayISO}T00:00:00Z`).getUTCDay() !== 0 || reason === 'late-stores' || !covered.has(lastClosedISO)) return [];
  return pullDatesPure(lastClosedISO, WIDE_DAYS_BACK).slice(daysBack);
}

// Pure staleness check, testable without a Supabase client: both reports are "completed days
// only" and this pull runs daily, so the newest real dt in either table should normally be
// yesterday (today's business day isn't complete yet). "older than yesterday minus one day" —
// i.e. the newest dt is more than 2 days behind today — means a stream has stopped advancing,
// which the empty-day skip above (by design) can no longer mask as a silently-written zero row.
// newestDts: { [table]: 'YYYY-MM-DD' | null }. todayISO: 'YYYY-MM-DD'.
export function checkStalenessPure(newestDts, todayISO) {
  const thresholdISO = toISO(addDays(new Date(`${todayISO}T00:00:00Z`), -2));
  const staleTables = Object.entries(newestDts)
    .filter(([, dt]) => !dt || dt < thresholdISO)
    .map(([table, dt]) => ({ table, newestDt: dt ?? null }));
  return { stale: staleTables.length > 0, staleTables, thresholdISO };
}

async function readNewestDts() {
  const newestDts = {};
  for (const table of ['qsr_mcp_time_slice_summary', 'qsr_mcp_service_time_stats']) {
    const { data, error } = await supabase.from(table).select('dt').order('dt', { ascending: false }).limit(1);
    if (error) { console.warn(`[staleness] could not read newest dt from ${table}:`, error.message); newestDts[table] = null; continue; }
    newestDts[table] = data?.[0]?.dt ?? null;
  }
  return newestDts;
}

async function checkStaleness(todayISO) {
  const newestDts = await readNewestDts();
  const result = checkStalenessPure(newestDts, todayISO);
  if (result.stale) {
    for (const { table, newestDt } of result.staleTables) {
      console.error(`[qsrsoft-mcp-pull] ✗ STALE: ${table}'s newest date is ${newestDt ?? '(none)'}, older than the ${result.thresholdISO} freshness floor — this stream has stopped advancing.`);
    }
  }
  return result;
}

// Both daily reports for each date, saved day by day.
async function pullDays(accessToken, dates, tracker) {
  const coveredDates = new Set();
  let totalTimeSliceSaved = 0;
  let totalServiceTimeSaved = 0;

  for (const dateStr of dates) {
    let timeSliceByLoc = {};
    let serviceTimeByLoc = {};
    try {
      timeSliceByLoc = await pullOneDay(accessToken, 'timeSliceSummaryReport', dateStr, TIME_SLICE_FIELDS);
    } catch (e) {
      console.warn(`  [${dateStr}] timeSliceSummaryReport: ${e.message}`);
      tracker.fail(`${dateStr}:timeSlice`, e.message);
    }
    try {
      serviceTimeByLoc = await pullOneDay(accessToken, 'serviceTimeStatsReport', dateStr, SERVICE_TIME_FIELDS);
    } catch (e) {
      console.warn(`  [${dateStr}] serviceTimeStatsReport: ${e.message}`);
      tracker.fail(`${dateStr}:serviceTime`, e.message);
    }

    let skippedEmptyTimeSlice = 0;
    let skippedEmptyServiceTime = 0;
    const timeSliceRows = [];
    for (const nsn of STORE_NSNS) {
      const loc = nsn7(nsn);
      const r = timeSliceByLoc[loc];
      if (!r) continue;
      if (isEmptyReportRow(r)) { skippedEmptyTimeSlice++; continue; } // not ready upstream yet — see header
      timeSliceRows.push({ loc, dt: dateStr, ...r });
    }
    const serviceTimeRows = [];
    for (const nsn of STORE_NSNS) {
      const loc = nsn7(nsn);
      const r = serviceTimeByLoc[loc];
      if (!r) continue;
      if (isEmptyReportRow(r)) { skippedEmptyServiceTime++; continue; } // not ready upstream yet — see header
      serviceTimeRows.push({ loc, dt: dateStr, ...r });
    }
    if (DEBUG && (skippedEmptyTimeSlice > 0 || skippedEmptyServiceTime > 0)) {
      console.log(`  [${dateStr}] skipped as not-ready-yet (0 DT transactions): timeSlice ${skippedEmptyTimeSlice}, serviceTime ${skippedEmptyServiceTime}`);
    }

    const savedTimeSlice = await upsertRows('qsr_mcp_time_slice_summary', timeSliceRows);
    const savedServiceTime = await upsertRows('qsr_mcp_service_time_stats', serviceTimeRows);
    totalTimeSliceSaved += savedTimeSlice;
    totalServiceTimeSaved += savedServiceTime;

    if (DEBUG) console.log(`  [${dateStr}] timeSlice: ${timeSliceRows.length} rows → ${savedTimeSlice} saved; serviceTime: ${serviceTimeRows.length} rows → ${savedServiceTime} saved`);
    if (savedTimeSlice > 0 || savedServiceTime > 0) coveredDates.add(dateStr);
  }

  return { coveredDates, totalTimeSliceSaved, totalServiceTimeSaved };
}

async function main() {
  const lastRunAt = await getLastRunAt();
  // Business dates in Central time, not UTC (2026-12-16): a run late in the CT evening is past
  // midnight UTC, and the UTC "yesterday" would then be today's still-open CT business day.
  const now = new Date();
  const todayISO = centralBusinessDateISO(now);
  const lastClosedISO = centralLastClosedBusinessDateISO(now);
  const yesterdayMissing = yesterdayMissingPure(await readNewestDts(), lastClosedISO);
  const lateStores = yesterdayMissing ? [] : await readLateStores(lastClosedISO);
  if (!yesterdayMissing) for (const loc of await readLateRushes(lastClosedISO, now)) if (!lateStores.includes(loc)) lateStores.push(loc);
  const gate = await shouldSkipRun(supabase, lastRunAt, { yesterdayMissing, lateStores });
  if (gate.skip) {
    console.log(`[qsrsoft-mcp-pull] skipping -- ${gate.reason}${gate.pausedReason ? ` (${gate.pausedReason})` : ''}`);
    return;
  }

  const accessToken = await getFreshAccessToken();
  console.log('[qsrsoft-mcp-pull] obtained fresh access token');

  if (gate.reason === 'yesterday-missing') console.log(`[qsrsoft-mcp-pull] running -- ${lastClosedISO} not in both tables yet`);
  if (gate.reason === 'late-stores') console.log(`[qsrsoft-mcp-pull] running -- ${lastClosedISO} is missing ${lateStores.length} store(s): ${lateStores.join(', ')}`);
  const dates = pullDatesPure(lastClosedISO, gate.reason === 'late-stores' ? 1 : DAYS_BACK); // last closed CT business day back DAYS_BACK days — completed days only

  const tracker = makeOutcomeTracker('qsrsoft-mcp-pull');
  const requestedUnits = dates.map(d => `${d}`);
  const { coveredDates, totalTimeSliceSaved, totalServiceTimeSaved } = await pullDays(accessToken, dates, tracker);

  console.log(`[qsrsoft-mcp-pull] ✓ time_slice_summary: ${totalTimeSliceSaved} row(s) saved; service_time_stats: ${totalServiceTimeSaved} row(s) saved, across ${coveredDates.size}/${dates.length} day(s)`);

  // Speed by rush and this morning's picks (2027-01-01). Last, and on its own: if it fails, the daily totals above are already
  // saved. It still fails the run, so the failure is seen.
  let speedPickFailed = false;
  try {
    if (await speedPickOn(supabase)) {
      const r = await pullRushes({ db: supabase, callTool, token: accessToken, lastClosedISO, weeksBack: RUSH_WEEKS });
      const { data: stores, error } = await supabase.from('qsr_mcp_service_time_stats').select('loc').gte('dt', pullDatesPure(lastClosedISO, 7)[6]);
      if (error) throw new Error(error.message);
      const p = await savePicks({ db: supabase, asOf: todayISO, stores: [...new Set(stores.map(s => s.loc))] });
      console.log(`[qsrsoft-mcp-pull] ✓ speed by rush: ${r.days} day rows, ${r.weeks} week rows; picks saved ${p.saved}, already saved ${p.already}, numbers late ${p.late.length}`);
    }
  } catch (e) {
    speedPickFailed = true;
    console.error('[qsrsoft-mcp-pull] ✗ speed by rush:', e.message);
  }

  // Last, so a slow or failed wide read never holds up the day's numbers or the picks. Failed days count
  // toward the run's own failure limit, like any other day.
  const wide = wideDatesPure({ todayISO, lastClosedISO, reason: gate.reason, covered: coveredDates });
  let wideSaved = 0;
  if (wide.length) {
    const w = await pullDays(accessToken, wide, tracker);
    wideSaved = w.totalTimeSliceSaved + w.totalServiceTimeSaved;
    requestedUnits.push(...wide);
    console.log(`[qsrsoft-mcp-pull] ✓ weekly look back: ${wideSaved} row(s) over ${w.coveredDates.size}/${wide.length} older day(s)`);
  }

  const staleness = await checkStaleness(todayISO);

  const code = tracker.finalize({
    requestedUnits,
    totalSaved: totalTimeSliceSaved + totalServiceTimeSaved + wideSaved,
    formatRerun: () => 're-run the whole workflow — no per-day rerun flag exists yet',
  });
  if (code) process.exit(code);
  if (speedPickFailed) process.exit(1);
  if (staleness.stale) process.exit(1); // logged above; fail the run so sync-failure-watch.yml catches it
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch(err => {
    console.error('[qsrsoft-mcp-pull] fatal error:', err);
    process.exit(1);
  });
}
