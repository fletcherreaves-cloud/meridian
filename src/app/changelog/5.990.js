// @ts-nocheck
export default {version:'5.990', date:'2026-12-08', changes:[
  'Crash reporting, round 2 (owner ask: "need to build in error handling... that works with ' +
  'everyone"). Two new `window` listeners (`error`/`unhandledrejection`, src/lib/' +
  'global-error-handlers.js) catch what a React ErrorBoundary structurally cannot -- an ' +
  'exception thrown in an event handler/async callback, or an unhandled Promise rejection -- ' +
  'and report through the same pipeline the ErrorBoundary already used (live since v5.653). ' +
  'The top-level (whole-app) crash screen is friendlier now: "Something went wrong" + a Reload ' +
  'button + a small Error ID/timestamp, with the raw message/stack moved behind a "Show ' +
  'technical details" toggle instead of always on screen. Captures now include which screen ' +
  '(view), which build (currentBuildId()), and who (resolved server-side from auth.uid(), never ' +
  'trusted from the client) -- `runtime_error_reports`\' RLS is tightened to admin/owner-only ' +
  'SELECT, and the write path moved to a SECURITY DEFINER RPC (report_client_error) so that ' +
  'tightened read access can\'t silently break the existing dedup-by-fingerprint design for a ' +
  'non-admin user. New admin-only "Crash Reports" card in Admin > 🛠 Dev: newest-first, ' +
  'filterable, click a row for the full stack. Per-panel crash containment (lazyPanel\'s compact ' +
  'ErrorBoundary) already existed (dispatch #79) and needed no changes. Scope note: this (and ' +
  'any in-page code) can never catch a true browser-process crash (OOM, "Aw, Snap!") -- only a ' +
  'JS-level exception. supabase/schema-client-error-reports-2026-12-08.sql still needs the ' +
  'owner to run it once. See memory/finding-crash-reporting-2026-12-08.md.',
]}
