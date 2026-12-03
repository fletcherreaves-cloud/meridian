// @ts-nocheck
export default {version:'5.887', date:'2026-12-03', changes:[
  '**Product Mix manual uploads now save to Supabase on upload** (the last of On-Hand/' +
  'Variance/Product Mix to get this — the first two shipped 2026-12-01), reusing the same ' +
  'loc/date-from-filename convention the local-watcher monitored-folder route already ' +
  'established.',
  '**Local-watcher DAR-manual uploads now reach every panel that reads the Daily Activity ' +
  'Report**, not just a last-resort fallback — dual-written into dar_rows alongside the ' +
  'existing qsr_dar_manual table, which turned out to be an exact column-shape duplicate fed ' +
  'by a completely separate upload path.',
]};
