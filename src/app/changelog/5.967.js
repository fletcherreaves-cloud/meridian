// @ts-nocheck
export default {version:'5.967', date:'2026-12-07', changes:[
  'Time Off: Reports -> Utilization CSV export now writes a UTF-8 BOM so Excel renders accented ' +
  'characters and dashes correctly instead of mojibake.',
  'Time Off: Reports -> Utilization name lookup now falls back to the loaded profile (name or ' +
  'email) when a balance belongs to someone excluded from the roster (admin/owner accounts), ' +
  'instead of showing a raw id.',
  'Time Off: Reports -> Utilization gained a "⬇ PDF" export alongside CSV, reusing the identical ' +
  'report data so the two can never disagree.',
  'Time Off: the "N people at risk of forfeiture" banner can now be expanded ("View people →") ' +
  'into a clickable per-person list -- previously only visible in the CSV export.',
]}
