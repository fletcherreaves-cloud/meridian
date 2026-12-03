// @ts-nocheck
export default {version:'5.889', date:'2026-12-03', changes:[
  '**DoorDash/Uber Eats tax reconciliation, Phase 2-3:** derived the real date range each Uber ' +
  'Eats payout period covers (from the order-level export, matched by Payout Reference ID — ' +
  'per Uber\'s own merchant-help guidance), captured the owner\'s own per-store sales-tax-rate ' +
  'research from the Organization Structure workbook, and built a per-order tax check ' +
  '(right rate applied + actually remitted through Marketplace Facilitator Tax). No UI panel ' +
  'yet — this is the underlying engine, verified against the one real order sample available ' +
  'so far.',
]};
