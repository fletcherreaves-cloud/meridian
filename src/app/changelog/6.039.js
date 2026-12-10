// @ts-nocheck
export default {version:'6.039', date:'2026-12-10', changes:[
  'Access Log pivot (owner request, live, verbatim: "can we add what panels are viewed and how ' +
  'much time spent on them and if possible how much active time vs idle time") -- new table ' +
  '`app_panel_sessions` (supabase/schema-app-panel-sessions.sql, run live via the Supabase ' +
  'Management API this session and read back/verified: 11 columns, 4 RLS policies -- tenant, ' +
  'self-insert, self-update (own rows only, for the periodic-flush-then-finalize write pattern), ' +
  'admin/owner-only read; no delete policy). New src/lib/panel-tracking.js: a pure, timer-free ' +
  'active/idle/hidden accumulator (createPanelSessionTracker) plus the usePanelViewSession React ' +
  'hook that wires it to real mouse/key/scroll/touch/click activity and document.visibilitychange, ' +
  'with a 60s idle threshold (no existing idle-detection pattern anywhere in this app to reuse -- ' +
  'grepped first), hidden-tab time tracked SEPARATELY from both active and idle, one write on ' +
  'close plus a 90s periodic flush (upsert by a stable client-generated session id) so a crash ' +
  'loses at most one interval. ONE useEffect in App.js, keyed on `routePanel`, instruments every ' +
  'route:true panel (98 of 148 registry ids) for free, with zero per-view-file edits; the 3 ' +
  'modal-driven panels already logging panel_view (Settings, Panel Manager, Admin Panel) get an ' +
  'explicit hook call each, matching precedent. Deliberately NOT tracked: the top-level view ' +
  'screens (command/district/org/patch/store -- an always-on canvas, not something opened/closed ' +
  'the way a panel is) and the ~25 remaining legacy showX-boolean modal panels never previously ' +
  'instrumented at all (a bounded, named follow-up, not silently dropped).' +
  ' Same-session scope addition (owner-approved): never/rarely-opened panels, bounce visits ' +
  '(<5s, a different signal than low average time), repeat-view cadence per (user, panel) over a ' +
  'rolling 28-calendar-day window (an explicit approximation of "business days"), role breakdown ' +
  'of who views what, and action-taken tracking for a small, named set (Admin Panel\'s grant/' +
  'revoke ownership, Panel Manager\'s visibility toggle) -- action_taken is null (not false) for ' +
  'every panel never wired for it. New pure engine src/engine/panel-usage.js (buildPanelSummary/' +
  'buildBounceReport/buildUserPanelCadence/buildRoleBreakdown/buildActionTakenSummary), cross-' +
  'joined against the full live panel registry so a zero-session panel still shows as a zero row. ' +
  'Explicitly declined by the owner and NOT built: correlating usage with store performance.' +
  ' access-log.js gets 4 new tabs (Panels/Bounces/Cadence/Roles) alongside the existing Timeline, ' +
  'same admin/owner-only RLS boundary as before -- no new access surface. 38 new tests across 3 ' +
  'new files (19 panel-tracking.test.js, 13 panel-usage.test.js, 6 access-log-panel-sessions.test.js) ' +
  'plus the pre-existing access-log-panel.test.js updated for the new loader call. Full writeup: ' +
  'memory/project-access-log.md.',
]}
