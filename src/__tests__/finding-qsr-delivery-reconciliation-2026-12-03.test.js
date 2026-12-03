// @ts-nocheck
// QSRSoft-side delivery reconciliation sources (owner request, 2026-12-03, Phase 6 of
// memory/plan-delivery-platform-reconciliation-2026-12-03.md). Two real exports measured
// directly against the one real Uber Eats order-detail sample this session has (store 5985,
// November 2026):
//   - Tax Details (monthly rollup): the plain "Delivery UberEats Tax" column reconciled closely
//     ($345.78) -- matching both Uber's own order-level total and Transactions below almost
//     exactly. (An earlier draft of this file mis-transposed that column with its neighbor,
//     "Delivery UberEats 1-AD Tax" -- $1185.50 that same month -- and wrongly called the plain
//     column unreliable; corrected before this ever reached a committed state.) Monthly grain
//     only, so not wired into the day-level comparison below.
//   - Transactions (raw per-transaction, Vendor-tagged): measured within a few percent of
//     Uber's own total for the same store/month ($345.78 QSRSoft vs. ~$345.51 Uber, both using
//     the plain 'UberEats' vendor tag, excluding the '-1AD'/GMA Delivery variant). This is the
//     real day-level cross-check source.
import { describe, it, expect } from 'vitest';
import * as XLSX from 'xlsx';
import {
  detectTaxDetailsWorkbook, parseTaxDetails,
  detectDeliveryTransactionsWorkbook, parseDeliveryTransactions,
  ensureParsersXLSXReady,
} from '../parsers/index.js';
import { uberEatsDailyTotalsFromOrderDetail, compareQsrTransactionsVsUberEatsDaily } from '../engine/delivery-reconciliation.js';

await ensureParsersXLSXReady();

function wbFromRows(rows, sheetName = 'Sheet1') {
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), sheetName);
  return wb;
}

// Real header + real values copied verbatim from the owner's actual Tax Details export
// (Tax_Details_2026-01-01_to_2026-11-30.xlsx, store 3708 and 5985 rows, plus the real grand-
// total row that must be skipped).
const TAX_DETAILS_HEADER = [
  'Loc', 'Month', 'Eat In Tax Amt', 'TakeOut Tax Amt', 'Fee 1 Amount', 'Fee 2 Amount', 'Deposit Amt',
  'Mobile Eat In Tax Total', 'Mobile Takeout Tax Total', 'Delivery Tax Total',
  'Delivery DoorDash Tax', 'Delivery DoorDash 1-AD Tax', 'Delivery UberEats Tax', 'Delivery UberEats 1-AD Tax',
  'Delivery GrubHub Tax', 'Delivery GrubHub 1-AD Tax',
];
const TAX_DETAILS_ROWS = [
  TAX_DETAILS_HEADER,
  ['3708', new Date(2026, 0, 1), 1138.49, 27082.38, 0, 0, 0, 53.15, 4401.1, 3516.66, 3010.2, 347.53, 158.93, 0, 0, 0],
  ['5985', new Date(2026, 10, 1), 4414.98, 57993.02, 0, 0, 0, 183.44, 12780.62, 9629.66, 7933.84, 164.54, 345.78, 1185.5, 0, 0],
  ['Total', null, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
];

describe('detectTaxDetailsWorkbook / parseTaxDetails', () => {
  it('detects the real Tax Details header shape', () => {
    expect(detectTaxDetailsWorkbook(wbFromRows(TAX_DETAILS_ROWS))).toBe(true);
  });

  it('parses a real row, splitting DoorDash/UberEats/GrubHub each into plain + 1-AD columns', () => {
    const rows = parseTaxDetails(wbFromRows(TAX_DETAILS_ROWS));
    const r = rows.find(r => r.loc === '3708');
    expect(r).toMatchObject({
      deliveryTaxTotal: 3516.66,
      deliveryDoorDashTax: 3010.2, deliveryDoorDash1adTax: 347.53,
      deliveryUberEatsTax: 158.93, deliveryUberEats1adTax: 0,
    });
    expect(r.month.getFullYear()).toBe(2026);
    expect(r.month.getMonth()).toBe(0); // January
  });

  it('skips the grand-total row (loc="Total" is not a real store)', () => {
    const rows = parseTaxDetails(wbFromRows(TAX_DETAILS_ROWS));
    expect(rows.find(r => r.loc === 'Total')).toBeUndefined();
    expect(rows).toHaveLength(2);
  });

  it('keeps the plain delivery-tax column and its "1-AD" (GMA Delivery/Uber Direct) sibling as two separate figures -- store 5985 Nov really is $345.78 UberEats vs. $1185.50 UberEats-1AD, not interchangeable', () => {
    const rows = parseTaxDetails(wbFromRows(TAX_DETAILS_ROWS));
    const r = rows.find(r => r.loc === '5985');
    expect(r.deliveryUberEatsTax).toBe(345.78); // matches the Transactions export and Uber's own order-detail total closely
    expect(r.deliveryUberEats1adTax).toBe(1185.5); // a separate channel Uber's own export never covers -- see delivery-reconciliation.js's header comment
  });
});

// Real header + a representative slice of real values from the owner's actual Transactions
// export (Transactions_2026-11-01_to_2026-11-30.xlsx, store 5985, store 3708's real
// DOORDASH-1AD/UBEREATS-1AD rows, and a GrubHub row) -- verbatim column order and real vendor/
// channel string values, including the exact casing QSRSoft uses ('UBEREATS-1AD', not
// 'UberEats-1AD').
const TXN_HEADER = ['Loc', 'Date', 'Register', 'Net Delivery Sales', 'Amount', 'Tax', 'Manager Name', 'Channel', 'Delivery Fee', 'Vendor'];
const TXN_ROWS = [
  TXN_HEADER,
  ['5985', new Date(2026, 10, 1), 16, 27.2, 29.68, 2.48, 'Dallas L', '3PO', 0, 'UberEats'],
  ['5985', new Date(2026, 10, 1), 16, 15.0, 16.25, 1.25, 'Dallas L', '3PO', 0, 'UberEats'],
  ['5985', new Date(2026, 10, 1), 18, 40.0, 43.6, 3.6, 'Shauntell S', 'GMA Delivery', 0, 'UBEREATS-1AD'],
  ['5985', new Date(2026, 10, 2), 16, 22.0, 24.0, 2.0, 'Dallas L', '3PO', 0, 'DoorDash'],
  ['3708', new Date(2026, 10, 1), 12, 18.0, 19.5, 1.5, 'Manager X', 'GMA Delivery', 0, 'DOORDASH-1AD'],
  ['3708', new Date(2026, 10, 1), 12, 9.0, 9.8, 0.8, 'Manager X', '3PO', 0, 'GrubHub'],
  ['Total', null, null, 700337.61, 774554.68, 62373.57, null, null, 10671.45, null],
];

describe('detectDeliveryTransactionsWorkbook / parseDeliveryTransactions', () => {
  it('detects the real Transactions header shape', () => {
    expect(detectDeliveryTransactionsWorkbook(wbFromRows(TXN_ROWS))).toBe(true);
  });

  it('aggregates raw transactions to (loc, date, vendor, channel) daily sums, summing both 5985/11-1/UberEats rows into one', () => {
    const rows = parseDeliveryTransactions(wbFromRows(TXN_ROWS));
    const r = rows.find(r => r.loc === '5985' && r.date === '2026-11-01' && r.vendor === 'UberEats');
    expect(r).toMatchObject({ channel: '3PO', txnCount: 2 });
    expect(r.netDeliverySales).toBeCloseTo(42.2, 5); // 27.2 + 15.0
    expect(r.tax).toBeCloseTo(3.73, 5); // 2.48 + 1.25
  });

  it('keeps the "-1AD" vendor variant as its OWN separate aggregate row, never merged into the plain vendor', () => {
    const rows = parseDeliveryTransactions(wbFromRows(TXN_ROWS));
    const plain = rows.find(r => r.loc === '5985' && r.date === '2026-11-01' && r.vendor === 'UberEats');
    const oneAd = rows.find(r => r.loc === '5985' && r.date === '2026-11-01' && r.vendor === 'UBEREATS-1AD');
    expect(plain.txnCount).toBe(2); // not 3 -- the 1AD row never merges in
    expect(oneAd).toMatchObject({ channel: 'GMA Delivery', tax: 3.6, txnCount: 1 });
  });

  it('skips the grand-total row (no Vendor/Channel on it)', () => {
    const rows = parseDeliveryTransactions(wbFromRows(TXN_ROWS));
    expect(rows.find(r => r.loc === 'Total')).toBeUndefined();
    expect(rows).toHaveLength(5); // 5985×3 vendor/date combos + 3708×2
  });
});

describe('uberEatsDailyTotalsFromOrderDetail', () => {
  const orderDetailRows = [
    { loc: '5985', orderStatus: 'Completed', orderDate: new Date(2026, 10, 1), salesExclTax: 27.2, taxOnSales: 2.48 },
    { loc: '5985', orderStatus: 'Completed', orderDate: new Date(2026, 10, 1), salesExclTax: 15.0, taxOnSales: 1.25 },
    { loc: '5985', orderStatus: 'Canceled', orderDate: new Date(2026, 10, 1), salesExclTax: 50, taxOnSales: 4 }, // excluded
    { loc: '24471', orderStatus: 'Completed', orderDate: new Date(2026, 10, 1), salesExclTax: 999, taxOnSales: 99 }, // different store
  ];

  it('sums Completed orders by day for one store, excluding non-Completed statuses', () => {
    const rows = uberEatsDailyTotalsFromOrderDetail(orderDetailRows, '5985');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ date: '2026-11-01', salesExclTax: 42.2, taxOnSales: 3.73, orderCount: 2 });
  });
});

describe('compareQsrTransactionsVsUberEatsDaily', () => {
  const transactionsDailyRows = [
    { loc: '5985', date: '2026-11-01', vendor: 'UberEats', channel: '3PO', netDeliverySales: 42.2, tax: 3.73, txnCount: 2 },
    { loc: '5985', date: '2026-11-01', vendor: 'UBEREATS-1AD', channel: 'GMA Delivery', netDeliverySales: 40.0, tax: 3.6, txnCount: 1 },
    { loc: '5985', date: '2026-11-02', vendor: 'UberEats', channel: '3PO', netDeliverySales: 20.0, tax: 1.8, txnCount: 1 }, // no matching Uber order-detail day -- a real, visible gap
  ];
  const orderDetailRows = [
    { loc: '5985', orderStatus: 'Completed', orderDate: new Date(2026, 10, 1), salesExclTax: 27.2, taxOnSales: 2.48 },
    { loc: '5985', orderStatus: 'Completed', orderDate: new Date(2026, 10, 1), salesExclTax: 15.0, taxOnSales: 1.25 },
  ];

  it('matches the plain UberEats vendor tag against Uber order-detail totals, excluding the 1AD variant entirely from the comparison', () => {
    const out = compareQsrTransactionsVsUberEatsDaily(transactionsDailyRows, orderDetailRows, '5985');
    const nov1 = out.find(r => r.date === '2026-11-01');
    // 42.2 (plain UberEats only, NOT 42.2+40.0) vs Uber's 42.2 -- exact match in this synthetic case
    expect(nov1.qsrSales).toBeCloseTo(42.2, 5);
    expect(nov1.uberSales).toBeCloseTo(42.2, 5);
    expect(nov1.salesDelta).toBeCloseTo(0, 5);
    expect(nov1.taxDelta).toBeCloseTo(0, 5);
  });

  it('surfaces a day present on one side only, with null on the missing side rather than dropping the row', () => {
    const out = compareQsrTransactionsVsUberEatsDaily(transactionsDailyRows, orderDetailRows, '5985');
    const nov2 = out.find(r => r.date === '2026-11-02');
    expect(nov2.qsrTax).toBe(1.8);
    expect(nov2.uberTax).toBeNull();
    expect(nov2.taxDelta).toBeNull(); // can't diff against a missing side
  });
});
