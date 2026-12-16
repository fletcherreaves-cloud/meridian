// scripts/lib/drift-alert.mjs -- the pure logic behind the nightly drift alert
// (scripts/drift-alert.mjs, .github/workflows/drift-alert.yml). Owner-approved 2026-12-16, card
// req-1797442000001 "Nightly drift alert: app vs settled Operations Report".
//
// WHY: the check that caught the week's wrong numbers was the settled Operations Report compared store
// by store. This runs that check every night so the system finds a wrong number, not the owner.
//
// WHAT IS COMPARED, per closed store-day, per metric:
//   APP side     the value the screens show -- resolved by metric-source.js's own chains over rows read by
//                the app's own supabase.js loaders (never a re-implementation), plus WHICH source answered.
//   SETTLED side the NEWEST filed Operations Report export that covers that store-day (the owner uploads
//                cumulative month-to-date files; the email-parse job upserts them in uploaded_at order, so
//                "newest wins" is the same rule the stored tables follow, minus any direct database repair).
//
// INDEPENDENCE (owner decision 2, 2026-12-16): every comparison records the source the app used. When the
// app's source for that store-day IS a settled table (ops_sales_daily / ctrl_rows / ops_rows, or a DAR day the
// loader already reconciled to ops_sales_daily) the comparison proves nothing -- the two sides are the same
// numbers -- so it is counted as "not independent", never as a clean pass.
//
// Pure: no I/O, no clock reads except through the `now` argument.
import { sName } from '../../src/constants.js';

export const ISSUE_TITLE = 'Nightly drift alert: app vs settled Operations Report';
export const ISSUE_LABEL = 'drift-alert-baseline';
export const WINDOW_DAYS = 35;
export const TOP_N = 20;

// ── Metrics ───────────────────────────────────────────────────────────────────────────────────
// `app`      the METRIC_SOURCES key the screens read (src/engine/metric-source.js) -- nothing new is added there.
// `settled`  { table, field } on the parsed Operations Report export (same parser fields the stored tables use).
// `tol`      the card's match rule: dollars within $1, guest count exact, OEPE within 1 second.
// `positive` the settled value only counts when > 0 (parseOpsData turns a blank OEPE cell into 0).
//
// OEPE: the settled side is ops_rows.oepe, which parseOpsData reads from the report's "OEPE W/O Parked"
// column (the no-parked timing measure the owner named). DT Parked % lands in ops_rows.park and is not compared.
// All Net Sales: the app has no screen-level chain named for it; `cashSalesBase` is the chain whose own comment
// defines it as the All Net Sales dollars behind the cash over/short % (opsCashRows -> cash sheet -> glimpse ->
// opsSalesRows), so that is what the screens divide by and what is compared here.
export const METRICS = [
  { key: 'productSales', label: 'Product Net Sales', unit: '$', app: 'sales',         settled: { table: 'ops_sales_daily', field: 'productSales' }, tol: 1, positive: true },
  { key: 'allNetSales',  label: 'All Net Sales',     unit: '$', app: 'cashSalesBase', settled: { table: 'ops_sales_daily', field: 'allNetSales' },  tol: 1, positive: true },
  { key: 'guestCount',   label: 'Guest count',       unit: '',  app: 'gc',            settled: { table: 'ops_sales_daily', field: 'stwGc' },        tol: 0, positive: true },
  { key: 'oepeNoPark',   label: 'OEPE w/o Parked',   unit: 's', app: 'oepe',          settled: { table: 'ops_rows',        field: 'oepe' },         tol: 1, positive: true },
  { key: 'cashOverShort', label: 'Cash over/short',  unit: '$', app: 'cashOSAmt',     settled: { table: 'ctrl_rows',       field: 'cashOSAmt' },    tol: 1, positive: false },
];
export const METRIC_BY_KEY = Object.fromEntries(METRICS.map(m => [m.key, m]));

// App sources that ARE the settled tables (loader name on ds -> table). A day answered by one of these is
// the settled number read back, so it cannot confirm anything.
export const SETTLED_APP_SOURCES = { opsSalesRows: 'ops_sales_daily', ctrlRows: 'ctrl_rows', opsRows: 'ops_rows' };

// ── Accepted differences (owner decision 4, 2026-12-16) ───────────────────────────────────────
// Known, understood store-days. They are counted and listed on their own line and never alert. Each carries its
// reason so the list is a visible decision, not an omission. `to` omitted = a single day.
export const ACCEPTED_DIFFERENCES = [
  { loc: '5985',  from: '2026-11-11', to: '2026-11-13', reason: 'DAR report outlier days (GC off 12-17% vs the ledger; owner re-uploaded the same numbers). memory/finding-act-day-reconcile-ledger-2026-12-15.md' },
  { loc: '44689', from: '2026-11-16',                    reason: 'DAR report outlier day (GC off 30% vs the ledger). Same finding.' },
  { loc: '37566', from: '2025-12-05',                    reason: 'The 2025 DAR glitch day (stream $13,926 / 1,190 vs report $12,973 / 1,111). Outside the 35-day window today; listed so it stays accepted if the window ever reaches it.' },
];
export function acceptedReason(loc, date, list = ACCEPTED_DIFFERENCES) {
  const l = String(+loc);
  for (const a of list) {
    if (String(+a.loc) !== l) continue;
    if (date >= a.from && date <= (a.to || a.from)) return a.reason;
  }
  return null;
}

// ── Business days ─────────────────────────────────────────────────────────────────────────────
// The business day runs 4:00am -> 4:00am Central (CLAUDE.md). The runner is UTC, so the cutover is computed in
// America/Chicago explicitly; src/utils/date.js's businessDate() uses the process's own zone and would cut at
// 4am UTC (11pm Central the evening before).
const CT = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Chicago', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23' });
function ctParts(d) {
  const o = {};
  for (const p of CT.formatToParts(d)) o[p.type] = p.value;
  return o;
}
/** The OPEN business day's date ('YYYY-MM-DD') at `now`: Central time minus four hours. */
export function openBusinessDay(now = new Date()) {
  const p = ctParts(new Date(now.getTime() - 4 * 3600e3));
  return `${p.year}-${p.month}-${p.day}`;
}
const addDays = (ymd, n) => { const d = new Date(ymd + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
/** The last `n` CLOSED business days, oldest first. Today's open day is never included. */
export function closedBusinessDays(now = new Date(), n = WINDOW_DAYS) {
  const open = openBusinessDay(now);
  const out = [];
  for (let i = n; i >= 1; i--) out.push(addDays(open, -i));
  return out;
}

// ── One comparison ────────────────────────────────────────────────────────────────────────────
const isNum = v => typeof v === 'number' && Number.isFinite(v);
const r2 = v => (isNum(v) ? Math.round(v * 100) / 100 : null);

/**
 * Classify the app's source for one store-day.
 * @param {{source:string, field:string}|null} entry  metricSeriesWithSource's { value, source, field }
 * @param {string|null} reconciledSrc  qsrActSummaryRows row's `reconciled.src` for that store-day, if any
 */
export function classifyAppSource(entry, reconciledSrc = null) {
  if (!entry) return { label: 'none', independent: null };
  const { source, field } = entry;
  if (SETTLED_APP_SOURCES[source]) return { label: `${SETTLED_APP_SOURCES[source]} (${source}.${field})`, independent: false };
  if (source === 'qsrActSummaryRows' && reconciledSrc === 'ops_sales_daily') {
    return { label: `qsr_daily_activity_rollup day reconciled to ops_sales_daily (${source}.${field})`, independent: false };
  }
  if (source === 'qsrActSummaryRows' && reconciledSrc) return { label: `${source}.${field} (day reconciled to ${reconciledSrc})`, independent: true };
  return { label: source === 'derived' ? `derived (${field})` : `${source}.${field}`, independent: true };
}

/**
 * Compare one store-day for one metric. Returns null when the settled export has no usable value (nothing to
 * compare against). Otherwise:
 *   status 'match'     app is within tolerance of the report
 *   status 'differs'   app shows a number outside tolerance
 *   status 'app-blank' the report has a number and the app shows none
 * `independent` is carried through; a non-independent match is NOT a pass (see summarize()).
 */
export function compareStoreDay(metric, appEntry, settledValue, reconciledSrc = null) {
  if (!isNum(settledValue) || (metric.positive && !(settledValue > 0))) return null;
  const { label, independent } = classifyAppSource(appEntry, reconciledSrc);
  const appValue = appEntry && isNum(appEntry.value) ? appEntry.value : null;
  let status;
  if (appValue == null) status = 'app-blank';
  else status = Math.abs(appValue - settledValue) <= metric.tol + 1e-9 ? 'match' : 'differs';
  return {
    status, appValue, settledValue,
    delta: appValue == null ? null : appValue - settledValue,
    appSource: label, independent: appEntry ? independent : null,
  };
}

/** Stable identity of one difference across runs. */
export const driftKey = (loc, date, metricKey) => `${String(+loc)}|${date}|${metricKey}`;

/**
 * Per-metric counts, disjoint: compared = cleanPass + notIndependent + differs + appBlank + accepted.
 * `cleanPass` is an INDEPENDENT match only; a match whose app source is the settled table is `notIndependent`
 * ("the same numbers read back", proves nothing), never a pass. A non-independent day that still differs is a
 * difference (and its line carries the "not independent" tag).
 */
export function summarize(results) {
  const out = Object.fromEntries(METRICS.map(m => [m.key, { compared: 0, cleanPass: 0, notIndependent: 0, differs: 0, appBlank: 0, accepted: 0 }]));
  for (const r of results) {
    const s = out[r.metric];
    s.compared++;
    if (r.accepted) s.accepted++;
    else if (r.status === 'differs') s.differs++;
    else if (r.status === 'app-blank') s.appBlank++;
    else if (r.independent === false) s.notIndependent++;
    else s.cleanPass++;
  }
  return out;
}

/** The differences that count (not accepted, not matching). */
export const driftRows = results => results.filter(r => !r.accepted && r.status !== 'match');

// ── Baseline (GitHub-issue body, same pattern as stream-reconciliation) ───────────────────────
const MARK_A = '<!-- DRIFT_BASELINE';
const MARK_B = '-->';

/** results -> { key: [appValue, settledValue] } for the drift set only. */
export function driftMap(results) {
  const m = {};
  for (const r of driftRows(results)) m[driftKey(r.loc, r.date, r.metric)] = [r2(r.appValue), r2(r.settledValue)];
  return m;
}
// GitHub caps an issue body at 65,536 characters. A pathological night (thousands of differences) would blow past
// it and lose the baseline, so past this size the baseline keeps the KEYS only (value changes on a still-differing
// store-day then go unnoticed, which is fine: only new / cleared store-days ever comment).
export const BASELINE_MAX_CHARS = 50000;
export function buildBaselineBlock(measuredAt, window, map) {
  let drifts = map;
  if (JSON.stringify(map).length > BASELINE_MAX_CHARS) drifts = Object.fromEntries(Object.keys(map).map(k => [k, null]));
  return `${MARK_A}\n${JSON.stringify({ v: 1, measuredAt, from: window.from, to: window.to, drifts })}\n${MARK_B}`;
}
export function parseBaselineFromBody(body) {
  if (!body) return null;
  const a = body.indexOf(MARK_A);
  if (a === -1) return null;
  const b = body.indexOf(MARK_B, a);
  if (b === -1) return null;
  try { const j = JSON.parse(body.slice(a + MARK_A.length, b).trim()); return j && j.drifts ? j : null; } catch { return null; }
}

/**
 * New vs cleared differences against the last baseline. A key whose date has rolled out of the current window is
 * dropped silently (it is not "cleared"). Value changes on a still-differing key update the baseline without a
 * comment: the store-day is neither new nor cleared.
 * @returns {{first:boolean, added:string[], cleared:string[], unchanged:number, changed:number}}
 */
export function diffAgainstBaseline(currentMap, previous, window) {
  if (!previous) return { first: true, added: Object.keys(currentMap), cleared: [], unchanged: 0, changed: 0 };
  const prev = previous.drifts || {};
  const added = [], cleared = [];
  let unchanged = 0, changed = 0;
  for (const k of Object.keys(currentMap)) {
    if (!(k in prev)) added.push(k);
    else if (prev[k] == null || (prev[k][0] === currentMap[k][0] && prev[k][1] === currentMap[k][1])) unchanged++;
    else changed++;
  }
  for (const k of Object.keys(prev)) {
    const date = k.split('|')[1];
    if (date < window.from || date > window.to) continue;
    if (!(k in currentMap)) cleared.push(k);
  }
  return { first: false, added, cleared, unchanged, changed };
}

// ── Comment text ──────────────────────────────────────────────────────────────────────────────
const fmtVal = (m, v) => {
  if (v == null) return 'blank';
  if (m.unit === '$') return (v < 0 ? '-$' : '$') + Math.abs(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  if (m.unit === 's') return `${Math.round(v * 100) / 100}s`;
  return Math.round(v * 100) / 100 === Math.round(v) ? String(Math.round(v)) : String(Math.round(v * 100) / 100);
};
// sName() already reads "<loc> — <name>" for a known store and the bare loc otherwise.
const storeLabel = loc => sName(String(+loc)) || String(+loc);

/** One difference as a line: store, date, metric, both values, and the source the app used. */
export function describeDrift(r) {
  const m = METRIC_BY_KEY[r.metric];
  const delta = r.delta == null ? 'app blank' : `diff ${r.delta >= 0 ? '+' : '-'}${fmtVal(m, Math.abs(r.delta)).replace(/^-/, '')}`;
  const ind = r.independent === false ? ' [not independent: the app read the settled table]' : '';
  return `store ${storeLabel(r.loc)} | ${r.date} | ${m.label} | app ${fmtVal(m, r.appValue)} vs report ${fmtVal(m, r.settledValue)} | ${delta} | app source: ${r.appSource}${ind}`;
}

/** Size of a difference as a fraction of the report value, so dollars, guests and seconds rank together. */
export const relSize = r => (r.appValue == null ? 1 : Math.abs(r.delta) / Math.max(Math.abs(r.settledValue), 1));

export function largest(rows, n = TOP_N) {
  return rows.slice().sort((a, b) => relSize(b) - relSize(a) || (a.date < b.date ? 1 : -1)).slice(0, n);
}

function countsTable(summary) {
  const lines = ['| Metric | Compared | Clean pass (independent) | Not independent | Differ | App blank | Accepted |', '|---|---:|---:|---:|---:|---:|---:|'];
  for (const m of METRICS) {
    const s = summary[m.key];
    lines.push(`| ${m.label} | ${s.compared} | ${s.cleanPass} | ${s.notIndependent} | ${s.differs} | ${s.appBlank} | ${s.accepted} |`);
  }
  return lines.join('\n');
}
export { countsTable };

/**
 * The issue comment. First run: per-metric counts + the TOP_N largest + the full list (collapsed, trimmed to fit
 * GitHub's comment size, with the run's artifact holding it all). Later runs: only what is new or cleared.
 */
export function buildComment({ results, summary, diff, window, measuredAt, runUrl, accepted = [], maxChars = 60000 }) {
  const byKey = new Map(results.map(r => [driftKey(r.loc, r.date, r.metric), r]));
  const drift = driftRows(results);
  const head = [];
  head.push(`**Drift check ${measuredAt}** -- last ${window.days} closed business days (${window.from} to ${window.to}), report = newest filed Operations Report per store-day.`);
  head.push('');
  head.push(countsTable(summary));
  head.push('');
  head.push(`Store-days that differ now: **${new Set(drift.map(r => r.loc + '|' + r.date)).size}** (${drift.length} metric differences). "Not independent" = the app's own source for that store-day was the settled table, so it is not counted as a pass.`);
  if (accepted.length) head.push(`Accepted (known, not alerting): ${accepted.length} -- ${[...new Set(accepted.map(a => `${a.loc} ${a.date}`))].slice(0, 12).join(', ')}${accepted.length > 12 ? ', ...' : ''}.`);
  head.push('');
  if (diff.first) {
    head.push(`**First run.** The ${Math.min(TOP_N, drift.length)} largest differences (by size relative to the report value):`);
    head.push('');
    for (const r of largest(drift)) head.push(`- ${describeDrift(r)}`);
  } else {
    if (diff.added.length) {
      head.push(`**New since last run (${diff.added.length}):**`);
      head.push('');
      for (const k of diff.added.slice(0, 60)) { const r = byKey.get(k); if (r) head.push(`- ${describeDrift(r)}`); }
      if (diff.added.length > 60) head.push(`- ...and ${diff.added.length - 60} more (full list in the run artifact).`);
      head.push('');
    }
    if (diff.cleared.length) {
      head.push(`**Cleared since last run (${diff.cleared.length}):** ${diff.cleared.slice(0, 40).map(k => { const [l, d, m] = k.split('|'); return `store ${storeLabel(l)} ${d} ${METRIC_BY_KEY[m]?.label || m}`; }).join('; ')}${diff.cleared.length > 40 ? `; ...and ${diff.cleared.length - 40} more` : ''}.`);
    }
  }
  head.push('');
  if (runUrl) head.push(`Full list: attached to the run (artifact \`drift-report\`): ${runUrl}`);
  let text = head.join('\n');
  // The complete current list, collapsed, as much as fits.
  const full = drift.slice().sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : a.loc - b.loc));
  const lines = [];
  let used = text.length + 200;
  for (const r of full) { const l = `- ${describeDrift(r)}`; if (used + l.length + 1 > maxChars) break; lines.push(l); used += l.length + 1; }
  if (lines.length) {
    text += `\n\n<details><summary>Every store-day that differs now (${lines.length}${lines.length < full.length ? ` of ${full.length}, rest in the artifact` : ''})</summary>\n\n${lines.join('\n')}\n\n</details>`;
  }
  return text + '\n\n---\n_Generated by [Claude Code](https://claude.ai/code) -- drift-alert (read-only; nothing was changed)_';
}

/** Issue body = human summary + the hidden baseline JSON. */
export function buildIssueBody({ summary, window, measuredAt, map }) {
  return `Nightly comparison of what the app shows against the newest filed Operations Report, store by store and day by day.\n\n` +
    `Last run ${measuredAt}; window ${window.from} to ${window.to}.\n\n${countsTable(summary)}\n\n` +
    `${buildBaselineBlock(measuredAt, window, map)}\n\n` +
    `_Updated automatically by \`scripts/drift-alert.mjs\`. A comment is posted only when a store-day newly differs or an old difference clears. See \`memory/plan-drift-alert-2026-12-16.md\`._`;
}
