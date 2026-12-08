// @ts-nocheck
export default {version:'5.991', date:'2026-12-08', changes:[
  'Topbar/status-strip audit (Rowan\'s pitch, owner: "all of rowan\'s plan is approved") -- 9 ' +
  'items, implemented in full:',
  '(1) SAGE gated for the first time -- was perm:null since day one (zero role gate on both the ' +
  'sidebar nav entry and a dedicated always-visible topbar button, with no permission guard in ' +
  'App.js\'s modal router either). New permission key `analytics.sageBeta` (permissions.js), ' +
  'admin/owner only; the topbar button is hidden entirely (not just the nav entry) once a role ' +
  'lacks it.',
  '(2) Quick-Capture\'s "‼ Log something" topbar button and both App.js onOpenModal handlers now ' +
  'honor the existing systemwide kill switch (isPanelGloballyEnabled/Panel Manager\'s "🔒 ' +
  'Everyone" toggle, already live for every kind:\'nav\' panel) via seesPanel(...) -- previously ' +
  'they bypassed it entirely, so an admin disabling the panel in Panel Manager still left a live, ' +
  'working topbar button. perm stays null; this is not a new restriction, every signed-in role ' +
  'keeps access by default.',
  '(3) Retired the standalone "📋 Pre-Brief" topbar shortcut -- its own registry id (\'proj-' +
  'brief\'), App.js state (showProjBriefSA), anyModalOpen entry, both onOpenModal handlers and ' +
  'its render block all deleted together (nothing else referenced any of it). ' +
  'PreForecastBrief itself and its embedded "📋 Brief & Refresh" button inside Projections are ' +
  'completely unchanged -- that flow uses its own separate ProjectionWorkflow-local state and ' +
  'never touched this id.',
  '(4) Retired the standalone "🔍 Search" topbar button -- Ctrl/⌘K is now the sole trigger for ' +
  'the command palette. Real gap, documented rather than hidden: with the sidebar collapsed to ' +
  'its icon rail or fully hidden, there is no remaining visible search affordance without ' +
  'knowing the shortcut. The shared nav search (sidebar inline box + command palette) was then ' +
  'optimized: scoreNavMatch (shell.js, exported, pure) ranks exact > prefix > alias > substring ' +
  '> a small typo-tolerant edit-distance fallback, checked against label, a new per-panel ' +
  '`aliases` field (panel-registry.js -- added OEPE/TPPH/DAR), and groupLabel; the hard 8-result ' +
  'cap is gone (both surfaces already scroll); arrow-key navigation (↑/↓ + Enter opens the ' +
  'selected result, not always navResults[0]) replaces Enter/Escape-only.',
  '(5) Role-based visibility -- covered by (1)/(2)/(7)/(8), nothing additional needed.',
  '(6) Settings gear restyled to match NotificationBell/ProfileMenu\'s 26x26 circular toggle ' +
  'exactly (was a generic rectangular .btn.btn-sm); glyph sized a touch larger than the bell\'s ' +
  '(15px vs 12px) since ⚙ reads visually lighter than 🔔 at the same box size.',
  '(7)+(8) New admin/owner-only, collapsible Developer Strip (shell.js\'s DeveloperStrip, same ' +
  'banner-family visual language as DataErrorBanner/ViewAsBanner/the just-shipped ' +
  'UpdateAvailableBanner), toggled from ProfileMenu ("🛠 Show/Hide Developer Strip"), persisted ' +
  'per device (mf_dev_strip_v1, same tier as betaMode), gated on BOTH the canViewAsRole ' +
  'admin/owner idiom and the toggle itself. Starter tiles: app version; Supabase connectivity ' +
  '(new checkSupabaseConnectivity() in lib/supabase.js, generalizing management.js\'s ' +
  'DevDashboard check against the app\'s real env vars); the old topbar "LIVE" pill + ' +
  'session-cache-age indicator, relocated as-is (same render, same onClearSession action -- note ' +
  'this is a real access change for non-admin users, who no longer see or can use this from the ' +
  'topbar, see this dispatch\'s finding doc); Last sign-in (new call site for the existing ' +
  'loadTimeOffLastLogins() Edge Function, which already gates on admin/owner OR time_off_admins ' +
  '-- shows the single most recent sign-in across every user, never a per-person roster, labeled ' +
  '"Last sign-in," never "active now"); Startup load (promotes load-trace.js\'s console-only ' +
  '"wall clock to quiet" waterfall number via three new accessors -- isLoadTraceEnabled/ ' +
  'getQuietSummary/onQuietTrace -- the tracer itself is unchanged, still off unless ?trace=1 has ' +
  'been used; thresholds green ≤5s / yellow ≤15s / red >15s, this dispatch\'s own call); Manual ' +
  'upload (the sidebar footer\'s old store/row count, relocated with an honest relabel -- it was ' +
  'always ds.laborRows, the legacy manual-upload table, never live cloud data, and the old text ' +
  'never said so). Deferred, not built: error/crash rate (a separate dispatch is building crash ' +
  'reporting this same session) and any "active users right now" concept.',
  '(9) Sidebar footer keeps the version number and ONE "Data loaded" dot for every role; the ' +
  'store/row count line is gone from the footer (relocated into the Strip per (8)).',
  'New permission key `analytics.sageBeta` added to every one of the 10 built-in role templates ' +
  'explicitly (true for admin/owner, false everywhere else) so ALL_PERMISSION_KEYS stays fully ' +
  'keyed, boolean, no partial toggles -- permissions.test.js\'s own standing check. 31 new tests ' +
  '(dispatch-topbar-audit-2026-12-08.test.js) plus targeted fixes to 3 pre-existing tests whose ' +
  'own anchors (the retired Search button; \'sage\' as a perm:null contrast example) no longer ' +
  'held. Full suite green, build clean, within budget. See ' +
  'memory/finding-topbar-implementation-2026-12-08.md for every judgment call beyond the two the ' +
  'pitch itself had already resolved.',
]}
