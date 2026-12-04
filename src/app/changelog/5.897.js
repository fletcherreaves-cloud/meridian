// @ts-nocheck
export default {version:'5.897', date:'2026-12-04', changes:[
  'Delivery Reconciliation: effective/expected tax-rate columns now show 3 decimal places ' +
  '(matching real combined rates like 9.125%) instead of rounding to 2 — the per-order table\'s ' +
  '`fRate` formatter was out of step with the diagnosis tooltips in the same panel, which already ' +
  'used 3 decimals.',
]};
