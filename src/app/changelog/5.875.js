// @ts-nocheck
export default {version:'5.875', date:'2026-12-01', changes:[
  '**The FOB / Food Cost report had no filename detection at all** — QSRSoft\'s real export ' +
  'is named "Food Over Base ...xlsx", never literally "FOB" or "Operations Report", and ' +
  '`detectType()` had zero rule for it, so every upload silently fell through to ' +
  '"Unknown — select type below." Believed to be the real reason `fob_rows` (the table ' +
  'Supervisor Rollup\'s food-cost MTD actuals read) sat 30 days stale — not that nobody had a ' +
  'current export, but that the app never recognized the one they had. Confirmed against the ' +
  'owner\'s own real export: the workbook already carries a literal "FOB" sheet that ' +
  '`parseFOBData()` already knew how to read — only the filename rule was missing. Fixed with ' +
  'a new `detectType()` rule matching "food over base"/"food_over_base", verified end-to-end ' +
  'against the real file (27 stores parsed correctly).',
]};
