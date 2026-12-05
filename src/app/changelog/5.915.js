// @ts-nocheck
export default {version:'5.915', date:'2026-12-05', changes:[
  'Added "🔎 Scanner Pulse" to At-A-Glance (owner request: "turn the Scanner from pull to ' +
  'push") -- runs the Signals panel\'s existing auto-correlation Scanner (scanAllPairs, same ' +
  'effect-size floor + Benjamini-Hochberg FDR guardrails, unmodified) headlessly on load and ' +
  'surfaces it on the home screen when a correlation is newly FDR-confirmed or an already-' +
  'tracked one shifted by >=0.15 since this device\'s last check -- renders nothing otherwise, ' +
  'same "silent when healthy" contract worstStream()/Movers strip already use on this screen. ' +
  'One-click deep link into Signals -> Scanner for the full numbers. New src/engine/' +
  'scanner-alert.js (pure, 22 tests) + a dynamic-imported effect in at-a-glance.js so the ' +
  'Signals-only engine code stays out of AtAGlance\'s own lazy chunk unless it actually runs. ' +
  'No new Supabase schema -- the per-device baseline persists through the existing user_settings ' +
  'blob pattern (readBlobLocal/pushBlob). See memory/finding-scanner-pulse-2026-12-05.md for what ' +
  'was reused vs. built and the explicit open questions (app_notifications bell wiring, true ' +
  'server-side phone/email push) left for the owner rather than decided unilaterally.',
]};
