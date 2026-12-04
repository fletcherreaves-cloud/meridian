// @ts-nocheck
// DoorDash per-order tax check (task spawned 2026-12-04) -- checkDoorDashOrderTax/
// checkDoorDashOrdersTax/classifyDoorDashRateMismatch, src/engine/delivery-reconciliation.js.
// Real fixtures measured directly against the owner's real November 2026 "FINANCIAL" export
// (not synthesized), cross-checked against live store_tax_rates:
//   - store 20475: combinedSalesTaxRate 0.08625 (state 0.045 + county 0 + municipal 0.04125)
//   - store 3708 (Ardmore-Broadway): combinedSalesTaxRate 0.09125 (state 0.045 + county 0.00875
//     + municipal 0.0375)
// A full-dataset run (all 25 real stores, every checkable November order, 2026-12-04) found
// EXACTLY 29 rate mismatches out of 30,778 checkable orders (0.094%) -- dramatically fewer, and
// with NO State+County clustering at all, unlike Uber Eats' real measured 229/832 (27.5%) with
// 44% landing on State+County. Every one of the 29 real mismatches classified 'unexplained',
// never 'missing_municipal' -- so the 'missing_municipal' branch below is exercised with a
// CONSTRUCTED input (clearly labeled), since no real DoorDash example of that pattern exists in
// this dataset. See supabase/schema-doordash-manual.sql's header comment for the full
// measurement this is grounded in.
import { describe, it, expect } from 'vitest';
import { checkDoorDashOrderTax, checkDoorDashOrdersTax, classifyDoorDashRateMismatch } from '../engine/delivery-reconciliation.js';

// Real row, store 20475, DoorDash transaction 19382730060 (same real order used in the parser
// test file) -- a CLEAN match: effective rate 1.46/16.97 = 0.086033..., within 0.2% of the
// store's real combined rate 0.08625.
const CLEAN_ORDER = {
  doordashTransactionId: '19382730060', loc: '20475', transactionType: 'Order', finalOrderStatus: 'Delivered',
  subtotal: 23.26, subtotalTaxPassedToMerchant: 0, subtotalForTax: 16.97, subtotalTaxRemittedByDoordash: -1.46,
};

// Real row, store 3708 (Ardmore-Broadway), DoorDash transaction 19256350629 -- a REAL, measured
// mismatch: taxable base $39.82, tax actually remitted $3.11 (effective rate 7.810%) against the
// store's real combined rate 9.125% -- a genuine $0.52 shortfall on a real-size order, not cent
// rounding on a tiny order. This is one of the 29 real mismatches measured 2026-12-04, and it
// classifies 'unexplained' (it does not land on store 3708's own State+County rate, 0.045+0.00875
// = 0.05375).
const MISMATCH_ORDER = {
  doordashTransactionId: '19256350629', loc: '3708', transactionType: 'Order', finalOrderStatus: 'Delivered',
  subtotal: 39.82, subtotalTaxPassedToMerchant: 0, subtotalForTax: 39.82, subtotalTaxRemittedByDoordash: -3.11,
};

// Real row, store 20475, DoorDash transaction 19359458268 -- a Cancelled order (DoorDash's own
// real status enum, measured 2026-12-04: 'Delivered' plus 10 distinct 'Cancelled ...' reasons).
const CANCELLED_ORDER = {
  doordashTransactionId: '19359458268', loc: '20475', transactionType: 'Order', finalOrderStatus: 'Cancelled Order Not Prepared',
  subtotal: 5.78, subtotalTaxPassedToMerchant: 0, subtotalForTax: 5.78, subtotalTaxRemittedByDoordash: -0.50,
};

// Real row, store 20475, DoorDash transaction 19132973034 -- a 100%-DoorDash-funded-discount
// order where DoorDash's own export writes the literal string 'NULL' into "Subtotal for tax"
// (parsed to 0 by parseNum) -- a genuine zero-taxable-base case, not a parsing failure.
const ZERO_BASE_ORDER = {
  doordashTransactionId: '19132973034', loc: '20475', transactionType: 'Order', finalOrderStatus: 'Delivered',
  subtotal: 11.39, subtotalTaxPassedToMerchant: 0, subtotalForTax: 0, subtotalTaxRemittedByDoordash: 0,
};

const ERROR_CHARGE_ROW = {
  doordashTransactionId: '19378712862', loc: '20475', transactionType: 'Error Charge', finalOrderStatus: 'Delivered',
  subtotal: 0, subtotalTaxPassedToMerchant: 0, subtotalForTax: 0, subtotalTaxRemittedByDoordash: 0,
};

describe('checkDoorDashOrderTax', () => {
  it('a clean real order: effective rate within tolerance of the store\'s real combined rate', () => {
    const r = checkDoorDashOrderTax(CLEAN_ORDER, 0.08625);
    expect(r.salesExclTax).toBe(16.97); // the taxABLE base (Subtotal for tax), not plain Subtotal
    expect(r.taxOnSales).toBeCloseTo(1.46, 5); // |passed| + |remitted|
    expect(r.effectiveRate).toBeCloseTo(0.086033, 5);
    expect(r.rateMatches).toBe(true);
  });

  it('DoorDash\'s own "Subtotal tax passed to merchant" being $0 on every real order in this export means splitTax is always $0 here -- fullyRemittedByFacilitator is trivially true, never the Uber-style "Self-remit" case', () => {
    const r = checkDoorDashOrderTax(CLEAN_ORDER, 0.08625);
    expect(r.splitTax).toBe(0);
    expect(r.fullyRemittedByFacilitator).toBe(true);
  });

  it('a real measured mismatch: effective rate outside tolerance, a real dollar delta, not reconstructed from Uber-shaped fields that don\'t exist on a DoorDash row', () => {
    const r = checkDoorDashOrderTax(MISMATCH_ORDER, 0.09125);
    expect(r.effectiveRate).toBeCloseTo(0.078101, 5);
    expect(r.rateMatches).toBe(false);
    expect(r.taxDelta).toBeCloseTo(-0.5236, 3); // actual $3.11 vs expected $3.6336 -- a real ~52-cent shortfall, not rounding noise
  });

  it('returns null without a known combined rate (never silently assumes one)', () => {
    expect(checkDoorDashOrderTax(CLEAN_ORDER, null)).toBeNull();
  });
});

describe('classifyDoorDashRateMismatch', () => {
  it('the real 3708 mismatch does NOT land on that store\'s own State+County rate -- classifies "unexplained", matching the real full-dataset measurement (29/29 real mismatches, none clustered)', () => {
    const d = classifyDoorDashRateMismatch(MISMATCH_ORDER, { combinedSalesTaxRate: 0.09125, stateTaxRate: 0.045, countyLocalRate: 0.00875, municipalRate: 0.0375 });
    expect(d.type).toBe('unexplained');
  });

  it('CONSTRUCTED case (no real DoorDash example exists in this dataset): an order whose effective rate lands exactly on State+County classifies "missing_municipal", same pattern-check Uber\'s classifyRateMismatch runs', () => {
    // base 100, state+county = 0.05, no municipal applied (expected combined 0.09)
    const txn = { subtotalForTax: 100, subtotalTaxPassedToMerchant: 0, subtotalTaxRemittedByDoordash: -5 };
    const d = classifyDoorDashRateMismatch(txn, { combinedSalesTaxRate: 0.09, stateTaxRate: 0.045, countyLocalRate: 0.005, municipalRate: 0.04 });
    expect(d.type).toBe('missing_municipal');
    expect(d.appliedRate).toBeCloseTo(0.05, 5);
  });

  it('returns {type:"correct"} when the rate actually matches', () => {
    const d = classifyDoorDashRateMismatch(CLEAN_ORDER, { combinedSalesTaxRate: 0.08625, stateTaxRate: 0.045, countyLocalRate: 0, municipalRate: 0.04125 });
    expect(d.type).toBe('correct');
  });
});

describe('checkDoorDashOrdersTax', () => {
  const rows = [CLEAN_ORDER, MISMATCH_ORDER, CANCELLED_ORDER, ZERO_BASE_ORDER, ERROR_CHARGE_ROW];
  const taxRatesByLoc = { '20475': 0.08625, '3708': 0.09125 };

  it('counts a cancelled order into notDeliveredCount, not checkedCount (its figures don\'t represent a completed taxable sale)', () => {
    const s = checkDoorDashOrdersTax(rows, taxRatesByLoc);
    expect(s.notDeliveredCount).toBe(1);
  });

  it('counts a zero-taxable-base order (100% DoorDash-funded discount) into zeroBaseCount, not checkedCount', () => {
    const s = checkDoorDashOrdersTax(rows, taxRatesByLoc);
    expect(s.zeroBaseCount).toBe(1);
  });

  it('skips an Error Charge / Adjustment row entirely -- not a sale, not counted in any tile', () => {
    const s = checkDoorDashOrdersTax(rows, taxRatesByLoc);
    expect(s.checkedCount + s.notDeliveredCount + s.zeroBaseCount + s.noRateCount).toBe(4); // 5 rows minus the 1 Error Charge row
  });

  it('checks exactly the 2 real checkable orders and finds exactly 1 real mismatch', () => {
    const s = checkDoorDashOrdersTax(rows, taxRatesByLoc);
    expect(s.checkedCount).toBe(2);
    expect(s.rateMismatchCount).toBe(1);
    expect(s.splitTaxNonZeroCount).toBe(0); // subtotalTaxPassedToMerchant is $0 on every real row here
  });

  it('a store with no known tax rate counts into noRateCount, never defaults to a guessed rate', () => {
    const s = checkDoorDashOrdersTax(rows, { '20475': 0.08625 }); // no rate for 3708
    expect(s.noRateCount).toBe(1);
    expect(s.checkedCount).toBe(1);
  });
});
