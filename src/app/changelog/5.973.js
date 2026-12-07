// @ts-nocheck
export default {version:'5.973', date:'2026-12-07', changes:[
  'Time Off: Utilization report now distinguishes Vacation from PTO everywhere instead of ' +
  'blending them into one number. New "Vacation vs. PTO" breakdown table (granted/used/' +
  'utilization % per bucket) on the Utilization tab, and the "All employees" list is now a ' +
  'headered table with separate Vacation and PTO granted/used/available columns per person. ' +
  'CSV/PDF export carries the same split (two rows per person instead of one blended row). ' +
  'Existing combined totals, at-risk-of-forfeiture math, and every other report are unchanged.',
  'Time Off: fixed a column-header/data misalignment on the Users & Balances table (the trailing ' +
  'actions column used an `auto` grid track, which CSS resolves independently per row -- header ' +
  'and each data row are their own grid container -- so it drifted a different amount per row ' +
  'depending on that row\'s own button widths). Fixed width + wrapping action buttons.',
]}
