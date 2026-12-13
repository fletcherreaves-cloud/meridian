// @ts-nocheck
export default {version:'6.095', date:'2026-12-13', changes:[
  'Root-caused task #232\'s chronic Cash Sheet (email)/Sales Ledger (email) staleness (GitHub '
  + 'issues #1531/#1263, open since 2026-10-22/2026-09-15, muted not fixed) -- NOT a vendor '
  + 'email stoppage and NOT a parser bug (both share the exact same symptom as the never-muted '
  + 'Daily Glimpse email stream, issue #944). Measured directly from qsrsoft-email-parse.yml\'s '
  + 'own GitHub Actions run history: its own `*/30 * * * *` EOM-acceleration schedule: cron '
  + '(added 2026-11-29) was starving the workflow\'s two REAL daily baseline crons (0 18/0 21 '
  + 'UTC) on GitHub\'s scheduler -- both were still firing, just routinely 9-14+ hours late, so '
  + 'staleness never fully cleared. Every real run that did land successfully upserted all three '
  + 'emailed tables together, proving ingestion/parsing were never broken. Fix: removed the '
  + 'native dense cron (the existing external-heartbeat-eom-email-parse pg_cron job already '
  + 'covers that cadence independent of GitHub\'s queue) and added a second pg_cron heartbeat '
  + '(schema-external-heartbeat-email-parse-baseline-2026-12-13.sql, needs the owner to run it) '
  + 'for the two baseline times, matching the repo\'s own established fix for this exact failure '
  + 'class (DAR/ops/onhand/live-pulse). notifyMuted left ON for cashSheet/salesLedger pending '
  + 'owner-run SQL + a few days of confirmed recovery -- not removed preemptively. Full '
  + 'measurement: memory/finding-qsrsoft-email-parse-dense-cron-collision-2026-12-13.md.'
]}
