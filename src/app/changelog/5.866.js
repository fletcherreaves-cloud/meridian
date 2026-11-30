// @ts-nocheck
export default {version:'5.866', date:'2026-11-30', changes:[
  '**EOM dense email-parse cron almost never actually fires — added the same pg_cron ' +
  'heartbeat already proven for DAR/Ops/OnHand/LivePulse.** Owner request: "on eom days, ' +
  'let\'s schedule that to either run way more frequently as before or wire me a button to ' +
  'use to start the pull" (re: the local-watcher On-Hand/Variance Stat parse pipeline). The ' +
  'button half already shipped 2026-11-29 (EOM Dashboard\'s "↻ On-Hand"/"↻ Variance" buttons). ' +
  'The "run more frequently" half did not: the dense `*/30 * * * *` `schedule:` cron added to ' +
  '`qsrsoft-email-parse.yml` 2026-11-29 for exactly this purpose turned out to almost never ' +
  'actually fire — measured live on an EOM day, only 3 schedule-triggered runs existed for ' +
  'the entire day against an expected ~40. GitHub\'s own documented best-effort scheduling ' +
  'dropping a high-frequency cron, the exact failure class already fixed for 4 other pulls ' +
  '2026-11-11 via a pg_cron external heartbeat, never extended to this cron added three ' +
  'weeks later. Added a 5th heartbeat (`supabase/schema-external-heartbeat-eom-email-parse-' +
  '2026-11-30.sql`), reusing the same already-stored GitHub PAT — no new credential. One real ' +
  'wrinkle this sibling needed the earlier four didn\'t: this stream\'s dense tick is gated to ' +
  'the EOM window, but a REST-API `workflow_dispatch` carries no `github.event.schedule` at ' +
  'all, so naively dispatching it would have made every heartbeat tick look like a trusted ' +
  'baseline run and skip the EOM-window gate entirely. Added a `dense` dispatch input the ' +
  'heartbeat passes instead of re-deriving the EOM-window date math a second time in SQL — ' +
  'the one existing JS-side gate (`count-window.mjs`\'s `inCountWindow`) stays the single ' +
  'source of truth. See `memory/finding-eom-email-parse-dense-cron-heartbeat-2026-11-30.md` ' +
  '(includes the one remaining manual step: applying the SQL to production, which this ' +
  'session\'s own write-action guardrail correctly declined to do unattended).',
]};
