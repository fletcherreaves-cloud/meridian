// @ts-nocheck
// Delivery Reconciliation (Uber Eats) -- owner request 2026-12-03, UI for the Phase 2-3 engine
// shipped in PR #2129 (src/engine/delivery-reconciliation.js). No automated pull exists for
// either Uber Eats report -- this panel reads back whatever the owner has manually uploaded
// through the normal Data Manager upload flow (src/parsers/index.js's
// parseUberEatsPayoutSummary/parseUberEatsOrderDetail, content-sniffed, not filename-matched --
// see PR #2127). DoorDash is not built yet (no real sample exists as of this panel's build) --
// this is Uber Eats only until that sibling ships; see
// memory/plan-delivery-platform-reconciliation-2026-12-03.md for the full design history.
import * as React from 'react';
import { STORE_NAMES, INV_ORG_COORDS, sNameC } from '../constants.js';
import { RoutePanelShell } from '../components/ModalShell.js';
import { LocationSelector, buildLocationHierarchy, locationSelectorLocs } from '../components/PanelControls.js';
import { loadUberEatsPayoutSummary, loadUberEatsOrderDetail, loadStoreTaxRates } from '../lib/supabase.js';
import { buildPeriodRows, locsMissingTaxRate, checkOrdersTax } from '../engine/delivery-reconciliation.js';

const h = React.createElement;
const div = (p, ...c) => h('div', p, ...c);
const span = (p, ...c) => h('span', p, ...c);
const btn = (p, ...c) => h('button', p, ...c);

const ALL_STORES = Object.keys(STORE_NAMES).map(loc => ({ loc }));

// 2 years back -- the owner is actively backfilling Uber Eats history as of 2026-12-03 ("Data
// depth is never the limiter" standing rule); the loaders' own default (180d) would silently
// truncate a real multi-year backfill right as it's happening.
const DAYS_BACK = 730;

const fMoney = n => (n == null ? '—' : (n < 0 ? '-$' + Math.abs(n).toFixed(2) : '$' + n.toFixed(2)));
const fRate = n => (n == null ? '—' : (n * 100).toFixed(2) + '%');
const fDate = d => (d instanceof Date && !isNaN(d) ? d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : '—');

const _pillStyle = (active) => ({
  padding: '4px 12px', borderRadius: 'var(--r)',
  border: '.5px solid ' + (active ? 'rgba(245,158,11,.4)' : 'var(--bdr)'),
  background: active ? 'var(--adim)' : 'transparent',
  color: active ? 'var(--amber)' : 'var(--text2)',
  fontSize: '11px', fontWeight: active ? 700 : 400, cursor: 'pointer',
});

function Tile({ label, value, tone }) {
  const col = tone === 'bad' ? '#ef4444' : tone === 'warn' ? '#f59e0b' : tone === 'good' ? '#10b981' : 'var(--text)';
  return div({ style: { flex: '1 1 150px', border: '.5px solid var(--bdr)', borderRadius: 'var(--rl)', padding: '10px 14px', background: 'var(--surf2)' } },
    div({ style: { fontSize: 10, color: 'var(--text3)', textTransform: 'uppercase', letterSpacing: '.04em' } }, label),
    div({ style: { fontSize: 20, fontWeight: 800, color: col, fontVariantNumeric: 'tabular-nums' } }, value),
  );
}

// The payout-summary report is sparse by Uber's own design -- a period only derives a real
// date range once its matching Order Detail export has also been uploaded
// (payoutPeriodDateRangesForStore silently skips the rest, by design -- see that function's own
// comment). This table shows BOTH matched and still-unmatched periods so a missing Order Detail
// upload reads as a visible status ("Awaiting Order Detail"), never a silent gap in the report.
function PeriodsTable({ rows }) {
  if (!rows.length) return div({ style: { padding: 20, textAlign: 'center', color: 'var(--text3)', fontSize: 11 } }, 'No payout periods for this selection yet.');
  const cols = ['Store', 'Payout Date', 'Period Covered', 'Orders', 'Sales (excl. tax)', 'Total Payout', 'Status'];
  return div({ style: { overflowX: 'auto' } },
    h('table', { style: { width: '100%', minWidth: 680, borderCollapse: 'collapse', fontSize: 11.5 } },
      h('thead', null, h('tr', { style: { background: 'var(--surf2)' } },
        ...cols.map((lbl, i) => h('th', { key: lbl, style: { textAlign: i >= 3 ? 'right' : 'left', padding: '6px 10px', color: 'var(--text2)', whiteSpace: 'nowrap' } }, lbl)),
      )),
      h('tbody', null, ...rows.map((r, i) => h('tr', { key: r.loc + '-' + r.payoutReferenceId + '-' + i, style: { borderTop: '.5px solid var(--bdr)' } },
        h('td', { style: { padding: '5px 10px', color: 'var(--text)' } }, sNameC(r.loc)),
        h('td', { style: { padding: '5px 10px', color: 'var(--text3)', whiteSpace: 'nowrap' } }, fDate(r.payoutDate)),
        h('td', {
          style: { padding: '5px 10px', color: 'var(--text3)', whiteSpace: 'nowrap' },
          title: r.matched ? 'Derived from the min/max Order Date of this payout period\'s matching Order Detail rows.' : undefined,
        }, r.matched ? (fDate(r.start) + ' – ' + fDate(r.end)) : '—'),
        h('td', { style: { padding: '5px 10px', textAlign: 'right', fontVariantNumeric: 'tabular-nums' } }, r.orderCount ?? '—'),
        h('td', { style: { padding: '5px 10px', textAlign: 'right', fontVariantNumeric: 'tabular-nums' } }, fMoney(r.salesExclTax)),
        h('td', { style: { padding: '5px 10px', textAlign: 'right', fontWeight: 700, fontVariantNumeric: 'tabular-nums' } }, fMoney(r.totalPayout)),
        h('td', { style: { padding: '5px 10px' } }, r.matched
          ? span({ style: { fontSize: 10, fontWeight: 700, color: '#10b981' } }, '✓ Matched')
          : span({
            style: { fontSize: 10, fontWeight: 700, color: '#f59e0b' },
            title: 'No Order Detail export has been uploaded yet for this payout period -- the real date range can\'t be derived until it is.',
          }, '⏳ Awaiting Order Detail')),
      ))),
    ),
  );
}

function OrdersTable({ rows }) {
  if (!rows.length) return div({ style: { padding: 20, textAlign: 'center', color: 'var(--text3)', fontSize: 11 } }, 'No orders match this filter.');
  const cols = ['Store', 'Order', 'Sales (excl. tax)', 'Tax Charged', 'Effective Rate', 'Expected Rate', 'Rate', 'Split Tax', 'Remitted'];
  return div({ style: { overflowX: 'auto' } },
    h('table', { style: { width: '100%', minWidth: 780, borderCollapse: 'collapse', fontSize: 11.5 } },
      h('thead', null, h('tr', { style: { background: 'var(--surf2)' } },
        ...cols.map((lbl, i) => h('th', { key: lbl, style: { textAlign: i >= 2 ? 'right' : 'left', padding: '6px 10px', color: 'var(--text2)', whiteSpace: 'nowrap' } }, lbl)),
      )),
      h('tbody', null, ...rows.map((r, i) => h('tr', { key: r.loc + '-' + r.orderId + '-' + i, style: { borderTop: '.5px solid var(--bdr)' } },
        h('td', { style: { padding: '5px 10px', color: 'var(--text)' } }, sNameC(r.loc)),
        h('td', { style: { padding: '5px 10px', color: 'var(--text3)', fontFamily: 'monospace', fontSize: 10.5 } }, r.orderId),
        h('td', { style: { padding: '5px 10px', textAlign: 'right', fontVariantNumeric: 'tabular-nums' } }, fMoney(r.salesExclTax)),
        h('td', { style: { padding: '5px 10px', textAlign: 'right', fontVariantNumeric: 'tabular-nums' } }, fMoney(r.taxOnSales)),
        h('td', { style: { padding: '5px 10px', textAlign: 'right', fontVariantNumeric: 'tabular-nums' } }, fRate(r.effectiveRate)),
        h('td', { style: { padding: '5px 10px', textAlign: 'right', fontVariantNumeric: 'tabular-nums', color: 'var(--text3)' } }, fRate(r.expectedRate)),
        h('td', { style: { padding: '5px 10px', textAlign: 'right' } }, r.rateMatches == null ? '—' : (r.rateMatches
          ? span({ style: { color: '#10b981', fontWeight: 700 } }, '✓')
          : span({ style: { color: '#ef4444', fontWeight: 700 }, title: 'Effective rate is outside the default 0.2% tolerance of this store\'s known combined sales tax rate -- a real finding.' }, '✗'))),
        h('td', { style: { padding: '5px 10px', textAlign: 'right', fontVariantNumeric: 'tabular-nums' } }, fMoney(r.splitTax)),
        h('td', { style: { padding: '5px 10px', textAlign: 'right' } }, r.fullyRemittedByFacilitator == null ? '—' : (r.fullyRemittedByFacilitator
          ? span({ style: { color: '#10b981', fontSize: 10, fontWeight: 700 } }, 'Facilitator')
          : span({
            style: { color: '#f59e0b', fontSize: 10, fontWeight: 700 },
            title: 'Per Uber\'s own FAQ: no Marketplace Facilitator Tax withheld means this amount is passed back for the merchant to remit themselves -- expected in a non-facilitator jurisdiction, not by itself an error.',
          }, 'Self-remit'))),
      ))),
    ),
  );
}

export function DeliveryReconciliationPanel({ onClose }) {
  const { useState, useMemo, useEffect } = React;
  const [scopeValue, setScopeValue] = useState({ level: 'all', id: null });
  const [orderFilter, setOrderFilter] = useState('flagged'); // 'flagged' | 'all'
  const [data, setData] = useState(null); // { payoutRows, orderRows, taxRates }
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (data != null || loading) return;
    setLoading(true);
    Promise.all([
      loadUberEatsPayoutSummary({ daysBack: DAYS_BACK }),
      loadUberEatsOrderDetail({ daysBack: DAYS_BACK }),
      loadStoreTaxRates(),
    ]).then(([payoutRows, orderRows, taxRates]) => setData({ payoutRows: payoutRows || [], orderRows: orderRows || [], taxRates: taxRates || [] }))
      .catch(() => setData({ payoutRows: [], orderRows: [], taxRates: [] }))
      .finally(() => setLoading(false));
  }, [data, loading]);

  const tree = useMemo(() => buildLocationHierarchy(ALL_STORES, INV_ORG_COORDS, STORE_NAMES), []);
  const scopedLocs = useMemo(() => locationSelectorLocs(scopeValue, tree), [scopeValue, tree]);

  const { payoutRows, orderRows, taxRates } = data || { payoutRows: [], orderRows: [], taxRates: [] };

  const taxRatesByLoc = useMemo(() =>
    Object.fromEntries(taxRates.filter(r => r.combinedSalesTaxRate != null).map(r => [String(r.loc), r.combinedSalesTaxRate])),
  [taxRates]);

  const scopedOrderRows = useMemo(() => orderRows.filter(r => scopedLocs.includes(String(r.loc))), [orderRows, scopedLocs]);

  const periodRows = useMemo(() => buildPeriodRows(payoutRows, orderRows, scopedLocs), [payoutRows, orderRows, scopedLocs]);

  const taxSummary = useMemo(() => checkOrdersTax(scopedOrderRows, taxRatesByLoc), [scopedOrderRows, taxRatesByLoc]);
  const shownOrders = useMemo(() => {
    const rows = orderFilter === 'flagged' ? taxSummary.results.filter(r => r.rateMatches === false || r.fullyRemittedByFacilitator === false) : taxSummary.results;
    return [...rows].sort((a, b) => (a.rateMatches === false ? 0 : 1) - (b.rateMatches === false ? 0 : 1));
  }, [taxSummary, orderFilter]);

  const noRateLocs = useMemo(() => locsMissingTaxRate(scopedOrderRows, taxRatesByLoc), [scopedOrderRows, taxRatesByLoc]);

  const pendingPeriods = periodRows.filter(r => !r.matched).length;

  return h(RoutePanelShell, {
    icon: '🧾',
    title: 'Delivery Reconciliation',
    subtitle: 'Uber Eats payout periods (derived date range) + per-order tax verification — DoorDash once a real sample exists',
    onBack: onClose,
    headerExtra: h(LocationSelector, { stores: ALL_STORES, invOrgCoords: INV_ORG_COORDS, storeNames: STORE_NAMES, value: scopeValue, onChange: setScopeValue, variant: 'dropdown', multi: true }),
  },
    loading || data == null
      ? div({ style: { padding: 40, textAlign: 'center', color: 'var(--text3)', fontSize: 12 } }, 'Loading Uber Eats payout + order history and store tax rates…')
      : div({ style: { display: 'flex', flexDirection: 'column', gap: 18, padding: 16 } },
        div({ style: { display: 'flex', gap: 10, flexWrap: 'wrap' } },
          h(Tile, { label: 'Payout Periods', value: periodRows.length }),
          h(Tile, { label: 'Date Range Pending', value: pendingPeriods, tone: pendingPeriods ? 'warn' : 'good' }),
          h(Tile, { label: 'Orders Checked', value: taxSummary.checkedCount }),
          h(Tile, { label: 'Rate Mismatches', value: taxSummary.rateMismatchCount, tone: taxSummary.rateMismatchCount ? 'bad' : 'good' }),
          h(Tile, { label: 'Split Tax To Review', value: taxSummary.splitTaxNonZeroCount, tone: taxSummary.splitTaxNonZeroCount ? 'warn' : 'good' }),
          h(Tile, { label: 'No Rate / Not Completed', value: taxSummary.noRateCount + taxSummary.notCompletedCount }),
        ),
        noRateLocs.length > 0 && div({
          style: { fontSize: 11, color: '#f59e0b', background: 'rgba(245,158,11,.08)', border: '.5px solid rgba(245,158,11,.3)', borderRadius: 'var(--r)', padding: '8px 12px' },
        }, '⚠ No store tax rate on file yet for: ' + noRateLocs.map(l => sNameC(l)).join(', ') + ' — add it to the Organization Structure workbook\'s Locations sheet (Combined_Sales_Tax_Rate) and re-upload.'),
        div(null,
          div({ style: { fontSize: 13, fontWeight: 800, color: 'var(--text)', marginBottom: 8 } }, 'Payout Periods'),
          h(PeriodsTable, { rows: periodRows }),
        ),
        div(null,
          div({ style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8, flexWrap: 'wrap', gap: 8 } },
            div({ style: { fontSize: 13, fontWeight: 800, color: 'var(--text)' } }, 'Per-Order Tax Check'),
            div({ style: { display: 'flex', gap: 4 } },
              btn({ style: _pillStyle(orderFilter === 'flagged'), onClick: () => setOrderFilter('flagged') }, 'Flagged Only'),
              btn({ style: _pillStyle(orderFilter === 'all'), onClick: () => setOrderFilter('all') }, 'All Checked'),
            ),
          ),
          h(OrdersTable, { rows: shownOrders }),
          div({ style: { fontSize: 10, color: 'var(--text3)', padding: '4px 4px 0' } },
            'Rate ✗ is a real finding — the wrong tax rate was applied. A "Self-remit" Split Tax is expected in a non-facilitator ' +
            'jurisdiction per Uber\'s own FAQ, not an error on its own — review the amount, don\'t treat it as a bug. Only ' +
            '"Completed" orders are checked (Canceled/Refund/Unfulfilled rolled into "No Rate / Not Completed" above).'),
        ),
      ),
  );
}
