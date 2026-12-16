#!/usr/bin/env node
// scripts/drift-alert.mjs -- nightly drift alert: what the app shows vs the settled Operations Report.
// Owner-approved 2026-12-16 (card req-1797442000001). Pure logic: scripts/lib/drift-alert.mjs.
//
// WHAT IT DOES, in order:
//   1. Reads the app side with the app's OWN loaders (src/lib/supabase.js, run in Node with env passed in --
//      the one guard that made that possible is the `import.meta.env` fallback at the top of that file) and
//      resolves each metric with metric-source.js's own `metricSeriesWithSource`, so the value AND the source
//      that answered are exactly what a screen would use. Nothing is re-implemented.
//   2. Reads the settled side from the Operations Report FILES themselves (pending_reports -> storage), parsed
//      with the app's parsers, newest filed export wins per store-day. The settled tables (ops_sales_daily /
//      ops_rows / ctrl_rows) are checked against those same files too, with src/engine/export-verify.js's
//      diffExportAgainstStored (reused, not re-written), because a direct repair of a table inside the 4-day
//      email-parse window reverts within 30 minutes unless a corrected export is filed.
//   3. Compares the last 35 CLOSED business days (today's open day is never counted), store by store.
//      Match rule: dollars within $1, guest count exact, OEPE within 1 second.
//   4. Records the source the app used for every comparison. Where that source is the settled table itself the
//      comparison is counted "not independent" -- never a clean pass.
//   5. Posts to ONE GitHub issue (baseline in its body, same pattern as stream-reconciliation): a comment only
//      when a store-day newly differs or an old difference clears. A run with no change posts nothing.
//
// READ-ONLY: never writes Supabase, never changes a metric source/chain/panel, never dispatches a pull.
//
// Flags / env:  --dry-run (or DRIFT_DRY_RUN=1) compute + write files, no GitHub calls.
//               DRIFT_OUT_DIR   where drift-report.{json,csv} go (default ./drift-out)
//               DRIFT_WINDOW_DAYS  default 35
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createClient } from '@supabase/supabase-js';
import * as XLSX from 'xlsx';
import { ensureParsersXLSXReady, parseOpsData, parseOpsSalesData, parseCtrlData, opsReportIsDaily } from '../src/parsers/index.js';
import { diffExportAgainstStored, dateKey } from '../src/engine/export-verify.js';
import { unpadLoc } from '../src/constants.js';
import {
  METRICS, WINDOW_DAYS, ISSUE_TITLE, ISSUE_LABEL, acceptedReason,
  closedBusinessDays, compareStoreDay, summarize, driftRows, driftMap, diffAgainstBaseline,
  parseBaselineFromBody, buildComment, buildIssueBody,
} from './lib/drift-alert.mjs';
import { ensureLabel, findIssue, createIssue, updateIssueBody, commentOnIssue } from './stream-reconciliation.mjs';

const DRY = process.argv.includes('--dry-run') || process.env.DRIFT_DRY_RUN === '1';
const DAYS = Number(process.env.DRIFT_WINDOW_DAYS || WINDOW_DAYS);
const OUT_DIR = process.env.DRIFT_OUT_DIR || 'drift-out';
const EXPORT_BUCKETS = { manual: 'reports' };   // pending_reports.source 'manual' lives in 'reports'; everything else in 'qsr-reports' (same rule as qsrsoft-email-parse.mjs bucketFor)
const bucketFor = p => EXPORT_BUCKETS[p.source] || 'qsr-reports';

// ── settled side: the newest filed export per store-day ───────────────────────────────────────
export async function loadNewestExports(sb, days) {
  const from = days[0], to = days[days.length - 1];
  const { data: files, error } = await sb.from('pending_reports')
    .select('filename,storage_path,source,uploaded_at').eq('report_type', 'ops_report')
    .gte('uploaded_at', from).order('uploaded_at', { ascending: true });
  if (error) throw new Error(`pending_reports read failed: ${error.message}`);
  await ensureParsersXLSXReady();
  const inWin = d => d >= from && d <= to;
  const best = { ops_sales_daily: new Map(), ops_rows: new Map(), ctrl_rows: new Map() };
  const meta = { files: 0, skipped: [], failed: [] };
  for (const f of files || []) {          // oldest first: a later file overwrites an earlier one
    try {
      const { data: blob, error: dl } = await sb.storage.from(bucketFor(f)).download(f.storage_path);
      if (dl || !blob) { meta.failed.push(`${f.filename}: ${dl?.message || 'no data'}`); continue; }
      const wb = XLSX.read(Buffer.from(await blob.arrayBuffer()), { type: 'buffer' });
      if (!opsReportIsDaily(wb)) { meta.skipped.push(f.filename); continue; }   // period summary: never trusted per-day
      meta.files++;
      const put = (table, rows) => {
        for (const r of rows || []) {
          if (!r || r.loc == null || !r.date) continue;
          const d = dateKey(r.date);
          if (!inWin(d)) continue;
          best[table].set(`${unpadLoc(r.loc)}|${d}`, { ...r, loc: unpadLoc(r.loc), _file: f.filename, _uploadedAt: f.uploaded_at });
        }
      };
      put('ops_sales_daily', parseOpsSalesData(wb));
      put('ops_rows', parseOpsData(wb));
      put('ctrl_rows', parseCtrlData(wb));
    } catch (e) { meta.failed.push(`${f.filename}: ${e.message}`); }
  }
  return { best, meta };
}

// ── app side: the app's own loaders, in Node ──────────────────────────────────────────────────
export async function loadAppDs(sup, lookback) {
  const { aggregateLifelenzDarDaily } = await import('../src/engine/lifelenz-dar-daily.js');
  const { aggregateDarManualDaily } = await import('../src/engine/dar-manual-daily.js');
  const t = {};
  const step = async (k, f) => { const t0 = Date.now(); try { const v = await f(); t[k] = Date.now() - t0; return v; } catch (e) { console.warn(`[drift] loader ${k} failed: ${e.message}`); t[k] = 'failed'; return []; } };
  // Same loaders, same windows-by-days the app's startup stages use. Sources the five chains read, and only those.
  const ds = {
    qsrActSummaryRows: await step('qsrAct', () => sup.loadQsrActSummary(lookback)),
    glimpseRows: await step('glimpse', () => sup.loadGlimpse(lookback)),
    cashRows: await step('cash', () => sup.loadCash(lookback)),
    opsCashRows: await step('opsCash', () => sup.loadOpsCashSheet(lookback)),
    opsServiceRows: await step('opsSvc', () => sup.loadOpsServiceStats(lookback)),
    qsrMcpServiceTimeStatsRows: await step('mcp', () => sup.loadQsrMcpServiceTimeStats({ daysBack: lookback })),
    lifelenzDarDailyRows: aggregateLifelenzDarDaily(await step('lifelenzDar', () => sup.loadLifeLenzDar({ daysBack: lookback }))),
    laborRows: await step('labor', () => sup.loadLaborRows(lookback)),
    darManualDailyRows: aggregateDarManualDaily(await step('darManual', () => sup.loadDarManual(lookback))),
    opsRows: await step('ops', () => sup.loadOpsRows(lookback)),
    opsSalesRows: await step('opsSales', () => sup.loadOpsSalesDaily(lookback)),
    ctrlRows: await step('ctrl', () => sup.loadCtrlRows(lookback)),
  };
  return { ds, timings: t };
}

// ── the comparison ────────────────────────────────────────────────────────────────────────────
export function runComparison({ ds, best, days, metricSeriesWithSource, now }) {
  const from = days[0], to = days[days.length - 1];
  const range = { s: from, e: to };
  // Which qsrActSummaryRows days the loader already reconciled to a settled report (provenance for independence).
  const reconciled = new Map();
  for (const r of ds.qsrActSummaryRows || []) if (r.reconciled?.src) reconciled.set(`${unpadLoc(r.loc)}|${dateKey(r.date)}`, r.reconciled.src);
  const locs = new Set();
  for (const m of Object.values(best)) for (const k of m.keys()) locs.add(k.split('|')[0]);
  const results = [];
  for (const loc of [...locs].sort((a, b) => a - b)) {
    for (const metric of METRICS) {
      const series = metricSeriesWithSource(ds, loc, range, metric.app);
      for (const date of days) {
        const settledRow = best[metric.settled.table].get(`${loc}|${date}`);
        if (!settledRow) continue;
        const c = compareStoreDay(metric, series[date] || null, settledRow[metric.settled.field], reconciled.get(`${loc}|${date}`) || null);
        if (!c) continue;
        const acc = acceptedReason(loc, date);
        results.push({ loc, date, metric: metric.key, ...c, accepted: acc ? true : false, acceptedReason: acc || undefined, settledFile: settledRow._file });
      }
    }
  }
  return results;
}

// settled TABLES vs the newest export (export-verify's diff, restricted to the compared fields)
export function tableVsExport({ ds, best }) {
  const fieldsOf = table => METRICS.filter(m => m.settled.table === table).map(m => m.settled.field);
  const stored = { ops_sales_daily: ds.opsSalesRows || [], ops_rows: ds.opsRows || [], ctrl_rows: ds.ctrlRows || [] };
  const out = {};
  for (const table of Object.keys(best)) {
    const fields = fieldsOf(table);
    const slim = r => { const o = { loc: r.loc, date: r.date }; for (const f of fields) if (typeof r[f] === 'number') o[f] = r[f]; return o; };
    const exp = [...best[table].values()].map(slim);
    const keys = new Set(exp.map(r => `${unpadLoc(r.loc)}|${dateKey(r.date)}`));
    const sto = stored[table].map(slim).filter(r => keys.has(`${unpadLoc(r.loc)}|${dateKey(r.date)}`));
    out[table] = diffExportAgainstStored(table, exp, sto);
  }
  return out;
}

const csvCell = v => { const s = v == null ? '' : String(v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
export function toCsv(rows) {
  const head = ['store', 'date', 'metric', 'status', 'app_value', 'report_value', 'delta', 'app_source', 'independent', 'accepted', 'report_file'];
  return [head.join(','), ...rows.map(r => [r.loc, r.date, r.metric, r.status, r.appValue, r.settledValue, r.delta, r.appSource, r.independent, r.accepted, r.settledFile].map(csvCell).join(','))].join('\n');
}

async function main() {
  process.env.TZ = 'UTC';   // loaders build local-midnight Dates and metric-source keys them by toISOString: keep both in one zone
  const url = process.env.VITE_SUPABASE_URL, key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) { console.error('[drift] missing VITE_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY'); process.exit(1); }
  const token = process.env.GITHUB_TOKEN;
  const [owner, repo] = (process.env.GITHUB_REPOSITORY || '').split('/');
  if (!DRY && (!token || !owner || !repo)) { console.error('[drift] missing GITHUB_TOKEN or GITHUB_REPOSITORY -- cannot record/compare the baseline (use --dry-run to compute only)'); process.exit(1); }

  // The app's loaders read VITE_SUPABASE_*; hand them the service key (it bypasses RLS, so every store is visible).
  process.env.VITE_SUPABASE_ANON_KEY = key;
  const sup = await import('../src/lib/supabase.js');
  const { metricSeriesWithSource } = await import('../src/engine/metric-source.js');
  const sb = createClient(url, key, { auth: { persistSession: false } });

  const now = new Date();
  const days = closedBusinessDays(now, DAYS);
  const window = { from: days[0], to: days[days.length - 1], days: days.length };
  const t0 = Date.now();
  const { best, meta } = await loadNewestExports(sb, days);
  console.log(`[drift] settled side: ${meta.files} daily export file(s) parsed; ${meta.skipped.length} period-summary skipped; ${meta.failed.length} failed`);
  for (const f of meta.failed) console.warn(`[drift]   export problem: ${f}`);
  // Never alert off a half-read settled side: a failed export download would look like "nothing to compare".
  if (meta.failed.length) { console.error('[drift] aborting: an Operations Report export could not be read, so the settled side is incomplete'); process.exit(1); }
  if (![...best.ops_sales_daily.values()].length) { console.error('[drift] aborting: no Operations Report store-days found in the window'); process.exit(1); }

  const lookback = Math.ceil((now - new Date(window.from + 'T00:00:00Z')) / 86400000) + 5;
  const { ds, timings } = await loadAppDs(sup, lookback);
  console.log(`[drift] app side loaded in ${Date.now() - t0}ms total`, JSON.stringify(timings));

  const results = runComparison({ ds, best, days, metricSeriesWithSource, now });
  const summary = summarize(results);
  const drift = driftRows(results);
  const accepted = results.filter(r => r.accepted && r.status !== 'match');
  const tables = tableVsExport({ ds, best });
  const map = driftMap(results);
  const measuredAt = now.toISOString();

  mkdirSync(OUT_DIR, { recursive: true });
  writeFileSync(join(OUT_DIR, 'drift-report.json'), JSON.stringify({ measuredAt, window, summary, tableVsExport: Object.fromEntries(Object.entries(tables).map(([k, v]) => [k, { compared: v.compared, matched: v.matched, mismatches: v.mismatches.length, missingInStored: v.missingInStored.length }])), drift, accepted }, null, 1));
  writeFileSync(join(OUT_DIR, 'drift-report.csv'), toCsv(results.filter(r => r.status !== 'match' || r.accepted)));

  console.log(`[drift] window ${window.from} .. ${window.to} (${window.days} closed days)`);
  for (const m of METRICS) { const s = summary[m.key]; console.log(`[drift]   ${m.label}: compared ${s.compared}, clean pass ${s.cleanPass}, not independent ${s.notIndependent}, differ ${s.differs}, app blank ${s.appBlank}, accepted ${s.accepted}`); }
  for (const [t, v] of Object.entries(tables)) console.log(`[drift]   table ${t} vs newest export: compared ${v.compared}, matched ${v.matched}, differing ${new Set(v.mismatches.map(x => x.loc + x.date)).size}, missing in table ${v.missingInStored.length}`);
  console.log(`[drift] differences: ${drift.length} (store-days: ${new Set(drift.map(r => r.loc + '|' + r.date)).size})`);

  if (DRY) { console.log('[drift] --dry-run: no GitHub calls made'); return; }

  const runUrl = process.env.GITHUB_SERVER_URL && process.env.GITHUB_RUN_ID ? `${process.env.GITHUB_SERVER_URL}/${process.env.GITHUB_REPOSITORY}/actions/runs/${process.env.GITHUB_RUN_ID}` : null;
  const out = await publishDrift({ results, summary, window, measuredAt, runUrl, accepted, gh: { token, owner, repo } });
  console.log(out.commented
    ? `[drift] commented on issue #${out.number}: ${out.diff.first ? 'first run' : `${out.diff.added.length} new, ${out.diff.cleared.length} cleared`}`
    : `[drift] nothing new or cleared (${out.diff.unchanged} unchanged, ${out.diff.changed} changed in value) -- no comment`);
}

// Baseline + comment. Exported with an injectable fetch so a test drives the real orchestration against an in-memory
// GitHub. A comment is posted only when a store-day newly differs or an old difference clears; the first run with
// nothing to report, and every run that matches the last baseline, post nothing.
export async function publishDrift({ results, summary, window, measuredAt, runUrl, accepted = [], gh }) {
  const drift = driftRows(results);
  const map = driftMap(results);
  const existing = await findIssue({ ...gh, label: ISSUE_LABEL, title: ISSUE_TITLE });
  const previous = existing ? parseBaselineFromBody(existing.body) : null;
  const diff = diffAgainstBaseline(map, previous, window);
  const body = buildIssueBody({ summary, window, measuredAt, map });
  if (body.length > 65000) console.warn(`[drift] issue body is ${body.length} chars; GitHub's limit is 65536`);
  let number = existing?.number;
  if (!existing) {
    await ensureLabel({ ...gh, label: ISSUE_LABEL, description: 'Nightly app-vs-Operations-Report drift baseline (read-only)' });
    const made = await createIssue({ ...gh, label: ISSUE_LABEL, title: ISSUE_TITLE, body });
    number = made?.number;
  } else {
    await updateIssueBody({ ...gh, number, body, reopen: existing.state === 'closed' });
  }
  const worth = diff.first ? (drift.length > 0 || accepted.length > 0) : (diff.added.length > 0 || diff.cleared.length > 0);
  if (worth && number) {
    await commentOnIssue({ ...gh, number, body: buildComment({ results, summary, diff, window, measuredAt, runUrl, accepted }) });
    return { commented: true, number, diff };
  }
  return { commented: false, number, diff };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().then(() => process.exit(0)).catch(err => { console.error('[drift] fatal:', err); process.exit(1); });   // explicit exit: the app's Supabase client keeps timers alive
}
