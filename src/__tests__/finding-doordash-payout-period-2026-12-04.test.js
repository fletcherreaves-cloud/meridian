// @ts-nocheck
// DoorDash payout-period date-range derivation (task spawned 2026-12-04). Reuses
// payoutPeriodDateRange() (shared with Uber Eats, see that function's own header comment in
// delivery-reconciliation.js) via doordashPayoutPeriodDateRangesForStore/buildDoorDashPeriodRows.
// Real fixtures: store 20475's real November payout dated 2026-11-30, and 2 real transaction
// rows from that same payout (confirmed via live Supabase measurement, 2026-12-04, that this
// payout's real transaction-date range is 2026-11-23..2026-11-29, 321 orders) -- these two rows
// are a representative subset, not a full reproduction, for a readable test.
import { describe, it, expect } from 'vitest';
import { doordashPayoutPeriodDateRangesForStore, buildDoorDashPeriodRows, doordashLocsMissingTaxRate } from '../engine/delivery-reconciliation.js';

const PAYOUT_SUMMARY_ROWS = [
  { loc: '20475', payoutId: '632366425', payoutReferenceId: '632366425', channel: 'Marketplace', payoutDate: new Date(2026, 10, 30, 12, 0, 0), salesExclTax: 5906.69, totalPayout: 4511.70 },
  { loc: '20475', payoutId: '632366425', payoutReferenceId: '632366425', channel: 'NULL', payoutDate: new Date(2026, 10, 30, 12, 0, 0), salesExclTax: 0, totalPayout: 57.00 }, // misc/rebate sibling row, same Payout ID -- must NOT produce a second period row
  { loc: '20475', payoutId: '630469756', payoutReferenceId: '630469756', channel: 'Marketplace', payoutDate: new Date(2026, 10, 23, 12, 0, 0), salesExclTax: 6582.45, totalPayout: 4952.92 }, // no matching transaction rows uploaded yet -- should stay "unmatched"
];

const TRANSACTION_ROWS = [
  { loc: '20475', orderDate: new Date(2026, 10, 29, 12, 0, 0), payoutReferenceId: '632366425' },
  { loc: '20475', orderDate: new Date(2026, 10, 23, 12, 0, 0), payoutReferenceId: '632366425' },
  { loc: '3708', orderDate: new Date(2026, 10, 25, 12, 0, 0), payoutReferenceId: '632391509' }, // different store -- must not leak into 20475's result
];

describe('doordashPayoutPeriodDateRangesForStore', () => {
  it('derives the real min/max transaction date for the Marketplace-channel payout, ignoring the misc/NULL-channel sibling row', () => {
    const ranges = doordashPayoutPeriodDateRangesForStore(PAYOUT_SUMMARY_ROWS, TRANSACTION_ROWS, '20475');
    expect(ranges).toHaveLength(1); // the 630469756 period has no matching transactions yet -- correctly absent, not a null entry
    expect(ranges[0].payoutReferenceId).toBe('632366425');
    expect(ranges[0].start).toEqual(new Date(2026, 10, 23, 12, 0, 0));
    expect(ranges[0].end).toEqual(new Date(2026, 10, 29, 12, 0, 0));
    expect(ranges[0].orderCount).toBe(2);
    expect(ranges[0].salesExclTax).toBe(5906.69); // from the Marketplace row, not the $0 misc sibling
  });

  it('never double-counts the misc/NULL-channel sibling row into a second period row', () => {
    const ranges = doordashPayoutPeriodDateRangesForStore(PAYOUT_SUMMARY_ROWS, TRANSACTION_ROWS, '20475');
    const ids = ranges.map(r => r.payoutReferenceId);
    expect(new Set(ids).size).toBe(ids.length); // no duplicates
  });
});

describe('buildDoorDashPeriodRows', () => {
  it('shows both the matched period (real derived range) and the still-unmatched one as a visible status, never silently dropped', () => {
    const rows = buildDoorDashPeriodRows(PAYOUT_SUMMARY_ROWS, TRANSACTION_ROWS, ['20475']);
    expect(rows).toHaveLength(2);
    const matched = rows.find(r => r.payoutReferenceId === '632366425');
    const unmatched = rows.find(r => r.payoutReferenceId === '630469756');
    expect(matched.matched).toBe(true);
    expect(unmatched.matched).toBe(false);
    expect(unmatched.totalPayout).toBe(4952.92); // still shows its real totals even without a derived range
  });

  it('sorts newest payout date first', () => {
    const rows = buildDoorDashPeriodRows(PAYOUT_SUMMARY_ROWS, TRANSACTION_ROWS, ['20475']);
    expect(rows[0].payoutDate.getTime()).toBeGreaterThanOrEqual(rows[1].payoutDate.getTime());
  });
});

describe('doordashLocsMissingTaxRate', () => {
  it('flags a store with real order history but no store_tax_rates row yet', () => {
    const rows = [
      { loc: '20475', transactionType: 'Order' },
      { loc: '3708', transactionType: 'Order' },
      { loc: '20475', transactionType: 'Error Charge' }, // not an order -- shouldn't by itself create a false "has orders" flag, but 20475 already does via the row above
    ];
    const missing = doordashLocsMissingTaxRate(rows, { '20475': 0.08625 });
    expect(missing).toEqual(['3708']);
  });
});
