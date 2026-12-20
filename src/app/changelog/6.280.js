// @ts-nocheck
export default {version:'6.280', date:'2026-12-19', headline:'Op supply purchases after the old automatic pull stopped now come from your Purchase Ledger upload, added on top of what it had.', changes:[
  'The automatic eBOS purchases pull stopped on November 17, so November op supplies only counted part of the month and December showed nothing. Every day the old pull recorded is kept; the days after it are filled from your Purchase Ledger upload as one total per store and month (EOM Supervisor, Performance Review auto-fill, Patch Sheet, Op Supply Target).',
  'Checked side by side first: for November 1 to 16 the ledger matches the old pull on every store and every purchase category to the cent.',
  'Heads up on definition: the ledger figure includes ops-supply transfers between stores (your ruling), the old pull did not. The difference is a few dollars a store.',
  'Only values from an actual Purchase Ledger upload are used, so an older spreadsheet value saved on the same table is ignored. A ledger file that does not start on the 1st is skipped.',
  'The ledger part is one total, not daily, so a date range that cuts through it shows blank instead of a guess. The EOM Supervisor screen says so.',
  'Performance Review auto-fill no longer mixes last year\'s purchases into the same month of this year.',
]};
