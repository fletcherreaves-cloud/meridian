// @ts-nocheck
export default {version:'5.865', date:'2026-11-30', changes:[
  '**Fix: LifeLenz Schedule pull silently missed a full day, and neither freshness watchdog ' +
  'could have caught it.** Owner, looking at the Scheduling panel: "we are genuinely missing ' +
  'data for Lifelenz." Confirmed real: `lifelenz-pull.yml`\'s GitHub `schedule:` cron (10:00 ' +
  'UTC daily) silently did not fire once on 2026-11-30 — zero runs of any kind, GitHub\'s own ' +
  'documented best-effort scheduling dropping a run. Real consequence: 15 of 28 stores had a ' +
  'null scheduled-VLH for the upcoming week. Root cause both the client-side Action Checklist ' +
  '(`stream-freshness.js`) and the server-side watchdog (`scheduled-pull-watchdog.mjs`/' +
  '`scheduled-pull-registry.mjs`) key staleness off `lifelenz_schedule`\'s own forward-looking ' +
  '`date` column — but every successful pull re-writes a 30-day-forward window, so a row dated ' +
  'exactly "today" always exists regardless of when the pull actually last ran. The ' +
  '2026-11-21/22 `clampToToday`/`<=asOf` clamp, added specifically for this, does not solve ' +
  'it: it stops the read from drifting into the future, but does nothing to stop that ' +
  'pre-written "today" row from passing straight through, so this outage could never be ' +
  'detected for any length of time. Both checks now key off `updated_at` (the pull script\'s ' +
  'own write timestamp) instead. Also fixed a related dormant bug found while touching this ' +
  'code: `computeStaleness()` mishandled a full ISO timestamp input (vs. a plain date), which ' +
  'would have silently broken the three other `updated_at`-keyed registry entries ' +
  '(onHand/variance/inventorySummary) the moment any of them is ever unpaused. Manually ' +
  'dispatched the missed pull to recover real data — 7 of the 15 affected stores had already ' +
  'published their schedule and it was simply never fetched; the remaining 8 genuinely have ' +
  'not published next week\'s schedule yet, a real operational note, not a software gap. ' +
  'See `memory/finding-lifelenz-schedule-watchdog-blind-spot-2026-11-30.md`.',
]};
