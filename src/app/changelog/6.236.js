// @ts-nocheck
export default {version:'6.236', date:'2026-12-17', headline:'Usage reports now count real people, and a page that gets killed leaves a trace.', changes:[
  'Every recorded visit is tagged with role, preview role, developer or test account, scope, device type and app build, and the Access Log leaves developer, test and View as visits out unless you tick the toggle.',
  'A sign-in is logged once per real sign-in, not every time a tab wakes up, and a separate once-a-day app open (4am to 4am) is recorded for daily and weekly active users.',
  'The Time Off-only screen, SAGE, Data Manager, Knowledge Base, GM Letters, What Happened and the main Home views are now tracked, not just routed panels.',
  'A visit ends after 30 minutes in the background and a new one starts on return.',
  'A 30-second heartbeat, a clean-exit mark and the peak memory use let a view list probable crashes, the page kills that never report an error.',
  'Nothing is recorded until Home has settled, and writes are batched, so startup is unchanged.',
]};
