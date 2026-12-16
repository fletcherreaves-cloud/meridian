// @ts-nocheck
// ── Loss Prevention Summary report (Reports redesign Phase 2 proof-of-concept, 2026-10-15) ────
// First real report built on the new ReportShell (date range + LocationSelector + Run, then
// Print/CSV/Excel/PDF export, all for free) -- see src/components/ReportShell.js and
// src/utils/report-export.js. The data itself comes from engine/loss-prevention-report.js,
// which reuses exactly the 16 metric-source.js keys Phase 1 just gave a real, agreed-upon
// direction to (memory/project-reports-redesign.md).
import * as React from 'react';
import { ReportShell } from '../components/ReportShell.js';
import { STORE_NAMES, INV_ORG_COORDS, sName, activeStoreLocs, lazyRoster } from '../constants.js';
import { fP, f$, fN } from '../utils/fmt.js';
import { buildLossPreventionReport, LOSS_PREVENTION_METRICS, lossPreventionDailyRows } from '../engine/loss-prevention-report.js';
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

export function LossPreventionReportPanel({ ds, stores, onClose }) {
  const { useState } = React;
  const [rows, setRows] = useState(null);
  const [range, setRange] = useState(null);
  const [drillLoc, setDrillLoc] = useState(null);
  const { sorted, sortKey, sortDir, onSort } = useSortedRows(rows);

  const run = async ({ locs, range }) => {
    setRows(buildLossPreventionReport(ds, { locs, range }));
    setRange(range);
    setDrillLoc(null);
  };

  const drillRows = (drillLoc && range) ? lossPreventionDailyRows(ds, drillLoc, range) : [];

  const getExportData = () => ({
    title: 'Loss Prevention Summary',
    headers: ['Store', ...LOSS_PREVENTION_METRICS.map(m => m.label)],
    rows: (rows || []).map(r => [sName(r.loc) || r.name, ...LOSS_PREVENTION_METRICS.map(m => _fmt(r[m.key], m.unit))]),
  });

  return h(ReportShell, {
    title: 'Loss Prevention Summary', icon: '🛡️', onBack: onClose, articleKey: 'loss_prevention_summary_guide',
    subtitlePrefix: 'Discount / Promo / Cash O-S / Refunds / Overrides / T-Reds, by store',
    stores: (stores && stores.length) ? stores : _allStores, invOrgCoords: INV_ORG_COORDS, storeNames: STORE_NAMES,
    onRun: run, getExportData,
  },
    rows == null
      ? div({ style: { textAlign: 'center', color: 'var(--text3)', padding: 30, fontSize: '11px' } }, 'Choose a date range and location, then Run Report.')
      : !rows.length
        ? div({ style: { textAlign: 'center', color: 'var(--text3)', padding: 30, fontSize: '11px' } }, 'No stores matched this selection.')
        : div({ style: { overflowX: 'auto' } },
          h('table', { style: { width: '100%', borderCollapse: 'collapse', fontSize: '9.5px', minWidth: 1100 } },
            h('thead', null, h('tr', null,
              h(SortTh, { label: 'Store', colKey: 'name', sortKey, sortDir, onSort, style: { position: 'sticky', left: 0, background: 'var(--surf)' } }),
              ...LOSS_PREVENTION_METRICS.map(m => h(SortTh, { key: m.key, label: m.label, colKey: m.key, sortKey, sortDir, onSort, align: 'right' })),
              h('th', { style: { padding: '5px 8px' } }, ''),
            )),
            h('tbody', null, ...sorted.map((r, i) => tr({ key: r.loc, style: { borderBottom: '.5px solid var(--bdr)', background: i % 2 ? 'var(--surf2)' : 'transparent' } },
              td({ style: { padding: '5px 8px', fontWeight: 600, color: 'var(--text)', whiteSpace: 'nowrap', position: 'sticky', left: 0, background: i % 2 ? 'var(--surf2)' : 'var(--surf)' } }, sName(r.loc) || r.name),
              ...LOSS_PREVENTION_METRICS.map(m => td({ key: m.key, style: { padding: '5px 8px', textAlign: 'right', fontFamily: 'var(--mono)', color: 'var(--text2)' } }, _fmt(r[m.key], m.unit))),
              td({ style: { padding: '5px 8px' } }, btn({ className: 'btn btn-sm', onClick: () => setDrillLoc(drillLoc === r.loc ? null : r.loc) }, drillLoc === r.loc ? 'Hide days' : 'Days')),
            ))),
          ),
        ),
    drillLoc && div({ style: { marginTop: 14 } },
      div({ style: { fontSize: '12px', fontWeight: 700, color: 'var(--text)', marginBottom: 6 } }, `${sName(drillLoc) || drillLoc} — daily detail (${range?.s || ''} to ${range?.e || ''})`),
      !drillRows.length
        ? div({ style: { color: 'var(--text3)', fontSize: '11px', padding: '10px 0' } }, 'No daily loss-prevention data for this store in the selected range.')
        : div({ style: { overflowX: 'auto' } },
          h('table', { style: { width: '100%', borderCollapse: 'collapse', fontSize: '9.5px', minWidth: 1300 } },
            h('thead', null, h('tr', null,
              h('th', { style: { padding: '5px 8px', textAlign: 'left' } }, 'Date'),
              ...LOSS_PREVENTION_METRICS.map(m => h('th', { key: m.key, style: { padding: '5px 8px', textAlign: 'right' } }, m.label)),
            )),
            h('tbody', null, ...drillRows.map((r, i) => tr({ key: r.date, style: { borderBottom: '.5px solid var(--bdr)', background: i % 2 ? 'var(--surf2)' : 'transparent' } },
              td({ style: { padding: '5px 8px', fontWeight: 600 } }, r.date),
              ...LOSS_PREVENTION_METRICS.map(m => td({ key: m.key, style: { padding: '5px 8px', textAlign: 'right', fontFamily: 'var(--mono)' } }, _fmt(r[m.key], m.unit))),
            ))),
          ),
        ),
    ),
  );
}
