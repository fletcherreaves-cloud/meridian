// @ts-nocheck
// Rate-mismatch attribution (owner request, 2026-12-03, Phase 7 of memory/plan-delivery-
// platform-reconciliation-2026-12-03.md). Real measurement against the full November order-
// detail history (all stores): 229/832 checkable orders had a rate mismatch, and 101 of those
// (44%) landed EXACTLY on the store's own State+County rate -- the Municipal/city portion
// specifically missing. Full writeup: memory/finding-november-tax-reconciliation-2026-12-03.md.
// These tests use REAL numbers from that measurement (store 5985 Durant, store 24471
// Ardmore-Cooper/12th, store 34222 Harrah's own real rate breakdown and one of its real
// unexplained mismatches).
import { describe, it, expect } from 'vitest';
import { classifyRateMismatch, checkOrdersTax } from '../engine/delivery-reconciliation.js';

// Real per-store rate breakdowns, from the Organization Structure workbook (parseOrgStructureTaxRates).
const DURANT_5985 = { combinedSalesTaxRate: 0.09375, stateTaxRate: 0.045, countyLocalRate: 0.005, municipalRate: 0.04375 };
const ARDMORE_COOPER_24471 = { combinedSalesTaxRate: 0.09125, stateTaxRate: 0.045, countyLocalRate: 0.00875, municipalRate: 0.0375 };
const HARRAH_34222 = { combinedSalesTaxRate: 0.085, stateTaxRate: 0.045, countyLocalRate: 0, municipalRate: 0.04 };

describe('classifyRateMismatch', () => {
  it('attributes a real Durant (5985) mismatch to "missing municipal" -- effective rate lands on State+County (5.0%), not the combined 9.375%', () => {
    // Real order: sales 35.66, tax 1.79 (effective 5.020%) -- Durant's own Combined_Sales_Tax_Rate is 9.375%.
    const order = { salesExclTax: 35.66, taxOnSales: 1.79 };
    const r = classifyRateMismatch(order, DURANT_5985);
    expect(r.type).toBe('missing_municipal');
    expect(r.appliedRate).toBeCloseTo(0.05, 5); // state 4.5% + county 0.5%
    expect(r.amount).toBeCloseTo(-1.55, 2); // real measured shortfall on this order
  });

  it('attributes a real Ardmore-Cooper (24471) mismatch the same way -- a DIFFERENT store, DIFFERENT state+county figure, same pattern', () => {
    // Real order #47D0D: sales 42.75, tax 2.30 (effective 5.380%) -- this store's combined is 9.125%.
    const order = { salesExclTax: 42.75, taxOnSales: 2.30 };
    const r = classifyRateMismatch(order, ARDMORE_COOPER_24471);
    expect(r.type).toBe('missing_municipal');
    expect(r.appliedRate).toBeCloseTo(0.05375, 5); // state 4.5% + county 0.875%
    expect(r.amount).toBeCloseTo(-1.60, 2);
  });

  it('flags a real Harrah (34222) mismatch as "unexplained" -- its effective rate (10.04%) matches neither the combined rate (8.5%) nor State+County (4.5%, since Harrah has no separate county rate)', () => {
    // Real order: sales 24.31, tax 2.44 (effective 10.037%) -- ABOVE the expected rate, not below,
    // and doesn't land on State+County either. This is the "defies the logic" case that must stay
    // visibly unexplained rather than being silently mis-attributed.
    const order = { salesExclTax: 24.31, taxOnSales: 2.44 };
    const r = classifyRateMismatch(order, HARRAH_34222);
    expect(r.type).toBe('unexplained');
    expect(r.appliedRate).toBeCloseTo(0.1004, 3);
  });

  it('returns "correct" (not null, not a mismatch type) when the effective rate actually matches the combined rate', () => {
    // The one real order sample verified clean in Phase 3 (store 5985, order #F402F).
    const order = { salesExclTax: 7.34, taxOnSales: 0.69 };
    const r = classifyRateMismatch(order, DURANT_5985);
    expect(r.type).toBe('correct');
    expect(r.amount).toBe(0);
  });

  it('is null-safe for missing inputs, and falls through to "unexplained" (never null) when it has a combined rate but not the components to attempt the State+County check', () => {
    expect(classifyRateMismatch({ salesExclTax: 10, taxOnSales: 0.5 }, 0.09375)).toBeNull(); // bare number, not a breakdown
    expect(classifyRateMismatch({ salesExclTax: 10, taxOnSales: 0.5 }, null)).toBeNull();
    // No stateTaxRate on this one -- can't attempt the State+County check, so it reports
    // "unexplained" rather than silently returning null (a real mismatch must stay visible).
    expect(classifyRateMismatch({ salesExclTax: 10, taxOnSales: 0.5 }, { combinedSalesTaxRate: 0.09375 }).type).toBe('unexplained');
    expect(classifyRateMismatch(null, DURANT_5985)).toBeNull();
    expect(classifyRateMismatch({ salesExclTax: 0, taxOnSales: 0 }, DURANT_5985)).toBeNull(); // no real sales base
  });
});

describe('checkOrdersTax with a full rate-breakdown object (diagnosis attribution)', () => {
  it('attaches a diagnosis to a real mismatched order when given the full breakdown, and counts it in missingMunicipalCount', () => {
    const orders = [
      { orderId: 'A', loc: '5985', salesExclTax: 35.66, taxOnSales: 1.79 }, // real missing-municipal order
      { orderId: 'B', loc: '34222', salesExclTax: 24.31, taxOnSales: 2.44 }, // real unexplained order
      { orderId: 'C', loc: '5985', salesExclTax: 7.34, taxOnSales: 0.69 }, // real clean order
    ];
    const summary = checkOrdersTax(orders, { '5985': DURANT_5985, '34222': HARRAH_34222 });
    expect(summary.missingMunicipalCount).toBe(1);
    expect(summary.unexplainedMismatchCount).toBe(1);
    const a = summary.results.find(r => r.orderId === 'A');
    expect(a.diagnosis.type).toBe('missing_municipal');
    const b = summary.results.find(r => r.orderId === 'B');
    expect(b.diagnosis.type).toBe('unexplained');
    const c = summary.results.find(r => r.orderId === 'C');
    expect(c.diagnosis).toBeNull(); // rateMatches was true -- no diagnosis computed at all, not "correct"
  });

  it('stays backward compatible: a bare combined-rate number (no breakdown) still works exactly as before, diagnosis null and both new counts 0', () => {
    const orders = [{ orderId: 'A', loc: '5985', salesExclTax: 35.66, taxOnSales: 1.79 }];
    const summary = checkOrdersTax(orders, { '5985': 0.09375 });
    expect(summary.rateMismatchCount).toBe(1); // the underlying check still runs the same
    expect(summary.missingMunicipalCount).toBe(0); // no breakdown given -- can't attribute, and doesn't pretend to
    expect(summary.unexplainedMismatchCount).toBe(0);
    expect(summary.results[0].diagnosis).toBeNull();
  });
});
