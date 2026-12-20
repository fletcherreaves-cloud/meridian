// @ts-nocheck
export default {version:'6.280', date:'2026-12-19', headline:'Op supply purchases for November and December now come from your Purchase Ledger upload, shown as a month total.', changes:[
  'The automatic eBOS purchases pull stopped in mid-November, so November op supplies only counted the first half of the month and December showed nothing. Monthly op supply now uses your Purchase Ledger upload for any month the old pull does not fully cover (EOM Supervisor, Performance Review auto-fill, Patch Sheet, Op Supply Target).',
  'Checked side by side first: for November 1 to 16 the ledger matches the old pull on every store and every purchase category to the cent. The old pull missed a few invoices posted on its last day, which is why the whole month now comes from the ledger.',
  'The ledger is stored as a month-to-date total, not by day, so those months show as one total. The EOM Supervisor screen says so.',
  'Stream Health still shows the old pull\'s own last date, so a ledger upload never makes the retired pull look current.',
]};
