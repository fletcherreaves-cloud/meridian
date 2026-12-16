// @ts-nocheck
// Performance Trends -- owner request 2026-09-14: "Current MTD (completed days only) / Last
// complete month / Two months back", one table for All locations, plus OK/FL breakouts,
// sortable by Top/Bottom 25%/50%, reusable for Labor %, FOB % and every other primary metric.
// Meant to live inside Meridian as a real, regenerate-any-time panel -- the source for an email
// communication, not a one-off export. Print/CSV follow the same printHtml pattern smart-
// targets.js and the One-Pager panels already use (see utils/print-html.js).
import * as React from 'react';
import { STORE_NAMES, INV_ORG_COORDS, sNameC, activeStoreLocs, lazyRoster } from '../constants.js';
import { RoutePanelShell } from '../components/ModalShell.js';
import { LocationSelector, buildLocationHierarchy, locationSelectorLocs, locationScopeLabel, useCustomLocationGroups, DateRangeControl, resolveDatePreset, MTD_PRESET, MONTH_END_PRESET } from '../components/PanelControls.js';
import { lastClosedBusinessDay } from '../utils/date.js';
import { escapeHtml } from '../utils/fmt.js';
import { InfoIcon } from '../engine/forecast.js';
import { loadQsrActSummary, loadOpsLaborSummary, loadQsrFob, loadOpsCashSheet, loadSettledSalesRows } from '../lib/supabase.js';
import {
  TREND_REPORT_METRICS, findTrendMetric, fmtTrendValue, trendReportPeriods,
  computeTrendReport, rankFilterRows, RANK_MODES, scopeSummaryPeriods, computeScopeSummary,
  scopeSummaryFetchDaysBack, fmtCompPct, summaryAsOfBounds, validSummaryAsOf,
} from '../engine/trend-report.js';

const h = React.createElement;
const div = (p, ...c) => h('div', p, ...c);
const span = (p, ...c) => h('span', p, ...c);
const btn = (p, ...c) => h('button', p, ...c);
// Fallback only -- used when no `stores` prop is given at all (e.g. a caller/test that predates
// the prop), never when a real, deliberately-narrowed (including empty) array is passed.
const _FULL_STORES_FALLBACK = lazyRoster(() => activeStoreLocs().map(loc => ({ loc })));

// Email Summary's "As of" control = the shared DateRangeControl's two quick picks (resolved through the shared
// resolveDatePreset, so the 4am business-day cutover lives in one place) + ONE single-date input. Email Summary uses
// only an END date -- the month rows are fixed (3 trailing complete months + the as-of month through the as-of day) --
// so a start/end Custom range is the wrong shape (and the shared control's Apply stays disabled when only the end is
// edited, s<=e). There are deliberately NO 14D/28D/60D/90D presets: trailing windows all end on the same last closed
// day, so each would give the identical table, a control that looks live and is not (the v6.118 confusion). Picks:
//   MTD             -> as-of = last closed business day (the default; the old output exactly)
//   Last month-end  -> as-of = last day of the most recent completed month (that month is the final row, complete)
//   date input      -> as-of = that day (must be a closed day, validSummaryAsOf)
const SUMMARY_DATE_PRESETS = [MTD_PRESET, MONTH_END_PRESET];

const _pillStyle = (active) => ({
  padding: '4px 12px', borderRadius: 'var(--r)',
  border: '.5px solid ' + (active ? 'rgba(245,158,11,.4)' : 'var(--bdr)'),
  background: active ? 'var(--adim)' : 'transparent',
  color: active ? 'var(--amber)' : 'var(--text2)',
  fontSize: '11px', fontWeight: active ? 700 : 400, cursor: 'pointer',
});

// A 3-point trend line (two-months-back -> last-month -> current MTD), styled consistently with
// trends.js's own TrendSparkline (same dimensions/stroke approach) -- each panel that needs a
// tiny inline trendline hand-rolls its own to this shared visual language rather than pulling
// chart.js into the eager bundle just for 3 points.
//
// `points` carries a PER-DAY PACE value (computeTrendReport's own `pace`), not a raw period
// total -- owner-reported bug, 2026-10-14: Current MTD is a shorter period (13 days, "completed
// days only") than the two full-month periods beside it, so plotting raw totals made this line
// (and its red/green color, which compares the last two points directly) look like a bad month
// almost every time regardless of actual daily performance. A native <title> tooltip says so
// explicitly so this isn't silently mis-read as "sales collapsed" again.
function MiniTrend({ points, direction }) {
  const pts = (points || []).filter(p => p.value != null);
  if (pts.length < 2) return null;
  const W = 140, H = 40, pad = 6;
  const vals = pts.map(p => p.value);
  const minY = Math.min(...vals), maxY = Math.max(...vals);
  const range = maxY - minY || 1;
  const xStep = (W - pad * 2) / (pts.length - 1);
  const xs = pts.map((_, i) => pad + i * xStep);
  const yCoord = v => H - pad - ((v - minY) / range) * (H - pad * 2);
  const poly = pts.map((p, i) => `${xs[i].toFixed(1)},${yCoord(p.value).toFixed(1)}`).join(' ');
  const lastUp = pts[pts.length - 1].value > pts[pts.length - 2].value;
  const goodUp = direction === 'higher' ? lastUp : direction === 'lower' ? !lastUp : null;
  const col = goodUp == null ? 'var(--amber)' : goodUp ? '#10b981' : '#ef4444';
  return h('svg', { width: W, height: H, style: { display: 'block' } },
    h('title', null, 'Average per-day pace, two months back → last month → current MTD — not raw period totals, so a shorter MTD-so-far window compares fairly against two full months.'),
    h('polyline', { points: poly, fill: 'none', stroke: col, strokeWidth: 1.75, strokeLinejoin: 'round' }),
    ...xs.map((x, i) => h('circle', { key: i, cx: x, cy: yCoord(vals[i]), r: i === xs.length - 1 ? 3 : 2, fill: col, opacity: i === xs.length - 1 ? 1 : .55 })),
  );
}

function RankBadge({ pct }) {
  if (pct == null) return null;
  const col = pct >= 75 ? '#10b981' : pct >= 50 ? '#84cc16' : pct >= 25 ? '#f97316' : '#ef4444';
  return span({ style: { fontSize: 9, fontWeight: 700, color: col, minWidth: 30, display: 'inline-block' } }, pct + '%ile');
}

// Column sort for the per-store table -- independent of `rank`/`pct` (which stay the metric's
// own best-to-worst ordering, computed once by withRanks and never recomputed here). Clicking a
// header re-orders the DISPLAYED rows only.
const SORT_KEYS = {
  rank: r => r.rank,
  loc: r => Number(r.loc),
  name: r => sNameC(r.loc),
  value: r => r.value,
  pct: r => r.pct ?? -1,
};
function sortRows(rows, sort) {
  if (!sort) return rows;
  const getKey = SORT_KEYS[sort.col];
  const mul = sort.dir === 'asc' ? 1 : -1;
  return [...rows].sort((a, b) => {
    const av = getKey(a), bv = getKey(b);
    if (av < bv) return -1 * mul;
    if (av > bv) return 1 * mul;
    return 0;
  });
}
function SortableTh({ col, label, align, sort, onSort }) {
  const active = sort?.col === col;
  return h('th', {
    onClick: () => onSort(col),
    style: {
      textAlign: align || 'left', padding: '6px 10px', color: active ? 'var(--amber)' : 'var(--text3)',
      fontSize: 10, cursor: 'pointer', userSelect: 'none', whiteSpace: 'nowrap',
    },
  }, label, active ? (sort.dir === 'asc' ? ' ▲' : ' ▼') : '');
}

// The "All Locations | Top 25% | Top 50% | Bottom 50% | Bottom 25%" control is NOT a location
// picker -- it is a RANKING filter on the per-store rows already inside the chosen location scope
// (rankFilterRows keeps the stores whose percentile for this metric falls in the chosen band).
// Owner, live 2026-12-15: it read as a second location picker ("there are 2 location pickers on
// this panel"), mostly because its first pill was literally labelled "All Locations" and it sat
// in the header row next to the real picker, in the same pill style. Now: a labelled "Show:"
// segmented control in the table toolbar (one joined group, not loose pills), with the first
// option reading "All ranks". The engine's RANK_MODES ids/labels are untouched; only the label
// shown here differs.
const RANK_LABEL = { all: 'All ranks' };
function RankFilter({ rankMode, setRankMode, scopeLabel }) {
  return div({ 'data-rank-filter': 'true', style: { display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' } },
    span({ style: { fontSize: 10, fontWeight: 700, color: 'var(--text3)', textTransform: 'uppercase', letterSpacing: '.04em' } }, 'Show:'),
    div({ role: 'group', 'aria-label': 'Filter stores by rank', style: { display: 'inline-flex', border: '.5px solid var(--bdr)', borderRadius: 'var(--r)', overflow: 'hidden', maxWidth: '100%', flexWrap: 'wrap' } },
      ...RANK_MODES.map((rm, i) => btn({
        key: rm.id, type: 'button', 'aria-pressed': rankMode === rm.id, onClick: () => setRankMode(rm.id),
        style: {
          padding: '4px 11px', border: 'none', borderLeft: i ? '.5px solid var(--bdr)' : 'none', borderRadius: 0,
          background: rankMode === rm.id ? 'var(--adim)' : 'transparent', color: rankMode === rm.id ? 'var(--amber)' : 'var(--text2)',
          fontSize: 11, fontWeight: rankMode === rm.id ? 700 : 400, cursor: 'pointer',
        },
      }, RANK_LABEL[rm.id] || rm.label))),
    span({ style: { fontSize: 10, color: 'var(--text3)' } }, 'ranked within ' + scopeLabel),
  );
}

const combinedLabel = (scopeLabel) => (!scopeLabel || scopeLabel === 'All stores' ? 'All Locations' : scopeLabel);

function PeriodSection({ period, metric, rankMode, priorPoints, scopeLabel }) {
  const { useState } = React;
  const [sort, setSort] = useState(null); // null = natural rank order
  const onSort = (col) => setSort(s => (s?.col === col ? { col, dir: s.dir === 'asc' ? 'desc' : 'asc' } : { col, dir: 'asc' }));
  const shown = sortRows(rankFilterRows(period.rows, rankMode), sort);
  return div({ style: { border: '.5px solid var(--bdr)', borderRadius: 'var(--rl)', overflow: 'hidden' } },
    div({ style: { padding: '10px 14px', background: 'var(--surf2)', display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10 } },
      div(null,
        div({ style: { fontSize: 13, fontWeight: 800, color: 'var(--text)' } }, period.label),
        span({ style: { fontSize: 10, color: 'var(--text3)' } }, period.s + ' to ' + period.e + ' · ' + period.n + ' location(s)'),
      ),
      div({ style: { display: 'flex', alignItems: 'center', gap: 14 } },
        h(MiniTrend, { points: priorPoints, direction: metric.direction }),
        div({ style: { textAlign: 'right' } },
          // The combined figure is for the stores IN SCOPE -- it read "All Locations" even when the picker was narrowed to 3 stores.
          div({ style: { fontSize: 10, color: 'var(--text3)', textTransform: 'uppercase', letterSpacing: '.04em' } }, combinedLabel(scopeLabel)),
          div({ style: { fontSize: 20, fontWeight: 800, color: 'var(--text)', fontVariantNumeric: 'tabular-nums' } }, fmtTrendValue(period.combined, metric.unit)),
        ),
      ),
    ),
    !shown.length ? div({ style: { padding: 20, textAlign: 'center', color: 'var(--text3)', fontSize: 11 } }, 'No data for this period/scope.')
      : div({ style: { overflowX: 'auto' } },
        h('table', { style: { width: '100%', minWidth: 420, borderCollapse: 'collapse', fontSize: 11.5 } },
          h('thead', null, h('tr', null,
            h(SortableTh, { col: 'rank', label: 'Rank', sort, onSort }),
            h(SortableTh, { col: 'loc', label: 'Loc #', sort, onSort }),
            h(SortableTh, { col: 'name', label: 'Location', sort, onSort }),
            h(SortableTh, { col: 'value', label: metric.label, align: 'right', sort, onSort }),
            h(SortableTh, { col: 'pct', label: 'Percentile', align: 'right', sort, onSort }),
          )),
          h('tbody', null, ...shown.map(r => h('tr', { key: r.loc, style: { borderTop: '.5px solid var(--bdr)' } },
            h('td', { style: { padding: '5px 10px', color: 'var(--text3)' } }, '#' + r.rank),
            h('td', { style: { padding: '5px 10px', color: 'var(--text3)', fontVariantNumeric: 'tabular-nums' } }, r.loc),
            h('td', { style: { padding: '5px 10px', color: 'var(--text)' } }, sNameC(r.loc)),
            h('td', { style: { padding: '5px 10px', textAlign: 'right', fontWeight: 600, fontVariantNumeric: 'tabular-nums' } }, fmtTrendValue(r.value, metric.unit)),
            h('td', { style: { padding: '5px 10px', textAlign: 'right' } }, h(RankBadge, { pct: r.pct })),
          ))),
        ),
      ),
  );
}

function exportCSV(metric, sections, scopeLabel) {
  const lines = [`Performance Trends — ${metric.label} (${scopeLabel})`, ''];
  for (const period of sections) {
    lines.push(`${period.label} (${period.s} to ${period.e})`);
    lines.push(`${combinedLabel(scopeLabel).replace(/,/g, ' ')},${fmtTrendValue(period.combined, metric.unit)}`);
    lines.push('Rank,Loc #,Location,Value,Percentile');
    for (const r of period.rows) lines.push(`${r.rank},${r.loc},${sNameC(r.loc)},${fmtTrendValue(r.value, metric.unit)},${r.pct ?? ''}`);
    lines.push('');
  }
  const blob = new Blob([lines.join('\n')], { type: 'text/csv' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = `performance-trends-${metric.key}-${new Date().toISOString().slice(0, 10)}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

function printReport(metric, sections, scopeLabel) {
  const rowsHtml = sections.map(period => `
    <h3>${escapeHtml(period.label)} <span style="font-weight:400;color:#888;font-size:12px">(${period.s} to ${period.e})</span></h3>
    <div style="margin:4px 0 8px;font-size:14px"><b>${escapeHtml(combinedLabel(scopeLabel))}:</b> ${fmtTrendValue(period.combined, metric.unit)}</div>
    <table style="width:100%;border-collapse:collapse;font-size:12px;margin-bottom:18px">
      <thead><tr style="background:#f3f4f6"><th style="text-align:left;padding:5px 8px;border:1px solid #ddd">Rank</th><th style="text-align:left;padding:5px 8px;border:1px solid #ddd">Loc #</th><th style="text-align:left;padding:5px 8px;border:1px solid #ddd">Location</th><th style="text-align:right;padding:5px 8px;border:1px solid #ddd">${escapeHtml(metric.label)}</th></tr></thead>
      <tbody>${period.rows.map(r => `<tr><td style="padding:4px 8px;border:1px solid #ddd">#${r.rank}</td><td style="padding:4px 8px;border:1px solid #ddd">${escapeHtml(String(r.loc))}</td><td style="padding:4px 8px;border:1px solid #ddd">${escapeHtml(sNameC(r.loc))}</td><td style="text-align:right;padding:4px 8px;border:1px solid #ddd">${fmtTrendValue(r.value, metric.unit)}</td></tr>`).join('')}</tbody>
    </table>`).join('');
  const html = `<!doctype html><html><head><meta charset="utf-8"><title>Performance Trends</title>
    <style>body{font-family:-apple-system,Segoe UI,Roboto,sans-serif;color:#111;padding:24px}h1{font-size:18px;margin:0 0 2px}h3{font-size:14px;margin:14px 0 4px}</style>
    </head><body><h1>Performance Trends — ${escapeHtml(metric.label)}</h1><div style="color:#666;font-size:12px;margin-bottom:14px">${escapeHtml(scopeLabel)} · generated ${new Date().toLocaleDateString()}</div>${rowsHtml}</body></html>`;
  import('../utils/print-html.js').then(m => m.printHtml(html));
}

// ── Email Summary -- the owner's own reference table (2026-09-14: "for the first project, I
// also send this out in the same email"). Fixed Combined/OK/FL scopes x [Sales/GC/Labor/FOB]
// columns x [3 trailing complete months, current MTD] rows -- reproduces the reference exactly,
// a compact scorecard rather than the per-store drill-down above.
// `comp: true` columns are year-over-year comps: HEADLINE is the comparable-store comp (signed),
// with `allLine` (engine's allStoresCompLine) as a labeled second line so the all-stores figure
// still ties to the Operations Report. Labor/FOB are levels (true sum/sum), unsigned, unchanged.
const SUMMARY_COLS = [
  { key: 'salesPct', label: 'Sales vs LY', comp: true, allLine: 'salesCompLine', allPct: 'salesComparablePct' },
  { key: 'gcPct', label: 'GC vs LY', comp: true, allLine: 'gcCompLine', allPct: 'gcComparablePct' },
  { key: 'laborPct', label: 'Labor' },
  { key: 'fobPct', label: 'FOB' },
];
const fmtSummaryCell = (c, r) => (c.comp ? fmtCompPct(r[c.key]) : fmtTrendValue(r[c.key], 'pct'));

// Plain-words explanation shown under the table, in print, and in tooltips -- the number AND what it
// means (project voice rule). Keep the wording in ONE place so screen/print/CSV agree.
const COMP_NOTE = 'Sales and GC vs LY are every store in that month\'s store set (a store counts for the months it traded; a closed store is in the month it closed and out after), this period against the SAME CALENDAR DATES last year, ' +
  'so they tie to the Operations Report. The small line under each is the same-store figure: only store-days with real sales both years.';

function ScopeSummaryTable({ title, rows }) {
  return div({ style: { border: '.5px solid var(--bdr)', borderRadius: 'var(--rl)', overflow: 'hidden' } },
    div({ style: { padding: '8px 14px', background: 'var(--adim)', color: 'var(--amber)', fontSize: 13, fontWeight: 800 } }, title),
    div({ style: { overflowX: 'auto' } },
      h('table', { style: { width: '100%', minWidth: 420, borderCollapse: 'collapse', fontSize: 12 } },
        h('thead', null, h('tr', { style: { background: 'var(--surf2)' } },
          h('th', { style: { textAlign: 'left', padding: '6px 10px', color: 'var(--text2)' } }, 'Month'),
          ...SUMMARY_COLS.map(c => h('th', { key: c.key, title: c.comp ? COMP_NOTE : undefined, style: { textAlign: 'right', padding: '6px 10px', color: 'var(--text2)' } }, c.label)),
        )),
        h('tbody', null, ...rows.map(r => h('tr', { key: r.key, style: { borderTop: '.5px solid var(--bdr)' } },
          h('td', { 'data-store-count': r.storeCount || undefined, title: r.storeCount ? r.storeCount + ' stores in this period' : undefined, style: { padding: '5px 10px', fontWeight: 700, color: 'var(--text)' } }, r.label),
          ...SUMMARY_COLS.map(c => h('td', { key: c.key, style: { padding: '5px 10px', textAlign: 'right', fontWeight: 600, fontVariantNumeric: 'tabular-nums', color: 'var(--text)' } },
            fmtSummaryCell(c, r),
            c.comp && r[c.allLine] && div({ 'data-testid': 'all-stores-line', style: { fontSize: 9.5, fontWeight: 400, color: 'var(--text3)', whiteSpace: 'nowrap' } }, r[c.allLine]))),
        ))),
      ),
    ),
  );
}

function exportSummaryCSV(scopeTables, asOfISO) {
  const lines = [`Performance Trends — Email Summary`, `As of ${asOfISO}`, ''];
  for (const { title, rows } of scopeTables) {
    lines.push(title);
    // Headline (all-stores) comps + the same-store comps as their own columns, so the export carries both.
    const allCols = SUMMARY_COLS.filter(c => c.comp);
    lines.push('Month,' + SUMMARY_COLS.map(c => c.label).join(',') + ',' + allCols.map(c => c.label.replace(' vs LY', ' same-store')).join(',') + ',Stores');
    for (const r of rows) lines.push([r.label, ...SUMMARY_COLS.map(c => fmtSummaryCell(c, r)), ...allCols.map(c => fmtCompPct(r[c.allPct])), r.storeCount || ''].join(','));
    lines.push('');
  }
  const blob = new Blob([lines.join('\n')], { type: 'text/csv' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = `performance-trends-email-summary-as-of-${asOfISO}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

function printSummary(scopeTables, asOfISO) {
  const tablesHtml = scopeTables.map(({ title, rows }) => `
    <table style="width:100%;border-collapse:collapse;font-size:13px;margin-bottom:18px">
      <thead><tr><th colspan="${SUMMARY_COLS.length + 1}" style="text-align:left;background:#4472c4;color:#fff;padding:6px 10px">${escapeHtml(title)}</th></tr>
      <tr style="background:#dbe5f1"><th style="text-align:left;padding:5px 8px;border:1px solid #ccc">Month</th>${SUMMARY_COLS.map(c => `<th style="text-align:right;padding:5px 8px;border:1px solid #ccc">${escapeHtml(c.label)}</th>`).join('')}</tr></thead>
      <tbody>${rows.map(r => `<tr><td style="padding:4px 8px;border:1px solid #ccc;font-weight:700">${escapeHtml(r.label)}</td>${SUMMARY_COLS.map(c => `<td style="text-align:right;padding:4px 8px;border:1px solid #ccc">${fmtSummaryCell(c, r)}${c.comp && r[c.allLine] ? `<div style="font-size:10px;font-weight:400;color:#666">${escapeHtml(r[c.allLine])}</div>` : ''}</td>`).join('')}</tr>`).join('')}</tbody>
    </table>`).join('');
  const html = `<!doctype html><html><head><meta charset="utf-8"><title>Performance Trends — Email Summary</title>
    <style>body{font-family:-apple-system,Segoe UI,Roboto,sans-serif;color:#111;padding:24px}</style>
    </head><body><h1 style="font-size:18px;margin:0 0 4px">Performance Trends — Email Summary</h1><div style="color:#666;font-size:12px;margin-bottom:12px">As of ${escapeHtml(asOfISO)}</div>${tablesHtml}<p style="font-size:11px;color:#666">${escapeHtml(COMP_NOTE)}</p></body></html>`;
  import('../utils/print-html.js').then(m => m.printHtml(html));
}

export function TrendReportPanel({ ds, stores, closedLocs, onClose }) {
  const { useState, useMemo, useEffect } = React;
  // View As Role scoping (2026-12-06, dispatch #88 follow-up) -- ALL_STORES used to be a
  // module-level activeStoreLocs() constant regardless of the `stores` prop, so the
  // location picker (and the 'all'/summary rollups it defaults to) could reach any store in the
  // company even while an admin was simulating a lower role's narrower scope. Derive from the
  // `stores` prop instead -- identical to the full company list for a real, unscoped login.
  // Same fix shape as district-lens.js. Note: this panel's detail-mode data still comes from a
  // direct, un-RLS-narrowed-by-this-prop Supabase fetch (see loadQsrActSummary/etc. above) --
  // that's a separate, already-tracked finding (memory/master-rbac-release-recommendation-
  // 2026-12-05.md §3.3), not something this wiring fix changes.
  const ALL_STORES = useMemo(
    () => (stores === undefined ? _FULL_STORES_FALLBACK : (stores || [])).filter(s => /^\d+$/.test(s.loc)).map(s => ({ loc: s.loc })),
    [stores]
  );
  const [viewMode, setViewMode] = useState('detail'); // 'detail' | 'summary'
  const [metricKey, setMetricKey] = useState('laborPct');
  const [scopeValue, setScopeValue] = useState({ level: 'all', id: null });
  const customGroups = useCustomLocationGroups();
  const [rankMode, setRankMode] = useState('all');
  // Real per-day {loc,date,sales,gc} rows for Email Summary's Sales/GC comps -- fetched fresh
  // on first entering that mode, NOT read from `ds` (whose default load is only 60 days back,
  // nowhere near the ~1 year of history a real calendar-YoY comp needs). null = not fetched yet.
  const [sumData, setSumData] = useState(null);   // {act, labor, fob} fetched for Email Summary; null = not fetched yet
  const actRows = sumData ? sumData.act : null;
  const settled = sumData ? sumData.settled : null;
  // loadSettledSalesRows rejected (null), named a failed table, or came back with nothing at all.
  const settledMissing = !!sumData && (!settled || (settled.failed && settled.failed.length > 0)
    || ((settled.ops || []).length + (settled.mix || []).length === 0));
  const [actLoading, setActLoading] = useState(false);
  // How many days back `sumData` was fetched for. The window depends on the As-of date (an older As-of needs a
  // deeper one), so a fetch is redone only when the current As-of needs more than we hold.
  const [actDays, setActDays] = useState(0);

  // Email Summary "As of" (owner ask 2026-12-16: "lost date selector here" -- the panel never had a control of its
  // own; periods were hard-anchored to the last closed business day). Default = that day, i.e. exactly the old
  // behaviour. `lcbd` (mount time) only anchors the default and the fetch span; every VALIDATION re-reads the
  // last closed day, so a panel left open across the 4am cutover does not reject the picks that resolve to the
  // newer day.
  const lcbd = useMemo(() => lastClosedBusinessDay(), []);
  const asOfBounds = summaryAsOfBounds(lastClosedBusinessDay());
  // {id,s,e}: only `e` is used (see SUMMARY_DATE_PRESETS); id drives which quick pick shows as active.
  const [range, setRange] = useState(() => resolveDatePreset('mtd', SUMMARY_DATE_PRESETS));
  const [asOfNote, setAsOfNote] = useState(null);
  const asOfISO = range.e;
  // Only a real, closed, in-range date is accepted -- an in-progress/future/too-old/garbage one is ignored, the table
  // stays on the date in effect, and a note says why.
  const pickRange = (v) => {
    const bounds = summaryAsOfBounds(lastClosedBusinessDay());
    const ok = validSummaryAsOf(v && v.e, lastClosedBusinessDay());
    if (!ok) { setAsOfNote(`As-of must be a closed day from ${bounds.min} to ${bounds.max}; kept ${asOfISO}.`); return; }
    setAsOfNote(null);
    setRange({ id: v.id, s: v.s, e: ok });
  };
  const pickDate = (iso) => pickRange({ id: 'custom', s: String(iso || '').replace(/\d{2}$/, '01'), e: iso });
  const needDays = useMemo(() => scopeSummaryFetchDaysBack(asOfISO, lcbd), [asOfISO, lcbd]);

  useEffect(() => {
    if (viewMode !== 'summary' || actLoading || (sumData != null && actDays >= needDays)) return;
    setActLoading(true);
    const req = needDays;
    // Sales/GC comps AND the Labor/FOB legs are fetched at the same depth. Labor % is a true sum/sum only when ds
    // holds BOTH the labor $ and the sales rows for every day of the period; ds carries ~60 days, so Sep/Oct (and any
    // older as-of) silently fell back to a flat mean of store-day percentages (an average of averages: measured 20.098%
    // vs 20.025% on the same Nov window). opsCashRows is not fetched: no Email Summary column reads it.
    Promise.all([
      loadQsrActSummary(req).catch(() => []),
      loadOpsLaborSummary(req).catch(() => []),
      loadQsrFob({ daysBack: req }).catch(() => []),
      // Settled store-days (Operations Report Sales sheet + QSRSoft API sales mix, each with its own last-year columns) --
      // the Sales/GC comps overlay these on the DAR stream; see engine applySettledRows.
      (() => { const ps = scopeSummaryPeriods(asOfISO); return loadSettledSalesRows({ start: ps[0].s, end: lcbd }).catch(() => null); })(),
    ]).then(([act, labor, fob, settled]) => { setSumData({ act: act || [], labor: labor || [], fob: fob || [], settled }); setActDays(req); })
      .finally(() => setActLoading(false));
  }, [viewMode, sumData, actLoading, actDays, needDays]);
  // Overlay (never a merge into the global `ds`, same as Store Detail's `detailDs`): a stream is replaced only when
  // the fetch actually returned rows, so a failed/empty fetch falls back to what `ds` already holds.
  const summaryDs = useMemo(() => {
    if (!sumData) return ds;
    const pick = (fresh, key) => (fresh && fresh.length ? fresh : (ds || {})[key]);
    return { ...ds, qsrActSummaryRows: pick(sumData.act, 'qsrActSummaryRows'), opsLaborRows: pick(sumData.labor, 'opsLaborRows'), qsrFobRows: pick(sumData.fob, 'qsrFobRows') };
  }, [ds, sumData]);

  const metric = findTrendMetric(metricKey) || TREND_REPORT_METRICS[0];

  const tree = useMemo(() => buildLocationHierarchy(ALL_STORES, INV_ORG_COORDS, STORE_NAMES), [ALL_STORES]);
  const scopedLocs = useMemo(() => locationSelectorLocs(scopeValue, tree), [scopeValue, tree]);

  const periods = useMemo(() => trendReportPeriods(), []);

  // Store Detail's oldest period ("Two Months Back") is a full calendar month that can start
  // well before `ds`'s default load window (App.js loads qsrActSummaryRows/opsLaborRows/etc.
  // only ~60 days back) -- the SAME root cause the Email Summary "missing June" bug (v5.444) had,
  // just not yet fixed for this view. Rather than assume 60 days is still the live default (it
  // has already drifted once), fetch fresh, sufficiently-deep rows on demand -- exactly like
  // Email Summary's own actRows fetch just above -- covering every table a Store Detail metric
  // can read (sales/gc/tpph/oepe/r2p/avgCheck -> qsrActSummaryRows, laborPct -> opsLaborRows,
  // fobPct -> qsrFobRows, cashOSPct/discPct -> opsCashRows). Fetched ONCE per session (not per
  // metric switch) since all 4 loaders take the same daysBack and the periods are fixed for the
  // session; overlays (never merges into) the global `ds` arrays so every Store Detail figure is
  // computed from a real, complete month -- never a silently truncated one.
  const detailDaysBack = useMemo(() => {
    const oldestStart = periods[periods.length - 1]?.s;
    if (!oldestStart) return 60;
    const days = Math.ceil((Date.now() - new Date(oldestStart + 'T00:00:00').getTime()) / 86400000);
    return Math.max(days + 5, 60); // +5 buffer; never less than the old 60-day default
  }, [periods]);
  const [detailRows, setDetailRows] = useState(null);
  const [detailLoading, setDetailLoading] = useState(false);
  useEffect(() => {
    if (viewMode !== 'detail' || detailRows != null || detailLoading) return;
    setDetailLoading(true);
    Promise.all([
      loadQsrActSummary(detailDaysBack),
      loadOpsLaborSummary(detailDaysBack),
      loadQsrFob({ daysBack: detailDaysBack }),
      loadOpsCashSheet(detailDaysBack),
    ]).then(([act, labor, fob, cash]) => {
      setDetailRows({ qsrActSummaryRows: act || [], opsLaborRows: labor || [], qsrFobRows: fob || [], opsCashRows: cash || [] });
    }).catch(() => setDetailRows({ qsrActSummaryRows: [], opsLaborRows: [], qsrFobRows: [], opsCashRows: [] }))
      .finally(() => setDetailLoading(false));
  }, [viewMode, detailRows, detailLoading, detailDaysBack]);
  const detailDs = useMemo(() => (detailRows ? { ...ds, ...detailRows } : ds), [ds, detailRows]);

  const sections = useMemo(() => computeTrendReport(detailDs, metric, scopedLocs, periods), [detailDs, metric, scopedLocs, periods]);

  // twoBack -> lastMonth -> mtd, oldest first, for the mini trend line. Uses p.pace (owner-
  // reported bug, 2026-10-14), not p.combined -- Current MTD is a SHORTER period (13 days,
  // "completed days only") than the two full-month periods beside it, so plotting raw period
  // totals made the line look like a cliff every month regardless of actual daily performance
  // (see computeTrendReport's own comment on pace). pace is a per-day average for 'sum' metrics
  // (Sales, Guest Count) and identical to combined for 'rate' metrics, which were never affected.
  const combinedTrendPoints = [...sections].reverse().map(p => ({ value: p.pace }));

  // One description of the scope for the picker's closed button, the "ranked within" caption, the
// combined-figure label, and the CSV/print headers. The old inline ternary had no 'multi' branch
// (the shape the picker has emitted since 2026-11-10) and fell through to sName(undefined).
const scopeLabel = locationScopeLabel(scopeValue, tree);

  // ── Email Summary data (Combined/OK/FL, fixed) ──────────────────────────────────────────
  const allLocs = tree.locs;
  const okLocs = useMemo(() => allLocs.filter(l => (INV_ORG_COORDS[l] || {}).state === 'OK'), [allLocs]);
  const flLocs = useMemo(() => allLocs.filter(l => (INV_ORG_COORDS[l] || {}).state === 'FL'), [allLocs]);
  const summaryPeriods = useMemo(() => scopeSummaryPeriods(asOfISO), [asOfISO]);
  const scopeTables = useMemo(() => ([
    { title: 'Combined (OK/FL)', rows: computeScopeSummary(summaryDs, actRows || [], allLocs, summaryPeriods, { closedLocs, settled }) },
    { title: 'Oklahoma', rows: computeScopeSummary(summaryDs, actRows || [], okLocs, summaryPeriods, { closedLocs: (closedLocs || []).filter(l => (INV_ORG_COORDS[l] || {}).state === 'OK'), settled }) },
    { title: 'Florida', rows: computeScopeSummary(summaryDs, actRows || [], flLocs, summaryPeriods, { closedLocs: (closedLocs || []).filter(l => (INV_ORG_COORDS[l] || {}).state === 'FL'), settled }) },
  ]), [summaryDs, actRows, settled, allLocs, okLocs, flLocs, summaryPeriods, closedLocs]);

  return h(RoutePanelShell, {
    icon: '📈',
    title: 'Performance Trends',
    subtitle: div({ style: { display: 'flex', alignItems: 'center' } },
      span(null, viewMode === 'summary'
        ? `Email Summary as of ${asOfISO} — 3 trailing complete months + ${summaryPeriods[summaryPeriods.length - 1].complete ? 'the completed month' : 'current MTD'}, Combined/OK/FL`
        : 'Current MTD, last complete month, two months back — one table for all locations plus OK/FL breakouts'),
      h(InfoIcon, { articleKey: 'trend_report_guide' })),
    onBack: onClose,
    headerExtra: div({ style: { display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' } },
      div({ style: { display: 'flex', gap: 4 } },
        btn({ style: _pillStyle(viewMode === 'detail'), onClick: () => setViewMode('detail') }, 'Store Detail'),
        btn({ style: _pillStyle(viewMode === 'summary'), onClick: () => setViewMode('summary') }, '📧 Email Summary'),
      ),
      // Email Summary's date control (2026-12-16): shared quick picks + one single-date input (see SUMMARY_DATE_PRESETS).
      // Panel-contract date mode: period-anchored.
      viewMode === 'summary' && div({ 'data-asof-control': '', style: { display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' } },
        h('label', { htmlFor: 'trend-asof-date', style: { fontSize: 10, color: 'var(--text3)', textTransform: 'uppercase', letterSpacing: '.04em', fontWeight: 700 } }, 'As of'),
        h('input', {
          id: 'trend-asof-date', type: 'date', 'data-asof-input': '', value: asOfISO, min: asOfBounds.min, max: asOfBounds.max,
          onChange: e => pickDate(e.target.value),
          style: { background: 'var(--surf)', border: '.5px solid var(--bdr)', borderRadius: 'var(--r)', color: 'var(--text)', fontSize: 11, padding: '4px 8px' },
        }),
        h(DateRangeControl, { presets: SUMMARY_DATE_PRESETS, value: range, onChange: pickRange, allowCustom: false }),
        asOfNote && span({ 'data-asof-note': '', role: 'status', style: { fontSize: 10, color: 'var(--amber)' } }, asOfNote),
      ),
      viewMode === 'detail' && h('select', {
        value: metric.key, onChange: e => setMetricKey(e.target.value),
        style: { background: 'var(--surf)', border: '.5px solid var(--bdr)', borderRadius: 'var(--r)', color: 'var(--text)', fontSize: 11, padding: '5px 8px' },
      }, ...TREND_REPORT_METRICS.map(m => h('option', { key: m.key, value: m.key }, m.label))),
      // collapsed:true (2026-12-15, owner: "the location picker should definitely not be fully
      // visible. needs to be a dropdown"): ONE button stating the scope, the checklist lives in its popover.
      // multi:true (sweep:panel-contract, 2026-11-10) -- scopedLocs already routes through
      // locationSelectorLocs(scopeValue, tree), which has handled the 'multi' level since
      // 2026-11-02 (see panel-contract.md); no other change needed, same as pricing-engine.js's
      // own Cross-Store Compare conversion.
      viewMode === 'detail' && h(LocationSelector, { stores: ALL_STORES, invOrgCoords: INV_ORG_COORDS, storeNames: STORE_NAMES, customGroups, value: scopeValue, onChange: setScopeValue, variant: 'checklist', multi: true, collapsed: true }),
      btn({
        className: 'btn btn-sm', disabled: viewMode === 'detail' && (detailLoading || detailRows == null),
        onClick: () => (viewMode === 'summary' ? exportSummaryCSV(scopeTables, asOfISO) : exportCSV(metric, sections, scopeLabel)),
      }, '⬇ CSV'),
      btn({
        className: 'btn btn-sm', disabled: viewMode === 'detail' && (detailLoading || detailRows == null),
        onClick: () => (viewMode === 'summary' ? printSummary(scopeTables, asOfISO) : printReport(metric, sections, scopeLabel)),
      }, '🖨 Print'),
    ),
  },
    viewMode === 'summary'
      ? (actLoading || sumData == null || actDays < needDays)
        ? div({ style: { padding: 40, textAlign: 'center', color: 'var(--text3)', fontSize: 12 } },
          'Loading ~' + Math.round(needDays / 30) + ' months of sales history for accurate year-over-year comps…')
        : div({ style: { display: 'flex', flexDirection: 'column', gap: 16, padding: 16 } },
          // The settled overlay is best-effort by design (a failed read must not blank the table); when it did not load the numbers are
          // the daily feed's, which can differ from the Operations Report, so say so instead of degrading silently.
          settledMissing && div({ 'data-testid': 'settled-missing', style: { fontSize: 10.5, color: 'var(--text3)', padding: '0 4px' } },
            'Operations Report numbers not loaded; showing the daily feed.'),
          ...scopeTables.map(t => h(ScopeSummaryTable, { key: t.title, ...t })),
          div({ style: { fontSize: 10, color: 'var(--text3)', padding: '4px 4px 0' } },
            COMP_NOTE + ' ' +
            'Both compare against the exact same calendar dates one year earlier (7/14/21/28-day and month reporting; any other date mix would use trading-day comps), ' +
            'built from the Operations Report where it has the day, and the DAR stream otherwise. ' +
            'Labor % and FOB % are a true Σnumerator ÷ Σdenominator across each period, not an average of daily percentages.')
        )
      : (detailLoading || detailRows == null)
        ? div({ style: { padding: 40, textAlign: 'center', color: 'var(--text3)', fontSize: 12 } },
          'Loading ~' + Math.round(detailDaysBack / 30) + ' months of history so Two Months Back reflects the full month…')
        : div({ style: { display: 'flex', flexDirection: 'column', gap: 16, padding: 16 } },
          h(RankFilter, { rankMode, setRankMode, scopeLabel }),
          ...sections.map((period, i) => h(PeriodSection, {
            key: period.key, period, metric, rankMode, scopeLabel,
            priorPoints: combinedTrendPoints.slice(0, sections.length - i),
          })),
          div({ style: { fontSize: 10, color: 'var(--text3)', padding: '4px 4px 0' } },
            'Current MTD counts only completed business days (never an in-progress "today"). ' +
            'Ratio metrics (Labor %, FOB %, TPPH, OEPE, R2P, Cash O/S %, Disc %) are a true Σnumerator ÷ Σdenominator ' +
            'across the period, not an average of daily percentages — the same convention every other Meridian rollup uses. ' +
            'Click a column header to sort.'),
        ),
  );
}
