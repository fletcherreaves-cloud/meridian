// @ts-nocheck
export default {version:'6.131', date:'2026-12-15', changes:[
  'UI/UX review (automated screen-by-screen pass, 2026-12-15), item 3 partial: the "⚠ DATA '
  + 'INCOMPLETE" banner (shell.js\'s DataErrorBanner) lists each failed source by the label '
  + '_recordDataError() was given — several _pagedParallel() call sites in src/lib/supabase.js '
  + 'passed the raw Supabase table name (or a raw camelCase internal field name) straight '
  + 'through with no translation at all: qsr_fob, qsr_onhand, peaks_rows, audit_rows, '
  + 'lifelenz_shift_pay, qsr_product_mix, qsr_sales_quarter_hour, vlhGuideHours. Relabeled to '
  + 'plain English (Food cost (FOB), On-hand inventory, Peak hours, Register audit, LifeLenz '
  + 'shift pay, Product mix, Sales by quarter-hour, VLH staffing guide) — same banner text, '
  + 'same failure-count/detail, only the source name end users see is no longer a raw table '
  + 'name. 4 new tests (dispatch-data-incomplete-plain-labels-2026-12-15.test.js), one driving '
  + 'a real loader through a fully-failed mock read and asserting the recorded label.',
  'Not attempted in this pass (flagged for a follow-up, larger in scope): the shared, '
  + 'consistent data-freshness read across every banner/tile item 3 also asks for (checked '
  + 'src/engine/stream-freshness.js first, per the dispatch instructions — it already covers '
  + 'per-stream staleness for the auto streams, but District View\'s "Live" label, Home\'s '
  + '"auto-synced" copy, and the LifeLenz "Infinity days old" tile each roll their own status '
  + 'text independently rather than reading it), and making the banner retry automatically '
  + 'instead of just displaying the failure. Both are real, separate pieces of work.',
]}
