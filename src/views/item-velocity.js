// @ts-nocheck
// ── Item Velocity report (Reports redesign Phase 5, 2026-10-16) ──────────────────────────────
// Built on ReportShell exactly like Loss Prevention Summary (Phase 2). Data comes from
// engine/item-velocity.js — one pass over ds.pmixRows, not the per-item Signal Lab resolver.
import * as React from 'react';
import { SearchInput } from '../components/SearchInput.js';
import { ReportShell } from '../components/ReportShell.js';
import { STORE_NAMES, INV_ORG_COORDS, sNameC, activeStoreLocs, lazyRoster } from '../constants.js';
import { f$, fN } from '../utils/fmt.js';
import { buildItemVelocityReport, DEFAULT_TOP_N } from '../engine/item-velocity.js';
import { useSortedRows, SortTh } from '../components/SortableTh.js';
import { ensureLazyFillWide, isLazyFillWideLoaded, isLazyFillWidePending, isLazyFillWideError } from '../engine/metric-source.js';

const h = React.createElement;
const div = (p, ...c) => h('div', p, ...c);
const td = (p, ...c) => h('td', p, ...c);
const tr = (p, ...c) => h('tr', p, ...c);

// Already-percentage number (e.g. +200, -35.5) — same convention weather-impact.js's fDelta.
function fTrend(n) { return n == null ? '—' : (n >= 0 ? '+' : '') + n.toFixed(1) + '%'; }

const _allStores = lazyRoster(() => activeStoreLocs().map(l => ({ loc: l })));

export function ItemVelocityPanel({ ds, stores, onClose }) {
  const { useState, useEffect, useMemo } = React;
  const [params, setParams] = useState(null); // {locs, range}, set by Run Report
  const [search, setSearch] = useState(''); // minor: name search over the already-run top-N list

  // 2026-12-13 fix (Panel Readiness Triage Batch 3, shared root cause with Price Change
  // Impact) — this report reads ds.pmixRows directly but never triggered its own load.
  // loadPmixRows() defaults to a bounded 40-day window and pmixRows is a LAZY_FILL_SOURCE that
  // stays EMPTY until some other panel happens to open first this session — so a 180-day range
  // here silently had nowhere near 180 days of real rows behind it, trend looked flat/empty, and
  // a reprice elsewhere in the same window was invisible too (even though this report has no
  // price-detection logic of its own, a stale/narrow pmixRows affects every pmix-reading report
  // identically). See price-change-impact.js's own header comment for the full reproduction;
  // same fix, same established pattern (pricing-engine.js's wide-tier wait).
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
    setSearch('');
    setParams({ locs, range });
  };
  // Recomputes once the wide fetch resolves (ds.pmixRows's reference changes when setDs
  // replaces it) -- a Run clicked before the wide load finished self-corrects instead of
  // permanently showing a false "no product-mix data" from the narrow/empty array.
  const rows = useMemo(() => {
    if (!params || wideState === 'pending') return null;
    return buildItemVelocityReport(ds, params);
  }, [ds, params, wideState]);
  const q = search.trim().toLowerCase();
  const filteredRows = useMemo(() => !rows ? rows : (!q ? rows : rows.filter(r => r.label.toLowerCase().includes(q))), [rows, q]);
  const { sorted, sortKey, sortDir, onSort } = useSortedRows(filteredRows);

  const getExportData = () => ({
    title: 'Item Velocity',
    headers: ['Item', 'Units Sold', 'Revenue ($)', 'Trend (1st half → 2nd half)'],
    rows: (filteredRows || []).map(r => [r.label, fN(r.totalSoldQty, 0), f$(r.totalRevenue), fTrend(r.trendPct)]),
  });

  return h(ReportShell, {
    title: 'Item Velocity', icon: '🔥', onBack: onClose, articleKey: 'item_velocity_guide',
    subtitlePrefix: `What's selling and what's dying, across the selected stores (top ${DEFAULT_TOP_N} by volume)`,
    stores: (stores && stores.length) ? stores : _allStores, invOrgCoords: INV_ORG_COORDS, storeNames: STORE_NAMES,
    onRun: run, getExportData,
  },
    div({ style: { fontSize: '10.5px', color: 'var(--text2)', lineHeight: 1.6, marginBottom: 10, padding: '8px 10px', background: 'var(--surf2)', border: '.5px solid var(--bdr)', borderRadius: 8 } },
      'One row per item sold across the stores you pick, aggregated into a district (or single-store) total, ',
      'sorted by units sold. ', h('b', null, 'Trend'), ' compares the first half of your date range to the second ',
      'half (each normalized to a per-day rate) — a big move either way is worth a look: a fast riser may be worth ',
      'featuring, a fast faller may be worth checking for a quality or availability issue.'),
    rows != null && rows.length ? div({ style: { marginBottom: 10 } },
      h(SearchInput, {
        type: 'text', value: search, onChange: e => setSearch(e.target.value),
        placeholder: '🔎 Search item name…',
        style: {
          width: '100%', maxWidth: 240, background: 'var(--surf)', border: '.5px solid var(--bdr)',
          borderRadius: 'var(--r)', color: 'var(--text)', fontSize: '11px', padding: '5px 10px',
        },
      })) : null,
    rows == null
      ? div({ style: { textAlign: 'center', color: 'var(--text3)', padding: 30, fontSize: '11px' } },
          params && wideState === 'pending' ? 'Loading full product-mix history…'
          : params && wideState === 'error' ? 'Full product-mix history failed to load — try again, or reopen this panel.'
          : 'Choose a date range and location, then Run Report.')
      : !rows.length
        ? div({ style: { textAlign: 'center', color: 'var(--text3)', padding: 30, fontSize: '11px' } }, 'No product-mix data for this selection.')
        : !filteredRows.length
          ? div({ style: { textAlign: 'center', color: 'var(--text3)', padding: 30, fontSize: '11px' } }, `No items match "${search.trim()}".`)
        : div({ style: { overflowX: 'auto' } },
          h('table', { style: { width: '100%', borderCollapse: 'collapse', fontSize: '9.5px', minWidth: 700 } },
            h('thead', null, h('tr', null,
              h(SortTh, { label: 'Item', colKey: 'label', sortKey, sortDir, onSort, style: { position: 'sticky', left: 0, background: 'var(--surf)' } }),
              h(SortTh, { label: 'Units Sold', colKey: 'totalSoldQty', sortKey, sortDir, onSort, align: 'right' }),
              h(SortTh, { label: 'Revenue ($)', colKey: 'totalRevenue', sortKey, sortDir, onSort, align: 'right' }),
              h(SortTh, { label: 'Trend', colKey: 'trendPct', sortKey, sortDir, onSort, align: 'right' }),
            )),
            h('tbody', null, ...sorted.map((r, i) => tr({ key: r.item, style: { borderBottom: '.5px solid var(--bdr)', background: i % 2 ? 'var(--surf2)' : 'transparent' } },
              td({ style: { padding: '5px 8px', fontWeight: 600, color: 'var(--text)', whiteSpace: 'nowrap', position: 'sticky', left: 0, background: i % 2 ? 'var(--surf2)' : 'var(--surf)' } }, r.label),
              td({ style: { padding: '5px 8px', textAlign: 'right', fontFamily: 'var(--mono)', color: 'var(--text2)' } }, fN(r.totalSoldQty, 0)),
              td({ style: { padding: '5px 8px', textAlign: 'right', fontFamily: 'var(--mono)', color: 'var(--text2)' } }, f$(r.totalRevenue)),
              td({ style: { padding: '5px 8px', textAlign: 'right', fontFamily: 'var(--mono)', color: r.trendPct == null ? 'var(--text3)' : r.trendPct >= 0 ? '#10b981' : '#ef4444' } }, fTrend(r.trendPct)),
            ))),
          ),
        ),
  );
}
