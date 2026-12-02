// @ts-nocheck
export default {version:'5.879', date:'2026-12-02', changes:[
  '**The manual Daily Activity Report upload (qsr_dar_manual) was reading "All Net Sales" ' +
  'instead of "Prod Net Sales"** — the same All-Net-vs-Product-Net mix-up already measured ' +
  '~1.4% wrong in yesterday\'s FOB Contributors fix. A real owner-supplied export (the ' +
  '"all stores in one table" DAR shape) carries both columns side by side; measured across one ' +
  'full day\'s file, All Net Sales overstated the true Prod Net Sales by 3.5% district-wide ' +
  '(463 of the file\'s rows differed). `parseDARData` now prefers "Prod Net Sales"/"Prod Avg ' +
  'Check", falling back to the All-Net columns only for an older export shape that lacks them.',
]};
