// @ts-nocheck
export default {version:'6.138', date:'2026-12-15', changes:[
  'New manual-upload fallback: QSRSoft "Purchase Ledger" export feeds fob_rows.ops_supplies '
  + '(the Op Supply Target row\'s manual tier, _fobManualWindowAvg() in src/engine/fob-reference.js) '
  + 'during the same QSRSoft Operator Security Notice compliance pause that froze qsr_ebos_daily '
  + '(the automated eBOS Purchases pull) at max(date)=2026-11-17 district-wide -- re-confirmed live '
  + 'via service-role query this session.',
  'parsePurchaseLedger (src/parsers/inventory-parse.js) extracts only the report\'s "Total '
  + 'Purchases" row\'s Ops Supplies figure -- the ONLY eBOS category any loader/panel/engine file '
  + 'actually reads (ds.ebosRows[].opsPurchases). Measured against a real owner-supplied sample '
  + '(store 03708, Nov 2026): extracts $1,882.6180 exactly. The report\'s separate "Total '
  + 'Transfers" row is read but deliberately NOT netted in (its own Ops Supplies column is $0.0000 '
  + 'in the one real sample available -- a netting rule can\'t be derived from a single zero-valued '
  + 'data point; a future nonzero Transfers figure logs a warning instead of being guessed at).',
  'Wired end to end, same shape as the Register Audit / DAR-manual / Product Mix precedent: new '
  + "'purchase-ledger' HANDLERS entry in scripts/qsrsoft-email-parse.mjs (mapPurchaseLedgerManual, "
  + 'table fob_rows, onConflict loc,date, payload carries ONLY {loc,date,ops_supplies,updated_at} '
  + 'so an existing row\'s other real FOB-Excel fields are never clobbered); new \'ledger\' filename '
  + 'detection in ingest-report/index.ts\'s detectReportType() (checked after the existing \'sales '
  + "ledger' needle so it can't shadow that detection).",
  '⚠️ fob_rows.loc is UNPADDED (measured live: \'3708\', not \'0003708\') -- the opposite '
  + 'convention from every other manual-upload table this pipeline writes to. '
  + 'mapPurchaseLedgerManual uses normLoc(), not padStart(7,\'0\'), on purpose.',
  'Live correction: fob_rows (loc=3708, date=2026-11-30) ops_supplies corrected from 0 to '
  + '1882.618 -- the real measured November figure; verified by re-select after the write.',
  'Deliberately NOT built: Food/Paper/Non-Product-etc. eBOS categories (no consumer anywhere in '
  + 'the app); the FOB-Excel upload template\'s own apparent Ops Supplies gap (parseFOBData already '
  + 'has the column lookup, but 0 of 1454 live fob_rows rows have ever carried a nonzero value -- '
  + 'flagged as a separate, not-fixed-here finding). See memory/finding-purchase-ledger-manual-'
  + 'upload-2026-12-15.md.',
  '15 new tests (dispatch-purchase-ledger-manual-upload-2026-12-15.test.js), against the real '
  + 'sample file\'s actual byte content, not a synthetic fixture.',
]}
