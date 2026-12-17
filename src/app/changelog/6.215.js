// @ts-nocheck
export default {version:'6.215', date:'2026-12-17', headline:'Targets vs Actual now picks up Op Supply from the ledger files as soon as they finish loading, without running the report again.', changes:[
  'Op Supply $ on Targets vs Actual reads the month-to-date figure from the Purchase Ledger files in the watched folder. The app first shows a copy saved on this device, then swaps in the fresh copy from the cloud. The report re-ran itself only when a data set changed size, and the fresh copy usually has the same number of rows with new ledger values, so a report run on the saved copy kept Op Supply blank. It now re-runs when that data is replaced, whatever its size.',
]};
