// @ts-nocheck
export default {version:'6.221', date:'2026-12-17', headline:'Targets vs Actual reads FOB from your newest Operations Report, so stat loss includes the latest inventory count.', changes:[
  'Targets vs Actual: for a month-to-date window, FOB % and its legs (stat loss, waste, condiment, base food, P&L food and paper) now come from the newest stored Operations Report that covers the window, up to two days past its end. Before, it took the report closest to the window end, which can be from before the inventory count, when stat variance has not posted yet. Checked against the Dec 1-14 Operations Report: every FOB leg now matches it for every store.',
  'Op Supply $ still uses the ledger total closest to the window end, since a later total includes spend from days outside the window.',
]};
