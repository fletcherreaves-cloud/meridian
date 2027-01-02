// @ts-nocheck
// ── Top/Bottom Performers (dispatch #77 Step 3) ────────────────────────────────
// Pick metric -> scope (All/State/Org/Patch/Store, the standing pill hierarchy) -> window ->
// ranked list, best and worst ends. Reuses what already exists rather than rebuilding it:
// metricSeries (engine/metric-source.js, via engine/top-bottom-performers.js's rankPerformers)
// for auto-first sourcing, components/PanelControls.js's LocationSelector for the scope picker,
// and visit-readiness.js's Bar for the house meter style. See memory/dispatch-77.md.
//
// A metric the direction registry can't resolve (park, actVsNeed, anything undeclared) is not
// offered here at all -- PERFORMER_METRICS only lists rankable keys (see that file's own guard
// test cross-checking it against rankableMetricKeys()).
import * as React from 'react';
import { LocationSelector, buildLocationHierarchy, locationSelectorLocs, locationScopeLabel, isValidCustomRange } from '../components/PanelControls.js';
import { ReportExportMenu } from '../components/ReportExportMenu.js';
import { dKey } from '../utils/date.js';
import { STORE_NAMES, INV_ORG_COORDS, sName } from '../constants.js';
import { Bar } from './visit-readiness.js';
import { rankPerformers, PERFORMER_METRICS } from '../engine/top-bottom-performers.js';

const h = React.createElement;
const div = (p, ...c) => h('div', p, ...c);
const span = (p, ...c) => h('span', p, ...c);
const btn = (p, ...c) => h('button', p, ...c);

const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
const WINDOW_PRESETS = [
  { id: 'lw',  label: 'Last Week',   fn: () => { const e = addDays(new Date(), -1); return { s: addDays(e, -6), e }; } },
  { id: 'l4w', label: 'Last 4 Weeks',fn: () => { const e = addDays(new Date(), -1); return { s: addDays(e, -27), e }; } },
  { id: 'l6w', label: 'Last 6 Weeks',fn: () => { const e = addDays(new Date(), -1); return { s: addDays(e, -41), e }; } },
  { id: 'mtd', label: 'Month to Date', fn: () => { const t = new Date(); return { s: new Date(t.getFullYear(), t.getMonth(), 1), e: addDays(t, -1) }; } },
];

// Pure: min-max normalize a value into the Bar component's expected 0-100 "how good is this"
// scale, relative to the OTHER ranked rows in this same scope/window/metric -- never an
// absolute cross-metric scale (a $ figure and a % figure aren't comparable in magnitude, only
// in rank-within-their-own-list). direction is folded in here so a "lower" metric's smallest
// value still draws the longest (best) bar.
export function normalize(value, rows, direction) {
  if (!rows.length) return 0;
  const vals = rows.map(r => r.value);
  const lo = Math.min(...vals), hi = Math.max(...vals);
  if (hi === lo) return 100;
  const frac = (value - lo) / (hi - lo);
  return Math.round((direction === 'lower' ? 1 - frac : frac) * 100);
}

function PerformerRow({ rank, row, metric, rows, direction, onSelect }) {
  return div({
    key: row.loc, onClick: () => onSelect && onSelect(row.loc),
    'data-testid': 'performer-row', 'data-loc': row.loc,
    style: { display: 'flex', alignItems: 'center', gap: 10, padding: '7px 14px', borderBottom: '.5px solid var(--bdr)', cursor: onSelect ? 'pointer' : 'default' },
  },
    div({ style: { width: 20, textAlign: 'right', fontFamily: 'var(--mono)', fontSize: 11, color: 'var(--text3)' } }, rank),
    div({ style: { width: 140, fontSize: 12, fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, sName(row.loc) || row.loc),
    h(Bar, { score: normalize(row.value, rows, direction), w: 70 }),
    div({ style: { fontFamily: 'var(--mono)', fontSize: 12, fontWeight: 700, minWidth: 74, textAlign: 'right' } }, metric.fmt(row.value)),
    div({ style: { fontSize: 9, color: 'var(--text3)', minWidth: 34, textAlign: 'right' } }, 'n=' + row.n),
  );
}

// Was TopBottomPerformers, a standalone ModalShell overlay. Dispatch #203 merged it into the
// Leaderboards panel (store-dash.js's LeaderboardPanel) as a mode alongside Rankings and Record
// Days -- and, per CLAUDE.md's standing promotion rule, promoted it out of Test Kitchen in the
// same move (kind:'test-kitchen' -> kind:'internal' in panel-registry.js; it's reachable through
// the merged Leaderboards nav entry now, not hidden behind ⚗ TEST KITCHEN). TopBottomTab is the
// SAME body this file always computed (rankPerformers/normalize/PerformerRow unchanged) with the
// ModalShell wrapper peeled off -- what was the title/subtitle row now renders as an ordinary top
// row, since the host owns the outer RoutePanelShell.
export function TopBottomTab({ stores, ds, onSelectStore }) {
  const { useState, useMemo } = React;
  const [metricKey, setMetricKey] = useState('sales');
  const [scope, setScope] = useState({ level: 'all', id: null });
  const [windowId, setWindowId] = useState('l4w');
  // Custom date range (task #95, owner req 2026-11-05) — same {s,e} affordance Rankings mode
  // got in this same pass (store-dash.js's RankingTab), wired to this tab's own range shape.
  // Still one ranked total for the whole picked range, same as every preset above — see
  // leaderboards_guide (engine/forecast.js KB_ARTICLES) for why a period-by-period breakdown
  // of a multi-period Custom range belongs in Performance Trends, not here.
  const [customOpen, setCustomOpen] = useState(false);
  const [customS, setCustomS] = useState('');
  const [customE, setCustomE] = useState('');
  const [customRange, setCustomRange] = useState(null);

  const metric = PERFORMER_METRICS.find(m => m.key === metricKey) || PERFORMER_METRICS[0];
  const range = useMemo(
    () => (windowId === 'custom' && customRange) ? customRange : (WINDOW_PRESETS.find(w => w.id === windowId) || WINDOW_PRESETS[1]).fn(),
    [windowId, customRange],
  );

  const tree = useMemo(() => buildLocationHierarchy(stores, INV_ORG_COORDS, STORE_NAMES), [stores]);
  const locs = useMemo(() => locationSelectorLocs(scope, tree), [scope, tree]);

  const result = useMemo(
    () => rankPerformers(ds, { metricKey, locs, range: { s: range.s, e: range.e } }),
    [ds, metricKey, locs, range.s, range.e],
  );

  const { direction, rows, thinRows } = result;
  const top = rows.slice(0, 5);
  const bottom = rows.length > 5 ? rows.slice(-5).reverse() : [];

  return div({},
    // Was ModalShell's title/subtitle -- now an ordinary top row, same text.
    div({ style: { padding: '0 0 10px', fontSize: 11, color: 'var(--text3)', display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', justifyContent: 'space-between' } },
      span(null, 'Ranked at the individual store — never a cross-store average'),
      // v6.201: the shared Export menu (Print / CSV / Excel / PDF; Share is the Leaderboards shell's) -- every
      // ranked store (not just the five best and worst shown), then the stores too thin to rank.
      h(ReportExportMenu, {
        title: 'Top and Bottom Performers', filename: `TopBottom_${metric.key}_${windowId}`, enabled: rows.length > 0 || thinRows.length > 0,
        getExportData: () => ({
          title: 'Top and Bottom Performers — ' + metric.label,
          subtitle: `${locationScopeLabel(scope, tree)} · ${dKey(range.s)} to ${dKey(range.e)} · ` + (result.rollup === 'sum' ? 'period total (Σ ÷ Σ)' : 'daily average'),
          headers: ['Rank', 'Store', 'NSN', metric.label, 'Days of data', 'Status'],
          rows: [
            ...rows.map((r, i) => [i + 1, sName(r.loc) || r.loc, r.loc, metric.fmt(r.value), r.n, 'Ranked']),
            ...thinRows.map(r => ['', sName(r.loc) || r.loc, r.loc, '', r.n, 'Insufficient data — excluded']),
          ],
        }),
      })),
    // Dispatch #104 -- 16 metrics as a flat pill row read as two wrapped rows in the owner's
    // screenshot ("cleaner look"). A <select> keeps identical semantics (one metricKey, one
    // active choice) in one line.
    div({ style: { padding: '8px 14px', borderBottom: '.5px solid var(--bdr)' } },
      h('select', {
        value: metricKey, onChange: e => setMetricKey(e.target.value),
        style: { fontSize: 12, padding: '5px 8px', borderRadius: 'var(--rs)', border: '.5px solid var(--bdr)', background: 'var(--surf)', color: 'var(--text)' },
      }, PERFORMER_METRICS.map(m => h('option', { key: m.key, value: m.key }, m.label)))),
    // Dispatch #104 -- LocationSelector already IS the shared pill-style standard; the "not
    // clean" complaint was 30+ pills (All/State/Patch/Store) rendered flat and simultaneously
    // (mode:'full'). 'progressive' keeps the same component/pill styling, revealed one tier at
    // a time (see memory/dispatch-104.md's "Resolution" for why this was the fallback taken
    // without a live owner confirmation, not a guessed dropdown).
    div({ style: { padding: '8px 14px', borderBottom: '.5px solid var(--bdr)' } },
      h(LocationSelector, { stores, invOrgCoords: INV_ORG_COORDS, storeNames: STORE_NAMES, value: scope, onChange: setScope, mode: 'progressive', collapsed: true })),
    div({ style: { padding: '6px 14px', borderBottom: '.5px solid var(--bdr)', display: 'flex', gap: 5, alignItems: 'center', flexWrap: 'wrap', background: 'var(--surf2)' } },
      span({ style: { fontSize: 8, color: 'var(--text3)', marginRight: 2 } }, 'Window:'),
      WINDOW_PRESETS.map(w => btn({
        key: w.id, className: 'btn btn-sm', style: {
          fontSize: 9, padding: '2px 9px',
          background: windowId === w.id ? 'rgba(245,188,0,.14)' : 'transparent',
          color: windowId === w.id ? 'var(--gold)' : 'var(--text3)',
          borderColor: windowId === w.id ? 'rgba(245,188,0,.4)' : 'var(--bdr)',
        },
        onClick: () => { setWindowId(w.id); setCustomOpen(false); },
      }, w.label)),
      btn({
        key: 'custom', className: 'btn btn-sm', style: {
          fontSize: 9, padding: '2px 9px',
          background: windowId === 'custom' ? 'rgba(245,188,0,.14)' : 'transparent',
          color: windowId === 'custom' ? 'var(--gold)' : 'var(--text3)',
          borderColor: windowId === 'custom' ? 'rgba(245,188,0,.4)' : 'var(--bdr)',
        },
        onClick: () => setCustomOpen(o => !o),
      }, 'Custom…'),
      customOpen && div({ style: { display: 'flex', alignItems: 'center', gap: 4 } },
        h('input', { type: 'date', value: customS, onChange: e => setCustomS(e.target.value),
          style: { background: 'var(--surf)', border: '.5px solid var(--bdr)', borderRadius: 'var(--rs)', color: 'var(--text)', fontSize: 9, padding: '2px 6px' } }),
        span({ style: { fontSize: 9, color: 'var(--text3)' } }, '–'),
        h('input', { type: 'date', value: customE, onChange: e => setCustomE(e.target.value),
          style: { background: 'var(--surf)', border: '.5px solid var(--bdr)', borderRadius: 'var(--rs)', color: 'var(--text)', fontSize: 9, padding: '2px 6px' } }),
        btn({
          className: 'btn btn-sm', disabled: !isValidCustomRange(customS, customE),
          style: { fontSize: 9, padding: '2px 10px' },
          onClick: () => {
            setCustomRange({ s: new Date(customS + 'T00:00:00'), e: new Date(customE + 'T00:00:00') });
            setWindowId('custom');
          },
        }, 'Apply')),
    ),
    // The figure's basis depends on result.rollup (dispatch #77, resolved 2026-08-24): 'sum'
    // means the TRUE Σnumerator/Σdenominator period figure a P&L would show (engine/metric-
    // source.js's metricSumRatio); 'mean' means the mean of that store's daily values, which for
    // a ratio metric is an average-of-averages, not the period total (used for every non-ratio
    // metric, and as the whole-ranking fallback when Sum/Sum can't resolve for every included
    // store -- see engine/top-bottom-performers.js's header). Say so on the surface rather than
    // letting a bare "Labor %" imply a basis it isn't: the standing rule is that a panel states
    // its metric's window and basis.
    div({ style: { padding: '2px 14px 8px', fontSize: 9, color: 'var(--text3)', fontStyle: 'italic' } },
      result.rollup === 'sum'
        ? 'Figures are the true period total (Σ ÷ Σ) over the window, not a daily average. n = days used.'
        : 'Figures are the daily average over the window, not the period total — ratios are not '
          + 'volume-weighted. n = days of data.'),
    div({ style: {} },
      !direction ? div({ style: { padding: 20, fontSize: 12, color: 'var(--text3)' } },
        'This metric has no ruled direction yet — not rankable.') :
      !rows.length ? div({ style: { padding: 20, fontSize: 12, color: 'var(--text3)' } },
        'No stores in this scope have enough data for ' + metric.label + ' over this window.') :
      [
        div({ key: 'top', style: { padding: '8px 14px 2px', fontSize: 9, fontWeight: 700, color: 'var(--text3)', textTransform: 'uppercase', letterSpacing: '.05em' } }, '🥇 Best'),
        ...top.map((row, i) => h(PerformerRow, { key: 'top-' + row.loc, rank: i + 1, row, metric, rows, direction, onSelect: onSelectStore })),
        bottom.length ? div({ key: 'bottom-hdr', style: { padding: '10px 14px 2px', fontSize: 9, fontWeight: 700, color: 'var(--text3)', textTransform: 'uppercase', letterSpacing: '.05em' } }, '🔻 Needs Attention') : null,
        ...bottom.map((row, i) => h(PerformerRow, { key: 'bot-' + row.loc, rank: rows.length - i, row, metric, rows, direction, onSelect: onSelectStore })),
        thinRows.length ? div({ key: 'thin-hdr', style: { padding: '10px 14px 4px', fontSize: 9, fontWeight: 700, color: 'var(--text3)', textTransform: 'uppercase', letterSpacing: '.05em' } },
          'Insufficient data — excluded from ranking') : null,
        ...thinRows.map(row => div({ key: 'thin-' + row.loc, style: { display: 'flex', alignItems: 'center', gap: 10, padding: '6px 14px', borderBottom: '.5px solid var(--bdr)', opacity: .6 } },
          div({ style: { width: 160, fontSize: 11 } }, sName(row.loc) || row.loc),
          div({ style: { fontSize: 9, color: 'var(--text3)' } }, 'n=' + row.n + ' (too little data to rank against n=' + Math.round(result.maxN) + ')'))),
      ]),
  );
}
