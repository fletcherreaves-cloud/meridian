// @ts-nocheck
export default {version:'6.372', date:'2027-01-02', headline:'Reports In now goes by when each report was downloaded, not when it reached Meridian.', changes:[
  'Each cell uses the creation time inside the report file. A file with no time inside still uses its arrival time.',
  'Where a store has both Contributors files, the Month-End one is used instead of Current Month. Only this page changes: month-end numbers read the files the same way as before.',
]};
