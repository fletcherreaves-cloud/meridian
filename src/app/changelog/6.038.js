// @ts-nocheck
export default {version:'6.038', date:'2026-12-10', changes:[
  'Added a standing, scheduled cross-stream reconciliation job (owner-requested, raised live ' +
  'in session) — turns the one-off audits this repo has done by hand ' +
  '(memory/audit-emailed-stream-redundancy-2026-08-27.md\'s per-field match-rate measurement ' +
  'between the three emailed QSRSoft streams and their API-pulled siblings; CLAUDE.md\'s ' +
  'LifeLenz-net_sales-vs-QSRSoft-product_sales measurement) into a weekly job instead of ' +
  'something that only happens when someone remembers to check. New ' +
  'scripts/stream-reconciliation.mjs (+ scripts/lib/stream-reconciliation.mjs\'s pure match-' +
  'rate/baseline-diff math and scripts/lib/reconciliation-pairs.mjs\'s table/column wiring) ' +
  'reconciles 4 pairs — daily_glimpse_daily/cash_sheet_daily/sales_ledger_daily each against ' +
  'their qsrsoft-ops-pull.mjs API sibling, plus lifelenz_dar vs the QSRSoft DAR rollup\'s ' +
  'product_sales — on a bounded recent window (35 days daily-grain, 14 days for the one ' +
  'hourly-grain pair), joined by (loc,date), scored per FIELD against a tolerance (not just ' +
  'row counts). Read-only: never writes or changes a Supabase row or a metric\'s source — the ' +
  'baseline (last measured per-field match %) is persisted in a dedicated GitHub issue\'s body ' +
  '(no new Supabase table), and a comment is posted only when a field moved >=10pts or crossed ' +
  'a match-quality band from that baseline, or the pair\'s overlap status itself changed — not ' +
  'every run for a still-stable, already-known result. A pair with too little overlap in the ' +
  'window (e.g. an API sibling whose compliance-paused pull hasn\'t advanced) reads as ' +
  '\'insufficient-data\', never a false 0%-match drift alarm. New ' +
  '.github/workflows/stream-reconciliation.yml (Sundays 09:00 UTC) + registered in ' +
  'sync-failure-watch.yml\'s watched list. Full cadence/cost reasoning + exactly which pairs ' +
  'are covered vs. deliberately deferred: memory/plan-stream-reconciliation-watchdog-2026-12-10.md. ' +
  '29 new tests (src/__tests__/stream-reconciliation.test.js), npm run build clean.',
]}
