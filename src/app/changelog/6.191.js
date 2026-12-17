// @ts-nocheck
export default {version:'6.191', date:'2026-12-17', headline:'Targets vs Actual: Op Supply, Yearly, service-rate and Cash O/S grading corrections.', changes:[
  'Targets vs Actual audit fixes (Marlowe, measured 2026-12-17). Op Supply $ now reads the Purchase Ledger snapshot that covers the window end '
  + '(cumulative month-to-date, stamped with the period end, picked and never averaged); the eBOS sum answers only a window the stream fully reaches, '
  + 'so a partial month is never shown or graded green.',
  'loadFobRows paginates: 1,481 rows exist and only the first 1,000 were loading.',
  'metricRate (shared engine) is coverage-aware: when the Σ/Σ legs cover only part of the days the metric resolves, it answers from the path that covers the window. '
  + 'The post-pause DAR rows are present with explicit zero legs, which is how November OEPE/KVS/R2P silently described Nov 1-17 only. Complete coverage is unchanged.',
  'Yearly tab loads its own Jan-1-onward slice (qsrActSummary, glimpse, ops labor, ops service), lazily and local to the report, instead of computing over the ~60-day app window.',
  'A range ending on the 1st of a month no longer resolves to the previous month/year in US time zones.',
  'Cash O/S % on the Daily tab grades on absolute value (closer to zero is better); Variance follows the same basis.',
  'Promo % is now Σpromo $ / Σnet sales (promoPct is promo $ / net sales exactly: 1,183 of 1,183 store-days within rounding) instead of a mean of daily percentages.',
  'Purchase Ledger Ops Supplies now nets Total Transfers (signed) into Total Purchases (owner ruling). Already-ingested ledger files need a re-parse to pick this up.',
  'Not changed (owner decisions pending): which 2027 target column grades OEPE/labor/sales, Daily-tab targets, Comp Sales calendar basis.',
]};
