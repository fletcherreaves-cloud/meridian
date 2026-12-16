// @ts-nocheck
// ── Controls ↔ Food Cost Linkage report (Reports redesign Phase 5, 2026-10-16) ───────────────
// Built on ReportShell exactly like Loss Prevention Summary (Phase 2). Data comes from
// engine/controls-food-cost-link.js — see that file's header for the owner's own ask this
// answers and why FOB's monthly ratios and Controls' daily meal/deposit facts have never been
// shown side by side before.
import * as React from 'react';
import { ReportShell } from '../components/ReportShell.js';
import { STORE_NAMES, INV_ORG_COORDS, sName, activeStoreLocs, lazyRoster } from '../constants.js';
import { fP, f$, fN } from '../utils/fmt.js';
import { buildControlsFoodCostReport, CONTROLS_FOOD_COST_METRICS, CONTROLS_LINK_METRICS, controlsFoodCostDailyRows } from '../engine/controls-food-cost-link.js';
import { useSortedRows, SortTh } from '../components/SortableTh.js';

const h = React.createElement;
const div = (p, ...c) => h('div', p, ...c);
const td = (p, ...c) => h('td', p, ...c);
const tr = (p, ...c) => h('tr', p, ...c);
const btn = (p, ...c) => h('button', p, ...c);

function _fmt(v, unit) {
  if (v == null) return '—';
  if (unit === 'pct') return fP(v, 2);
  if (unit === '$') return f$(v);
  return fN(v, 0);
}

const _allStores = lazyRoster(() => activeStoreLocs().map(l => ({ loc: l })));

export function ControlsFoodCostLinkPanel({ ds, stores, onClose }) {
  const { useState } = React;
  const [rows, setRows] = useState(null);
  const [drillKey, setDrillKey] = useState(null); // `${loc}|${month}`, matches each row's own key
  const { sorted, sortKey, sortDir, onSort } = useSortedRows(rows);

  const run = async ({ locs, range }) => {
    setRows(buildControlsFoodCostReport(ds, { locs, range }));
    setDrillKey(null);
  };

  const drillRow = drillKey ? sorted.find(r => (r.loc + '|' + r.month) === drillKey) : null;
  const drillRows = drillRow ? controlsFoodCostDailyRows(ds, drillRow.loc, drillRow.month) : [];

  const getExportData = () => ({
    title: 'Controls ↔ Food Cost Linkage',
    headers: ['Store', 'Month', ...CONTROLS_FOOD_COST_METRICS.map(m => m.label)],
    rows: (rows || []).map(r => [sName(r.loc) || r.name, r.month, ...CONTROLS_FOOD_COST_METRICS.map(m => _fmt(r[m.key], m.unit))]),
  });

  return h(ReportShell, {
    title: 'Controls ↔ Food Cost Linkage', icon: '🔗', onBack: onClose, articleKey: 'controls_food_cost_link_guide',
    subtitlePrefix: 'FOB-reported food-cost ratios alongside Controls’ meal/deposit/discount facts, by store and month',
    stores: (stores && stores.length) ? stores : _allStores, invOrgCoords: INV_ORG_COORDS, storeNames: STORE_NAMES,
    onRun: run, getExportData,
  },
    div({ style: { fontSize: '10.5px', color: 'var(--text2)', lineHeight: 1.6, marginBottom: 10, padding: '8px 10px', background: 'var(--surf2)', border: '.5px solid var(--bdr)', borderRadius: 8 } },
      'How to read this: FOB reports ', h('b', null, 'once a month'), '; Controls records daily — both are resolved to the ',
      h('b', null, 'same whole calendar months'), ' covering your selected range, so the two families line up on the real ',
      'period FOB actually reports for. A store with rising Employee Meal $/count but no matching move in FOB’s own ',
      'reported Emp Meal %, or vice versa, is the disconnect worth a closer look — that comparison has never been ',
      'surfaced in one place before this report.'),
    rows == null
      ? div({ style: { textAlign: 'center', color: 'var(--text3)', padding: 30, fontSize: '11px' } }, 'Choose a date range and location, then Run Report.')
      : !rows.length
        ? div({ style: { textAlign: 'center', color: 'var(--text3)', padding: 30, fontSize: '11px' } }, 'No stores matched this selection.')
        : div({ style: { overflowX: 'auto' } },
          h('table', { style: { width: '100%', borderCollapse: 'collapse', fontSize: '9.5px', minWidth: 1300 } },
            h('thead', null, h('tr', null,
              h(SortTh, { label: 'Store', colKey: 'name', sortKey, sortDir, onSort, style: { position: 'sticky', left: 0, background: 'var(--surf)' } }),
              h(SortTh, { label: 'Month', colKey: 'month', sortKey, sortDir, onSort }),
              ...CONTROLS_FOOD_COST_METRICS.map(m => h(SortTh, { key: m.key, label: m.label, colKey: m.key, sortKey, sortDir, onSort, align: 'right' })),
              h('th', { style: { padding: '5px 8px' } }, ''),
            )),
            h('tbody', null, ...sorted.map((r, i) => {
              const rowKey = r.loc + '|' + r.month;
              return tr({ key: rowKey, style: { borderBottom: '.5px solid var(--bdr)', background: i % 2 ? 'var(--surf2)' : 'transparent' } },
                td({ style: { padding: '5px 8px', fontWeight: 600, color: 'var(--text)', whiteSpace: 'nowrap', position: 'sticky', left: 0, background: i % 2 ? 'var(--surf2)' : 'var(--surf)' } }, sName(r.loc) || r.name),
                td({ style: { padding: '5px 8px', color: 'var(--text2)', whiteSpace: 'nowrap' } }, r.month),
                ...CONTROLS_FOOD_COST_METRICS.map(m => td({ key: m.key, style: { padding: '5px 8px', textAlign: 'right', fontFamily: 'var(--mono)', color: 'var(--text2)' } }, _fmt(r[m.key], m.unit))),
                td({ style: { padding: '5px 8px' } }, btn({ className: 'btn btn-sm', onClick: () => setDrillKey(drillKey === rowKey ? null : rowKey) }, drillKey === rowKey ? 'Hide days' : 'Days')),
              );
            })),
          ),
        ),
    drillRow && div({ style: { marginTop: 14 } },
      div({ style: { fontSize: '12px', fontWeight: 700, color: 'var(--text)', marginBottom: 6 } }, `${sName(drillRow.loc) || drillRow.name} — daily Controls detail for ${drillRow.month} (FOB's own ratios are monthly-only and have no daily equivalent to drill into)`),
      !drillRows.length
        ? div({ style: { color: 'var(--text3)', fontSize: '11px', padding: '10px 0' } }, 'No daily Controls data for this store/month.')
        : div({ style: { overflowX: 'auto' } },
          h('table', { style: { width: '100%', borderCollapse: 'collapse', fontSize: '9.5px', minWidth: 800 } },
            h('thead', null, h('tr', null,
              h('th', { style: { padding: '5px 8px', textAlign: 'left' } }, 'Date'),
              ...CONTROLS_LINK_METRICS.map(m => h('th', { key: m.key, style: { padding: '5px 8px', textAlign: 'right' } }, m.label)),
            )),
            h('tbody', null, ...drillRows.map((r, i) => tr({ key: r.date, style: { borderBottom: '.5px solid var(--bdr)', background: i % 2 ? 'var(--surf2)' : 'transparent' } },
              td({ style: { padding: '5px 8px', fontWeight: 600 } }, r.date),
              ...CONTROLS_LINK_METRICS.map(m => td({ key: m.key, style: { padding: '5px 8px', textAlign: 'right', fontFamily: 'var(--mono)' } }, _fmt(r[m.key], m.unit))),
            ))),
          ),
        ),
    ),
  );
}
