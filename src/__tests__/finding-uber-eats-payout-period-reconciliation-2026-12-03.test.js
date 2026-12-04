// @ts-nocheck
// Uber Eats payout-period date-range derivation (task spawned 2026-12-03, Phase 2 of
// memory/plan-delivery-platform-reconciliation-2026-12-03.md). Owner supplied Uber's own
// merchant-help FAQ confirming the Payment Summary and Payment Details (order-level) reports
// share a `Payout reference ID`, intended for reconciling the two against each other -- so the
// real date range a payout period covers is DERIVED from the order-level rows sharing that id,
// not guessed from payout_date minus some assumed cycle length.
import { describe, it, expect } from 'vitest';
import { payoutPeriodDateRange, payoutPeriodDateRangesForStore, checkOrderTax, checkOrdersTax } from '../engine/delivery-reconciliation.js';

const orderRows = [
  { loc: '5985', payoutReferenceId: 'SZLO50R4U6RUDCD', orderDate: new Date(2026, 10, 1, 12, 0, 0) },
  { loc: '5985', payoutReferenceId: 'SZLO50R4U6RUDCD', orderDate: new Date(2026, 10, 3, 12, 0, 0) },
  { loc: '5985', payoutReferenceId: 'SZLO50R4U6RUDCD', orderDate: new Date(2026, 10, 7, 12, 0, 0) },
  { loc: '5985', payoutReferenceId: 'OTHERPERIODID', orderDate: new Date(2026, 10, 8, 12, 0, 0) },
  { loc: '24471', payoutReferenceId: 'SZLO50R4U6RUDCD', orderDate: new Date(2026, 10, 15, 12, 0, 0) }, // different store, same id string -- must not cross-contaminate
];

describe('payoutPeriodDateRange', () => {
  it('derives the real covered range from the min/max order date sharing this store + payout reference id', () => {
    const r = payoutPeriodDateRange(orderRows, '5985', 'SZLO50R4U6RUDCD');
    expect(r.orderCount).toBe(3);
    expect(r.start).toEqual(new Date(2026, 10, 1, 12, 0, 0));
    expect(r.end).toEqual(new Date(2026, 10, 7, 12, 0, 0));
  });

  it('scopes strictly by loc -- a matching payout reference id for a DIFFERENT store never contaminates the range', () => {
    const r = payoutPeriodDateRange(orderRows, '5985', 'SZLO50R4U6RUDCD');
    expect(r.orderCount).toBe(3); // not 4 -- the loc=24471 row must be excluded
  });

  it('returns null when no order-detail rows exist yet for this payout reference id (sparse by design, not an error)', () => {
    expect(payoutPeriodDateRange(orderRows, '5985', 'NEVER_UPLOADED')).toBeNull();
    expect(payoutPeriodDateRange([], '5985', 'SZLO50R4U6RUDCD')).toBeNull();
    expect(payoutPeriodDateRange(orderRows, null, 'SZLO50R4U6RUDCD')).toBeNull();
  });
});

describe('payoutPeriodDateRangesForStore', () => {
  it('joins each known payout-summary period to its derived order-detail date range, skipping periods with no match yet', () => {
    const payoutSummaryRows = [
      { loc: '5985', payoutReferenceId: 'SZLO50R4U6RUDCD', payoutDate: new Date(2026, 10, 2, 12, 0, 0), salesExclTax: 7.34, totalPayout: 6.17 },
      { loc: '5985', payoutReferenceId: 'NEVER_UPLOADED', payoutDate: new Date(2026, 10, 9, 12, 0, 0), salesExclTax: 50, totalPayout: 40 },
      { loc: '24471', payoutReferenceId: 'SZLO50R4U6RUDCD', payoutDate: new Date(2026, 10, 2, 12, 0, 0), salesExclTax: 99, totalPayout: 88 },
    ];
    const out = payoutPeriodDateRangesForStore(payoutSummaryRows, orderRows, '5985');
    expect(out).toHaveLength(1); // the NEVER_UPLOADED period is skipped, not errored
    expect(out[0]).toMatchObject({ payoutReferenceId: 'SZLO50R4U6RUDCD', salesExclTax: 7.34, totalPayout: 6.17, orderCount: 3 });
    expect(out[0].start).toEqual(new Date(2026, 10, 1, 12, 0, 0));
    expect(out[0].end).toEqual(new Date(2026, 10, 7, 12, 0, 0));
  });
});

// Owner request (2026-12-03): "ensure correct taxes are applied and paid on our behalf... on a
// per order basis." Checked against the one real order sample available this session (store
// 5985, order #F402F) and that store's own real combined sales tax rate (0.09375, from the
// owner's Organization Structure tax-rate research) -- it checks out clean, which is one data
// point, not proof every order will.
//
// splitTax uses Uber's own documented formula (owner-supplied merchant-help FAQ, 2026-12-03):
// Tax on Food Sales + Tax on Adjustments + Tax on Promotion on Food (= Tax on Offers on items,
// confirmed by that same FAQ's glossary) + Marketplace Facilitator Tax. An EARLIER version of
// this function summed only tax_on_sales + marketplace_facilitator_tax -- happened to match
// for the one real sample (zero adjustment/promotion tax there) but was wrong in general;
// these tests exercise the full 4-term formula with nonzero adjustment/promotion tax so that
// narrower bug can't silently come back.
describe('checkOrderTax', () => {
  const REAL_ORDER = { orderId: '#F402F', loc: '5985', salesExclTax: 7.34, taxOnSales: 0.69, taxOnPriceAdjustments: 0, taxOnOffersOnItems: 0, marketplaceFacilitatorTax: -0.69 };
  const REAL_RATE = 0.09375; // store 5985's real Combined_Sales_Tax_Rate

  it('the one real order sample passes both the rate check and the full 4-term split-tax check', () => {
    const r = checkOrderTax(REAL_ORDER, REAL_RATE);
    expect(r.effectiveRate).toBeCloseTo(0.094, 3); // 0.69 / 7.34
    expect(r.rateMatches).toBe(true); // within the default 0.002 tolerance of 0.09375
    expect(r.splitTax).toBeCloseTo(0, 5); // 0.69 + 0 + 0 + (-0.69)
    expect(r.fullyRemittedByFacilitator).toBe(true);
  });

  it('flags a wrong tax rate actually applied to an order', () => {
    const underTaxed = { ...REAL_ORDER, taxOnSales: 0.40 }; // store charged ~5.45%, not ~9.375%
    const r = checkOrderTax(underTaxed, REAL_RATE);
    expect(r.rateMatches).toBe(false);
    expect(r.taxDelta).toBeCloseTo(0.40 - 7.34 * REAL_RATE, 5);
  });

  it('splitTax sums ALL FOUR components, not just tax_on_sales + facilitator tax -- the real bug this was corrected for', () => {
    // A real in-store adjustment and a real promotion, each carrying their own tax, that an
    // tax_on_sales-only formula would have silently ignored.
    const withAdjustmentsAndPromo = { ...REAL_ORDER, taxOnPriceAdjustments: 0.15, taxOnOffersOnItems: -0.05, marketplaceFacilitatorTax: -0.79 };
    const r = checkOrderTax(withAdjustmentsAndPromo, REAL_RATE);
    // 0.69 + 0.15 + (-0.05) + (-0.79) = 0 -- fully covered once ALL legs are counted
    expect(r.splitTax).toBeCloseTo(0, 5);
    expect(r.fullyRemittedByFacilitator).toBe(true);
    // Prove the narrower (wrong) formula would have gotten this wrong: 0.69 + (-0.79) = -0.10, nonzero
    expect(Math.abs(withAdjustmentsAndPromo.taxOnSales + withAdjustmentsAndPromo.marketplaceFacilitatorTax)).toBeCloseTo(0.10, 5);
  });

  it('splitTax includes marketplace_facilitator_tax_adjustment -- a SECOND real bug, found 2026-12-04 answering the owner\'s question about why any order would fall under a non-facilitator jurisdiction when every store is in a facilitator state', () => {
    // Real order, store 20475, #E8D73 (2026-11-30): without the adjustment leg this summed to
    // 0.65 + (-0.61) = 0.04, just over the 0.02 tolerance -- flagged "Self-remit" incorrectly.
    // Measured against all 832 live completed orders: 32 were flagged "Self-remit" under the
    // old 4-term formula; adding this field resolved 30 of them to ~$0 (see delivery-
    // reconciliation.js's checkOrderTax header comment for the full measurement).
    const realOrder = { orderId: '#E8D73', loc: '20475', salesExclTax: 7.39, taxOnSales: 0.65, taxOnPriceAdjustments: 0, taxOnOffersOnItems: 0, marketplaceFacilitatorTax: -0.61, marketplaceFacilitatorTaxAdjustment: -0.04 };
    const r = checkOrderTax(realOrder, 0.088); // store 20475's rate isn't REAL_RATE above; splitTax doesn't depend on the rate anyway
    expect(r.splitTax).toBeCloseTo(0, 5); // 0.65 + 0 + 0 + (-0.61) + (-0.04)
    expect(r.fullyRemittedByFacilitator).toBe(true);
    // Prove the 4-term (missing-adjustment) formula would have wrongly flagged this as Self-remit:
    expect(Math.abs(realOrder.taxOnSales + realOrder.marketplaceFacilitatorTax)).toBeCloseTo(0.04, 5);
  });

  it('a nonzero split tax is reported as a real figure, not collapsed to pass/fail -- per Uber\'s own FAQ this can be the CORRECT outcome in a non-facilitator jurisdiction', () => {
    const notRemitted = { ...REAL_ORDER, marketplaceFacilitatorTax: 0 }; // rate is right; nothing withheld -- Uber passes the tax back to the merchant to remit
    const r = checkOrderTax(notRemitted, REAL_RATE);
    expect(r.rateMatches).toBe(true);
    expect(r.splitTax).toBeCloseTo(0.69, 5); // the amount passed back to the merchant to remit themselves
    expect(r.fullyRemittedByFacilitator).toBe(false);
  });

  it('returns null fields rather than throwing for an order with no sales (e.g. a pure refund line)', () => {
    const r = checkOrderTax({ orderId: 'X', loc: '5985', salesExclTax: 0, taxOnSales: 0 }, REAL_RATE);
    expect(r.effectiveRate).toBeNull();
    expect(r.rateMatches).toBeNull();
  });
});

describe('checkOrdersTax (batch)', () => {
  it('checks every order against its own store\'s rate and summarizes rate mismatches + nonzero split tax, skipping stores with no known rate', () => {
    const orders = [
      { orderId: 'A', loc: '5985', salesExclTax: 7.34, taxOnSales: 0.69, taxOnPriceAdjustments: 0, taxOnOffersOnItems: 0, marketplaceFacilitatorTax: -0.69 }, // clean
      { orderId: 'B', loc: '5985', salesExclTax: 10, taxOnSales: 0.10, taxOnPriceAdjustments: 0, taxOnOffersOnItems: 0, marketplaceFacilitatorTax: -0.10 }, // wrong rate
      { orderId: 'C', loc: '5985', salesExclTax: 10, taxOnSales: 0.9375, taxOnPriceAdjustments: 0, taxOnOffersOnItems: 0, marketplaceFacilitatorTax: 0 }, // right rate, split tax passed back (not an error)
      { orderId: 'D', loc: '9999', salesExclTax: 5, taxOnSales: 0.5, marketplaceFacilitatorTax: -0.5 }, // no known rate for this store
    ];
    const summary = checkOrdersTax(orders, { '5985': 0.09375 });
    expect(summary.checkedCount).toBe(3);
    expect(summary.noRateCount).toBe(1);
    expect(summary.rateMismatchCount).toBe(1);
    expect(summary.splitTaxNonZeroCount).toBe(1);
  });

  it('skips a Canceled/Refund/Unfulfilled order\'s figures (Uber\'s own real order-status enum), counting it separately rather than checking a non-completed sale', () => {
    const orders = [
      { orderId: 'A', loc: '5985', orderStatus: 'Completed', salesExclTax: 7.34, taxOnSales: 0.69, taxOnPriceAdjustments: 0, taxOnOffersOnItems: 0, marketplaceFacilitatorTax: -0.69 },
      { orderId: 'B', loc: '5985', orderStatus: 'Canceled', salesExclTax: 10, taxOnSales: 0.10, marketplaceFacilitatorTax: -0.10 },
      { orderId: 'C', loc: '5985', orderStatus: 'Refund', salesExclTax: -7.34, taxOnSales: -0.69, marketplaceFacilitatorTax: 0.69 },
      { orderId: 'D', loc: '5985', orderStatus: 'Unfulfilled', salesExclTax: 10, taxOnSales: 0.10, marketplaceFacilitatorTax: -0.10 },
    ];
    const summary = checkOrdersTax(orders, { '5985': 0.09375 });
    expect(summary.checkedCount).toBe(1); // only the Completed order
    expect(summary.notCompletedCount).toBe(3);
  });
});
