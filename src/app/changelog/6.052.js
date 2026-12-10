// @ts-nocheck
export default {version:'6.052', date:'2026-12-10', changes:[
  'Fixed a live production bug on the At-A-Glance "FOB & Food Cost" tile (owner report: FOB % ' +
  'MTD showing 580.85%, Base Food % 3353.83%, every FOB component inflated ~80-150x vs target). ' +
  'Root cause measured live against production qsr_fob: a pull regression left prod_sales_amt ' +
  'null on the newest snapshot for 27 of 28 real stores, while the dollar-cost fields kept ' +
  'populating and growing normally -- at-a-glance.js\'s fobByMonth picked that null-sales row as ' +
  'every store\'s "latest" regardless, so fobAgg() summed real cost dollars for stores whose ' +
  'sales had gone null right alongside a sales denominator built almost entirely from the one ' +
  'store whose feed hadn\'t broken. fobByMonth now skips any row with no usable sales figure, ' +
  'falling back to that store\'s own most recent snapshot that DOES carry one -- keeps cost $ ' +
  'and sales $ from the same consistent date, never a numerator/denominator mismatch. Checked ' +
  'and confirmed NOT affected: eom-inventory.js\'s fobSnapshotByStore and analytics.js\'s ' +
  'computeFOBMetrics (both derive each store\'s ratio from that row\'s own sales, nulling out ' +
  'together rather than cross-contaminating). The upstream prod_sales_amt gap itself is a ' +
  'separate, still-open data-pipeline question -- memory/finding-fob-null-sales-aag-2026-12-10.md.',
]}
