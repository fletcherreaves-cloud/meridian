// @ts-nocheck
export default {version:'5.899', date:'2026-12-04', changes:[
  '**Model Assignment: Period-Total Scoreboard re-run and applied, for real, against current ' +
  'data.** The owner-approved AE-for-Monthly/Yearly decision from 2026-07-25 had quietly reverted ' +
  'to daily-optimal picks back on 2026-08-08 and sat unnoticed for 4 months (see the 2026-12-04 ' +
  'investigation that found this). Built a headless runner (`scripts/period-total-scoreboard-run.mjs`) ' +
  'reusing the real production engine, re-ran the Scoreboard against data through Nov 17: AE still ' +
  'leads (18/27 stores) but no longer sweeps the way it did in July (23/27) -- DOW/DI/Simple each ' +
  'win real stores now, and EWMA dropped from 4 wins to 0, investigated and partly explained by a ' +
  'pre-existing tie-break-by-list-position quirk plus a genuine market/period compression (every ' +
  'model\'s error dropped ~40% together, not one model spiking). Applied the fresh result to ' +
  'production `model_assignments` -- 54 Monthly/Yearly entries updated (29 real flips), Weekly left ' +
  'untouched, zero manual overrides disturbed. Independently verified against live Supabase before ' +
  'and after, not taken on the automation\'s own word.',
]};
