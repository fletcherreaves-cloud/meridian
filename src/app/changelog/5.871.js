// @ts-nocheck
export default {version:'5.871', date:'2026-12-01', changes:[
  '**Register Audit added to the local-watcher manual-upload pipeline — `audit_rows` was ' +
  'measured 15 days stale (the automated pull\'s cron is paused for QSRSoft compliance), and ' +
  'the existing client-side manual-upload parser (`parseRegisterAudit`) already matched the ' +
  'table\'s real column schema field-for-field.** Dropping a "Register Audit" export into the ' +
  'monitored folder now upserts straight into the real `audit_rows` table (cross-device, same ' +
  'table the automated pull writes), same pipeline already covering On-Hand/Variance Stat/FOB ' +
  'Contributors/Operations Report. Manual rows default `register_type` to `\'cashier\'` (the ' +
  'export has no type column of its own) and naturally get superseded once the automated pull ' +
  'resumes. DAR-manual and Product Mix were scoped in the same pass but need a different shape ' +
  '(DAR\'s automated table stores raw service-time legs, not the computed ratios the manual ' +
  'export provides; Product Mix\'s real table keys on `price`, which the existing parser ' +
  'doesn\'t extract) — deferred, not built. See `memory/finding-manual-pull-folder-expansion-' +
  '2026-12-01.md`.',
]};
