// @ts-nocheck
export default {version:'5.993', date:'2026-12-09', changes:[
  'Owner ask #1: red/yellow/green site-health is now for everyone, not just the admin-only ' +
  'Developer Strip tile. load-trace.js\'s startup-load measurement always installs now (still ' +
  'headers-only, never reads a body) -- a new shared classifyLoadHealth() helper feeds the same ' +
  '≤5s/≤15s/>15s thresholds into both the Developer Strip\'s tile and every user\'s sidebar ' +
  'footer dot, which now shows green/yellow/red (not just loaded/not-loaded gray) with a ' +
  'hover tooltip giving the real number.',
  'Owner ask #2: Time-Off-only locked-down accounts get a real self-serve Help Topics tab ' +
  '(now the default view) inside the existing Help & Support modal -- fresh content on ' +
  'requesting time off, balances/carryover, approval routing + escalation, denials, ' +
  'notifications, and why these accounts require a fresh sign-in every time. Deliberately NOT ' +
  'a route into the real Knowledge Base/Troubleshooting panels (those stay denied by design -- ' +
  'routing there would also break isRestrictedToTimeOffOnly\'s own "only Time Off is visible" ' +
  'detection) and NOT a filtered re-use of the power-user Knowledge Base content, which leans on ' +
  'panels this audience can never open. The existing Contact Us form is unchanged, now a second ' +
  'tab alongside it. See memory/finding-site-health-and-timeoff-help-2026-12-09.md.',
]}
