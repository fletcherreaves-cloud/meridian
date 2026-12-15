// @ts-nocheck
export default {version:'6.152', date:'2026-12-15', changes:[
  'vs-ly.js (matchedVsLY / autoFirstDaily / autoFirstTotal, ~25 consumers) is now genuinely AUTO-FIRST, '
  + 'per day. Its header always said so; its code walked manual laborRows FIRST and let the auto DAR / '
  + 'Sales Ledger fill only what manual left empty - the inverse of the standing "Auto/emailed-first, '
  + 'freshest-wins" rule. Harmless only while no manual Operations Report had landed since 2026-11-30. '
  + 'Owner decision dec-vsly-auto-first-2026-12-15: "need to make it work with our current flow".',
  'Current value per (loc, day), first usable of: qsrActSummaryRows (DAR + its pause fallback tiers) -> '
  + 'salesLedgerRows -> lifelenzDarDailyRows (rows are keyed dt, not date) -> laborRows (manual) -> '
  + 'darManualDailyRows (manual). Manual only fills a day the auto streams have no value for - never an '
  + 'override, and never a whole-range/whole-row swap, so nothing blanks. Last-year per day: DAR\'s own '
  + 'same-date LY -> Sales Ledger LY -> the auto DAR history 364 days back (new leg; makes guest-count LY '
  + 'reachable whenever that history is loaded) -> manual laborRows 364 days back.',
  'Also fixed: a DAR own-LY that is under 50% of an independent 364-day shadow is treated as a partial-day '
  + 'artifact. Measured live: across 1,004 store-days DAR ly_product_sales / the labor_rows shadow has '
  + 'median 0.998 and max 1.039; exactly 26 outliers (25 on the pause day 2026-11-17, 1 on 2026-10-20) '
  + 'sit at <= 0.314 with nothing between 0.314 and 0.859. Unguarded, 11-17\'s LY ($61K vs ~$256K '
  + 'district-wide) inflated every window containing it (Nov 1-17 read +5.44%; now +1.14%).',
  'Not changed: SHOW_VSLY_COMP_340 stays off (see memory/finding-vsly-auto-first-2026-12-15.md for the '
  + 'before/after table and the two blockers measured).',
]};
