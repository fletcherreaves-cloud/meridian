// @ts-nocheck
export default {version:'6.171', date:'2026-12-16', headline:'Performance Trends Email Summary now matches the Operations Report and QSRSoft figures for every month.', changes:[
  'Owner report: "i need to know what i am missing on the numbers not matching ... Make it match please." What was wrong, measured: the Email Summary '
  + 'built Sales and guest-count comps only from the DAR stream (daily activity rollup plus the LifeLenz/manual tail). The Operations Report and QSRSoft '
  + 'do not read that stream, and the two disagree in three specific ways: (1) the DAR has partial and hour-boundary days (store 5985 on Nov 11-13, the '
  + 'first Lindsay day, a 387-guest day for store 11657 on Oct 20 that was 1,158 in the report); (2) the 2025 last-year side has glitch days too (store '
  + '37566 on 2025-12-05 read $13,926 / 1,190 against the report\'s $12,973 / 1,111); (3) the tail days with no DAR at all were filled from a partial '
  + 'LifeLenz day, which is why November read -7.47% and December -10.72% before any fix.',
  'Fix: Sales and guest-count figures now come from the reports themselves where we hold them. This year: the Operations Report Sales sheet '
  + '(ops_sales_daily, Nov 1 onward) and the QSRSoft API sales mix (qsr_sales_mix, through Nov 16). Last year: those same reports\' own last-year columns, '
  + 'moved onto the date they actually describe. Any day neither report holds keeps the DAR value. All 24 Sales and guest-count cells now equal the '
  + 'owner\'s table to two decimals (Combined, Oklahoma, Florida; Sep, Oct, Nov, Dec 1-14).',
  'Headline basis changed, owner-directed: Sales and GC vs LY are now ALL stores in the month\'s store set against the same calendar dates last year '
  + '(that is what the Operations Report prints). The same-store comparable figure from v6.155 is kept as the small line beneath each. Store set: November '
  + 'includes the closed Lindsay-Walmart store (28 stores combined, 21 Oklahoma), December drops it, and the new Lindsay store is not part of September or '
  + 'October. Hover a month label for its store count.',
  'New shared rule, owner-stated 2026-12-16: 7, 14, 21 and 28-day windows and month / month-to-date / month-end reporting compare the SAME CALENDAR DATES '
  + 'last year; any other date mix uses trading-day (364-day) comps. Implemented once in the trading-days helpers (lyBasisForRange, lyDateFor, lyRangeFor) '
  + 'and used by the Email Summary. Found while measuring: the stored December Operations Report rows carry a 364-day last-year column while the November '
  + 'rows carry the calendar date, and one store\'s November column is 364-day; the overlay detects each store-month\'s alignment by vote and re-keys it, '
  + 'so neither export convention can leak into a calendar comp.',
  'Labor % and FOB % now divide by the same report sales, so a glitch or partial DAR day can no longer sit in the denominator. FOB Sep and Oct match the '
  + 'owner\'s table exactly (all six cells) and Labor Sep matches exactly; the remaining Labor and FOB cells (Oct/Nov/Dec Labor, Nov/Dec FOB) are within '
  + '0.08 points. The rest is data this database does not hold (the closed store\'s final FOB count, December crew labor dollars after Nov 17, the live '
  + 'December FOB snapshot): see memory/finding-trends-comps-ops-report-2026-12-16.md. Store Detail mode is unchanged.',
  'If the Operations Report numbers fail to load, the Email Summary says so in a small muted line ("Operations Report numbers not loaded; showing the daily '
  + 'feed.") instead of silently showing the daily feed. A store that had not opened yet is excluded from earlier months by an explicit open date, not by guessing from which rows exist.',
]};
