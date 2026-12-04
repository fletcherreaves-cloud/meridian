// @ts-nocheck
// doordashTransactionRowFromSql / doordashPayoutSummaryRowFromSql (src/lib/supabase.js, task
// spawned 2026-12-04). Same precedent as finding-delivery-reconciliation-panel-2026-12-03.test.js
// (uberEatsPayoutSummaryRowFromSql/uberEatsOrderDetailRowFromSql): a loader that returns the raw
// snake_case Supabase row silently matches nothing against an engine function that reads
// camelCase fields -- that was a REAL bug for Uber Eats before the extracted-mapper fix, and
// these test the DoorDash mappers directly against a realistic raw Supabase row shape.
import { describe, it, expect } from 'vitest';
import { doordashTransactionRowFromSql, doordashPayoutSummaryRowFromSql } from '../lib/supabase.js';

describe('doordashTransactionRowFromSql', () => {
  const sqlRow = {
    doordash_transaction_id: '19382730060', loc: '20475',
    store_id: '654476', store_name: "McDonald's (20475-OKC-I-240/SOONER)",
    transaction_type: 'Order', channel: 'Marketplace', final_order_status: 'Delivered',
    timestamp_local_date: '2026-11-30', payout_date: null, payout_id: null,
    subtotal: 23.26, subtotal_tax_passed_to_merchant: 0,
    subtotal_for_tax: 16.97, subtotal_tax_remitted_by_doordash: -1.46,
    tax_sourcing_method: 'N/A', updated_at: '2026-12-04T12:00:00Z',
  };

  it('maps every snake_case column to the camelCase field name checkDoorDashOrderTax reads', () => {
    const r = doordashTransactionRowFromSql(sqlRow);
    expect(r).toMatchObject({
      doordashTransactionId: '19382730060', loc: '20475',
      transactionType: 'Order', finalOrderStatus: 'Delivered',
      subtotalForTax: 16.97, subtotalTaxRemittedByDoordash: -1.46, subtotalTaxPassedToMerchant: 0,
    });
  });

  it('restores the orderDate/payoutReferenceId aliases a freshly-parsed row also carries, so payoutPeriodDateRange works identically on a reloaded row', () => {
    const r = doordashTransactionRowFromSql(sqlRow);
    expect(r.orderDate).toBeInstanceOf(Date);
    expect(r.orderDate.getFullYear()).toBe(2026);
    expect(r.orderDate.getMonth()).toBe(10); // November
    expect(r.orderDate.getDate()).toBe(30);
    expect(r.payoutReferenceId).toBeNull(); // still null -- this order's payout hadn't been assigned
  });

  it('is null-safe for a missing timestamp_local_date (no crash, no Invalid Date)', () => {
    const r = doordashTransactionRowFromSql({ ...sqlRow, timestamp_local_date: null });
    expect(r.orderDate).toBeNull();
    expect(r.timestampLocalDate).toBeNull();
  });
});

describe('doordashPayoutSummaryRowFromSql', () => {
  const sqlRow = {
    loc: '20475', payout_id: '632366425', channel: 'Marketplace', payout_status: 'PAID',
    payout_date: '2026-11-30', subtotal: 5906.69,
    subtotal_for_tax: 5372.32, subtotal_tax_remitted_by_doordash: -463.41,
    net_total: 4511.70, updated_at: '2026-12-04T12:00:00Z',
  };

  it('maps every snake_case column to the camelCase field name the engine reads, including the salesExclTax/totalPayout aliases', () => {
    const r = doordashPayoutSummaryRowFromSql(sqlRow);
    expect(r).toMatchObject({
      loc: '20475', payoutId: '632366425', payoutReferenceId: '632366425', channel: 'Marketplace',
      subtotal: 5906.69, salesExclTax: 5906.69, netTotal: 4511.70, totalPayout: 4511.70,
      subtotalForTax: 5372.32, subtotalTaxRemittedByDoordash: -463.41,
    });
  });

  it('turns the raw ISO payout_date string into a real Date object, matching the parser\'s own output type', () => {
    const r = doordashPayoutSummaryRowFromSql(sqlRow);
    expect(r.payoutDate).toBeInstanceOf(Date);
    expect(r.payoutDate.getFullYear()).toBe(2026);
    expect(r.payoutDate.getMonth()).toBe(10);
    expect(r.payoutDate.getDate()).toBe(30);
  });

  it('preserves the literal "NULL" channel sentinel exactly (not a real null) -- it is a primary-key column', () => {
    const r = doordashPayoutSummaryRowFromSql({ ...sqlRow, channel: 'NULL' });
    expect(r.channel).toBe('NULL');
  });
});
