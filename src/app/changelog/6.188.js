// @ts-nocheck
export default {version:'6.188', date:'2026-12-16', headline:'Regional event alerts now show the store\'s town, and the AI lookups search the right state for Florida stores.', changes:[
  'The regional-event review card (Analytics, AI backtest scanner) read "undefined, undefined" where the town belongs. It now shows the town and state, for example "Chipley, FL".',
  'Same cause, three quieter bugs: the AI batch scan, the Why Engine\'s AI Lookup and the Calendar\'s upcoming-events search all asked about Florida stores as if they were in Oklahoma, and the Calendar search left the town blank. All four now use the store town list in engine/locality.js (new helper storeTownState).',
  'The cause was the weather-coordinates table, which holds only latitude, longitude and time zone, being read for a city and state it never had. A test now fails if any of these screens reads city or state from it again.',
]};
