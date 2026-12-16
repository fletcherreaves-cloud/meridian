// @ts-nocheck
export default {version:'6.167', date:'2026-12-16', headline:'Performance Trends Email Summary can be run as of a chosen closed day, and Labor and FOB now use full-period dollars.', changes:[
  'Owner report: "lost date selector here. this is the panel i need to get data for my email" (the monthly preliminary email for the next '
  + 'month\'s forecasts). What was found: the Performance Trends panel itself never had a date control, in any version. The shared top-bar date '
  + 'picker was shown on this screen until v6.118 (2026-12-14) but this panel never read it, and v6.118 hid it everywhere it did not drive a panel. '
  + 'The 7/14/28/60/90-day plus custom control the owner remembers is the one on the sibling Trend Explorer panel.',
  'New in Email Summary mode only: an "As of" date field plus two quick picks. "MTD" is the default and gives exactly the old tables (as of the '
  + 'last closed business day). "Last month-end" is the most recent completed month. Or type any day in the field. The shared date range control '
  + 'supplies the two quick picks; there is no start/end custom range, because Email Summary only uses an end date. There are deliberately no '
  + '14/28/60/90-day presets: each is a trailing window ending on the same closed day, so every one would produce the identical table.',
  'The as-of day can never be an in-progress or future day (4am to 4am, from the shared date helpers), can go back at most 12 months, and is checked '
  + 'against the live last closed day, so a panel left open past 4am still accepts the new day. A rejected entry is ignored and a note says why.',
  'What follows the date: the three trailing complete months, the current-month row and its label ("Oct (MTD - 20 Days)"), Labor and FOB for those '
  + 'periods, the sales-history fetch window, the on-screen subtitle ("Email Summary as of 2026-12-14"), and all three exports: the tables, the CSV '
  + '(an "As of" line and the date in the file name) and Print (an "As of" line under the title), so an emailed table says what it covers.',
  'Month-end decision: when the As-of day is the LAST day of a month, that month is complete. The last row is the full month and is labeled '
  + '"Nov (Full Month - 30 Days)" instead of MTD, and the three trailing months are the three before it (Aug, Sep, Oct). There is no next-month MTD, '
  + 'because the As-of day cannot see past itself. The row carries the same figures that month showed as a trailing row. The only default-path '
  + 'difference is the label on a day that is itself a month-end.',
  'Correctness fix, Labor % and FOB %: Email Summary read these from the app\'s already-loaded data, which only holds about 60 days of sales and labor '
  + 'dollars. For any month before that (Sep/Oct in the default view, more for an older as-of) the true dollars-over-dollars Labor % was silently '
  + 'replaced by a flat average of store-day percentages (an average of averages; measured 20.098% against 20.025% on the same November), and FOB could '
  + 'be missing entirely. Email Summary now fetches the labor and FOB rows at the same depth as its sales history and computes both from them. '
  + 'Sales and guest-count comps were already fetched deeply and are unchanged.',
  'Also fixed: the fetch window helper measured back from the As-of day, but the loader counts back from now, so an older As-of would have asked for '
  + 'too little history and understated the year-over-year comps. The panel now measures from the last closed day.',
  'Shared control: an additive "Last month-end" preset next to the existing MTD one; no existing caller changes. Not changed: comp math, Store Detail, '
  + 'the location pickers.',
]};
