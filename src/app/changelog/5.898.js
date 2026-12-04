// @ts-nocheck
export default {version:'5.898', date:'2026-12-04', changes:[
  '**Delivery Reconciliation, two real fixes answering an owner question.** Asked why some orders ' +
  'at facilitator-state stores showed "Self-remit" -- answer was a missing field, not a tax-law ' +
  'question: `checkOrderTax`\'s Split Tax formula was summing 4 of Uber\'s 5 real tax components, ' +
  'missing `marketplace_facilitator_tax_adjustment` (a real export column, already parsed and ' +
  'saved, never read into the check). Measured against all 832 live completed orders: 32 were ' +
  'flagged Self-remit under the old formula, 30 resolve to ~$0 once this field is counted -- only ' +
  '2 orders remain genuinely unexplained, both showing zero facilitator-tax activity recorded at ' +
  'all (a data-timing artifact, not a jurisdictional case). Confirmed the two specific stores the ' +
  'owner flagged by name (Harrah, Sooner Rd/OKC-I-240) both drop to zero Self-remit after the fix.',
  'Also added info-popup (InfoIcon/KB_ARTICLES) coverage across the Per-Order Tax Check and ' +
  'Payout Periods tables -- Effective/Expected Rate, Rate match, Diagnosis, Split Tax, Remitted, ' +
  'Payout Status, and the QSRSoft cross-check section, all grounded in the engine\'s own header ' +
  'comments rather than paraphrased loosely. The "how is Remitted determined?" question that ' +
  'started this is now answered in-app, not just in chat.',
]};
