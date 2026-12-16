// @ts-nocheck
// Delivery Reconciliation (Uber Eats + DoorDash) -- owner request 2026-12-03/04, UI for the
// Phase 2-3 engine shipped in PR #2129, the Phase 6 QSRSoft cross-check, and the DoorDash
// sibling added 2026-12-04 (src/engine/delivery-reconciliation.js). No automated pull exists
// for any of these sources -- this panel reads back whatever the owner has manually uploaded
// through the normal Data Manager upload flow (src/parsers/index.js's
// parseUberEatsPayoutSummary/parseUberEatsOrderDetail/parseDeliveryTransactions/
// parseDoorDashDetailedTransactions/parseDoorDashPayoutSummary, content-sniffed + filename
// matched -- see PRs #2127/#2129 and the DoorDash dispatch). ONE view for both platforms, per
// the owner's own framing ("tie in to our reconciliation") -- not a second silo.
import * as React from 'react';
import { STORE_NAMES, INV_ORG_COORDS, sName, activeStoreLocs, lazyRoster } from '../constants.js';
import { RoutePanelShell } from '../components/ModalShell.js';
import { LocationSelector, buildLocationHierarchy, locationSelectorLocs, simpleSelectStyle, useCustomLocationGroups } from '../components/PanelControls.js';
import { loadUberEatsPayoutSummary, loadUberEatsOrderDetail, loadStoreTaxRates, loadDeliveryTransactionsDaily, loadDoorDashTransactions, loadDoorDashPayoutSummary } from '../lib/supabase.js';
import {
  buildPeriodRows, locsMissingTaxRate, checkOrdersTax, compareQsrTransactionsVsUberEatsDaily,
  buildDoorDashPeriodRows, doordashLocsMissingTaxRate, checkDoorDashOrdersTax, compareQsrTransactionsVsDoorDashDaily,
  periodKeyOf, summarizeUberEatsFacilitatorRemittance, summarizeDoorDashFacilitatorRemittance,
} from '../engine/delivery-reconciliation.js';
import { InfoIcon } from '../engine/forecast.js';

const h = React.createElement;
const div = (p, ...c) => h('div', p, ...c);
const span = (p, ...c) => h('span', p, ...c);
const btn = (p, ...c) => h('button', p, ...c);

const ALL_STORES = lazyRoster(() => activeStoreLocs().map(loc => ({ loc })));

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
function PeriodsTable({ rows, kbPayoutStatus = 'delivery_payout_status', detailLabel = 'Order Detail' }) {
  if (!rows.length) return div({ style: { padding: 20, textAlign: 'center', color: 'var(--text3)', fontSize: 11 } }, 'No payout periods for this selection yet.');
  const cols = ['Store', 'Payout Date', 'Period Covered', 'Orders', 'Sales (excl. tax)', 'Total Payout', { lbl: 'Status', kb: kbPayoutStatus }];
  return div({ style: { overflowX: 'auto' } },
    h('table', { style: { width: '100%', minWidth: 680, borderCollapse: 'collapse', fontSize: 11.5 } },
      h('thead', null, h('tr', { style: { background: 'var(--surf2)' } },
        ...cols.map((c, i) => {
          const lbl = typeof c === 'string' ? c : c.lbl;
          return h('th', { key: lbl, style: { textAlign: i >= 3 ? 'right' : 'left', padding: '6px 10px', color: 'var(--text2)', whiteSpace: 'nowrap' } }, thLabel(lbl, typeof c === 'string' ? null : c.kb));
        }),
      )),
      h('tbody', null, ...rows.map((r, i) => h('tr', { key: r.loc + '-' + r.payoutReferenceId + '-' + i, style: { borderTop: '.5px solid var(--bdr)' } },
        h('td', { style: { padding: '5px 10px', color: 'var(--text)' } }, sName(r.loc)),
        h('td', { style: { padding: '5px 10px', color: 'var(--text3)', whiteSpace: 'nowrap' } }, fDate(r.payoutDate)),
        h('td', {
          style: { padding: '5px 10px', color: 'var(--text3)', whiteSpace: 'nowrap' },
          title: r.matched ? `Derived from the min/max Order Date of this payout period's matching ${detailLabel} rows.` : undefined,
        }, r.matched ? (fDate(r.start) + ' – ' + fDate(r.end)) : '—'),
        h('td', { style: { padding: '5px 10px', textAlign: 'right', fontVariantNumeric: 'tabular-nums' } }, r.orderCount ?? '—'),
        h('td', { style: { padding: '5px 10px', textAlign: 'right', fontVariantNumeric: 'tabular-nums' } }, fMoney(r.salesExclTax)),
        h('td', { style: { padding: '5px 10px', textAlign: 'right', fontWeight: 700, fontVariantNumeric: 'tabular-nums' } }, fMoney(r.totalPayout)),
        h('td', { style: { padding: '5px 10px' } }, r.matched
          ? span({ style: { fontSize: 10, fontWeight: 700, color: '#10b981' } }, '✓ Matched')
          : span({
            style: { fontSize: 10, fontWeight: 700, color: '#f59e0b' },
            title: `No ${detailLabel} export has been uploaded yet for this payout period -- the real date range can't be derived until it is.`,
          }, `⏳ Awaiting ${detailLabel}`)),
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
// vendor: 'uber' | 'doordash' -- only the tooltip wording differs (what each platform's own
// data can/can't show about the delivery address), never the underlying math or pattern check.
const _VENDOR_LABEL = { uber: 'Uber Eats', doordash: 'DoorDash' };
function DiagnosisPill({ diagnosis, vendor = 'uber' }) {
  if (!diagnosis || diagnosis.type === 'correct') return null;
  const vlabel = _VENDOR_LABEL[vendor];
  if (diagnosis.type === 'missing_municipal') {
    const unverifiable = vendor === 'doordash'
      ? `Unverifiable from this data: DoorDash's own export HAS a Delivery state/city/zip field, but it reads "N/A" on every real order measured so far -- not populated for this merchant, so it can't settle the question either.`
      : `Meridian can't tell which from this data, and the delivery address isn't visible in Uber Eats Manager either. Unverifiable from any data on hand right now; Uber Eats merchant support is the only remaining avenue.`;
    return span({
      style: { fontSize: 10, fontWeight: 700, color: '#6d28d9', background: 'rgba(109,40,217,.1)', padding: '2px 7px', borderRadius: 'var(--r)', whiteSpace: 'nowrap' },
      title: `Effective rate (${(diagnosis.appliedRate * 100).toFixed(3)}%) matches this store's own State+County rate exactly -- the Municipal/city portion is absent from this order. This may be a tax error, OR it may be correct destination-based sourcing for a delivery outside city limits (OK/FL both source delivery tax to the customer's address, not the store's). ${unverifiable}`,
    }, `State+County Only (${fMoney(diagnosis.amount)})`);
  }
  return span({
    style: { fontSize: 10, fontWeight: 700, color: '#ef4444', background: 'rgba(239,68,68,.1)', padding: '2px 7px', borderRadius: 'var(--r)', whiteSpace: 'nowrap' },
    title: `Effective rate (${(diagnosis.appliedRate * 100).toFixed(3)}%) doesn't match this store's combined rate OR its State+County rate -- doesn't fit the known pattern, needs a human look. (${vlabel})`,
  }, '⚠ Needs Investigation');
}

function OrdersTable({ rows, vendor = 'uber', kbSplitTax = 'delivery_split_tax' }) {
  if (!rows.length) return div({ style: { padding: 20, textAlign: 'center', color: 'var(--text3)', fontSize: 11 } }, 'No orders match this filter.');
  const cols = [
    'Store', 'Order', 'Sales (excl. tax)', 'Tax Charged',
    { lbl: 'Effective Rate', kb: 'delivery_tax_rate_check' },
    { lbl: 'Expected Rate', kb: 'delivery_tax_rate_check' },
    { lbl: 'Rate', kb: 'delivery_tax_rate_check' },
    { lbl: 'Diagnosis', kb: 'delivery_tax_diagnosis' },
    { lbl: 'Split Tax', kb: kbSplitTax },
    { lbl: 'Remitted', kb: kbSplitTax },
  ];
  const selfRemitTooltip = vendor === 'doordash'
    ? 'DoorDash\'s own "Subtotal tax passed to merchant" column is nonzero for this order -- that amount was passed back for the merchant to remit themselves, rather than withheld and remitted by DoorDash directly. Measured $0 on literally every real order in this store fleet\'s November export, so seeing this at all is itself worth a look.'
    : 'Per Uber\'s own FAQ: no Marketplace Facilitator Tax withheld means this amount is passed back for the merchant to remit themselves -- expected in a non-facilitator jurisdiction, not by itself an error.';
  return div({ style: { overflowX: 'auto' } },
    h('table', { style: { width: '100%', minWidth: 900, borderCollapse: 'collapse', fontSize: 11.5 } },
      h('thead', null, h('tr', { style: { background: 'var(--surf2)' } },
        ...cols.map((c, i) => {
          const lbl = typeof c === 'string' ? c : c.lbl;
          return h('th', { key: lbl, style: { textAlign: i >= 2 ? 'right' : 'left', padding: '6px 10px', color: 'var(--text2)', whiteSpace: 'nowrap' } }, thLabel(lbl, typeof c === 'string' ? null : c.kb));
        }),
      )),
      h('tbody', null, ...rows.map((r, i) => h('tr', { key: r.loc + '-' + r.orderId + '-' + i, style: { borderTop: '.5px solid var(--bdr)' } },
        h('td', { style: { padding: '5px 10px', color: 'var(--text)' } }, sName(r.loc)),
        h('td', { style: { padding: '5px 10px', color: 'var(--text3)', fontFamily: 'monospace', fontSize: 10.5 } }, r.orderId),
        h('td', { style: { padding: '5px 10px', textAlign: 'right', fontVariantNumeric: 'tabular-nums' } }, fMoney(r.salesExclTax)),
        h('td', { style: { padding: '5px 10px', textAlign: 'right', fontVariantNumeric: 'tabular-nums' } }, fMoney(r.taxOnSales)),
        h('td', { style: { padding: '5px 10px', textAlign: 'right', fontVariantNumeric: 'tabular-nums' } }, fRate(r.effectiveRate)),
        h('td', { style: { padding: '5px 10px', textAlign: 'right', fontVariantNumeric: 'tabular-nums', color: 'var(--text3)' } }, fRate(r.expectedRate)),
        h('td', { style: { padding: '5px 10px', textAlign: 'right' } }, r.rateMatches == null ? '—' : (r.rateMatches
          ? span({ style: { color: '#10b981', fontWeight: 700 } }, '✓')
          : span({ style: { color: '#ef4444', fontWeight: 700 }, title: 'Effective rate is outside the default 0.2% tolerance of this store\'s known combined sales tax rate -- a real finding.' }, '✗'))),
        h('td', { style: { padding: '5px 10px', textAlign: 'right' } }, h(DiagnosisPill, { diagnosis: r.diagnosis, vendor })),
        h('td', { style: { padding: '5px 10px', textAlign: 'right', fontVariantNumeric: 'tabular-nums' } }, fMoney(r.splitTax)),
        h('td', { style: { padding: '5px 10px', textAlign: 'right' } }, r.fullyRemittedByFacilitator == null ? '—' : (r.fullyRemittedByFacilitator
          ? span({ style: { color: '#10b981', fontSize: 10, fontWeight: 700 } }, 'Facilitator')
          : span({ style: { color: '#f59e0b', fontSize: 10, fontWeight: 700 }, title: selfRemitTooltip }, 'Self-remit'))),
      ))),
    ),
  );
}

// QSRSoft (Transactions export) vs. the platform's own order-level data, day by day. A day
// present on only one side shows '—' on the other, never dropped -- a gap (e.g. this date's
// order-level export not uploaded yet, OR a real one-sided status like a platform-side order
// that was later Cancelled/not-Delivered after it had already posted at the register -- see the
// DoorDash KB article) is a visible status, same convention as PeriodsTable above.
// `otherLabel`/`otherTaxKey`/`otherSalesKey`/`otherCountKey` let the DoorDash sibling reuse this
// unchanged rather than duplicating it -- the only thing that differs between the two vendors is
// which fields on the row hold the platform-side figures (uberTax/uberSales/uberOrderCount vs.
// ddTax/ddSales/ddOrderCount), never the rendering logic itself.
function DailyCompareTable({ rows, otherLabel = 'Uber', otherTaxKey = 'uberTax', otherSalesKey = 'uberSales' }) {
  if (!rows.length) return div({ style: { padding: 20, textAlign: 'center', color: 'var(--text3)', fontSize: 11 } }, 'No overlapping days for this filter.');
  const cols = ['Store', 'Date', 'QSRSoft Tax', otherLabel + ' Tax', 'Tax Δ', 'QSRSoft Sales', otherLabel + ' Sales', 'Sales Δ'];
  return div({ style: { overflowX: 'auto' } },
    h('table', { style: { width: '100%', minWidth: 720, borderCollapse: 'collapse', fontSize: 11.5 } },
      h('thead', null, h('tr', { style: { background: 'var(--surf2)' } },
        ...cols.map((lbl, i) => h('th', { key: lbl, style: { textAlign: i >= 2 ? 'right' : 'left', padding: '6px 10px', color: 'var(--text2)', whiteSpace: 'nowrap' } }, lbl)),
      )),
      h('tbody', null, ...rows.map((r, i) => {
        const flagged = r.taxDelta == null || Math.abs(r.taxDelta) > 1;
        return h('tr', { key: r.loc + '-' + r.date + '-' + i, style: { borderTop: '.5px solid var(--bdr)' } },
          h('td', { style: { padding: '5px 10px', color: 'var(--text)' } }, sName(r.loc)),
          h('td', { style: { padding: '5px 10px', color: 'var(--text3)', whiteSpace: 'nowrap' } }, r.date),
          h('td', { style: { padding: '5px 10px', textAlign: 'right', fontVariantNumeric: 'tabular-nums' } }, fMoney(r.qsrTax)),
          h('td', { style: { padding: '5px 10px', textAlign: 'right', fontVariantNumeric: 'tabular-nums' } }, fMoney(r[otherTaxKey])),
          h('td', { style: { padding: '5px 10px', textAlign: 'right', fontVariantNumeric: 'tabular-nums', fontWeight: flagged ? 700 : 400, color: flagged ? '#f59e0b' : 'var(--text)' } }, r.taxDelta == null ? '—' : fMoney(r.taxDelta)),
          h('td', { style: { padding: '5px 10px', textAlign: 'right', fontVariantNumeric: 'tabular-nums' } }, fMoney(r.qsrSales)),
          h('td', { style: { padding: '5px 10px', textAlign: 'right', fontVariantNumeric: 'tabular-nums' } }, fMoney(r[otherSalesKey])),
          h('td', { style: { padding: '5px 10px', textAlign: 'right', fontVariantNumeric: 'tabular-nums' } }, r.salesDelta == null ? '—' : fMoney(r.salesDelta)),
        );
      })),
    ),
  );
}

// ── Facilitator-Remittance Isolation (owner request 2026-12-04) ────────────────────────────
// "How much tax has the platform already remitted on our behalf vs. how much is still left for
// us to remit ourselves" -- per store, per month (the natural grain: it's how a sales-tax filing
// period actually works). One table renders either vendor's rows -- same shape
// (loc/period/facilitatorRemitted/selfRemitRemaining/overRemitted/orderCount) coming out of
// summarizeUberEatsFacilitatorRemittance/summarizeDoorDashFacilitatorRemittance (see those
// functions' own header comment in delivery-reconciliation.js for why the two summarizers
// themselves are NOT shared code, even though their output shape is).
function FacilitatorRemittanceTable({ rows, totalRow }) {
  if (!rows.length) return div({ style: { padding: 20, textAlign: 'center', color: 'var(--text3)', fontSize: 11 } }, 'No orders for this store selection in this period.');
  const cols = ['Store', { lbl: 'Facilitator Remitted', kb: 'delivery_facilitator_remittance' }, { lbl: 'Self-Remit Remaining', kb: 'delivery_facilitator_remittance' }, { lbl: 'Over-Remitted', kb: 'delivery_facilitator_remittance' }, 'Orders'];
  const row = (r, isTotal) => h('tr', {
    key: isTotal ? 'total' : r.loc,
    style: { borderTop: isTotal ? '1px solid var(--bdr)' : '.5px solid var(--bdr)', fontWeight: isTotal ? 800 : 400, background: isTotal ? 'var(--surf2)' : 'transparent' },
  },
    h('td', { style: { padding: '5px 10px', color: 'var(--text)' } }, isTotal ? 'District Total' : sName(r.loc)),
    h('td', { style: { padding: '5px 10px', textAlign: 'right', fontVariantNumeric: 'tabular-nums', color: '#10b981' } }, fMoney(r.facilitatorRemitted)),
    h('td', { style: { padding: '5px 10px', textAlign: 'right', fontVariantNumeric: 'tabular-nums', color: r.selfRemitRemaining > 0.01 ? '#f59e0b' : 'var(--text)' } }, fMoney(r.selfRemitRemaining)),
    h('td', {
      style: { padding: '5px 10px', textAlign: 'right', fontVariantNumeric: 'tabular-nums', color: r.overRemitted > 0.01 ? '#6d28d9' : 'var(--text3)' },
      title: r.overRemitted > 0.01 ? 'The facilitator remitted MORE than it collected on at least one real order this period -- a real, distinct state, not netted against this store\'s Self-Remit Remaining.' : undefined,
    }, fMoney(r.overRemitted)),
    h('td', { style: { padding: '5px 10px', textAlign: 'right', fontVariantNumeric: 'tabular-nums', color: 'var(--text3)' } }, r.orderCount),
  );
  return div({ style: { overflowX: 'auto' } },
    h('table', { style: { width: '100%', minWidth: 640, borderCollapse: 'collapse', fontSize: 11.5 } },
      h('thead', null, h('tr', { style: { background: 'var(--surf2)' } },
        ...cols.map((c, i) => {
          const lbl = typeof c === 'string' ? c : c.lbl;
          return h('th', { key: lbl, style: { textAlign: i >= 1 ? 'right' : 'left', padding: '6px 10px', color: 'var(--text2)', whiteSpace: 'nowrap' } }, thLabel(lbl, typeof c === 'string' ? null : c.kb));
        }),
      )),
      h('tbody', null,
        ...rows.map(r => row(r, false)),
        totalRow && row(totalRow, true),
      ),
    ),
  );
}

export function DeliveryReconciliationPanel({ onClose }) {
  const { useState, useMemo, useEffect } = React;
  const [scopeValue, setScopeValue] = useState({ level: 'all', id: null });
  const customGroups = useCustomLocationGroups();
  const [orderFilter, setOrderFilter] = useState('flagged'); // 'flagged' | 'all'
  const [dailyFilter, setDailyFilter] = useState('flagged'); // 'flagged' | 'all'
  const [ddOrderFilter, setDdOrderFilter] = useState('flagged'); // 'flagged' | 'all' -- DoorDash's own Per-Transaction Tax Check
  const [ddDailyFilter, setDdDailyFilter] = useState('flagged'); // 'flagged' | 'all' -- DoorDash's own QSRSoft daily cross-check
  const [remitPeriod, setRemitPeriod] = useState(null); // 'YYYY-MM' | null ('All' periods) -- Facilitator-Remittance Isolation's own period selector
  const [data, setData] = useState(null); // { payoutRows, orderRows, taxRates, transactionsDailyRows, ddTransactionRows, ddPayoutRows }
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (data != null || loading) return;
    setLoading(true);
    Promise.all([
      loadUberEatsPayoutSummary({ daysBack: DAYS_BACK }),
      loadUberEatsOrderDetail({ daysBack: DAYS_BACK }),
      loadStoreTaxRates(),
      loadDeliveryTransactionsDaily({ daysBack: DAYS_BACK }),
      loadDoorDashTransactions({ daysBack: DAYS_BACK }),
      loadDoorDashPayoutSummary({ daysBack: DAYS_BACK }),
    ]).then(([payoutRows, orderRows, taxRates, transactionsDailyRows, ddTransactionRows, ddPayoutRows]) =>
      setData({ payoutRows: payoutRows || [], orderRows: orderRows || [], taxRates: taxRates || [], transactionsDailyRows: transactionsDailyRows || [], ddTransactionRows: ddTransactionRows || [], ddPayoutRows: ddPayoutRows || [] }))
      .catch(() => setData({ payoutRows: [], orderRows: [], taxRates: [], transactionsDailyRows: [], ddTransactionRows: [], ddPayoutRows: [] }))
      .finally(() => setLoading(false));
  }, [data, loading]);

  const tree = useMemo(() => buildLocationHierarchy(ALL_STORES, INV_ORG_COORDS, STORE_NAMES), []);
  const scopedLocs = useMemo(() => locationSelectorLocs(scopeValue, tree), [scopeValue, tree]);

  const { payoutRows, orderRows, taxRates, transactionsDailyRows, ddTransactionRows, ddPayoutRows } = data || { payoutRows: [], orderRows: [], taxRates: [], transactionsDailyRows: [], ddTransactionRows: [], ddPayoutRows: [] };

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

  // ── DoorDash (task spawned 2026-12-04) -- same shape as the Uber Eats derivations above, on
  // purpose (see src/engine/delivery-reconciliation.js's checkDoorDashOrderTax header comment
  // for why the underlying math is NOT shared, even though the result shape is).
  const scopedDdTransactionRows = useMemo(() => ddTransactionRows.filter(r => scopedLocs.includes(String(r.loc))), [ddTransactionRows, scopedLocs]);
  const ddPeriodRows = useMemo(() => buildDoorDashPeriodRows(ddPayoutRows, ddTransactionRows, scopedLocs), [ddPayoutRows, ddTransactionRows, scopedLocs]);
  const ddTaxSummary = useMemo(() => checkDoorDashOrdersTax(scopedDdTransactionRows, taxRatesByLoc), [scopedDdTransactionRows, taxRatesByLoc]);
  const shownDdOrders = useMemo(() => {
    const rows = ddOrderFilter === 'flagged' ? ddTaxSummary.results.filter(r => r.rateMatches === false || r.fullyRemittedByFacilitator === false) : ddTaxSummary.results;
    return [...rows].sort((a, b) => (a.rateMatches === false ? 0 : 1) - (b.rateMatches === false ? 0 : 1));
  }, [ddTaxSummary, ddOrderFilter]);
  const ddNoRateLocs = useMemo(() => doordashLocsMissingTaxRate(scopedDdTransactionRows, taxRatesByLoc), [scopedDdTransactionRows, taxRatesByLoc]);
  const ddPendingPeriods = ddPeriodRows.filter(r => !r.matched).length;
  const haveDoorDash = ddTransactionRows.length > 0 || ddPayoutRows.length > 0;

  // QSRSoft vs. DoorDash, daily -- DoorDash sibling to the Uber Eats cross-check above.
  // Root-caused 2026-12-04 (memory/finding-doordash-qsr-daily-crosscheck-2026-12-04.md): NOT a
  // day-boundary bug (ruled out directly against real data) -- a net-vs-gross definitional gap,
  // already fixed inside compareQsrTransactionsVsDoorDashDaily/doordashDailyTotalsFromTransactions
  // by using DoorDash's post-discount `Subtotal for tax`, not its pre-discount `Subtotal`.
  const ddDailyCompareRows = useMemo(() => {
    const out = [];
    for (const loc of scopedLocs) out.push(...compareQsrTransactionsVsDoorDashDaily(transactionsDailyRows, ddTransactionRows, loc));
    return out.sort((a, b) => (b.date > a.date ? 1 : -1));
  }, [transactionsDailyRows, ddTransactionRows, scopedLocs]);
  const shownDdDaily = useMemo(() => {
    if (ddDailyFilter === 'all') return ddDailyCompareRows;
    return ddDailyCompareRows.filter(r => r.taxDelta == null || Math.abs(r.taxDelta) > DAILY_FLAG_THRESHOLD);
  }, [ddDailyCompareRows, ddDailyFilter]);
  const ddDailyFlaggedCount = useMemo(() =>
    ddDailyCompareRows.filter(r => r.taxDelta == null || Math.abs(r.taxDelta) > DAILY_FLAG_THRESHOLD).length,
  [ddDailyCompareRows]);

  // ── Facilitator-Remittance Isolation (owner request 2026-12-04) -- independent of everything
  // above: only reads each platform's own already-parsed order data, no QSRSoft involved.
  const ueRemit = useMemo(() => summarizeUberEatsFacilitatorRemittance(scopedOrderRows, taxRatesByLoc), [scopedOrderRows, taxRatesByLoc]);
  const ddRemit = useMemo(() => summarizeDoorDashFacilitatorRemittance(scopedDdTransactionRows), [scopedDdTransactionRows]);
  const remitPeriods = useMemo(() => {
    const keys = new Set();
    for (const r of ueRemit.rows) keys.add(r.period);
    for (const r of ddRemit.rows) keys.add(r.period);
    return [...keys].sort().reverse();
  }, [ueRemit, ddRemit]);
  // Default to the most recently seen period once the real data is in, rather than an empty
  // 'All' view on first load -- same "don't make the person pick before they've seen anything"
  // reasoning as other panels' own default-to-latest pickers.
  useEffect(() => {
    if (remitPeriod == null && remitPeriods.length) setRemitPeriod(remitPeriods[0]);
  }, [remitPeriods, remitPeriod]);
  const ueRemitRows = useMemo(() =>
    (remitPeriod ? ueRemit.rows.filter(r => r.period === remitPeriod) : ueRemit.rows).sort((a, b) => a.loc.localeCompare(b.loc)),
  [ueRemit, remitPeriod]);
  const ddRemitRows = useMemo(() =>
    (remitPeriod ? ddRemit.rows.filter(r => r.period === remitPeriod) : ddRemit.rows).sort((a, b) => a.loc.localeCompare(b.loc)),
  [ddRemit, remitPeriod]);
  const _remitTotal = (rows) => rows.length ? rows.reduce((acc, r) => ({
    facilitatorRemitted: acc.facilitatorRemitted + r.facilitatorRemitted,
    selfRemitRemaining: acc.selfRemitRemaining + r.selfRemitRemaining,
    overRemitted: acc.overRemitted + r.overRemitted,
    orderCount: acc.orderCount + r.orderCount,
  }), { facilitatorRemitted: 0, selfRemitRemaining: 0, overRemitted: 0, orderCount: 0 }) : null;
  const ueRemitTotal = useMemo(() => _remitTotal(ueRemitRows), [ueRemitRows]);
  const ddRemitTotal = useMemo(() => _remitTotal(ddRemitRows), [ddRemitRows]);

  return h(RoutePanelShell, {
    icon: '🧾',
    title: 'Delivery Reconciliation',
    subtitle: 'Uber Eats + DoorDash — payout periods (derived date range) + per-order/per-transaction tax verification',
    onBack: onClose,
    headerExtra: div({ style: { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' } },
      h(LocationSelector, { stores: ALL_STORES, invOrgCoords: INV_ORG_COORDS, storeNames: STORE_NAMES, customGroups, value: scopeValue, onChange: setScopeValue, variant: 'checklist', multi: true, collapsed: true }),
      // Loads once on mount and caches in state (see the effect above) -- after uploading a new
      // export through the normal Data Manager flow, this is how to see it without closing and
      // reopening the whole panel. Resetting `data` to null re-triggers that same effect.
      btn({
        className: 'btn btn-sm', disabled: loading, onClick: () => setData(null),
        title: 'Reload from Supabase -- use this after uploading a new Payout Summary/Order Detail/Tax Details/Transactions/DoorDash export.',
      }, loading ? '↻ Loading…' : '↻ Refresh'),
    ),
  },
    loading || data == null
      ? div({ style: { padding: 40, textAlign: 'center', color: 'var(--text3)', fontSize: 12 } }, 'Loading Uber Eats + DoorDash payout/transaction history and store tax rates…')
      : div({ style: { display: 'flex', flexDirection: 'column', gap: 18, padding: 16 } },
        div({ style: { fontSize: 13, fontWeight: 800, color: 'var(--text)', display: 'flex', alignItems: 'center', gap: 6 } }, '🛵 Uber Eats'),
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
        }, '⚠ No store tax rate on file yet for: ' + noRateLocs.map(l => sName(l)).join(', ') + ' — add it to the Organization Structure workbook\'s Locations sheet (Combined_Sales_Tax_Rate) and re-upload.'),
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

        div({ style: { borderTop: '1px solid var(--bdr)', margin: '4px 0' } }),
        div({ style: { fontSize: 13, fontWeight: 800, color: 'var(--text)', display: 'flex', alignItems: 'center', gap: 6 } }, '🚪 DoorDash'),
        !haveDoorDash
          ? div({ style: { padding: 20, textAlign: 'center', color: 'var(--text3)', fontSize: 11 } },
            'No DoorDash data uploaded yet — upload the "FINANCIAL_DETAILED_TRANSACTIONS" and "FINANCIAL_PAYOUT_SUMMARY" exports through Data Manager to enable this section.')
          : [
            div({ key: 'dd-tiles', style: { display: 'flex', gap: 10, flexWrap: 'wrap' } },
              h(Tile, { label: 'Payout Periods', value: ddPeriodRows.length }),
              h(Tile, { label: 'Date Range Pending', value: ddPendingPeriods, tone: ddPendingPeriods ? 'warn' : 'good' }),
              h(Tile, { label: 'Transactions Checked', value: ddTaxSummary.checkedCount }),
              h(Tile, { label: 'Rate Mismatches', value: ddTaxSummary.rateMismatchCount, tone: ddTaxSummary.rateMismatchCount ? 'bad' : 'good' }),
              h(Tile, { label: 'State+County Only', value: ddTaxSummary.missingMunicipalCount, tone: ddTaxSummary.missingMunicipalCount ? 'warn' : 'good' }),
              h(Tile, { label: 'Needs Investigation', value: ddTaxSummary.unexplainedMismatchCount, tone: ddTaxSummary.unexplainedMismatchCount ? 'bad' : 'good' }),
              h(Tile, { label: 'Split Tax To Review', value: ddTaxSummary.splitTaxNonZeroCount, tone: ddTaxSummary.splitTaxNonZeroCount ? 'warn' : 'good' }),
              h(Tile, { label: 'No Rate / Not Delivered', value: ddTaxSummary.noRateCount + ddTaxSummary.notDeliveredCount }),
              h(Tile, {
                label: 'QSRSoft Days Flagged',
                value: transactionsDailyRows.length === 0 ? '—' : ddDailyFlaggedCount,
                tone: transactionsDailyRows.length === 0 ? undefined : (ddDailyFlaggedCount ? 'warn' : 'good'),
              }),
            ),
            ddNoRateLocs.length > 0 && div({
              key: 'dd-norate', style: { fontSize: 11, color: '#f59e0b', background: 'rgba(245,158,11,.08)', border: '.5px solid rgba(245,158,11,.3)', borderRadius: 'var(--r)', padding: '8px 12px' },
            }, '⚠ No store tax rate on file yet for: ' + ddNoRateLocs.map(l => sName(l)).join(', ') + ' — add it to the Organization Structure workbook\'s Locations sheet (Combined_Sales_Tax_Rate) and re-upload.'),
            div({ key: 'dd-periods' },
              div({ style: { fontSize: 13, fontWeight: 800, color: 'var(--text)', marginBottom: 8 } }, 'Payout Periods'),
              h(PeriodsTable, { rows: ddPeriodRows, kbPayoutStatus: 'delivery_payout_status_doordash', detailLabel: 'Detailed Transactions' }),
            ),
            div({ key: 'dd-orders' },
              div({ style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8, flexWrap: 'wrap', gap: 8 } },
                div({ style: { fontSize: 13, fontWeight: 800, color: 'var(--text)' } }, 'Per-Transaction Tax Check'),
                div({ style: { display: 'flex', gap: 4 } },
                  btn({ style: _pillStyle(ddOrderFilter === 'flagged'), onClick: () => setDdOrderFilter('flagged') }, 'Flagged Only'),
                  btn({ style: _pillStyle(ddOrderFilter === 'all'), onClick: () => setDdOrderFilter('all') }, 'All Checked'),
                ),
              ),
              h(OrdersTable, { rows: shownDdOrders, vendor: 'doordash', kbSplitTax: 'delivery_split_tax_doordash' }),
              div({ style: { fontSize: 10, color: 'var(--text3)', padding: '4px 4px 0' } },
                'Taxable base is DoorDash\'s own "Subtotal for tax" (post-discount), not plain Subtotal — measured to be the ' +
                'correct denominator against this store fleet\'s real combined rates. Tax Charged is the sum of "Subtotal tax ' +
                'passed to merchant" + "Subtotal tax remitted by DoorDash" — DoorDash has no single combined "tax on sales" ' +
                'column the way Uber Eats does. "Facilitator" means DoorDash withheld and remitted the tax itself (measured ' +
                '$0 self-remit on every real order in this fleet\'s November export); "Self-remit" means a real amount was ' +
                'passed back to the merchant — worth a look given how rare it is here. Only "Delivered" transactions are ' +
                'checked (Cancelled rolled into "No Rate / Not Delivered" above; Error Charge/Adjustment rows are never a sale).'),
            ),
            div({ key: 'dd-daily' },
              div({ style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8, flexWrap: 'wrap', gap: 8 } },
                div({ style: { fontSize: 13, fontWeight: 800, color: 'var(--text)', display: 'flex', alignItems: 'center' } }, 'QSRSoft vs. DoorDash — Daily', h(InfoIcon, { articleKey: 'delivery_qsr_crosscheck_doordash' })),
                transactionsDailyRows.length > 0 && div({ style: { display: 'flex', gap: 4 } },
                  btn({ style: _pillStyle(ddDailyFilter === 'flagged'), onClick: () => setDdDailyFilter('flagged') }, 'Flagged Only'),
                  btn({ style: _pillStyle(ddDailyFilter === 'all'), onClick: () => setDdDailyFilter('all') }, 'All Days'),
                ),
              ),
              // Same "nothing uploaded yet" vs. "a real flagged mismatch" distinction as the
              // Uber Eats version of this table, see that section's own comment above.
              transactionsDailyRows.length === 0
                ? div({ style: { padding: 20, textAlign: 'center', color: 'var(--text3)', fontSize: 11 } },
                  'No QSRSoft Transactions data uploaded yet — upload the Transactions export (not Tax Details, which this check doesn\'t read) through Data Manager to enable this comparison.')
                : h(DailyCompareTable, { rows: shownDdDaily, otherLabel: 'DoorDash', otherTaxKey: 'ddTax', otherSalesKey: 'ddSales' }),
              transactionsDailyRows.length > 0 && div({ style: { fontSize: 10, color: 'var(--text3)', padding: '4px 4px 0' } },
                'QSRSoft figures come from the Transactions export (its plain "DoorDash" vendor tag only — never the "DOORDASH-1AD"/GMA ' +
                'Delivery variant, which DoorDash\'s own export never covers). DoorDash figures use "Subtotal for tax" (post-discount), ' +
                'not plain Subtotal — using the gross figure reproduces a false ~12% one-directional gap that root-caused to this, not ' +
                'a day-boundary issue (ruled out directly against real data, see the KB article). Flagged = more than $1 apart, or a day ' +
                'present on only one side — small gaps are expected between two independent systems; a flagged day is a real one to look ' +
                'at. One real wrinkle this already surfaced: a DoorDash order that was later marked Cancelled can still show up as a real ' +
                'QSRSoft sale if it had already posted at the register — that reads as a one-sided flagged day here, which is correct, not ' +
                'a defect in this check.'),
            ),
          ],

        div({ style: { borderTop: '1px solid var(--bdr)', margin: '4px 0' } }),
        div({ style: { fontSize: 13, fontWeight: 800, color: 'var(--text)', display: 'flex', alignItems: 'center', gap: 6 } },
          '🧮 Facilitator-Remittance Isolation', h(InfoIcon, { articleKey: 'delivery_facilitator_remittance' })),
        div({ style: { fontSize: 11, color: 'var(--text3)' } },
          'How much sales tax each platform has already remitted to tax authorities on this restaurant\'s behalf as marketplace ' +
          'facilitator, vs. how much is still left for the store to remit on its own sales tax return — independent of the ' +
          'QSRSoft cross-checks above, sourced entirely from each platform\'s own order data.'),
        (!haveDoorDash && orderRows.length === 0)
          ? div({ style: { padding: 20, textAlign: 'center', color: 'var(--text3)', fontSize: 11 } }, 'No Uber Eats or DoorDash order data uploaded yet.')
          : div({ style: { display: 'flex', flexDirection: 'column', gap: 14 } },
            div({ style: { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' } },
              span({ style: { fontSize: 11, color: 'var(--text3)' } }, 'Period:'),
              h('select', {
                value: remitPeriod || '',
                onChange: (e) => setRemitPeriod(e.target.value || null),
                style: simpleSelectStyle,
              },
                ...remitPeriods.map(p => h('option', { key: p, value: p }, p)),
                h('option', { value: '' }, 'All periods'),
              ),
            ),
            orderRows.length > 0 && div(null,
              div({ style: { fontSize: 12, fontWeight: 700, color: 'var(--text)', marginBottom: 6 } }, '🛵 Uber Eats'),
              h(FacilitatorRemittanceTable, { rows: ueRemitRows, totalRow: ueRemitTotal }),
            ),
            haveDoorDash && div(null,
              div({ style: { fontSize: 12, fontWeight: 700, color: 'var(--text)', marginBottom: 6, marginTop: 4 } }, '🚪 DoorDash'),
              h(FacilitatorRemittanceTable, { rows: ddRemitRows, totalRow: ddRemitTotal }),
            ),
          ),
      ),
  );
}
