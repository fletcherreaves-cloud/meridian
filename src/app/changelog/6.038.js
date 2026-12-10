// @ts-nocheck
export default {version:'6.038', date:'2026-12-10', changes:[
  'Added the Weekly Platform Digest — one weekly email rolling up Stream Health (the 5 ' +
  'stalest non-paused data streams, reusing scheduled-pull-watchdog.mjs\'s own checkStream() ' +
  'staleness math with dryRun:true, no GitHub calls), a Crash Reports summary ' +
  '(runtime_error_reports: distinct-bugs-seen-this-week count + the highest-lifetime-' +
  'occurrence top error), and a brand-new bundle-size-over-time trend, instead of checking ' +
  'Stream Health, Crash Reporting, and the build-budget printout separately. Each section ' +
  'degrades gracefully and independently when its own data source is unreachable — a real ' +
  '"not available this run" line, never a crash or a fabricated zero; a fourth section ' +
  '(least-used panels, from a table a separate in-flight PR may not have shipped yet) omits ' +
  'entirely with no header at all when that table does not exist. New ' +
  'memory/bundle-size-history.jsonl log (one line/week: date, git SHA, eager/entry/budget KB) ' +
  'is appended by a new scripts/record-bundle-size.mjs, which reuses ' +
  'check-bundle-budget.mjs\'s own parsing RULES via a new, pure, independently-testable ' +
  'scripts/lib/bundle-budget-parse.mjs rather than touching that safety-critical per-PR CI ' +
  'gate itself. Delivery mirrors the EOM/Weekly-Cycle digest pattern exactly (Resend via ' +
  'scripts/lib/resend-notify.mjs, same owner-only EMAIL_DIGESTS_OWNER_ONLY_GATE, same opt-in ' +
  'email_digest_subscriptions fallback) rather than the SAGE scheduled-prompt pattern, since ' +
  'this is a deterministic rollup, not an AI-synthesized answer. New ' +
  '.github/workflows/weekly-platform-digest.yml (Monday 13:17 UTC: build + record bundle ' +
  'size + commit the log [skip ci] + send) is watched by sync-failure-watch.yml like every ' +
  'other scheduled workflow. Full design: memory/project-weekly-platform-digest.md. ' +
  'npm run build clean, eager-payload budget 786.63 KB of 850 KB (flat — every new file here ' +
  'is a Node-only build/digest script; the one client file touched, ' +
  'email-digest-catalog.js, only adds a one-line catalog entry for the already-lazy email ' +
  'digest subscriptions panel). Full vitest suite green.',
]}
