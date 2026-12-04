// @ts-nocheck
// DoorDash manual-upload reconciliation (task spawned 2026-12-04, DoorDash sibling to
// finding-uber-eats-manual-upload-2026-12-03.test.js). REAL fixtures: the header rows and data
// rows below are copied verbatim from the owner's real November 2026 "FINANCIAL" export
// (store 20475-OKC-I-240/SOONER and 3708-ARDMORE-BROADWAY), not synthesized. See
// supabase/schema-doordash-manual.sql's header comment for the full measurement this is built
// on, and src/parsers/index.js's own DoorDash block for why only Detailed Transactions and
// Payout Summary get real parsers (Simplified/Error Charges are a measured byte-identical
// subset of Detailed).
import { describe, it, expect } from 'vitest';
import * as XLSX from 'xlsx';
import {
  detectDoorDashDetailedTransactionsWorkbook, detectDoorDashPayoutSummaryWorkbook,
  detectDoorDashSimplifiedTransactionsWorkbook, detectDoorDashErrorChargesWorkbook,
  parseDoorDashDetailedTransactions, parseDoorDashPayoutSummary, detectType, ensureParsersXLSXReady,
} from '../parsers/index.js';

await ensureParsersXLSXReady();

function wbFromCsv(csv) { return XLSX.read(csv, { type: 'string' }); }

const DETAILED_HEADER = 'Timestamp UTC time,Timestamp UTC date,Timestamp local time,Timestamp local date,Order received local time,Order pickup local time,Payout time,Payout date,Business ID,Business name,Store ID,Store name,Merchant store ID,Transaction type,Delivery UUID,DoorDash transaction ID,DoorDash order ID,Merchant delivery ID,POS order ID,Channel,Description,Final order status,Currency,Subtotal,Subtotal tax passed to merchant,Commission,Payment processing fee,Marketing fees | (including any applicable taxes),Customer discounts from marketing | (funded by you),Customer discounts from marketing | (funded by DoorDash),Customer discounts from marketing | (funded by a third-party),DoorDash marketing credit,Third-party contribution,Error charges,Adjustments,Net total,Pre-adjusted subtotal,Pre-adjusted tax subtotal,Subtotal for tax,Subtotal tax remitted by DoorDash to tax authorities,Tax sourcing method,Delivery state code,Delivery city,Delivery zip,Payout ID';

// Real row 1: a normal completed order, store 20475, payout already assigned.
const REAL_ROW_ORDER_20475 = '2026-12-01 05:51:34.893967,2026-12-01,2026-11-30 23:51:34.893967,2026-11-30,2026-11-30 23:31:16.632,2026-11-30 23:51:34.1,NULL,NULL,5579,McDonald\'s,654476,McDonald\'s (20475-OKC-I-240/SOONER),20475,Order,46bdd195-f488-3001-8a76-3a6e027dbebd,19382730060,027DBEBD,03ca409f-b47d-45d9-9a8e-4a59a513747c,03ca409f-b47d-45d9-9a8e-4a59a513747c,Marketplace,NULL,Delivered,USD,23.26,0.00,-2.72,0.00,0.00,-6.29,0.00,0.00,0.00,0.00,0.00,0.00,14.25,0.00,0.00,16.97,-1.46,N/A,N/A,N/A,N/A,NULL';
// Real row 2: a cancelled order (measured distinct Final order status value), still Transaction type 'Order'.
const REAL_ROW_CANCELLED = '2026-11-29 04:24:46.8208,2026-11-29,2026-11-28 22:24:46.8208,2026-11-28,2026-11-28 22:08:35.385,NULL,2026-11-30 10:14:55.610189,2026-11-30,5579,McDonald\'s,654476,McDonald\'s (20475-OKC-I-240/SOONER),20475,Order,a3b28970-2bbd-3001-9292-c44034ff3ce0,19359458268,34FF3CE0,dfd8386b-20f4-4f98-b783-b3890812582f,dfd8386b-20f4-4f98-b783-b3890812582f,Marketplace,NULL,Cancelled Order Not Prepared,USD,5.78,0.00,-0.92,0.00,0.00,0.00,0.00,0.00,0.00,0.00,0.00,0.00,4.86,0.00,0.00,5.78,-0.50,N/A,N/A,N/A,N/A,632366425';
// Real row 3: an Error Charge transaction (Transaction type 'Error Charge') -- $0 financial, itemized reason in Description.
const REAL_ROW_ERROR_CHARGE = '2026-11-30 23:47:45.431855,2026-11-30,2026-11-30 17:47:45.431855,2026-11-30,2026-11-30 17:14:18.648,2026-11-30 17:31:36.968379,NULL,NULL,5579,McDonald\'s,654476,McDonald\'s (20475-OKC-I-240/SOONER),20475,Error Charge,bbcb3125-8e70-3001-a4fd-282f8528d2ed,19378712862,8528D2ED,a5cb8d3e-e1e7-43ba-8a0a-0c173c9fc2de,a5cb8d3e-e1e7-43ba-8a0a-0c173c9fc2de,Marketplace,1 Holiday Pie missing; 1 French Fries missing,Delivered,USD,0.00,0.00,0.00,0.00,0.00,0.00,0.00,0.00,0.00,0.00,-5.61,0.00,-5.61,0.00,0.00,0.00,0.00,N/A,N/A,N/A,N/A,NULL';

const REAL_DETAILED_CSV = [DETAILED_HEADER, REAL_ROW_ORDER_20475, REAL_ROW_CANCELLED, REAL_ROW_ERROR_CHARGE].join('\n') + '\n';

const PAYOUT_HEADER = 'Business ID,Business name,Store ID,Store name,Merchant store ID,Payout date,Currency,Channel,Subtotal,Subtotal tax passed to merchant,Commission,Payment processing fee,Marketing fees | (including any applicable taxes),Customer discounts from marketing | (funded by you),Customer discounts from marketing | (funded by DoorDash),Customer discounts from marketing | (funded by a third-party),DoorDash marketing credit,Third-party contribution,Error charges,Adjustments,Net total,Subtotal for tax,Subtotal tax remitted by DoorDash to tax authorities,Payout ID,Payout status';
const REAL_PAYOUT_ROW = '5579,McDonald\'s,654476,McDonald\'s (20475-OKC-I-240/SOONER),20475,2026-11-30,USD,Marketplace,5906.69,0.00,-868.51,0.00,0.00,-477.42,-58.94,-14.17,58.94,14.17,-49.06,0.00,4511.70,5372.32,-463.41,632366425,PAID';
// Real row: the misc/Channel='NULL' sibling row sharing the SAME Payout ID -- confirmed a
// (Store ID, Payout ID) group can hold up to 3 channel rows.
const REAL_PAYOUT_ROW_MISC = '5579,McDonald\'s,654476,McDonald\'s (20475-OKC-I-240/SOONER),20475,2026-11-30,USD,NULL,0.00,0.00,0.00,0.00,0.00,0.00,0.00,0.00,0.00,0.00,0.00,57.00,57.00,0.00,0.00,632366425,PAID';
const REAL_PAYOUT_CSV = [PAYOUT_HEADER, REAL_PAYOUT_ROW, REAL_PAYOUT_ROW_MISC].join('\n') + '\n';

const SIMPLIFIED_HEADER = 'Business ID,Business name,Store ID,Store name,Timestamp local time,DoorDash transaction ID,DoorDash order ID,POS order ID,Transaction type,Channel,Description,Subtotal,Tax (subtotal),Customer fees,Tax (customer fees),Commission,Merchant fees,Tax (merchant fees),Marketing fees,Customer discounts,DoorDash marketing credit,Third-party contribution,Error charges,Adjustments,Net total,Payout date,Payout ID';
const SIMPLIFIED_ROW = '5579,McDonald\'s,654476,McDonald\'s (20475-OKC-I-240/SOONER),2026-11-30 23:51:34.893967,19382730060,027DBEBD,03ca409f-b47d-45d9-9a8e-4a59a513747c,Order,Marketplace,NULL,23.26,0.00,0.00,0.00,-2.72,0.00,0.00,0.00,-6.29,0.00,0.00,0.00,0.00,14.25,NULL,NULL';
const SIMPLIFIED_CSV = SIMPLIFIED_HEADER + '\n' + SIMPLIFIED_ROW + '\n';

const ERRORCHARGES_HEADER = 'Timestamp local time,Payout date,Business ID,Business name,Store ID,Store name,Merchant store ID,Transaction type,Delivery UUID,DoorDash transaction ID,DoorDash order ID,Merchant delivery ID,POS order ID,Channel,Description,Error charges,Adjustments';
const ERRORCHARGES_ROW = '2026-11-30 17:47:45.431855,NULL,5579,McDonald\'s,654476,McDonald\'s (20475-OKC-I-240/SOONER),20475,Error Charge,bbcb3125-8e70-3001-a4fd-282f8528d2ed,19378712862,8528D2ED,a5cb8d3e-e1e7-43ba-8a0a-0c173c9fc2de,a5cb8d3e-e1e7-43ba-8a0a-0c173c9fc2de,Marketplace,1 Holiday Pie missing; 1 French Fries missing,-5.61,0.00';
const ERRORCHARGES_CSV = ERRORCHARGES_HEADER + '\n' + ERRORCHARGES_ROW + '\n';

describe('DoorDash detect* functions distinguish the 4 real export shapes', () => {
  it('recognizes Detailed Transactions and only Detailed Transactions', () => {
    const wb = wbFromCsv(REAL_DETAILED_CSV);
    expect(detectDoorDashDetailedTransactionsWorkbook(wb)).toBe(true);
    expect(detectDoorDashPayoutSummaryWorkbook(wb)).toBe(false);
    expect(detectDoorDashSimplifiedTransactionsWorkbook(wb)).toBe(false);
    expect(detectDoorDashErrorChargesWorkbook(wb)).toBe(false);
  });

  it('recognizes Payout Summary and only Payout Summary', () => {
    const wb = wbFromCsv(REAL_PAYOUT_CSV);
    expect(detectDoorDashPayoutSummaryWorkbook(wb)).toBe(true);
    expect(detectDoorDashDetailedTransactionsWorkbook(wb)).toBe(false);
  });

  it('recognizes Simplified Transactions (so it is reported, not routed to Unknown)', () => {
    const wb = wbFromCsv(SIMPLIFIED_CSV);
    expect(detectDoorDashSimplifiedTransactionsWorkbook(wb)).toBe(true);
    expect(detectDoorDashDetailedTransactionsWorkbook(wb)).toBe(false);
    expect(detectDoorDashPayoutSummaryWorkbook(wb)).toBe(false);
  });

  it('recognizes Error Charges & Adjustments', () => {
    const wb = wbFromCsv(ERRORCHARGES_CSV);
    expect(detectDoorDashErrorChargesWorkbook(wb)).toBe(true);
    expect(detectDoorDashDetailedTransactionsWorkbook(wb)).toBe(false);
  });

  it('detectType routes each real filename correctly, including the two redundant exports (routed to a labeled no-op, never Unknown)', () => {
    expect(detectType('FINANCIAL_DETAILED_TRANSACTIONS_2026-11-01_2026-11-30_X.csv', wbFromCsv(REAL_DETAILED_CSV)).type).toBe('doordash-transactions');
    expect(detectType('FINANCIAL_PAYOUT_SUMMARY_2026-11-01_2026-11-30_X.csv', wbFromCsv(REAL_PAYOUT_CSV)).type).toBe('doordash-payout');
    expect(detectType('FINANCIAL_SIMPLIFIED_TRANSACTIONS_2026-11-01_2026-11-30_X.csv', wbFromCsv(SIMPLIFIED_CSV)).type).toBe('doordash-simplified-redundant');
    expect(detectType('FINANCIAL_ERROR_CHARGES_AND_ADJUSTMENTS_2026-11-01_2026-11-30_X.csv', wbFromCsv(ERRORCHARGES_CSV)).type).toBe('doordash-error-charges-redundant');
  });

  it('detectType content-sniffs correctly even with a non-matching filename', () => {
    expect(detectType('unknown_export.csv', wbFromCsv(REAL_DETAILED_CSV)).type).toBe('doordash-transactions');
    expect(detectType('unknown_export.csv', wbFromCsv(REAL_PAYOUT_CSV)).type).toBe('doordash-payout');
  });
});

describe('parseDoorDashDetailedTransactions', () => {
  it('parses the real completed-order row with the real store/tax/payout figures', () => {
    const rows = parseDoorDashDetailedTransactions(wbFromCsv(REAL_DETAILED_CSV));
    expect(rows).toHaveLength(3);
    const order = rows.find(r => r.doordashTransactionId === '19382730060');
    expect(order).toMatchObject({
      loc: '20475', storeId: '654476', storeName: "McDonald's (20475-OKC-I-240/SOONER)",
      transactionType: 'Order', channel: 'Marketplace', finalOrderStatus: 'Delivered',
      subtotal: 23.26, subtotalTaxPassedToMerchant: 0, commission: -2.72,
      customerDiscountsFundedByYou: -6.29, netTotal: 14.25,
      subtotalForTax: 16.97, subtotalTaxRemittedByDoordash: -1.46,
      taxSourcingMethod: 'N/A', deliveryStateCode: 'N/A',
      payoutId: null, payoutReferenceId: null, // this order's week hadn't been paid out yet as of this export
    });
    // "Timestamp local date" drives orderDate -- the alias payoutPeriodDateRange reads.
    expect(order.orderDate).toEqual(new Date(2026, 10, 30, 12, 0, 0));
    expect(order.timestampLocalTime.getFullYear()).toBe(2026);
  });

  it('parses a cancelled order with its real Final order status and resolves payoutId/payoutReferenceId once assigned', () => {
    const rows = parseDoorDashDetailedTransactions(wbFromCsv(REAL_DETAILED_CSV));
    const cancelled = rows.find(r => r.doordashTransactionId === '19359458268');
    expect(cancelled.finalOrderStatus).toBe('Cancelled Order Not Prepared');
    expect(cancelled.payoutId).toBe('632366425');
    expect(cancelled.payoutReferenceId).toBe('632366425');
  });

  it('parses an Error Charge row ($0 financials, the itemized reason text in description)', () => {
    const rows = parseDoorDashDetailedTransactions(wbFromCsv(REAL_DETAILED_CSV));
    const err = rows.find(r => r.doordashTransactionId === '19378712862');
    expect(err.transactionType).toBe('Error Charge');
    expect(err.description).toBe('1 Holiday Pie missing; 1 French Fries missing');
    expect(err.subtotal).toBe(0);
    expect(err.errorCharges).toBe(-5.61);
  });

  it('normalizes the literal "NULL" DoorDash writes into empty cells to a real null/0, not the literal string', () => {
    const rows = parseDoorDashDetailedTransactions(wbFromCsv(REAL_DETAILED_CSV));
    const order = rows[0];
    expect(order.description).toBeNull(); // was literal 'NULL'
    expect(order.taxSourcingMethod).toBe('N/A'); // DoorDash's OWN distinct sentinel, left as-is (not normalized away)
    expect(order.payoutTime).toBeNull(); // was literal 'NULL'
  });

  it('uses "DoorDash transaction ID" directly as the row key (no generated identity needed, unlike uber_eats_order_detail)', () => {
    const rows = parseDoorDashDetailedTransactions(wbFromCsv(REAL_DETAILED_CSV));
    expect(new Set(rows.map(r => r.doordashTransactionId)).size).toBe(rows.length);
  });

  it('skips a row with no Merchant store ID (would otherwise write a malformed key)', () => {
    const csv = REAL_DETAILED_CSV.replace(',654476,McDonald\'s (20475-OKC-I-240/SOONER),20475,Order,46bdd195', ',654476,McDonald\'s (20475-OKC-I-240/SOONER),,Order,46bdd195');
    const rows = parseDoorDashDetailedTransactions(wbFromCsv(csv));
    expect(rows).toHaveLength(2); // only the cancelled + error-charge rows survive
  });
});

describe('parseDoorDashPayoutSummary', () => {
  it('parses the real Marketplace-channel row with its real financial figures', () => {
    const rows = parseDoorDashPayoutSummary(wbFromCsv(REAL_PAYOUT_CSV));
    expect(rows).toHaveLength(2);
    const marketplace = rows.find(r => r.channel === 'Marketplace');
    expect(marketplace).toMatchObject({
      loc: '20475', channel: 'Marketplace', payoutId: '632366425', payoutReferenceId: '632366425',
      payoutStatus: 'PAID', subtotal: 5906.69, salesExclTax: 5906.69,
      netTotal: 4511.70, totalPayout: 4511.70,
      subtotalForTax: 5372.32, subtotalTaxRemittedByDoordash: -463.41,
    });
    expect(marketplace.payoutDate).toEqual(new Date(2026, 10, 30, 12, 0, 0));
  });

  it('keeps the misc/Channel=\'NULL\' sibling row distinct from the Marketplace row sharing the same Payout ID (real grain: up to 3 channel rows per (loc, payoutId))', () => {
    const rows = parseDoorDashPayoutSummary(wbFromCsv(REAL_PAYOUT_CSV));
    const misc = rows.find(r => r.channel === 'NULL');
    expect(misc).toBeDefined();
    expect(misc.payoutId).toBe('632366425'); // same payout as the Marketplace row
    expect(misc.netTotal).toBe(57.00);
  });
});
