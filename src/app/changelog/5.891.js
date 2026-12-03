// @ts-nocheck
export default {version:'5.891', date:'2026-12-03', changes:[
  '**QSRSoft-side delivery reconciliation cross-check:** ingested QSRSoft\'s Tax Details ' +
  '(monthly) and Transactions (raw per-transaction, Vendor-tagged, aggregated to daily totals) ' +
  'exports, and added a real second-source check in the Delivery Reconciliation panel — ' +
  'QSRSoft\'s own POS-recorded tax/sales vs. what Uber Eats itself reported, day by day. ' +
  'Measured against a real sample (store 5985, November): QSRSoft and Uber agree within a few ' +
  'percent when matched on the exact "UberEats" vendor tag — the "-1AD"/GMA Delivery variant ' +
  '(orders placed through the merchant\'s own channel, not Uber Eats\') is deliberately excluded, ' +
  'since Uber\'s own export never covers those orders at all.',
]};
