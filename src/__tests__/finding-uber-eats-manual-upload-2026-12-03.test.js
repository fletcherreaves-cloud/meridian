// @ts-nocheck
// Uber Eats manual-upload reconciliation (owner request, 2026-12-03). No DoorDash/Uber Eats
// API or connector exists yet -- these parse the owner's own CSV exports from the Uber Eats
// merchant portal. REAL fixtures: both header rows + the first data row below are copied
// verbatim from owner-supplied samples (Payout Summary for store 24471, Order Detail for
// store 5985) -- not synthesized. See memory/plan-delivery-platform-reconciliation-
// 2026-12-03.md for the full design.
import { describe, it, expect } from 'vitest';
import * as XLSX from 'xlsx';
import {
  detectUberEatsPayoutSummaryWorkbook, detectUberEatsOrderDetailWorkbook,
  parseUberEatsPayoutSummary, parseUberEatsOrderDetail, detectType, ensureParsersXLSXReady,
} from '../parsers/index.js';

await ensureParsersXLSXReady();

function wbFromCsv(csv) { return XLSX.read(csv, { type: 'string' }); }

const REAL_PAYOUT_SUMMARY_CSV =
`Store Name,External Store ID,Store UUID,Order Count,Count of Misc payment,Currency Code,Sales (excl. tax),Tax on Sales,Sales (incl. tax),Chargeback Amount,Tax on Chargeback Amount,Chargeback Amount (incl. tax),Price adjustments (excl. tax),Tax on Price Adjustments,Price Adjustments (incl. tax),Offers on items (incl. tax),Tax On Offers on items,Delivery Offer Redemptions (incl. tax),Tax On Delivery Offer Redemptions,Offer Redemption Fee,Marketing Adjustment,Bag Fee,Marketplace Fee,Tax on Marketplace Fee,Delivery Network Fee,Tax on Delivery Network Fee,Order Processing Fee,Total Sales after Adjustments (incl tax),Capital payments,Container Deposit Fee,Other payments,Marketplace Facilitator Tax Adjustment,Marketplace Facilitator Tax,Backup Withholding Tax,Garnishment,Total payout ,Payout Date,Payout reference ID
McDonald's® (1202 Cooper Dr),24471,4e046906-e6a1-48bb-aae0-78f322d52150,14,0,USD,303.96,21.52,325.48,0,0,0,0,0,0,-59.18,-3.47,0,0,0,0,0,-38.31,0,0,0,0,266.3,0,0,0,0,-18.05,0,0,209.94,6/1/26,ILDOX9WT8SUE3FK
McDonald's® (1202 Cooper Dr),24471,4e046906-e6a1-48bb-aae0-78f322d52150,10,0,USD,206.24,15.31,221.55,0,0,0,0,0,0,-26.73,-1.48,0,0,0,0,0,-27.98,0,0,0,0,194.82,0,0,0,0,-13.83,0,0,153.01,6/8/26,AA4XBYIYOJT4XLM
`;

const REAL_ORDER_DETAIL_CSV =
`Store Name,External Store ID,Store UUID,Order ID,Workflow ID,Item Name,Item Priced By,Unit Sold By,Estimated Average Weight,Requested Weight,Final Weight,Requested Count,Final Count,Requested Quantity,Final Quantity,Unit price,External ID ,Dining Mode,Payment Mode,Order Channel,Order Status,Order Date,Order Accept Time,Order Completion time ,Customer Uber-Membership Status,Currency Code,Sales (excl. tax),Tax on Sales,Sales (incl. tax),Chargeback Amount,Tax on Chargeback Amount,Chargeback Amount (incl. tax),Price adjustments (excl. tax),Tax on Price Adjustments,Offers on items (incl. tax),Tax On Offers on items,Delivery Offer Redemptions (incl. tax),Tax On Delivery Offer Redemptions,Offer Redemption Fee,Bag Fee,Marketing Adjustment,Total Sales after Adjustments (incl tax),Marketplace Fee,Marketplace fee %,Tax on Marketplace Fee,Delivery Network Fee,Tax on Delivery Network Fee,Order Processing Fee,Delivery Fee,Tax On Delivery Fee,Tips,Capital payments,Container Deposit Fee,Other payments description,Other payments,Marketplace Facilitator Tax Adjustment,Marketplace Facilitator Tax,Backup Withholding Tax,Garnishment,Total payout ,Payout Date,Markup Amount,Markup Tax,Retailer Loyalty ID,Payout reference ID
McDonald's® (2227 W Main St),5985,21167114-1708-43b7-a007-55613c2e387c,#F402F,f3b9cd13-10f9-41ed-975f-43e4adaf402f,,,,,,,,,,,,,Delivery - Partner Using Uber App,Digital,UberEats Android,Completed,11/1/26,10:52 AM,2026-11-01 11:33:18,Uber One member,USD,7.34,0.69,8.03,0,0,0,0,0,0,0,0,0,0,0,0,8.03,-1.17,16,0,0,0,0,0,0,0,0,0,,0,0,-0.69,0,0,6.17,11/2/26,0,0,,SZLO50R4U6RUDCD
`;

describe('detectUberEatsPayoutSummaryWorkbook / detectUberEatsOrderDetailWorkbook', () => {
  it('recognizes a real Payout Summary export and NOT as order detail', () => {
    const wb = wbFromCsv(REAL_PAYOUT_SUMMARY_CSV);
    expect(detectUberEatsPayoutSummaryWorkbook(wb)).toBe(true);
    expect(detectUberEatsOrderDetailWorkbook(wb)).toBe(false);
  });

  it('recognizes a real Order Detail export and NOT as payout summary', () => {
    const wb = wbFromCsv(REAL_ORDER_DETAIL_CSV);
    expect(detectUberEatsOrderDetailWorkbook(wb)).toBe(true);
    expect(detectUberEatsPayoutSummaryWorkbook(wb)).toBe(false);
  });

  it('detectType content-sniffs correctly regardless of the uninformative real filename ("united_states.csv")', () => {
    const summaryWb = wbFromCsv(REAL_PAYOUT_SUMMARY_CSV);
    const ordersWb = wbFromCsv(REAL_ORDER_DETAIL_CSV);
    expect(detectType('united_states.csv', summaryWb).type).toBe('uber-eats-payout');
    expect(detectType('united_states.csv', ordersWb).type).toBe('uber-eats-orders');
  });
});

describe('parseUberEatsPayoutSummary', () => {
  it('parses both real rows with the real store number, sales/tax/payout figures, and the END-user-facing payout date', () => {
    const rows = parseUberEatsPayoutSummary(wbFromCsv(REAL_PAYOUT_SUMMARY_CSV));
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({
      loc: '24471', storeName: "McDonald's® (1202 Cooper Dr)",
      orderCount: 14, salesExclTax: 303.96, taxOnSales: 21.52, salesInclTax: 325.48,
      marketplaceFee: -38.31, marketplaceFacilitatorTax: -18.05,
      totalPayout: 209.94, payoutReferenceId: 'ILDOX9WT8SUE3FK',
    });
    expect(rows[0].payoutDate).toEqual(new Date(2026, 5, 1, 12, 0, 0)); // 6/1/26 -> 2026-06-01
    expect(rows[1].payoutReferenceId).toBe('AA4XBYIYOJT4XLM');
  });

  it('skips a row with no store number (would otherwise write a malformed key)', () => {
    const csv = REAL_PAYOUT_SUMMARY_CSV.replace('McDonald\'s® (1202 Cooper Dr),24471,', ',,');
    const rows = parseUberEatsPayoutSummary(wbFromCsv(csv));
    expect(rows).toHaveLength(1); // only the second real row survives
  });
});

describe('parseUberEatsOrderDetail', () => {
  it('parses the real order row with its store/order id, sales/fee figures, and parses both short-date and full-timestamp columns', () => {
    const rows = parseUberEatsOrderDetail(wbFromCsv(REAL_ORDER_DETAIL_CSV));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      loc: '5985', storeName: "McDonald's® (2227 W Main St)", orderId: '#F402F',
      workflowId: 'f3b9cd13-10f9-41ed-975f-43e4adaf402f',
      orderChannel: 'UberEats Android', orderStatus: 'Completed',
      salesExclTax: 7.34, taxOnSales: 0.69, salesInclTax: 8.03,
      marketplaceFee: -1.17, marketplaceFeePct: 16,
      marketplaceFacilitatorTax: -0.69, totalPayout: 6.17,
      customerUberMembershipStatus: 'Uber One member',
    });
    expect(rows[0].orderDate).toEqual(new Date(2026, 10, 1, 12, 0, 0)); // 11/1/26
    expect(rows[0].orderCompletionTime).toEqual(new Date(2026, 10, 1, 11, 33, 18)); // '2026-11-01 11:33:18'
    expect(rows[0].payoutDate).toEqual(new Date(2026, 10, 2, 12, 0, 0)); // 11/2/26
  });

  it('skips a row with no order id', () => {
    const csv = REAL_ORDER_DETAIL_CSV.replace('#F402F', '');
    const rows = parseUberEatsOrderDetail(wbFromCsv(csv));
    expect(rows).toHaveLength(0);
  });
});
