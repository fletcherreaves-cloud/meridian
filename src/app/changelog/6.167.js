// @ts-nocheck
export default {version:'6.167', date:'2026-12-16', headline:'Performance Trends Email Summary has a date control again, so the monthly email can be built for any closed day.', changes:[
  'Owner report: "lost date selector here. this is the panel i need to get data for my email" (the monthly preliminary email for the next '
  + 'month\'s forecasts). What the owner remembered, measured: the Performance Trends panel itself never had a date control, in any version. '
  + 'What did show on this screen until v6.118 (2026-12-14) was the shared top-bar date picker, which this panel never read; v6.118 hid it everywhere '
  + 'it did not drive a panel, including here. The 7/14/28/60/90-day plus custom control is the shared one on the sibling Trend Explorer panel.',
  'New in Email Summary mode only: an "As of" control built on the shared date range control (the same one Trend Explorer and other panels use) with '
  + 'three choices. "MTD" is the default and gives exactly the old tables (as of the last closed business day). "Last month-end" is the most recent '
  + 'completed month. "Custom..." takes a start and an end; only the END is used, as the as-of date. The as-of date can never be an in-progress or future '
  + 'day (4am to 4am, from the shared date helpers) and can go back at most 12 months, so the sales-history fetch stays inside the loader\'s row ceiling. '
  + 'A rejected entry is ignored and a note says why.',
  'Deliberately not offered: the 14/28/60/90-day presets. Each is a trailing window ending on the same last closed day, and Email Summary uses only the '
  + 'end date, so every one would produce the identical table: a control that looks like it changes the report and does not, the confusion v6.118 removed.',
  'What follows the date: the three trailing complete months, the current-month row and its label ("Oct (MTD - 20 Days)"), the Labor and FOB '
  + 'columns for those periods, the sales-history fetch window, the on-screen subtitle ("Email Summary as of 2026-12-14"), and all three exports: '
  + 'the tables, the CSV (an "As of" line and the date in the file name) and Print (an "As of" line under the title), so an emailed table says what it covers.',
  'Month-end decision: when the As-of day is the LAST day of a month, that month is complete. The last row is the full month and is labeled '
  + '"Nov (Full Month - 30 Days)" instead of MTD, and the three trailing months are the three before it (Aug, Sep, Oct). There is no next-month MTD, '
  + 'because the As-of day cannot see past itself. The row carries the same comp figures that month showed as a trailing row. Default behavior on '
  + 'any ordinary day is unchanged; the only default-path difference is the label on a day that is itself a month-end.',
  'Fixed on the way: the fetch window helper measured back from the As-of day, but the loader counts back from now, so an older As-of day would '
  + 'have asked for too little history and silently understated the year-over-year comps. The panel now measures from the last closed day.',
  'Shared control: an additive "Last month-end" preset next to the existing MTD one; no existing caller changes.',
  'Not changed: comp math, Store Detail, the location pickers. Labor and FOB still read the already-loaded dataset, so a very old As-of day can '
  + 'show a dash in those two columns where that dataset has no rows; the comps are always fetched for the chosen window.',
]};
