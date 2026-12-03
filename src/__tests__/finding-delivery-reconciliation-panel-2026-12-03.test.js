// @ts-nocheck
// Delivery Reconciliation panel (owner request 2026-12-03, "Let's work on a UI for this") --
// src/views/delivery-reconciliation-panel.js. The panel's own join/gap logic was pulled into
// src/engine/delivery-reconciliation.js (buildPeriodRows / locsMissingTaxRate) specifically so
// it's testable without mounting React, the same split trend-report.js/engine/trend-report.js
// already uses. payoutPeriodDateRangesForStore/checkOrderTax/checkOrdersTax themselves are
// already covered by finding-uber-eats-payout-period-reconciliation-2026-12-03.test.js -- these
// tests are for the two new functions only.
import { describe, it, expect } from 'vitest';
import { buildPeriodRows, locsMissingTaxRate } from '../engine/delivery-reconciliation.js';
import { uberEatsPayoutSummaryRowFromSql, uberEatsOrderDetailRowFromSql } from '../lib/supabase.js';

// loadUberEatsPayoutSummary/loadUberEatsOrderDetail (src/lib/supabase.js) previously returned
// the RAW snake_case Supabase row (select('*')) -- a real bug, caught while building this panel:
// src/engine/delivery-reconciliation.js's functions all read camelCase fields
// (r.payoutReferenceId, r.orderDate, r.taxOnSales, ...), which a raw DB row never has, so every
// function silently returned null/[] against a reloaded row even though it worked fine against
// a freshly-parsed upload. These test the extracted per-row mapper functions directly, against
// a realistic raw Supabase row shape (snake_case, as PostgREST actually returns it).
describe('uberEatsPayoutSummaryRowFromSql', () => {
  const sqlRow = {
    loc: '5985', store_name: 'Example Store', store_uuid: 'abc-123',
    order_count: 3, count_of_misc_payment: 0, currency_code: 'USD',
    sales_excl_tax: 7.34, tax_on_sales: 0.69, sales_incl_tax: 8.03,
    marketplace_facilitator_tax: -0.69, total_payout: 6.17,
    payout_date: '2026-11-09', payout_reference_id: 'SZLO50R4U6RUDCD', updated_at: '2026-12-03T12:00:00Z',
  };

  it('maps every snake_case column to the camelCase field name the engine functions read', () => {
    const r = uberEatsPayoutSummaryRowFromSql(sqlRow);
    expect(r).toMatchObject({
      loc: '5985', storeName: 'Example Store', salesExclTax: 7.34, taxOnSales: 0.69,
      marketplaceFacilitatorTax: -0.69, totalPayout: 6.17, payoutReferenceId: 'SZLO50R4U6RUDCD',
    });
  });

  it('turns the raw ISO payout_date string into a real Date object, matching the parser\'s own output type', () => {
    const r = uberEatsPayoutSummaryRowFromSql(sqlRow);
    expect(r.payoutDate).toBeInstanceOf(Date);
    expect(r.payoutDate.getFullYear()).toBe(2026);
    expect(r.payoutDate.getMonth()).toBe(10); // November
    expect(r.payoutDate.getDate()).toBe(9);
  });

  it('is null-safe for a missing payout_date (no crash, no Invalid Date)', () => {
    const r = uberEatsPayoutSummaryRowFromSql({ ...sqlRow, payout_date: null });
    expect(r.payoutDate).toBeNull();
  });
});

describe('uberEatsOrderDetailRowFromSql', () => {
  const sqlRow = {
    loc: '5985', order_id: '#F402F', order_status: 'Completed',
    sales_excl_tax: 7.34, tax_on_sales: 0.69, tax_on_price_adjustments: 0, tax_on_offers_on_items: 0,
    marketplace_facilitator_tax: -0.69, order_date: '2026-11-01', order_completion_time: '2026-11-01T11:33:18+00:00',
    payout_reference_id: 'SZLO50R4U6RUDCD',
  };

  it('maps every snake_case column to the camelCase field name checkOrderTax reads', () => {
    const r = uberEatsOrderDetailRowFromSql(sqlRow);
    expect(r).toMatchObject({
      loc: '5985', orderId: '#F402F', orderStatus: 'Completed',
      salesExclTax: 7.34, taxOnSales: 0.69, taxOnPriceAdjustments: 0, taxOnOffersOnItems: 0,
      marketplaceFacilitatorTax: -0.69, payoutReferenceId: 'SZLO50R4U6RUDCD',
    });
  });

  it('round-trips order_date to a real Date at noon local time (matching the parser\'s own bare-date convention)', () => {
    const r = uberEatsOrderDetailRowFromSql(sqlRow);
    expect(r.orderDate).toBeInstanceOf(Date);
    expect(r.orderDate.getHours()).toBe(12);
  });

  it('preserves order_completion_time\'s real time-of-day (the exact +12h timestamp-shift bug this project already fixed once for the parser, not re-introduced on the reload path)', () => {
    const r = uberEatsOrderDetailRowFromSql(sqlRow);
    expect(r.orderCompletionTime).toBeInstanceOf(Date);
    expect(r.orderCompletionTime.toISOString()).toBe('2026-11-01T11:33:18.000Z');
  });
});

describe('buildPeriodRows', () => {
  const payoutSummaryRows = [
    { loc: '5985', payoutReferenceId: 'MATCHED1', payoutDate: new Date(2026, 10, 9), salesExclTax: 7.34, totalPayout: 6.17, orderCount: 1 },
    { loc: '5985', payoutReferenceId: 'UNMATCHED1', payoutDate: new Date(2026, 10, 16), salesExclTax: 50, totalPayout: 40, orderCount: 5 },
    { loc: '24471', payoutReferenceId: 'MATCHED2', payoutDate: new Date(2026, 10, 2), salesExclTax: 99, totalPayout: 88, orderCount: 3 },
  ];
  const orderDetailRows = [
    { loc: '5985', payoutReferenceId: 'MATCHED1', orderDate: new Date(2026, 10, 1) },
    { loc: '5985', payoutReferenceId: 'MATCHED1', orderDate: new Date(2026, 10, 7) },
    { loc: '24471', payoutReferenceId: 'MATCHED2', orderDate: new Date(2026, 10, 1) },
  ];

  it('includes matched periods (real derived date range) for every requested loc', () => {
    const rows = buildPeriodRows(payoutSummaryRows, orderDetailRows, ['5985', '24471']);
    const matched = rows.filter(r => r.matched);
    expect(matched).toHaveLength(2);
    const m1 = matched.find(r => r.payoutReferenceId === 'MATCHED1');
    expect(m1.start).toEqual(new Date(2026, 10, 1));
    expect(m1.end).toEqual(new Date(2026, 10, 7));
    expect(m1.orderCount).toBe(2); // derived from order-detail rows, not the summary's own count
  });

  it('includes a still-unmatched period from the payout summary, flagged matched:false, using the SUMMARY\'s own orderCount', () => {
    const rows = buildPeriodRows(payoutSummaryRows, orderDetailRows, ['5985']);
    const unmatched = rows.find(r => r.payoutReferenceId === 'UNMATCHED1');
    expect(unmatched).toBeDefined();
    expect(unmatched.matched).toBe(false);
    expect(unmatched.start).toBeUndefined();
    expect(unmatched.orderCount).toBe(5); // the payout summary's own reported Order Count
  });

  it('sorts newest payout_date first, across both matched and unmatched rows', () => {
    const rows = buildPeriodRows(payoutSummaryRows, orderDetailRows, ['5985']);
    expect(rows.map(r => r.payoutReferenceId)).toEqual(['UNMATCHED1', 'MATCHED1']); // Nov 16 before Nov 9
  });

  it('scopes strictly by loc -- a different store\'s period never leaks into another store\'s rows', () => {
    const rows = buildPeriodRows(payoutSummaryRows, orderDetailRows, ['24471']);
    expect(rows).toHaveLength(1);
    expect(rows[0].payoutReferenceId).toBe('MATCHED2');
  });

  it('returns [] for an empty loc list, no throw', () => {
    expect(buildPeriodRows(payoutSummaryRows, orderDetailRows, [])).toEqual([]);
    expect(buildPeriodRows(null, null, ['5985'])).toEqual([]);
  });
});

describe('locsMissingTaxRate', () => {
  const orderDetailRows = [
    { loc: '5985', orderId: 'A' },
    { loc: '5985', orderId: 'B' },
    { loc: '24471', orderId: 'C' },
    { loc: '9999', orderId: 'D' },
  ];

  it('returns only the stores that have real order history but no known combined rate', () => {
    const taxRatesByLoc = { '5985': 0.09375 };
    expect(locsMissingTaxRate(orderDetailRows, taxRatesByLoc)).toEqual(expect.arrayContaining(['24471', '9999']));
    expect(locsMissingTaxRate(orderDetailRows, taxRatesByLoc)).toHaveLength(2);
  });

  it('returns [] once every store with orders has a known rate', () => {
    const taxRatesByLoc = { '5985': 0.09375, '24471': 0.075, '9999': 0.065 };
    expect(locsMissingTaxRate(orderDetailRows, taxRatesByLoc)).toEqual([]);
  });

  it('is null-safe for no orders / no rate map', () => {
    expect(locsMissingTaxRate([], {})).toEqual([]);
    expect(locsMissingTaxRate(null, null)).toEqual([]);
  });
});
