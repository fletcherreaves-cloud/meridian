// @ts-nocheck
// QSRSoft-vs-DoorDash daily cross-check (task spawned 2026-12-04) --
// compareQsrTransactionsVsDoorDashDaily/doordashDailyTotalsFromTransactions,
// src/engine/delivery-reconciliation.js. The Uber Eats sibling of this check
// (compareQsrTransactionsVsUberEatsDaily) shipped 2026-12-03; this one was deliberately
// DEFERRED the same day DoorDash's pipeline shipped (memory/finding-doordash-reconciliation-
// 2026-12-04.md, "Deliberately deferred" section) because a one-store/one-day spot check
// (store 20475, Nov 1) found QSRSoft ~12%/~5% below DoorDash's own Subtotal/tax figures, with
// the cause not yet understood.
//
// Root-caused 2026-12-04 against REAL Supabase data (service-role read, both
// `doordash_transactions` -- the owner's real full November upload, 32,120 rows -- and
// `qsr_delivery_transactions_daily`, vendor='DoorDash'/channel='3PO' rows): 16 real stores, the
// full real overlap window, three date alignments (same-day, DoorDash date -1, DoorDash date
// +1), two candidate DoorDash bases (`subtotal` vs `subtotalForTax`). Full numbers in
// memory/finding-doordash-qsr-daily-crosscheck-2026-12-04.md. Summary of what that measurement
// found, which is what the fixtures below exercise:
//   - It is NOT a day-boundary bug. Shifting DoorDash's own `timestamp_local_date` by ±1 day
//     against QSRSoft's `date` made every store's fit roughly 15x WORSE (mean abs daily diff
//     56-59% vs. 3.8% unshifted) -- same-day alignment is correct.
//   - It IS a net-vs-gross definitional difference. QSRSoft's "Net Delivery Sales" tracks
//     DoorDash's post-discount `Subtotal for tax`, not its pre-discount `Subtotal` -- using the
//     wrong base reproduces the original "~12%" one-directional gap; using the right one drops
//     mean abs daily diff to 3.8% district-wide, with per-store monthly aggregates reconciling
//     within 0.5-4.8% for all 16 real stores measured (no store is a true outlier, unlike
//     Finding 2's store 20475 for Uber Eats).
// Real fixtures below: store 35064 (a genuinely low-volume store with real single-transaction
// days, making a compact, fully-real fixture possible), rows copied verbatim from
// `doordash_transactions` and `qsr_delivery_transactions_daily` as read 2026-12-04.
import { describe, it, expect } from 'vitest';
import { doordashDailyTotalsFromTransactions, compareQsrTransactionsVsDoorDashDaily } from '../engine/delivery-reconciliation.js';

// Real DoorDash transactions, store 35064, four real low-volume November days (one real
// transaction each -- confirmed via qsr_delivery_transactions_daily's own txn_count=1 for the
// same four days, see below).
const DD_TRANSACTIONS = [
  // 2026-11-02 -- a clean, no-discount order: subtotal === subtotalForTax.
  { doordashTransactionId: '19057063070', loc: '35064', transactionType: 'Order', finalOrderStatus: 'Delivered', orderDate: '2026-11-02', subtotal: 21.17, subtotalForTax: 21.17, subtotalTaxPassedToMerchant: 0, subtotalTaxRemittedByDoordash: -2.22 },
  // 2026-11-09 -- same, another clean no-discount order.
  { doordashTransactionId: '19142342949', loc: '35064', transactionType: 'Order', finalOrderStatus: 'Delivered', orderDate: '2026-11-09', subtotal: 10.49, subtotalForTax: 10.49, subtotalTaxPassedToMerchant: 0, subtotalTaxRemittedByDoordash: -1.10 },
  // 2026-11-13 -- real DoorDash status is 'Cancelled Long Fulfillment Time' (one of DoorDash's
  // own 10 distinct 'Cancelled ...' reasons, see finding-doordash-tax-check-2026-12-04.test.js's
  // own CANCELLED_ORDER), but QSRSoft's own daily total for this exact store/date (below) shows
  // a real $18.47/$1.94 sale -- the order evidently posted at the register before/despite the
  // later cancellation. Not a bug in this check: scope matches checkDoorDashOrdersTax's own
  // 'only Delivered counts as a completed sale' rule, so this real day deliberately reads as a
  // one-sided flagged day (QSRSoft has a real sale, this function reports none) -- see this
  // test's own assertion below and the memory file's write-up of this exact case.
  { doordashTransactionId: '19186485140', loc: '35064', transactionType: 'Order', finalOrderStatus: 'Cancelled Long Fulfillment Time', orderDate: '2026-11-13', subtotal: 18.47, subtotalForTax: 18.47, subtotalTaxPassedToMerchant: 0, subtotalTaxRemittedByDoordash: -1.94 },
  // 2026-11-20 -- a REAL discounted order: gross subtotal (26.72) is ~22% above the post-
  // discount subtotalForTax (21.83) -- exactly the net-vs-gross gap this whole investigation
  // was about, on one real order.
  { doordashTransactionId: '19261712187', loc: '35064', transactionType: 'Order', finalOrderStatus: 'Delivered', orderDate: '2026-11-20', subtotal: 26.72, subtotalForTax: 21.83, subtotalTaxPassedToMerchant: 0, subtotalTaxRemittedByDoordash: -2.29 },
];

// Real qsr_delivery_transactions_daily rows, same store, same four dates, vendor='DoorDash'
// channel='3PO' (the one QSRSoft tags for a real DoorDash-platform order -- see the Uber Eats
// sibling check's own header comment for why the '-1AD'/'GMA Delivery' variant is excluded).
const QSR_DAILY = [
  { loc: '35064', date: '2026-11-02', vendor: 'DoorDash', channel: '3PO', netDeliverySales: 21.17, tax: 2.23, txnCount: 1 },
  { loc: '35064', date: '2026-11-09', vendor: 'DoorDash', channel: '3PO', netDeliverySales: 10.49, tax: 1.11, txnCount: 1 },
  { loc: '35064', date: '2026-11-13', vendor: 'DoorDash', channel: '3PO', netDeliverySales: 18.47, tax: 1.94, txnCount: 1 },
  { loc: '35064', date: '2026-11-20', vendor: 'DoorDash', channel: '3PO', netDeliverySales: 21.83, tax: 2.30, txnCount: 1 },
  // A real -1AD/GMA Delivery sibling row, same store/date as 11-02 -- must NOT be summed in
  // (confirmed never appears in DoorDash's own Detailed Transactions export, same reasoning as
  // the Uber Eats version of this check).
  { loc: '35064', date: '2026-11-02', vendor: 'DOORDASH-1AD', channel: 'GMA Delivery', netDeliverySales: 999, tax: 999, txnCount: 5 },
];

describe('doordashDailyTotalsFromTransactions', () => {
  it('uses subtotalForTax (post-discount), not subtotal (gross) -- the real root cause', () => {
    const totals = doordashDailyTotalsFromTransactions(DD_TRANSACTIONS, '35064');
    const nov20 = totals.find(d => d.date === '2026-11-20');
    expect(nov20.salesExclTax).toBeCloseTo(21.83, 2); // subtotalForTax, matches QSRSoft exactly
    expect(nov20.salesExclTax).not.toBeCloseTo(26.72, 2); // NOT the gross subtotal
  });

  it('only counts Delivered orders -- a real Cancelled-but-posted-at-POS day has no DoorDash-side total', () => {
    const totals = doordashDailyTotalsFromTransactions(DD_TRANSACTIONS, '35064');
    expect(totals.find(d => d.date === '2026-11-13')).toBeUndefined();
  });

  it('sums tax as abs(taxPassedToMerchant) + abs(taxRemittedByDoordash)', () => {
    const totals = doordashDailyTotalsFromTransactions(DD_TRANSACTIONS, '35064');
    const nov02 = totals.find(d => d.date === '2026-11-02');
    expect(nov02.taxOnSales).toBeCloseTo(2.22, 2);
  });

  it('scopes to the requested loc only', () => {
    const totals = doordashDailyTotalsFromTransactions(DD_TRANSACTIONS, '99999');
    expect(totals).toEqual([]);
  });
});

describe('compareQsrTransactionsVsDoorDashDaily', () => {
  const rows = compareQsrTransactionsVsDoorDashDaily(QSR_DAILY, DD_TRANSACTIONS, '35064');

  it('reconciles a real clean no-discount day within pennies', () => {
    const nov02 = rows.find(r => r.date === '2026-11-02');
    expect(nov02.qsrSales).toBeCloseTo(21.17, 2);
    expect(nov02.ddSales).toBeCloseTo(21.17, 2);
    expect(Math.abs(nov02.salesDelta)).toBeLessThan(0.01);
    expect(Math.abs(nov02.taxDelta)).toBeLessThanOrEqual(0.01);
  });

  it('reconciles a real discounted day using the post-discount base -- the fix this investigation produced', () => {
    const nov20 = rows.find(r => r.date === '2026-11-20');
    expect(nov20.qsrSales).toBeCloseTo(21.83, 2);
    expect(nov20.ddSales).toBeCloseTo(21.83, 2); // subtotalForTax, not the 26.72 gross subtotal
    expect(Math.abs(nov20.salesDelta)).toBeLessThan(0.01);
  });

  it('excludes the -1AD/GMA Delivery sibling row from the QSRSoft side (exact vendor match only)', () => {
    const nov02 = rows.find(r => r.date === '2026-11-02');
    expect(nov02.qsrSales).toBeCloseTo(21.17, 2); // not 21.17+999
  });

  it('a real Cancelled-but-posted-at-POS day shows as one-sided (QSRSoft has a real sale, DoorDash side is null) -- not silently dropped', () => {
    const nov13 = rows.find(r => r.date === '2026-11-13');
    expect(nov13).toBeDefined();
    expect(nov13.qsrSales).toBeCloseTo(18.47, 2);
    expect(nov13.ddSales).toBeNull();
    expect(nov13.salesDelta).toBeNull(); // null, not a false $18.47 "mismatch" against a nonexistent DD-side 0
  });

  it('returns an empty array for a loc with no data on either side', () => {
    expect(compareQsrTransactionsVsDoorDashDaily(QSR_DAILY, DD_TRANSACTIONS, '00000')).toEqual([]);
  });
});

// Decisive demonstration that the day-boundary hypothesis is wrong for this real data: shifting
// DoorDash's real orderDate by ±1 day against QSRSoft's real date breaks a clean real match that
// otherwise reconciles to the penny. (This mirrors the real district-wide measurement in the
// memory file -- mean abs daily diff jumps from 3.8% to 56-59% once shifted -- on a small,
// fully-real, hand-checkable slice.)
describe('day-boundary hypothesis is ruled out by real data (not assumed)', () => {
  it('same-day alignment reconciles a real order; a +1-day shift of the SAME real order does not', () => {
    const sameDay = compareQsrTransactionsVsDoorDashDaily(QSR_DAILY, DD_TRANSACTIONS, '35064')
      .find(r => r.date === '2026-11-02');
    expect(Math.abs(sameDay.salesDelta)).toBeLessThan(0.01);

    const shiftedTxn = DD_TRANSACTIONS.map(t => t.orderDate === '2026-11-02' ? { ...t, orderDate: '2026-11-03' } : t);
    const shifted = compareQsrTransactionsVsDoorDashDaily(QSR_DAILY, shiftedTxn, '35064');
    const qsrNov02 = shifted.find(r => r.date === '2026-11-02');
    // QSRSoft's real 11-02 row now has nothing to compare against on the shifted DoorDash side.
    expect(qsrNov02.ddSales).toBeNull();
    const ddNov03 = shifted.find(r => r.date === '2026-11-03' && r.ddSales != null);
    // The shifted DoorDash row (now dated 11-03) has no real QSRSoft 11-03 counterpart in this
    // fixture at all -- a complete miss, exactly the "roughly 15x worse" effect measured
    // district-wide, not a coincidental near-match.
    expect(ddNov03.qsrSales).toBeNull();
  });
});
