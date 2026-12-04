// @ts-nocheck
// Facilitator-Remittance Isolation (owner request 2026-12-04) --
// summarizeUberEatsFacilitatorRemittance/summarizeDoorDashFacilitatorRemittance/periodKeyOf,
// src/engine/delivery-reconciliation.js. The owner's ask, verbatim: "how much tax Uber Eats/
// DoorDash has already remitted to tax authorities on the restaurant's behalf (as marketplace
// facilitator), and how much the store itself still has left to remit on its own sales tax
// return" -- per store, per period.
//
// Real fixtures: the 5 Uber Eats order-detail rows and 4 DoorDash transaction rows below are
// copied verbatim from `uber_eats_order_detail`/`doordash_transactions` as read 2026-12-04 (the
// first 3 Uber Eats rows and all 4 DoorDash rows are the same real orders already used in
// finding-november-tax-reconciliation-2026-12-03.md / finding-doordash-qsr-daily-crosscheck-
// 2026-12-04.test.js -- re-grounded here rather than re-measured, since they're already
// independently verified real rows). #A88DE/#A7699 are the ONE pair of real orders in the whole
// November Uber Eats export with a genuinely nonzero splitTax (see checkOrderTax's own header
// comment, "SECOND bug" paragraph -- only 2 of 832 real orders remain nonzero after the
// marketplace_facilitator_tax_adjustment fix, both with zero facilitator-tax activity recorded
// at all).
import { describe, it, expect } from 'vitest';
import { periodKeyOf, summarizeUberEatsFacilitatorRemittance, summarizeDoorDashFacilitatorRemittance } from '../engine/delivery-reconciliation.js';

describe('periodKeyOf', () => {
  it('derives a YYYY-MM key from a real order date', () => {
    expect(periodKeyOf('2026-11-14')).toBe('2026-11');
    expect(periodKeyOf(new Date(2026, 10, 1))).toBe('2026-11'); // JS month is 0-indexed
  });
  it('returns null for an unparseable date', () => {
    expect(periodKeyOf(null)).toBeNull();
    expect(periodKeyOf('not a date')).toBeNull();
  });
});

const UE_RATES = { '5985': 0.09375, '33109': 0.10 };

// Real rows, store 5985 (Durant), all order_status 'Completed'. First 3 are fully
// facilitator-covered (splitTax reconstructs to ~$0); #A88DE is the real self-remit exception.
const UE_ORDERS = [
  { orderId: '#F402F', loc: '5985', orderStatus: 'Completed', orderDate: '2026-11-01', salesExclTax: 7.34, taxOnSales: 0.69, taxOnPriceAdjustments: 0, taxOnOffersOnItems: 0, marketplaceFacilitatorTax: -0.69, marketplaceFacilitatorTaxAdjustment: 0 },
  { orderId: '#B5CF9', loc: '5985', orderStatus: 'Completed', orderDate: '2026-11-01', salesExclTax: 31.54, taxOnSales: 2.96, taxOnPriceAdjustments: 0, taxOnOffersOnItems: -0.56, marketplaceFacilitatorTax: -2.40, marketplaceFacilitatorTaxAdjustment: 0 },
  { orderId: '#14085', loc: '5985', orderStatus: 'Completed', orderDate: '2026-11-01', salesExclTax: 35.66, taxOnSales: 1.79, taxOnPriceAdjustments: 0, taxOnOffersOnItems: -0.30, marketplaceFacilitatorTax: -1.49, marketplaceFacilitatorTaxAdjustment: 0 },
  // Real self-remit exception: splitTax = 1.95 + 0 + 0 + 0 + 0 = 1.95 (zero facilitator-tax
  // activity recorded for this one order at all).
  { orderId: '#A88DE', loc: '5985', orderStatus: 'Completed', orderDate: '2026-11-14', salesExclTax: 21.63, taxOnSales: 1.95, taxOnPriceAdjustments: 0, taxOnOffersOnItems: 0, marketplaceFacilitatorTax: 0, marketplaceFacilitatorTaxAdjustment: 0 },
  // Real self-remit exception, second (and last) of the real pair, different store (33109).
  { orderId: '#A7699', loc: '33109', orderStatus: 'Completed', orderDate: '2026-11-25', salesExclTax: 16.28, taxOnSales: 1.14, taxOnPriceAdjustments: 0, taxOnOffersOnItems: 0, marketplaceFacilitatorTax: 0, marketplaceFacilitatorTaxAdjustment: 0 },
];

describe('summarizeUberEatsFacilitatorRemittance', () => {
  const { rows, noRateCount, notCompletedCount } = summarizeUberEatsFacilitatorRemittance(UE_ORDERS, UE_RATES);

  it('sums facilitatorRemitted = taxOnSales - splitTax across a real store/period', () => {
    const durant = rows.find(r => r.loc === '5985' && r.period === '2026-11');
    // 0.69 + 2.96 + 1.79 (fully facilitator-covered orders) + 0 (the self-remit order's
    // facilitatorRemitted leg is 1.95 - 1.95 = 0)
    expect(durant.facilitatorRemitted).toBeCloseTo(5.44, 2);
    expect(durant.orderCount).toBe(4);
  });

  it('isolates the real self-remit order into selfRemitRemaining, never nets it against the clean orders', () => {
    const durant = rows.find(r => r.loc === '5985' && r.period === '2026-11');
    expect(durant.selfRemitRemaining).toBeCloseTo(1.95, 2);
    expect(durant.overRemitted).toBe(0);
  });

  it('a different real store with its own real self-remit order gets its own row, not blended into 5985', () => {
    const marietta = rows.find(r => r.loc === '33109' && r.period === '2026-11');
    expect(marietta.facilitatorRemitted).toBeCloseTo(0, 2);
    expect(marietta.selfRemitRemaining).toBeCloseTo(1.14, 2);
    expect(marietta.orderCount).toBe(1);
  });

  it('reports noRateCount/notCompletedCount rather than silently dropping unscored orders', () => {
    const withUnscored = [...UE_ORDERS,
      { orderId: '#X', loc: '99999', orderStatus: 'Completed', orderDate: '2026-11-01', salesExclTax: 10, taxOnSales: 1 }, // no rate on file
      { orderId: '#Y', loc: '5985', orderStatus: 'Refund', orderDate: '2026-11-01', salesExclTax: -5, taxOnSales: -0.5 }, // not completed
    ];
    const r = summarizeUberEatsFacilitatorRemittance(withUnscored, UE_RATES);
    expect(r.noRateCount).toBe(1);
    expect(r.notCompletedCount).toBe(1);
  });
});

// Real DoorDash rows, store 35064 -- the same compact real fixture used in
// finding-doordash-qsr-daily-crosscheck-2026-12-04.test.js, plus one real row from store 3708
// (the real $0.52 rate-shortfall order already documented in finding-doordash-tax-check-2026-12-
// 04.test.js's MISMATCH_ORDER -- included here to show a REAL rate mismatch does not, by itself,
// produce a nonzero selfRemitRemaining: subtotal_tax_passed_to_merchant is $0.00 on this order
// too, same as every other real Order row in the whole November export).
const DD_TXNS = [
  { doordashTransactionId: '19057063070', loc: '35064', transactionType: 'Order', finalOrderStatus: 'Delivered', orderDate: '2026-11-02', subtotalTaxPassedToMerchant: 0, subtotalTaxRemittedByDoordash: -2.22 },
  { doordashTransactionId: '19142342949', loc: '35064', transactionType: 'Order', finalOrderStatus: 'Delivered', orderDate: '2026-11-09', subtotalTaxPassedToMerchant: 0, subtotalTaxRemittedByDoordash: -1.10 },
  // Real Cancelled order -- excluded, same scope as checkDoorDashOrdersTax.
  { doordashTransactionId: '19186485140', loc: '35064', transactionType: 'Order', finalOrderStatus: 'Cancelled Long Fulfillment Time', orderDate: '2026-11-13', subtotalTaxPassedToMerchant: 0, subtotalTaxRemittedByDoordash: -1.94 },
  { doordashTransactionId: '19261712187', loc: '35064', transactionType: 'Order', finalOrderStatus: 'Delivered', orderDate: '2026-11-20', subtotalTaxPassedToMerchant: 0, subtotalTaxRemittedByDoordash: -2.29 },
  // Real store 3708 rate-mismatch order -- a real ~$0.52 undercollection, but NOT a self-remit
  // case: subtotalTaxPassedToMerchant is $0.00 here too.
  { doordashTransactionId: '19256350629', loc: '3708', transactionType: 'Order', finalOrderStatus: 'Delivered', orderDate: '2026-11-19', subtotalTaxPassedToMerchant: 0, subtotalTaxRemittedByDoordash: -3.11 },
  // Real Error Charge row -- never a sale, excluded by transactionType.
  { doordashTransactionId: '19378712862', loc: '35064', transactionType: 'Error Charge', finalOrderStatus: 'Delivered', orderDate: '2026-11-30', subtotalTaxPassedToMerchant: 0, subtotalTaxRemittedByDoordash: 0 },
];

describe('summarizeDoorDashFacilitatorRemittance', () => {
  const { rows, notDeliveredCount } = summarizeDoorDashFacilitatorRemittance(DD_TXNS);

  it('sums facilitatorRemitted = abs(subtotalTaxRemittedByDoordash) across real Delivered orders only', () => {
    const row = rows.find(r => r.loc === '35064' && r.period === '2026-11');
    expect(row.facilitatorRemitted).toBeCloseTo(2.22 + 1.10 + 2.29, 2); // Cancelled order excluded
    expect(row.orderCount).toBe(3);
  });

  it('reads near-zero selfRemitRemaining everywhere -- the real, correct result for this merchant/period, not a bug to "fix"', () => {
    const row35064 = rows.find(r => r.loc === '35064' && r.period === '2026-11');
    const row3708 = rows.find(r => r.loc === '3708' && r.period === '2026-11');
    expect(row35064.selfRemitRemaining).toBe(0);
    // Even the real ~$0.52 rate-mismatch order at store 3708 has $0 selfRemitRemaining -- a rate
    // shortfall and a self-remit flag are two different, independently-measured things.
    expect(row3708.selfRemitRemaining).toBe(0);
    expect(row3708.facilitatorRemitted).toBeCloseTo(3.11, 2);
  });

  it('counts a real Cancelled order in notDeliveredCount, excludes a real Error Charge row entirely (never counted anywhere)', () => {
    expect(notDeliveredCount).toBe(1);
    const totalOrderCount = rows.reduce((s, r) => s + r.orderCount, 0);
    expect(totalOrderCount).toBe(4); // 3 at 35064 + 1 at 3708 -- the Error Charge row contributes to neither bucket
  });
});

// Boundary behavior for the signed-split accumulation itself -- no real over-remitted
// (negative-splitTax) order exists in this fleet's measured November data for either platform
// (confirmed: DoorDash's subtotalTaxPassedToMerchant is $0.00 on literally every real row; no
// real Uber Eats order this session has measured carries a negative splitTax either), so this
// exercises the logic directly rather than claiming a real example. Clearly a logic/boundary
// check, not a real-data reconciliation claim.
describe('over-remitted (negative splitTax) is tracked separately, never silently netted to zero', () => {
  it('a negative splitTax order lands in overRemitted, not subtracted from another order\'s selfRemitRemaining', () => {
    const synthetic = [
      // Positive splitTax: taxOnSales(2.00) - facilitator(0) = splitTax 2.00 -> self-remit.
      { orderId: '#SELF', loc: '12345', orderStatus: 'Completed', orderDate: '2026-11-05', salesExclTax: 20, taxOnSales: 2.00, marketplaceFacilitatorTax: 0 },
      // Negative splitTax: taxOnSales(1.00) - facilitator(-1.50) = splitTax -0.50 -> over-remitted.
      { orderId: '#OVER', loc: '12345', orderStatus: 'Completed', orderDate: '2026-11-06', salesExclTax: 10, taxOnSales: 1.00, marketplaceFacilitatorTax: -1.50 },
    ];
    const { rows } = summarizeUberEatsFacilitatorRemittance(synthetic, { '12345': 0.1 });
    const row = rows.find(r => r.loc === '12345');
    expect(row.selfRemitRemaining).toBeCloseTo(2.00, 2); // untouched by the other order's over-remit
    expect(row.overRemitted).toBeCloseTo(0.50, 2);
  });
});
