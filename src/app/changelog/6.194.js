// @ts-nocheck
export default {version:'6.194', date:'2026-12-17', headline:'A food over base upload can no longer overwrite the operating supplies dollars that come from the Purchase Ledger.', changes:[
  'The FOB workbook upload (saveFobRows in src/lib/supabase.js) no longer writes fob_rows.ops_supplies at all. The Purchase Ledger import owns that column. The workbook parses it as zero on every snapshot date, and a zero that landed after a ledger value overwrote the real dollars.',
  'Nothing is deleted or rewritten: existing zero rows stay as they are, and the ledger values already in place were checked against every Purchase Ledger period end on file and none was lost.',
  'A FOB upload still saves all of its other fields. A new row from a FOB upload now has no operating supplies value instead of a zero, until the ledger arrives.',
]};
