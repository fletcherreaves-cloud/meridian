// @ts-nocheck
// ── Price Change Impact report (Reports redesign Phase 5, 2026-10-16) ────────────────────────
// Built on ReportShell exactly like Loss Prevention Summary (Phase 2). Data comes from
// engine/price-change-impact.js, which reuses price-events.js's existing confirmed-step
// detector (the same one the Pricing Engine's live simulator and Signal Lab already trust) —
// this report is the retrospective view that detector has never had.
import * as React from 'react';
import { ReportShell } from '../components/ReportShell.js';
import { STORE_NAMES, INV_ORG_COORDS, sName, activeStoreLocs, lazyRoster } from '../constants.js';
import { f$, fN } from '../utils/fmt.js';
import { buildPriceChangeImpactReport, priceChangeDailyRows, DEFAULT_WINDOW_DAYS } from '../engine/price-change-impact.js';
import { useSortedRows, SortTh } from '../components/SortableTh.js';
import { ensureLazyFillWide, isLazyFillWideLoaded, isLazyFillWidePending, isLazyFillWideError } from '../engine/metric-source.js';

const h = React.createElement;
const div = (p, ...c) => h('div', p, ...c);
const td = (p, ...c) => h('td', p, ...c);
const tr = (p, ...c) => h('tr', p, ...c);
const btn = (p, ...c) => h('button', p, ...c);

// Already-percentage numbers (e.g. +10, -3.2) — same convention weather-impact.js's fDelta
// uses, not utils/fmt.js's fraction-expecting fP/fPct.
function fDelta(n) { return n == null ? '—' : (n >= 0 ? '+' : '') + n.toFixed(1) + '%'; }
function fAvg(n) { return n == null ? '—' : f$(n); }
function fDays(n) { return n == null ? '—' : String(n); }

const COLS = [
  { key: 'date', label: 'Change Date', fmt: v => v || '—' },
  { key: 'itemsChanged', label: 'Items Repriced', fmt: fDays },
  { key: 'meanStepPct', label: 'Avg Price Step', fmt: fDelta },
  { key: 'beforeSalesAvg', label: 'Avg Sales, Before', fmt: fAvg },
  { key: 'afterSalesAvg', label: 'Avg Sales, After', fmt: fAvg },
  { key: 'salesDeltaPct', label: 'Sales Δ', fmt: fDelta },
  { key: 'beforeGCAvg', label: 'Avg Guests, Before', fmt: v => v == null ? '—' : fN(v, 0) },
  { key: 'afterGCAvg', label: 'Avg Guests, After', fmt: v => v == null ? '—' : fN(v, 0) },
  { key: 'gcDeltaPct', label: 'Guests Δ', fmt: fDelta },
  { key: 'beforeDaysObserved', label: 'Days Observed, Before', fmt: fDays },
  { key: 'afterDaysObserved', label: 'Days Observed, After', fmt: fDays },
];

const _allStores = lazyRoster(() => activeStoreLocs().map(l => ({ loc: l })));

export function PriceChangeImpactPanel({ ds, stores, onClose }) {
  const { useState, useEffect, useMemo } = React;
  const [params, setParams] = useState(null); // {locs, range}, set by Run Report
  const [drillKey, setDrillKey] = useState(null); // `${loc}|${date}`, matches each row's own key

  // 2026-12-13 fix (Panel Readiness Triage Batch 3) — this report reads ds.pmixRows directly
  // but never triggered its own load. loadPmixRows() defaults to a bounded 40-day window (see
  // its own header comment in lib/supabase.js), and pmixRows is a LAZY_FILL_SOURCE that stays
  // EMPTY until some other panel happens to open first this session — so a confirmed price
  // change detected by priceChangeEvents() (which needs 14+ observed days flat before AND
  // after the change, i.e. real history) was invisible at ANY lookback, including the owner's
  // reported 180 days, whenever this was the first pmix-reading panel opened, or whenever the
  // change was older than whatever narrow 40-day fetch another panel had already triggered.
  // Reproduced by reading price-change-impact.js/item-velocity.js's engines directly: neither
  // ever calls ensureLazyFill/ensureLazyFillWide, and the existing panel tests only ever pass
  // ds.pmixRows in pre-populated as a prop — they never exercised whether the real app
  // populates it before the panel opens. Fix mirrors pricing-engine.js's own wide-tier wait
  // (ensureLazyFillWide/isLazyFillWideLoaded/-Pending/-Error from metric-source.js), the
  // established pattern for this exact problem — not a new one.
  const [wideState, setWideState] = useState(isLazyFillWideLoaded('pmixRows') ? 'loaded' : 'idle');
  useEffect(() => {
    if (isLazyFillWideLoaded('pmixRows')) { setWideState('loaded'); return; }
    const stillPending = ensureLazyFillWide('pmixRows');
    if (!stillPending) { setWideState(isLazyFillWideError('pmixRows') ? 'error' : 'loaded'); return; }
    setWideState('pending');
    const id = setInterval(() => {
      if (!isLazyFillWidePending('pmixRows')) { setWideState(isLazyFillWideError('pmixRows') ? 'error' : 'loaded'); clearInterval(id); }
    }, 300);
    return () => clearInterval(id);
  }, []);

  const run = async ({ locs, range }) => {
    setParams({ locs, range });
    setDrillKey(null);
  };
  // Recomputes automatically once the wide fetch resolves — ds.pmixRows's reference changes
  // when setDs replaces it (metric-source.js), so a Run clicked before the wide load finished
  // self-corrects instead of permanently showing a false "no confirmed price changes" built
  // from the narrow/empty array.
  const rows = useMemo(() => {
    if (!params || wideState === 'pending') return null;
    return buildPriceChangeImpactReport(ds, params);
  }, [ds, params, wideState]);
  const { sorted, sortKey, sortDir, onSort } = useSortedRows(rows);

  const drillRow = drillKey ? sorted.find(r => (r.loc + '|' + r.date) === drillKey) : null;
  const drillRows = drillRow ? priceChangeDailyRows(ds, drillRow.loc, drillRow.date) : [];

  const getExportData = () => ({
    title: 'Price Change Impact',
    headers: ['Store', ...COLS.map(c => c.label)],
    rows: (rows || []).map(r => [sName(r.loc) || r.name, ...COLS.map(c => c.fmt(r[c.key]))]),
  });

  return h(ReportShell, {
    title: 'Price Change Impact', icon: '🎚️', onBack: onClose, articleKey: 'price_change_impact_guide',
    subtitlePrefix: 'What happened to sales and guest counts in the 14 days after each confirmed repricing event',
    stores: (stores && stores.length) ? stores : _allStores, invOrgCoords: INV_ORG_COORDS, storeNames: STORE_NAMES,
    onRun: run, getExportData,
  },
    div({ style: { fontSize: '10.5px', color: 'var(--text2)', lineHeight: 1.6, marginBottom: 10, padding: '8px 10px', background: 'var(--surf2)', border: '.5px solid var(--bdr)', borderRadius: 8 } },
      'Only CONFIRMED repricing events show here — the same 14-observed-day-flat-before/after ', h('b', null, 'detector'),
      ' the Pricing Engine’s live simulator and Signal Lab already use, not a second one. One row per store per ',
      'confirmed change date within your selected range. A big, sustained sales/guest move after the change date is ',
      'this item set’s real measured price elasticity for this store — a small or flat one says the repricing cost ',
      'little in volume.'),
    rows == null
      ? div({ style: { textAlign: 'center', color: 'var(--text3)', padding: 30, fontSize: '11px' } },
          params && wideState === 'pending' ? 'Loading full price history…'
          : params && wideState === 'error' ? 'Full price history failed to load — try again, or reopen this panel.'
          : 'Choose a date range and location, then Run Report.')
      : !rows.length
        ? div({ style: { textAlign: 'center', color: 'var(--text3)', padding: 30, fontSize: '11px' } }, 'No confirmed price changes in this range/selection.')
        : div({ style: { overflowX: 'auto' } },
          h('table', { style: { width: '100%', borderCollapse: 'collapse', fontSize: '9.5px', minWidth: 1300 } },
            h('thead', null, h('tr', null,
              h(SortTh, { label: 'Store', colKey: 'name', sortKey, sortDir, onSort, style: { position: 'sticky', left: 0, background: 'var(--surf)' } }),
              ...COLS.map(c => h(SortTh, { key: c.key, label: c.label, colKey: c.key, sortKey, sortDir, onSort, align: 'right' })),
              h('th', { style: { padding: '5px 8px' } }, ''),
            )),
            h('tbody', null, ...sorted.map((r, i) => {
              const rowKey = r.loc + '|' + r.date;
              return tr({ key: rowKey, style: { borderBottom: '.5px solid var(--bdr)', background: i % 2 ? 'var(--surf2)' : 'transparent' } },
                td({ style: { padding: '5px 8px', fontWeight: 600, color: 'var(--text)', whiteSpace: 'nowrap', position: 'sticky', left: 0, background: i % 2 ? 'var(--surf2)' : 'var(--surf)' } }, sName(r.loc) || r.name),
                ...COLS.map(c => td({ key: c.key, style: { padding: '5px 8px', textAlign: 'right', fontFamily: 'var(--mono)', color: 'var(--text2)' } }, c.fmt(r[c.key]))),
                td({ style: { padding: '5px 8px' } }, btn({ className: 'btn btn-sm', onClick: () => setDrillKey(drillKey === rowKey ? null : rowKey) }, drillKey === rowKey ? 'Hide days' : 'Days')),
              );
            })),
          ),
        ),
    drillRow && div({ style: { marginTop: 14 } },
      div({ style: { fontSize: '12px', fontWeight: 700, color: 'var(--text)', marginBottom: 6 } }, `${sName(drillRow.loc) || drillRow.name} — daily sales/guests, ${DEFAULT_WINDOW_DAYS} days before/after the ${drillRow.date} change`),
      !drillRows.length
        ? div({ style: { color: 'var(--text3)', fontSize: '11px', padding: '10px 0' } }, 'No daily sales/guest data around this change date.')
        : div({ style: { overflowX: 'auto' } },
          h('table', { style: { width: '100%', borderCollapse: 'collapse', fontSize: '9.5px', minWidth: 600 } },
            h('thead', null, h('tr', null,
              h('th', { style: { padding: '5px 8px', textAlign: 'left' } }, 'Date'),
              h('th', { style: { padding: '5px 8px', textAlign: 'left' } }, 'Period'),
              h('th', { style: { padding: '5px 8px', textAlign: 'right' } }, 'Sales'),
              h('th', { style: { padding: '5px 8px', textAlign: 'right' } }, 'Guests'),
            )),
            h('tbody', null, ...drillRows.map((r, i) => tr({ key: r.date, style: { borderBottom: '.5px solid var(--bdr)', background: r.date === drillRow.date ? 'rgba(245,188,0,.12)' : (i % 2 ? 'var(--surf2)' : 'transparent') } },
              td({ style: { padding: '5px 8px', fontWeight: 600 } }, r.date),
              td({ style: { padding: '5px 8px', color: 'var(--text2)' } }, r.period),
              td({ style: { padding: '5px 8px', textAlign: 'right', fontFamily: 'var(--mono)' } }, r.sales == null ? '—' : f$(r.sales)),
              td({ style: { padding: '5px 8px', textAlign: 'right', fontFamily: 'var(--mono)' } }, r.gc == null ? '—' : fN(r.gc, 0)),
            ))),
          ),
        ),
    ),
  );
}
