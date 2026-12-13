// @ts-nocheck
export default {version:'6.096', date:'2026-12-13', changes:[
  'Panel Readiness Triage Batch 3, HIGHEST PRIORITY item -- Data Manager\'s "session-only" '
  + 'persistence bug (owner: "Monthly Targets and FOB EOM Troubleshooter files are supposed to '
  + 'persist to Supabase and currently do not... verify and correct. They should definitely '
  + 'persist").',
  'FOB EOM Troubleshooter: its own UploadZone (src/views/fob-eom.js) parsed each dropped file '
  + 'and only ever wrote it into local React state -- a file dropped here looked like a '
  + 'successful upload but was pure session memory, lost on reload or a different device/tab. '
  + 'On-Hand Inventory and Variance Stat now save to Supabase on upload (saveOnHandManual/'
  + 'saveVarianceManual, the SAME tested, auto-priority-protected functions already wired into '
  + 'the general Data Manager upload path since 2026-12-01 -- mirrors that existing pattern, not '
  + 'a new mechanism). Contributors/Total P&L Cost (no Supabase table of their own -- derived '
  + 'from qsr_fob only) and Inventory Summary/Inventory History (no manual-save function wired / '
  + 'no real parser yet) are unchanged by design, not an oversight. Data Manager\'s own file-type '
  + 'table now says "cloud" vs "session" per file type instead of one blanket (and now '
  + 'half-wrong) "session only" label.',
  'Monthly Targets: the save/load round trip itself was already intact and heavily tested '
  + '(dispatch #156/#164/#166) -- every existing test still passes unchanged; do not re-diagnose '
  + 'this as broken from scratch. What WAS a real, closable gap found while verifying: '
  + 'saveMonthlyTargets() sends one batch upsert, so ANY missing column rejects the WHOLE batch '
  + 'silently (console.error only) -- the exact shape of the 2026-10-02 incident '
  + '(finding-monthly-targets-save-silently-broken-2026-10-02.md), whose fix only self-healed '
  + 'around the ONE column it happened to be chasing that day (data_source). Generalized the '
  + 'retry to self-heal around WHATEVER column PostgREST names, looped so more than one '
  + 'simultaneously-missing column -- the real 2026-10-02 shape, two columns at once -- still '
  + 'recovers. pipeline.js now stashes the real save promise on '
  + 'ds._monthlyTargetsSavePromise instead of pure fire-and-forget, so App.js\'s handleFiles '
  + 'awaits the REAL Supabase outcome and folds a genuine failure into the same visible saveErr '
  + 'the Upload Summary already shows for "couldn\'t detect the period" -- never silent again.',
  'New tests: dispatch-fob-eom-save-on-upload-2026-12-13.test.js (10 tests), '
  + 'dispatch-monthly-targets-save-visibility-2026-12-13.test.js (9 tests) -- each calls/renders '
  + 'the real consumer, not just the engine. Full writeup: '
  + 'memory/finding-panel-readiness-batch3-persistence-2026-12-13.md.',
]}
