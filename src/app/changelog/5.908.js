// @ts-nocheck
export default {version:'5.908', date:'2026-12-04', changes:[
  'New: Stream Health panel (📡, Admin nav, alongside Data Manager) -- a single page listing ' +
  'every data stream Meridian pulls or accepts, grouped by category, each with what it is, ' +
  'its vendor/method, its pull frequency, and its CURRENT measured freshness (reusing ' +
  '`src/engine/stream-freshness.js`\'s existing per-stream STREAMS/streamFreshness check -- ' +
  'the same verdict Data Manager\'s own stale-dot and the At-A-Glance checklist already show, ' +
  'never a second, possibly-disagreeing copy).',
  'A real "↻ Refresh" button on every stream that has a genuine on-demand dispatch path, using ' +
  'the SAME trigger-dar-sync Edge Function + triggerSync() mechanism Data Manager\'s own sync ' +
  'buttons already use -- no new dispatch mechanism invented.',
  'Verified (not assumed) that CLAUDE.md\'s "In-app Sync buttons dispatch any pull workflow" ' +
  'claim was only partly true: before this, only 9 of the 31 STREAMS entries had any dispatch ' +
  'wired at all, and 4 of those are deliberately disabled for QSRSoft compliance. Added 11 more ' +
  'trigger-dar-sync entries (Daily Glimpse/Cash Sheet/Sales Ledger email re-parse, the three ' +
  'LifeLenz Data Explorer pulls, HME Cloud, Squadle, QSRSoft MCP, and the Forecast Week Cache) ' +
  'for streams that are real, currently-scheduled, and NOT QSRSoft-scrape-paused -- the ' +
  'QSRSoft-paused streams with no compliant replacement deliberately get no new button, same ' +
  'precedent as the existing dar/fob/ebos/secevents disabled buttons.',
  'Edge Function change (`supabase/functions/trigger-dar-sync/index.ts`) needs a manual ' +
  '`supabase functions deploy trigger-dar-sync` after merge -- not deployed from this session ' +
  '(no Supabase CLI access in the sandbox); every new workflow\'s inputs were read directly from ' +
  'its own `workflow_dispatch` block, not guessed. Until deployed, the 11 new buttons will ' +
  'dispatch and get back "Unknown workflow" from the live function -- they work once deployed, ' +
  'same as any other Edge Function change in this repo.',
  '8 new tests (`src/__tests__/stream-health-panel.test.js`) mount the real panel and assert it ' +
  'calls the real `triggerSync()` with the real workflow key per stream (not just that the ' +
  'freshness engine returns the right severity in isolation), per this repo\'s own "would this ' +
  'verification still pass if the call site were reverted" rule.',
  'Full findings (what was verified vs. assumed, exact stream-by-stream dispatch coverage ' +
  'before/after): `memory/finding-stream-health-panel-2026-12-04.md`.',
  'Renumbered from v5.905 to v5.908 during the merge with main -- 5.905 was taken by the same- ' +
  'day Smart Targets v1 retirement (#2153), and 5.906/5.907 by two other same-day PRs (#2156, ' +
  '#2157) -- the fourth version collision this one day produced across 5 concurrently-dispatched ' +
  'stations.',
]};
