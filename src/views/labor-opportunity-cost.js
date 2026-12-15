// @ts-nocheck
// ── Labor Opportunity Cost report (Reports redesign Phase 5, 2026-10-16) ─────────────────────
// Built on ReportShell exactly like Loss Prevention Summary (Phase 2). Data comes from
// engine/labor-opportunity-cost.js — see that file's header for the total-vs-average rule
// each column follows.
import * as React from 'react';
import { ReportShell } from '../components/ReportShell.js';
import { STORE_NAMES, INV_ORG_COORDS, sName, activeStoreLocs, lazyRoster } from '../constants.js';
import { f$, fN } from '../utils/fmt.js';
import { buildLaborOpportunityCostReport, LABOR_OPP_COLUMNS, LABOR_OPP_DAILY_KEYS, laborOpportunityCostDailyRows } from '../engine/labor-opportunity-cost.js';
import { useSortedRows, SortTh } from '../components/SortableTh.js';

const h = React.createElement;
const div = (p, ...c) => h('div', p, ...c);
const td = (p, ...c) => h('td', p, ...c);
const tr = (p, ...c) => h('tr', p, ...c);
const btn = (p, ...c) => h('button', p, ...c);

// tpph added ahead of spph (Panel Readiness triage Batch 1, 2026-12-13, owner note: "show TPPH
// ahead of SPPH") -- object key order here drives the drill-down table's column order too.
const _DAILY_LABELS = { otDollar: 'OT $', oppCostDollar: 'Opp. Cost $', actVsSchedOpp: 'Act-vs-Sched Opp $', actVsNeed: 'Act vs Needed Hrs', actVsSched: 'Act vs Sched Hrs', tpph: 'Trans/Person-Hr', spph: 'Sales/Person-Hr' };
const _DAILY_UNIT = { otDollar: '$', oppCostDollar: '$', actVsSchedOpp: '$', actVsNeed: 'hrs', actVsSched: 'hrs', tpph: 'rate', spph: '$/hr' };

function _fmt(v, unit) {
  if (v == null) return '—';
  if (unit === '$') return (v < 0 ? '-' : '') + f$(Math.abs(v));
  if (unit === '$/hr') return f$(v) + '/hr';
  // 'rate' (TPPH) -- a plain ratio, not a signed gap -- no $ and no +/- sign, same reasoning
  // as '$/hr' (SPPH) just above: this isn't a vs-target delta, it's the figure itself.
  if (unit === 'rate') return fN(v, 2);
  return (v >= 0 ? '+' : '') + fN(v, 1);
}

// Owner-requested 2026-11-05: drop the bare "(signed)" suffix from these column labels and
// instead carry the direction with a small colored arrow + a one-line tooltip people can read
// without knowing what "signed" means. Tooltip wording depends on signedBasis (see
// engine/labor-opportunity-cost.js's LABOR_OPP_COLUMNS comment) — "vs needed" and "vs
// scheduled" are genuinely different claims and must not share one sentence.
const _SIGNED_TOOLTIP = {
  needed: {
    $: 'Positive = scheduled/spent more than needed (overstaffed). Negative = less than needed (understaffed).',
    hrs: 'Positive = more hours than needed (overstaffed). Negative = fewer hours than needed (understaffed).',
  },
  sched: {
    $: 'Positive = ran over the schedule’s $ plan. Negative = ran under the schedule’s $ plan.',
    hrs: 'Positive = worked more hours than scheduled. Negative = worked fewer hours than scheduled.',
  },
};

function SignedCell({ v, unit, signedBasis }) {
  if (v == null || !signedBasis) return _fmt(v, unit);
  const tip = _SIGNED_TOOLTIP[signedBasis]?.[unit] || '';
  const over = v >= 0;
  return div({ style: { display: 'inline-flex', alignItems: 'center', gap: 3, cursor: tip ? 'help' : undefined }, title: tip },
    h('span', { style: { color: over ? '#ef4444' : '#10b981', fontSize: '8px', lineHeight: 1 } }, over ? '▲' : '▼'),
    h('span', null, _fmt(v, unit)),
  );
}

const _allStores = lazyRoster(() => activeStoreLocs().map(l => ({ loc: l })));

export function LaborOpportunityCostPanel({ ds, stores, onClose }) {
  const { useState } = React;
  const [rows, setRows] = useState(null);
  const [range, setRange] = useState(null);
  const [drillLoc, setDrillLoc] = useState(null);
  const { sorted, sortKey, sortDir, onSort } = useSortedRows(rows);

  const run = async ({ locs, range }) => {
    setRows(buildLaborOpportunityCostReport(ds, { locs, range }));
    setRange(range);
    setDrillLoc(null);
  };

  const drillRows = (drillLoc && range) ? laborOpportunityCostDailyRows(ds, drillLoc, range) : [];

  const getExportData = () => ({
    title: 'Labor Opportunity Cost',
    headers: ['Store', ...LABOR_OPP_COLUMNS.map(c => c.label)],
    rows: (rows || []).map(r => [sName(r.loc) || r.name, ...LABOR_OPP_COLUMNS.map(c => _fmt(r[c.key], c.unit))]),
  });

  return h(ReportShell, {
    title: 'Labor Opportunity Cost', icon: '⏱️', onBack: onClose, articleKey: 'labor_opportunity_cost_guide',
    subtitlePrefix: 'OT, overstaffing and understaffing $ — broken into drivers, by store',
    stores: (stores && stores.length) ? stores : _allStores, invOrgCoords: INV_ORG_COORDS, storeNames: STORE_NAMES,
    onRun: run, getExportData,
  },
    div({ style: { fontSize: '10.5px', color: 'var(--text2)', lineHeight: 1.6, marginBottom: 10, padding: '8px 10px', background: 'var(--surf2)', border: '.5px solid var(--bdr)', borderRadius: 8 } },
      h('b', null, 'Totals'), ' (OT $, Opportunity Cost $, Act-vs-Sched Opportunity $) are the real $ impact ',
      'summed across your whole selected range — "how much this cost us this period." ', h('b', null, 'Averages'),
      ' (the two hour-gap columns, Sales/Person-Hr) are the typical daily figure, not a sum — a staffing gap that ',
      'persists every day shouldn’t be read as if it multiplied. A large negative Opportunity Cost $ with a large ',
      'negative Act-vs-Needed Hrs means understaffing cost real sales; a large negative $ with hours running ABOVE ',
      'need points at overstaffing instead — check both together before coaching either direction.'),
    rows == null
      ? div({ style: { textAlign: 'center', color: 'var(--text3)', padding: 30, fontSize: '11px' } }, 'Choose a date range and location, then Run Report.')
      : !rows.length
        ? div({ style: { textAlign: 'center', color: 'var(--text3)', padding: 30, fontSize: '11px' } }, 'No stores matched this selection.')
        : div({ style: { overflowX: 'auto' } },
          h('table', { style: { width: '100%', borderCollapse: 'collapse', fontSize: '9.5px', minWidth: 1100 } },
            h('thead', null, h('tr', null,
              h(SortTh, { label: 'Store', colKey: 'name', sortKey, sortDir, onSort, style: { position: 'sticky', left: 0, background: 'var(--surf)' } }),
              ...LABOR_OPP_COLUMNS.map(c => h(SortTh, { key: c.key, label: c.label, colKey: c.key, sortKey, sortDir, onSort, align: 'right' })),
              h('th', { style: { padding: '5px 8px' } }, ''),
            )),
            h('tbody', null, ...sorted.map((r, i) => tr({ key: r.loc, style: { borderBottom: '.5px solid var(--bdr)', background: i % 2 ? 'var(--surf2)' : 'transparent' } },
              td({ style: { padding: '5px 8px', fontWeight: 600, color: 'var(--text)', whiteSpace: 'nowrap', position: 'sticky', left: 0, background: i % 2 ? 'var(--surf2)' : 'var(--surf)' } }, sName(r.loc) || r.name),
              ...LABOR_OPP_COLUMNS.map(c => td({ key: c.key, style: { padding: '5px 8px', textAlign: 'right', fontFamily: 'var(--mono)', color: 'var(--text2)' } },
                h(SignedCell, { v: r[c.key], unit: c.unit, signedBasis: c.signedBasis }))),
              td({ style: { padding: '5px 8px' } }, btn({ className: 'btn btn-sm', onClick: () => setDrillLoc(drillLoc === r.loc ? null : r.loc) }, drillLoc === r.loc ? 'Hide days' : 'Days')),
            ))),
          ),
        ),
    drillLoc && div({ style: { marginTop: 14 } },
      div({ style: { fontSize: '12px', fontWeight: 700, color: 'var(--text)', marginBottom: 6 } }, `${sName(drillLoc) || drillLoc} — daily detail (${range?.s || ''} to ${range?.e || ''})`),
      !drillRows.length
        ? div({ style: { color: 'var(--text3)', fontSize: '11px', padding: '10px 0' } }, 'No daily labor-opportunity data for this store in the selected range.')
        : div({ style: { overflowX: 'auto' } },
          h('table', { style: { width: '100%', borderCollapse: 'collapse', fontSize: '9.5px', minWidth: 900 } },
            h('thead', null, h('tr', null,
              h('th', { style: { padding: '5px 8px', textAlign: 'left' } }, 'Date'),
              ...LABOR_OPP_DAILY_KEYS.map(k => h('th', { key: k, style: { padding: '5px 8px', textAlign: 'right' } }, _DAILY_LABELS[k])),
            )),
            h('tbody', null, ...drillRows.map((r, i) => tr({ key: r.date, style: { borderBottom: '.5px solid var(--bdr)', background: i % 2 ? 'var(--surf2)' : 'transparent' } },
              td({ style: { padding: '5px 8px', fontWeight: 600 } }, r.date),
              ...LABOR_OPP_DAILY_KEYS.map(k => td({ key: k, style: { padding: '5px 8px', textAlign: 'right', fontFamily: 'var(--mono)' } }, _fmt(r[k], _DAILY_UNIT[k]))),
            ))),
          ),
        ),
    ),
  );
}
