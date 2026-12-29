// @ts-nocheck
export default {version:'6.333', date:'2026-12-29', headline:'Days a store could not run normally no longer count as last year in the forecast.', changes:[
  'Days tagged on the calendar as Utilities, Power Outage, Outage or Own Store Closed are skipped when the forecast looks up last year. The same weekday one week before and one week after are averaged instead, and the Projection screen names both days.',
  'This covers sales, guest count, the growth trend, every forecast model and the backtests. Any other tag, such as school, sports, weather or promotions, still changes nothing on its own.',
  'If every comparable day was a problem day, the forecast falls back to how it worked before, so a store is never left without a last-year number.',
]};
