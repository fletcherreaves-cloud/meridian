// @ts-nocheck
// ── Forecast Exceptions panel ("the exception rail") ───────────────────────────
// Forecasting Command Center Phase 2 (memory/plan-forecasting-command-center-2026-11-04.md §4.1
// + §6). A small, always-current list of every store whose sales comp%, labor%, or TPPH has
// crossed the owner's OWN review/trend dial this period — the automated version of the REVIEW
// column he already works through by hand in his monthly workbook. Reads Phase 1's two already-
// shipped forecast engines (owner-sales-forecast.js, owner-labor-tpph-forecast.js) via the new
// pure union layer src/engine/forecast-exceptions.js — no new forecasting math here.
// See memory/finding-forecast-exceptions-2026-12-05.md for what "exception" means and why.
import * as React from 'react';
import { computeForecastExceptions } from '../engine/forecast-exceptions.js';
import { STORE_NAMES, INV_ORG_COORDS, sName, activeStoreLocs, lazyRoster } from '../constants.js';
import { RoutePanelShell } from '../components/ModalShell.js';
import { LocationSelector, buildLocationHierarchy } from '../components/PanelControls.js';

const h = React.createElement;
const div = (p, ...c) => h('div', p, ...c);
const span = (p, ...c) => h('span', p, ...c);
const btn = (p, ...c) => h('button', p, ...c);
const ALL_LOCS = lazyRoster(() => activeStoreLocs());

const METRIC_ICON = { sales: '💵', laborPct: '🧑‍🍳', tpph: '⚡' };
const DIR_COLOR = dir => dir === 'down' ? '#ef4444' : '#f59e0b';

function fmtValue(v, kind) {
  if (v == null) return '—';
  if (kind === 'pct') return (v * 100).toFixed(1) + '%';
  return v.toFixed(2);
}
function fmtSwing(v, kind) {
  if (v == null) return '—';
  const sign = v > 0 ? '+' : '';
  return kind === 'pct' ? sign + v.toFixed(1) + 'pts' : sign + v.toFixed(2);
}

// Resolves a LocationSelector {level,id} value to a concrete loc list (null = every store),
// via the SAME hierarchy every other LocationSelector consumer uses.
const _hierarchy = buildLocationHierarchy(ALL_LOCS.map(l => ({ loc: l })), INV_ORG_COORDS, STORE_NAMES);
function locsForSelection(sel) {
  if (!sel || sel.level === 'all') return null;
  if (sel.level === 'state') return (_hierarchy.states.find(s => s.id === sel.id) || {}).locs || [];
  if (sel.level === 'patch') return (_hierarchy.patches.find(p => p.id === sel.id) || {}).locs || [];
  if (sel.level === 'store') return [sel.id];
  return null;
}

// onOpenStore (click-through, dispatch 2026-12-06): each exception row is otherwise a dead end
// -- no way to get from "this store's sales comp% swung" to that store's own detail. Clicking
// the row deep-links into that store's Forecast Table (StoreDash's 'forecast' tab), the same
// click-through shape SwingAlarm/NeedsYouTodayTile already use elsewhere in the app (App.js's
// onOpenStore(loc,tab) -> goStore). Optional prop so a caller that hasn't wired it yet still
// renders (no silent crash), it just isn't clickable.
function ExceptionRow({ e, onOpenStore }) {
  const color = DIR_COLOR(e.direction);
  const clickable = !!onOpenStore;
  return div({
    role: clickable ? 'button' : undefined,
    tabIndex: clickable ? 0 : undefined,
    onClick: clickable ? () => onOpenStore(e.loc) : undefined,
    onKeyDown: clickable ? (ev) => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); onOpenStore(e.loc); } } : undefined,
    title: clickable ? 'Open ' + sName(e.loc) + ' — Forecast Table' : undefined,
    style: {
      display: 'flex', alignItems: 'flex-start', gap: 10, padding: '10px 14px',
      borderBottom: '.5px solid var(--bdr)', cursor: clickable ? 'pointer' : 'default',
    },
  },
    span({ style: { fontSize: 16, lineHeight: 1 }, title: e.metricLabel }, METRIC_ICON[e.metric] || '•'),
    div({ style: { width: 140, flexShrink: 0 } },
      div({ style: { fontSize: 12, fontWeight: 700, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', color: clickable ? 'var(--amber)' : undefined } }, sName(e.loc)),
      div({ style: { fontSize: 9, color: 'var(--text3)', textTransform: 'uppercase', letterSpacing: '.3px' } }, e.metricLabel)),
    div({ style: { width: 150, flexShrink: 0, textAlign: 'right' } },
      div({ style: { fontFamily: 'var(--mono)', fontSize: 13, fontWeight: 700 } }, fmtValue(e.value, e.valueKind)),
      div({ style: { fontFamily: 'var(--mono)', fontSize: 10, fontWeight: 700, color } },
        (e.direction === 'down' ? '↓ ' : '↑ ') + fmtSwing(e.swing, e.swingKind))),
    div({ style: { flex: 1, fontSize: 11, color: 'var(--text2)', lineHeight: 1.4, minWidth: 0 } }, e.reason),
    clickable && span({ style: { fontSize: 11, color: 'var(--text3)', flexShrink: 0, alignSelf: 'center' } }, '→'),
  );
}

// `onOpenMonthly`: deep-links into the Monthly Targets editor (Planning hub's Monthly tab),
// where the real override UI — the suggestion badge + click-to-edit cell task #80 already
// wired up — lives. This panel never writes a target itself; it only surfaces WHERE to look,
// exactly the owner's own "model flags, I override" workflow, automated.
export function ForecastExceptionsPanel({ ds, onClose, onOpenMonthly, onOpenStore }) {
  const { useState, useMemo } = React;
  const [sel, setSel] = useState({ level: 'all', id: null });

  const scopedLocs = useMemo(() => locsForSelection(sel) || ALL_LOCS, [sel]);
  const result = useMemo(() => {
    if (!ds || !ds.loaded || !scopedLocs.length) return { exceptions: [] };
    try { return computeForecastExceptions(ds, scopedLocs); }
    catch { return { exceptions: [] }; } // never let a forecast glitch break the rail itself
  }, [ds, scopedLocs]);

  const exceptions = result.exceptions || [];
  const salesCount = exceptions.filter(e => e.metric === 'sales').length;
  const laborCount = exceptions.filter(e => e.metric === 'laborPct').length;
  const tpphCount = exceptions.filter(e => e.metric === 'tpph').length;

  return h(RoutePanelShell, {
    icon: '🚨',
    title: 'Forecast Exceptions',
    subtitle: 'Stores whose current sales comp%, labor%, or TPPH swing crosses the owner\'s own ' +
      'review/trend dial — the automated version of the REVIEW column he already works by hand.',
    onBack: onClose,
    headerExtra: div({ style: { display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' } },
      onOpenMonthly && btn({
        onClick: onOpenMonthly,
        style: {
          padding: '6px 12px', borderRadius: 'var(--r)', border: '.5px solid var(--amber)',
          background: 'var(--adim)', color: 'var(--amber)', fontSize: 11, fontWeight: 700, cursor: 'pointer',
        },
      }, '→ Open Monthly Targets'),
      h(LocationSelector, {
        stores: ALL_LOCS.map(l => ({ loc: l })), invOrgCoords: INV_ORG_COORDS, storeNames: STORE_NAMES,
        mode: 'full', collapsed: true, variant: 'dropdown', value: sel, onChange: setSel,
      })),
  },
    div({ style: { display: 'flex', flexDirection: 'column', gap: 12 } },
      div({ style: { display: 'flex', gap: 16, fontSize: 11, color: 'var(--text3)', padding: '0 2px' } },
        span(null, exceptions.length + ' exception' + (exceptions.length === 1 ? '' : 's')),
        salesCount > 0 && span(null, '💵 ' + salesCount + ' sales'),
        laborCount > 0 && span(null, '🧑‍🍳 ' + laborCount + ' labor%'),
        tpphCount > 0 && span(null, '⚡ ' + tpphCount + ' TPPH')),
      !exceptions.length
        ? div({ style: { padding: '28px 14px', fontSize: 12, color: 'var(--text3)', textAlign: 'center' } },
            'No stores crossed the review threshold this period — nothing needs a second look right now.')
        : div({ style: { border: '.5px solid var(--bdr)', borderRadius: 'var(--r)', overflow: 'hidden' } },
            ...exceptions.map((e, i) => h(ExceptionRow, { key: e.loc + ':' + e.metric + ':' + i, e, onOpenStore }))),
    ),
  );
}
