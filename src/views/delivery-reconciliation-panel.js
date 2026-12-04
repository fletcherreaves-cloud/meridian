// @ts-nocheck
// Delivery Reconciliation (Uber Eats) -- owner request 2026-12-03, UI for the Phase 2-3 engine
// shipped in PR #2129 and the Phase 6 QSRSoft cross-check (src/engine/delivery-
// reconciliation.js). No automated pull exists for any of these sources -- this panel reads
// back whatever the owner has manually uploaded through the normal Data Manager upload flow
// (src/parsers/index.js's parseUberEatsPayoutSummary/parseUberEatsOrderDetail/
// parseDeliveryTransactions, content-sniffed, not filename-matched -- see PRs #2127/#2129).
// DoorDash is not built yet (no real sample exists as of this panel's build) -- this is Uber
// Eats only until that sibling ships; see
// memory/plan-delivery-platform-reconciliation-2026-12-03.md for the full design history.
import * as React from 'react';
import { STORE_NAMES, INV_ORG_COORDS, sNameC } from '../constants.js';
import { RoutePanelShell } from '../components/ModalShell.js';
import { LocationSelector, buildLocationHierarchy, locationSelectorLocs } from '../components/PanelControls.js';
import { loadUberEatsPayoutSummary, loadUberEatsOrderDetail, loadStoreTaxRates, loadDeliveryTransactionsDaily } from '../lib/supabase.js';
import { buildPeriodRows, locsMissingTaxRate, checkOrdersTax, compareQsrTransactionsVsUberEatsDaily } from '../engine/delivery-reconciliation.js';
import { InfoIcon } from '../engine/forecast.js';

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
const fRate = n => (n == null ? '—' : (n * 100).toFixed(3) + '%'); // 3 decimals to match actual rate precision (e.g. 9.125%), and the diagnosis tooltips below which already use toFixed(3)
const fDate = d => (d instanceof Date && !isNaN(d) ? d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : '—');

// Header label with an optional InfoIcon -- same inline-flex wrapper this app's other table
// headers already use (e.g. analytics.js's Model Assignment "MAPE" column) when a column's
// meaning isn't self-evident from its name alone.
const thLabel = (label, kb) => kb
  ? span({ style: { display: 'inline-flex', alignItems: 'center', gap: 2, whiteSpace: 'nowrap' } }, label, h(InfoIcon, { articleKey: kb }))
  : label;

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
  const cols = ['Store', 'Payout Date', 'Period Covered', 'Orders', 'Sales (excl. tax)', 'Total Payout', { lbl: 'Status', kb: 'delivery_payout_status' }];
  return div({ style: { overflowX: 'auto' } },
    h('table', { style: { width: '100%', minWidth: 680, borderCollapse: 'collapse', fontSize: 11.5 } },
      h('thead', null, h('tr', { style: { background: 'var(--surf2)' } },
        ...cols.map((c, i) => {
          const lbl = typeof c === 'string' ? c : c.lbl;
          return h('th', { key: lbl, style: { textAlign: i >= 3 ? 'right' : 'left', padding: '6px 10px', color: 'var(--text2)', whiteSpace: 'nowrap' } }, thLabel(lbl, typeof c === 'string' ? null : c.kb));
        }),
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

// Diagnosis pill -- decisive PATTERN attribution (effective rate lands exactly on this store's
// own State+County rate, confirmed 2026-12-03 against the full November history: 44% of rate
// mismatches), a plain unexplained flag otherwise. Never invents a cause an order doesn't fit --
// see classifyRateMismatch's own header comment in delivery-reconciliation.js.
//
// ⚠️ CORRECTED 2026-12-03, same day this shipped: this pill used to read "Missing Municipal" and
// implied the pattern IS an error. It isn't necessarily one. Oklahoma and Florida both use
// destination-based sourcing for delivery orders -- the legally correct tax rate is the rate at
// the CUSTOMER'S delivery address, not the store's. Every order in this dataset is a delivery
// (confirmed: Dining Mode is 100% "Delivery - Partner Using Uber App", zero pickup, across all
// three diagnosis buckets). A store near the edge of town plausibly delivers a real share of its
// radius outside city limits, where no municipal tax is owed -- producing exactly this clean
// State+County-only cluster as a matter of CORRECT tax law, not a calculation bug. Uber Eats'
// order-detail export has no delivery-address field, so Meridian cannot tell the two apart from
// data alone -- see memory/finding-november-tax-reconciliation-2026-12-03.md's "CORRECTED" section.
function DiagnosisPill({ diagnosis }) {
  if (!diagnosis || diagnosis.type === 'correct') return null;
  if (diagnosis.type === 'missing_municipal') {
    return span({
      style: { fontSize: 10, fontWeight: 700, color: '#6d28d9', background: 'rgba(109,40,217,.1)', padding: '2px 7px', borderRadius: 'var(--r)', whiteSpace: 'nowrap' },
      title: `Effective rate (${(diagnosis.appliedRate * 100).toFixed(3)}%) matches this store's own State+County rate exactly -- the Municipal/city portion is absent from this order. This may be a tax error, OR it may be correct destination-based sourcing for a delivery outside city limits (OK/FL both source delivery tax to the customer's address, not the store's) -- Meridian can't tell which from this data, and the delivery address isn't visible in Uber Eats Manager either. Unverifiable from any data on hand right now; Uber Eats merchant support is the only remaining avenue.`,
    }, `State+County Only (${fMoney(diagnosis.amount)})`);
  }
  return span({
    style: { fontSize: 10, fontWeight: 700, color: '#ef4444', background: 'rgba(239,68,68,.1)', padding: '2px 7px', borderRadius: 'var(--r)', whiteSpace: 'nowrap' },
    title: `Effective rate (${(diagnosis.appliedRate * 100).toFixed(3)}%) doesn't match this store's combined rate OR its State+County rate -- doesn't fit the known pattern, needs a human look.`,
  }, '⚠ Needs Investigation');
}

function OrdersTable({ rows }) {
  if (!rows.length) return div({ style: { padding: 20, textAlign: 'center', color: 'var(--text3)', fontSize: 11 } }, 'No orders match this filter.');
  const cols = [
    'Store', 'Order', 'Sales (excl. tax)', 'Tax Charged',
    { lbl: 'Effective Rate', kb: 'delivery_tax_rate_check' },
    { lbl: 'Expected Rate', kb: 'delivery_tax_rate_check' },
    { lbl: 'Rate', kb: 'delivery_tax_rate_check' },
    { lbl: 'Diagnosis', kb: 'delivery_tax_diagnosis' },
    { lbl: 'Split Tax', kb: 'delivery_split_tax' },
    { lbl: 'Remitted', kb: 'delivery_split_tax' },
  ];
  return div({ style: { overflowX: 'auto' } },
    h('table', { style: { width: '100%', minWidth: 900, borderCollapse: 'collapse', fontSize: 11.5 } },
      h('thead', null, h('tr', { style: { background: 'var(--surf2)' } },
        ...cols.map((c, i) => {
          const lbl = typeof c === 'string' ? c : c.lbl;
          return h('th', { key: lbl, style: { textAlign: i >= 2 ? 'right' : 'left', padding: '6px 10px', color: 'var(--text2)', whiteSpace: 'nowrap' } }, thLabel(lbl, typeof c === 'string' ? null : c.kb));
        }),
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
        h('td', { style: { padding: '5px 10px', textAlign: 'right' } }, h(DiagnosisPill, { diagnosis: r.diagnosis })),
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

// QSRSoft (Transactions export) vs. Uber Eats' own order-level data, day by day. A day present
// on only one side shows '—' on the other, never dropped -- a gap (e.g. this date's Order
// Detail export not uploaded yet) is a visible status, same convention as PeriodsTable above.
function DailyCompareTable({ rows }) {
  if (!rows.length) return div({ style: { padding: 20, textAlign: 'center', color: 'var(--text3)', fontSize: 11 } }, 'No overlapping days for this filter.');
  const cols = ['Store', 'Date', 'QSRSoft Tax', 'Uber Tax', 'Tax Δ', 'QSRSoft Sales', 'Uber Sales', 'Sales Δ'];
  return div({ style: { overflowX: 'auto' } },
    h('table', { style: { width: '100%', minWidth: 720, borderCollapse: 'collapse', fontSize: 11.5 } },
      h('thead', null, h('tr', { style: { background: 'var(--surf2)' } },
        ...cols.map((lbl, i) => h('th', { key: lbl, style: { textAlign: i >= 2 ? 'right' : 'left', padding: '6px 10px', color: 'var(--text2)', whiteSpace: 'nowrap' } }, lbl)),
      )),
      h('tbody', null, ...rows.map((r, i) => {
        const flagged = r.taxDelta == null || Math.abs(r.taxDelta) > 1;
        return h('tr', { key: r.loc + '-' + r.date + '-' + i, style: { borderTop: '.5px solid var(--bdr)' } },
          h('td', { style: { padding: '5px 10px', color: 'var(--text)' } }, sNameC(r.loc)),
          h('td', { style: { padding: '5px 10px', color: 'var(--text3)', whiteSpace: 'nowrap' } }, r.date),
          h('td', { style: { padding: '5px 10px', textAlign: 'right', fontVariantNumeric: 'tabular-nums' } }, fMoney(r.qsrTax)),
          h('td', { style: { padding: '5px 10px', textAlign: 'right', fontVariantNumeric: 'tabular-nums' } }, fMoney(r.uberTax)),
          h('td', { style: { padding: '5px 10px', textAlign: 'right', fontVariantNumeric: 'tabular-nums', fontWeight: flagged ? 700 : 400, color: flagged ? '#f59e0b' : 'var(--text)' } }, r.taxDelta == null ? '—' : fMoney(r.taxDelta)),
          h('td', { style: { padding: '5px 10px', textAlign: 'right', fontVariantNumeric: 'tabular-nums' } }, fMoney(r.qsrSales)),
          h('td', { style: { padding: '5px 10px', textAlign: 'right', fontVariantNumeric: 'tabular-nums' } }, fMoney(r.uberSales)),
          h('td', { style: { padding: '5px 10px', textAlign: 'right', fontVariantNumeric: 'tabular-nums' } }, r.salesDelta == null ? '—' : fMoney(r.salesDelta)),
        );
      })),
    ),
  );
}

export function DeliveryReconciliationPanel({ onClose }) {
  const { useState, useMemo, useEffect } = React;
  const [scopeValue, setScopeValue] = useState({ level: 'all', id: null });
  const [orderFilter, setOrderFilter] = useState('flagged'); // 'flagged' | 'all'
  const [dailyFilter, setDailyFilter] = useState('flagged'); // 'flagged' | 'all'
  const [data, setData] = useState(null); // { payoutRows, orderRows, taxRates, transactionsDailyRows }
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (data != null || loading) return;
    setLoading(true);
    Promise.all([
      loadUberEatsPayoutSummary({ daysBack: DAYS_BACK }),
      loadUberEatsOrderDetail({ daysBack: DAYS_BACK }),
      loadStoreTaxRates(),
      loadDeliveryTransactionsDaily({ daysBack: DAYS_BACK }),
    ]).then(([payoutRows, orderRows, taxRates, transactionsDailyRows]) =>
      setData({ payoutRows: payoutRows || [], orderRows: orderRows || [], taxRates: taxRates || [], transactionsDailyRows: transactionsDailyRows || [] }))
      .catch(() => setData({ payoutRows: [], orderRows: [], taxRates: [], transactionsDailyRows: [] }))
      .finally(() => setLoading(false));
  }, [data, loading]);

  const tree = useMemo(() => buildLocationHierarchy(ALL_STORES, INV_ORG_COORDS, STORE_NAMES), []);
  const scopedLocs = useMemo(() => locationSelectorLocs(scopeValue, tree), [scopeValue, tree]);

  const { payoutRows, orderRows, taxRates, transactionsDailyRows } = data || { payoutRows: [], orderRows: [], taxRates: [], transactionsDailyRows: [] };

  // The FULL per-store rate breakdown (not just the combined number) -- checkOrdersTax uses the
  // breakdown to attribute a mismatch to "missing municipal" wherever that pattern actually
  // holds (real measurement, 2026-12-03: 44% of November's rate mismatches did), see
  // delivery-reconciliation.js's classifyRateMismatch.
  const taxRatesByLoc = useMemo(() =>
    Object.fromEntries(taxRates.filter(r => r.combinedSalesTaxRate != null).map(r => [String(r.loc), r])),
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

  // QSRSoft (actual POS, via its Transactions export) vs. Uber's own order-level data, matched
  // day-by-day -- the real second-source check, separate from the per-order rate/split-tax
  // checks above (which only verify Uber's OWN numbers are internally consistent). See
  // delivery-reconciliation.js's own header comment for why Transactions (not Tax Details) is
  // the source used here, and why the 'UberEats' vendor match is exact (never the '-1AD' variant).
  const DAILY_FLAG_THRESHOLD = 1; // $1 -- rounding/timing noise between two independent systems is expected; bigger than this is worth a look
  const dailyCompareRows = useMemo(() => {
    const out = [];
    for (const loc of scopedLocs) out.push(...compareQsrTransactionsVsUberEatsDaily(transactionsDailyRows, orderRows, loc));
    return out.sort((a, b) => (b.date > a.date ? 1 : -1));
  }, [transactionsDailyRows, orderRows, scopedLocs]);
  const shownDaily = useMemo(() => {
    if (dailyFilter === 'all') return dailyCompareRows;
    return dailyCompareRows.filter(r => r.taxDelta == null || Math.abs(r.taxDelta) > DAILY_FLAG_THRESHOLD);
  }, [dailyCompareRows, dailyFilter]);
  const dailyFlaggedCount = useMemo(() =>
    dailyCompareRows.filter(r => r.taxDelta == null || Math.abs(r.taxDelta) > DAILY_FLAG_THRESHOLD).length,
  [dailyCompareRows]);

  return h(RoutePanelShell, {
    icon: '🧾',
    title: 'Delivery Reconciliation',
    subtitle: 'Uber Eats payout periods (derived date range) + per-order tax verification — DoorDash once a real sample exists',
    onBack: onClose,
    headerExtra: div({ style: { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' } },
      h(LocationSelector, { stores: ALL_STORES, invOrgCoords: INV_ORG_COORDS, storeNames: STORE_NAMES, value: scopeValue, onChange: setScopeValue, variant: 'dropdown', multi: true }),
      // Loads once on mount and caches in state (see the effect above) -- after uploading a new
      // export through the normal Data Manager flow, this is how to see it without closing and
      // reopening the whole panel. Resetting `data` to null re-triggers that same effect.
      btn({
        className: 'btn btn-sm', disabled: loading, onClick: () => setData(null),
        title: 'Reload from Supabase -- use this after uploading a new Payout Summary/Order Detail/Tax Details/Transactions export.',
      }, loading ? '↻ Loading…' : '↻ Refresh'),
    ),
  },
    loading || data == null
      ? div({ style: { padding: 40, textAlign: 'center', color: 'var(--text3)', fontSize: 12 } }, 'Loading Uber Eats payout + order history and store tax rates…')
      : div({ style: { display: 'flex', flexDirection: 'column', gap: 18, padding: 16 } },
        div({ style: { display: 'flex', gap: 10, flexWrap: 'wrap' } },
          h(Tile, { label: 'Payout Periods', value: periodRows.length }),
          h(Tile, { label: 'Date Range Pending', value: pendingPeriods, tone: pendingPeriods ? 'warn' : 'good' }),
          h(Tile, { label: 'Orders Checked', value: taxSummary.checkedCount }),
          h(Tile, { label: 'Rate Mismatches', value: taxSummary.rateMismatchCount, tone: taxSummary.rateMismatchCount ? 'bad' : 'good' }),
          h(Tile, { label: 'State+County Only', value: taxSummary.missingMunicipalCount, tone: taxSummary.missingMunicipalCount ? 'warn' : 'good' }),
          h(Tile, { label: 'Needs Investigation', value: taxSummary.unexplainedMismatchCount, tone: taxSummary.unexplainedMismatchCount ? 'bad' : 'good' }),
          h(Tile, { label: 'Split Tax To Review', value: taxSummary.splitTaxNonZeroCount, tone: taxSummary.splitTaxNonZeroCount ? 'warn' : 'good' }),
          h(Tile, { label: 'No Rate / Not Completed', value: taxSummary.noRateCount + taxSummary.notCompletedCount }),
          h(Tile, {
            label: 'QSRSoft Days Flagged',
            value: transactionsDailyRows.length === 0 ? '—' : dailyFlaggedCount,
            tone: transactionsDailyRows.length === 0 ? undefined : (dailyFlaggedCount ? 'warn' : 'good'),
          }),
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
            'Rate ✗ means the effective rate charged doesn\'t match this store\'s combined rate — that part is measured, ' +
            'not assumed. "State+County Only" means the effective rate lands exactly on this store\'s own State+County ' +
            'rate (the municipal/city portion absent) — a decisive, measured PATTERN, not a confirmed error: every order ' +
            'here is a delivery, and Oklahoma/Florida both source delivery tax to the CUSTOMER\'S address, not the ' +
            'store\'s, so this may be correct tax law for a delivery outside city limits. Neither Meridian\'s data nor ' +
            'Uber Eats Manager shows the delivery address, so this currently can\'t be verified from anything on hand. ' +
            '"⚠ Needs Investigation" means the mismatch doesn\'t fit that pattern or any other checked here — it\'s real, ' +
            'but the cause isn\'t yet known. A "Self-remit" Split Tax is expected in a non-facilitator jurisdiction per ' +
            'Uber\'s own FAQ, not an error on its own — review the amount, don\'t treat it as a bug. Only "Completed" ' +
            'orders are checked (Canceled/Refund/Unfulfilled rolled into "No Rate / Not Completed" above).'),
        ),
        div(null,
          div({ style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8, flexWrap: 'wrap', gap: 8 } },
            div({ style: { fontSize: 13, fontWeight: 800, color: 'var(--text)', display: 'flex', alignItems: 'center' } }, 'QSRSoft vs. Uber Eats — Daily', h(InfoIcon, { articleKey: 'delivery_qsr_crosscheck' })),
            transactionsDailyRows.length > 0 && div({ style: { display: 'flex', gap: 4 } },
              btn({ style: _pillStyle(dailyFilter === 'flagged'), onClick: () => setDailyFilter('flagged') }, 'Flagged Only'),
              btn({ style: _pillStyle(dailyFilter === 'all'), onClick: () => setDailyFilter('all') }, 'All Days'),
            ),
          ),
          // Distinguish "nothing has been uploaded for this check yet" from "a real flagged
          // mismatch" -- every row reads qsrTax/qsrSales as null until a Transactions export
          // has been uploaded (Tax Details alone does NOT feed this check, see the panel's own
          // footnote below), and without this check the Daily table would otherwise render every
          // single day across every store as "flagged" the moment ANY Uber Eats data exists,
          // which reads as a wall of alarms rather than the true state: nothing to compare yet.
          transactionsDailyRows.length === 0
            ? div({ style: { padding: 20, textAlign: 'center', color: 'var(--text3)', fontSize: 11 } },
              'No QSRSoft Transactions data uploaded yet — upload the Transactions export (not Tax Details, which this check doesn\'t read) through Data Manager to enable this comparison.')
            : h(DailyCompareTable, { rows: shownDaily }),
          transactionsDailyRows.length > 0 && div({ style: { fontSize: 10, color: 'var(--text3)', padding: '4px 4px 0' } },
            'QSRSoft figures come from the Transactions export (its plain "UberEats" vendor tag only — never the "-1AD"/GMA ' +
            'Delivery variant, which Uber\'s own export never covers). Flagged = more than $1 apart, or a day present on only ' +
            'one side — small gaps are expected between two independent systems; a flagged day is a real one to look at.'),
        ),
      ),
  );
}
