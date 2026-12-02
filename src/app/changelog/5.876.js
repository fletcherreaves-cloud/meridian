// @ts-nocheck
export default {version:'5.876', date:'2026-12-01', changes:[
  '**FOB Contributors uploads were silently writing "All Net Sales" into `qsr_fob`\'s ' +
  '`prod_sales_amt` column instead of true "Product Sales"** — a deliberate proxy (the ' +
  'Contributors report has no sales column of its own), but measured ~1.4% too high against a ' +
  'real November Operations Report ($340,599.34 vs the true $335,882.86 for one store), which ' +
  'corrupted every downstream $/% that divides by it. Removed the proxy entirely — there is no ' +
  'currently-unpaused source for true Product Sales, so this now correctly falls through to the ' +
  'manual Food-Over-Base/Operations-Report upload\'s own accurate figure instead of writing a ' +
  'wrong one with false confidence. Also corrected the two already-affected November rows in ' +
  'production (Nov 29–30, all 27 stores).',
]};
