// @ts-nocheck
// ── Panel registry — ONE source of truth for every panel in the app ──────────
//
// Built 2026-08-07 for the UI/UX restructure (Notes 54). Before this, opening a panel
// meant keeping FOUR hand-maintained lists in sync:
//   1. the nav item          src/app/shell.js
//   2. the onOpenModal chain  src/app/App.js  (~78 `if (modal === '…')` branches)
//   3. the render list        src/app/App.js  (~85 `showX && h(Panel)` lines)
//   4. anyModalOpen           src/app/App.js  (a hand-written OR of ~60 booleans)
// …plus a permission check duplicated between (1) and (2).
//
// The drift that causes is already in the codebase: DevDashboard, AIInsightsLog and
// AnomalyPanel have state and render lines but NOTHING can open them (ForecastAudit was
// briefly in this list too — corrected 2026-08-10, issue #114: it was never actually
// orphaned, it's live at src/features/projections.js:1808 with three real entry points;
// only a standalone App.js nav entry was missing, now added); showMonthlyProj /
// showSmartTargetsV2 / showLaborAnalysis / showSkillsMatrix are declared and counted in
// anyModalOpen but never rendered.
//
// This file is generated-then-curated from the live code, not transcribed — every id,
// permission and nav label below was extracted from shell.js and App.js so it matches
// what actually ships.
//
// FIELDS
//   id       modal id used by onOpenModal (unchanged — legacy deep-links keep working)
//   label    sidebar label
//   icon     sidebar icon
//   perm     permission key, or null for ungated. Checked ONCE, here.
//   kind     nav          — a real sidebar entry
//            hub-tab      — opens a hub and selects a tab (no sidebar entry of its own)
//            optional     — Panel Manager registry, hidden by default (constants.js OPTIONAL_PANELS)
//            test-kitchen — experimental; hidden when betaMode is on
//            internal     — reachable only from inside another panel
//            orphan       — renders, but NOTHING opens it. Recorded so it's findable
//                           rather than silently dead. See ORPHANS below.
//   section  NEW information architecture (Notes 54). Used by the v2 sidebar only —
//            the v1 sidebar keeps its existing literal list until v2 is adopted.
//   route    Dispatch27 Workstream E (the plan's rule: "would I ever want to send someone a link
//            to this?"). true = a DESTINATION — URL-synced via src/app/routing.js, rendered as a
//            full-page view that replaces AtAGlance/StoreDash/etc rather than overlaying them.
//            Omitted (falsy) = an INTERRUPTION — an ordinary modal, no URL footprint. Only the
//            four panels the plan specifically flagged as misclassified destinations carry this
//            today; adding it to a panel is a real routing change (see routing.js), not a label.
//   aliases  Optional array of vendor/industry abbreviations or other common search terms a
//            user might type that don't appear in `label` itself (topbar audit, 2026-12-08) --
//            shell.js's nav search/command palette matches these at the same trust tier as the
//            label (exact/prefix/substring), so e.g. typing "OEPE" or "TPPH" finds the right
//            panel even when the full label spells it differently or not at all. Omit when the
//            label already contains the abbreviation (substring matching already finds it) or
//            when a panel has no real industry shorthand.
//   host     Owner ask 2026-12-13: "add nested panels to search." Only on a kind:'internal'/
//            'hub-tab' entry that is a REAL, user-findable sub-screen (not a bare dead redirect
//            and not a byte-for-byte duplicate of its own host's default landing) -- the id of
//            the top-level nav panel a click lands inside. nestedSearchPanels() below is the one
//            place this is read; it builds the label/groupLabel/perm-gate shell.js's navIndex
//            needs FROM this same registry entry (its own `label`/`perm`/`aliases`), not a second
//            hand-maintained table that could drift from it. onOpenModal(id) already knows how to
//            land on the right tab/mode for every `host`-carrying id below (that's the whole
//            reason each one still has a kind:'internal'/'hub-tab' entry at all -- see each id's
//            own comment for its real onOpenModal branch), so no new navigation plumbing was
//            needed to make this reachable -- only the search index had to learn these ids exist.
//            Measured against App.js's real onOpenModal chain for every one of the 31 live
//            kind:'internal'/'hub-tab' entries (not assumed from the id's name) before `host` was
//            added to any of them. Two are deliberately left WITHOUT a `host` -- i.e. excluded
//            from search -- each for a measured reason, not a guess:
//              - 'targets' (opens MonthlyTargetManager) -- changelog 5.603/5.944 both confirm this
//                is a genuine dead end: unreachable from any live UI button, writes only to
//                per-device localStorage, never Supabase, deliberately left alone rather than
//                fixed. Surfacing it in search would steer a user into a known data-loss trap that
//                every other "last-resort-fill" warning in this codebase exists to prevent.
//              - 'scheduling' -- confirmed (not assumed) byte-for-byte identical to the top-level
//                'sched-hub' nav entry: same label text ("Scheduling"), same onOpenModal outcome
//                (setSchedTab('scheduling')+goRoute('sched-hub') -- the exact branch 'sched-hub'
//                itself runs). Adding it would show two results with the same label pointing at
//                the same screen, not a second findable destination. ('unified-targets' similarly
//                lands on Planning's own default tab, but under a genuinely different, more
//                findable label/search term -- "Targets"/"Unified Targets" vs "Planning" -- so it
//                IS kept; see its own PANELS comment.)
export const PANELS = [
  { id:'about', label:'About', icon:'ℹ️', perm:null, kind:'nav', section:'admin' },
  // Owner request 2026-10-17 (app_access_log, "usage logs/reports for auditing") -- new,
  // unproven panel against a new RLS-gated table that still needs its SQL migration run
  // manually (same "needs manual action before it does anything" status as
  // employee_pay_rate_changes had). kind:'test-kitchen' per the standing rule every new panel
  // starts there; real eventual section ('admin', alongside Settings/Data Manager/Panel
  // Manager) given from day one per this repo's own kind-vs-section convention.
  { id:'access-log', label:'Access Log', icon:'🪪', perm:'security.auditLog', kind:'test-kitchen', section:'admin', route:true, tkOrder:17 },
  // section:'reports' (owner decision, 2026-09-25) -- notes-67-queue.md §1's Reports grouping
  // ("Org Summary is a report," "Rankings can go under reports also") named Above-Store One-
  // Pager/My Reports/Store One-Pager for the same move; that half sat unactioned in the backlog
  // until now. Moves with above-store/my-reports/one-pager below, all three in the same pass.
  // 'my-reports' (Reports Hub) moved to FIRST declaration position among section:'reports' entries
  // (Rowan's 2026-12-08 structure pitch, Finding 4) -- panelsForSection() renders in array order,
  // and the Hub is the documented aggregator for several of its own 28-panel section's siblings;
  // it was previously declared after 19 of them (line ~499), burying the section's own front door
  // among 22 jargon-named reports. Position change only -- no behavior, perm, or id change.
  { id:'my-reports', label:'Reports Hub', icon:'🗂', perm:'analytics.dashboard', kind:'nav', section:'reports', route:true },
  { id:'above-store', label:'Above-Store One-Pager', icon:'📄', perm:'analytics.district', kind:'nav', section:'reports', route:true },
  // Promoted out of hiding 2026-12-13 (owner review, dec-panel-readiness-promotions) --
  // renamed in the same pass per the owner's own suggestion (dec-panel-readiness-renames item 1).
  { id:'aiscan', label:'Historical Sales Anomaly Scanner', icon:'🔍', perm:'analytics.ai', kind:'nav', section:'intelligence' },
  { id:'attention', label:'Needs Attention', icon:'🔴', perm:null, kind:'nav', section:'daily', route:true },
  // Renamed 2026-12-13 (dec-panel-readiness-renames item 7) -- same nav-vs-title mismatch as
  // 'loc-intel' above: "Forecast Brief" in the sidebar opens a panel titled "Intelligence Brief".
  // Both now say "Performance Brief (AI)" -- see App.js's routePanel==='brief' RoutePanelShell
  // title, fixed in the same pass.
  { id:'brief', label:'Performance Brief (AI)', icon:'🔭', perm:'analytics.brief', kind:'nav', section:'analytics', route:true },
  // Planning cluster, in the owner's own stated order (dispatch #54 Job B, 2026-08-21): "Planning
  // (the hub, keeping its five tabs) · Events & Tags · Event Impact" -- three sidebar links, the
  // hub NOT exploded (its five internal tabs stay kind:'hub-tab', see monthly-proj/pace-target/
  // etc below). Grouped physically together here (not alphabetical, like the rest of this array)
  // because panelsForSection() renders in PANELS declaration order and this order is an explicit
  // owner decision, not incidental.
  // (Was four links through 2026-08-27: Calendar merged into Events & Tags as its Calendar mode,
  // dispatch #191, 2026-08-28, re-confirming the original 2026-08-10 merge decision -- see
  // memory/decisions-panel-inventory-2026-08-10.md and memory/dispatch-191.md. calendar-manager
  // stays registered below, kind:'internal', purely so a stray dispatch to the old id still
  // redirects instead of doing nothing -- it is not a fifth link.
  //
  // Events Phase 3 (a) (memory/project-events-calendar-redesign-2026-09-04.md) -- now two links,
  // not three: 'events' (relabeled "Events & Tags" -> "Events", since it's no longer just the
  // tagging ledger) becomes route:true and absorbs 'event-impact' as an internal Impact tab
  // (src/views/events-panel.js's EventsPanel), same "kind:'internal' redirect" treatment
  // calendar-manager already got in #191 -- see that entry below. 'calendar-manager' itself is
  // UNCHANGED by this pass: EventsPanel opens it as an overlay from its Calendar/Rules pills
  // exactly as EventsAndTagsPanel did, deliberately NOT flattened into embedded tab content this
  // pass -- see events-panel.js's own header for why (it and event-impact.js both render their
  // own full-screen backdrop/header, not a body meant to embed; the owner picked "thin shell now,
  // full merge later" over a much larger, harder-to-verify rewrite of ~1800 lines of working UI).)
  { id:'planning', label:'Planning', icon:'🎯', perm:'analytics.store', kind:'nav', section:'planning', route:true },
  { id:'events', label:'Events', icon:'◷', perm:null, kind:'nav', section:'planning', route:true },
  // New Store Launch Planner (2026-11-06) -- occasional-use tool (one in-flight store
  // relocation/opening at a time), route:true from day one per the panel-contract's own
  // standing rule ("natural fit for route:true" -- this is a full standalone screen, not a
  // quick action). See memory/project-new-store-launch-planner.md.
  { id:'launch-planner', label:'Launch Planner', icon:'🚀', perm:'analytics.store', kind:'nav', section:'planning', route:true },
  // event-impact — RETIRED as a nav entry (Events Phase 3 (a), 2026-09-04), same pattern as
  // calendar-manager just below: its content (EventImpactPanel, src/views/event-impact.js,
  // component itself unchanged) is now reached as an Impact pill inside the unified Events panel.
  // kind:'internal' keeps the id registered (satisfies panel-registry.test.js's dispatch<->
  // registry pairing) without a sidebar link, so onOpenModal('event-impact') below still redirects
  // into Events' Impact overlay rather than silently no-oping. No routing.js LEGACY_PANEL_REDIRECTS
  // entry needed -- 'event-impact' was never itself route:true, so there is no old `?panel=event-
  // impact` bookmark to preserve (confirmed: routing.js's isRoutePanelId gate means a non-route id
  // was never reachable via the URL param in the first place).
  { id:'event-impact', label:'Event Impact', icon:'📈', perm:'analytics.dashboard', kind:'internal', section:'planning', host:'events' },
  // calendar-manager — RETIRED as a nav entry (dispatch #191, 2026-08-28): its distinct capability
  // (month grid, recurring rules, AI-search/bulk-import pending review) was harvested into Events
  // & Tags as a Calendar mode (App.js's EventsAndTagsPanel), CalendarManagerPanel component itself
  // unchanged (features/calendar.js). kind:'internal' keeps the id registered (satisfies
  // panel-registry.test.js's dispatch<->registry pairing) without a sidebar link, so
  // onOpenModal('calendar-manager') below still redirects into Events & Tags' Calendar mode rather
  // than silently no-oping if anything still calls it.
  { id:'calendar-manager', label:'Calendar', icon:'📅', perm:'analytics.dashboard', kind:'internal', section:'planning', host:'events' },
  // channel-intel — RETIRED as a standalone/optional panel (dispatch #201, 2026-08-28): its
  // 5-channel overview (ChannelIntelligencePanel, formerly src/views/analytics.js) was folded
  // into 3PO Delivery (delivery-mix.js's DeliveryMixPanel) as that panel's Overview tab — an
  // overview + platform-drill-down pairing on the same Delivery slice. delivery-mix survives as
  // the nav entry (already kind:'nav'; channel-intel was kind:'optional', Panel Manager only).
  // kind:'internal' keeps the id registered (satisfies panel-registry.test.js's dispatch<->
  // registry pairing) without a Panel Manager toggle, so onOpenModal('channel-intel') still
  // redirects into DeliveryMixPanel's default (Overview) tab instead of no-oping. Same pattern
  // as calendar-manager's (#191) and corr-explorer's (#195) retirements.
  { id:'channel-intel', label:'Channel Intel', icon:'📊', perm:'analytics.store', kind:'internal', section:'analytics', host:'delivery-mix' },
  // Promoted out of the Panel Manager optional-toggle list (owner decision, 2026-12-13: "Store
  // Compare - go with making it cross domain", approving Rowan's full rebuild pitch A-E). A
  // bare kind: flip alone would NOT have been enough -- this id was ALSO still sitting in
  // constants.js's OPTIONAL_PANELS, which gates visibility through the separate panelVis
  // mechanism regardless of kind: (the exact gap just measured and fixed this round for 5 other
  // panels) -- removed from there in the same commit. route:true: the rebuild adds its own date-
  // range control, metric picker, and a saved-comparison-set mechanism, all URL-worth linking to,
  // same as every other recently-promoted comparison/report panel (pricing-engine, revintel).
  { id:'compare', label:'Store Compare', icon:'⇄', perm:'analytics.store', kind:'nav', section:'analytics', route:true },
  // composite-indices — Profit-Leak Index + Operational Coherence Score (memory/vision-and-
  // roadmap.md Workstream E, built 2026-12-04 per the strategic review that flagged both as
  // having fallen through the cracks since 2026-07-21). kind:'test-kitchen' per the standing
  // rule every new panel starts there (CLAUDE.md, "kind: is lifecycle, section: is placement");
  // section:'analytics' given from day one since that's its real eventual home (same company as
  // Smart Targets/Signals/Visit Readiness). route:true from day one — a standalone, linkable
  // scored list exactly like Visit Readiness, not an overlay.
  { id:'composite-indices', label:'Composite Indices', icon:'🧮', perm:'analytics.store', kind:'test-kitchen', section:'analytics', route:true, tkOrder:23 },
  // corr-explorer — RETIRED as a standalone/optional panel (dispatch #195, 2026-08-28): its
  // engine (plain Pearson) was replaced by Scanner's own statistics (Pearson+Spearman+effect-
  // size floor+Benjamini-Hochberg FDR, src/engine/correlation-stats.js) and its presentation
  // was folded into Signals as a "Correlations" tab (signals.js's CorrelationsTab) — the
  // owner's own "Good with merge" resolution (memory/decisions-panel-inventory-2026-08-10.md).
  // kind:'internal' keeps the id registered (satisfies panel-registry.test.js's dispatch<->
  // registry pairing) without a Panel Manager toggle or sidebar entry, so onOpenModal
  // ('corr-explorer') still redirects into Signals' Correlations tab instead of no-oping if
  // anything still calls it. Same pattern as calendar-manager's retirement (dispatch #191).
  { id:'corr-explorer', label:'Metric Correlations', icon:'🔗', perm:'analytics.store', kind:'internal', section:'analysis', host:'signals' },
  // Crew Schedule Lookup (dispatch #123) -- search an employee, see their upcoming schedule.
  // perm:'analytics.store' (dispatch #125, RBAC re-decision) -- was 'security.view' when the
  // panel gated behind an identity-reveal step; the owner reversed that ("no reason to hide
  // names for scheduling and punch times", 2026-08-25) and the panel now shows names directly
  // with no internal permission check of its own (see src/views/crew-schedule-panel.js's file
  // header for the full reasoning). This is now ORDINARY panel RBAC -- the same nav-gate key
  // Labor Tools/Scheduling/Calendar Manager use, backstopped by the table's own accessible_locs
  // RLS (supabase/schema-lifelenz-shift-assignments.sql), not a panel-specific gate.
  // Dispatch #197 (2026-08-28): now the survivor of a merge with 'time-punches' (retired below,
  // kind:'internal') -- the panel is a Schedule/Punches tab strip, this id/label/route is
  // unchanged. Chosen as the surviving id/anchor per the dispatch's own default (the
  // earlier/more-established of the two, #123 vs #138) -- nothing found that argued otherwise.
  { id:'crew-schedule', label:'Crew Schedule', icon:'🗓', perm:'analytics.store', kind:'nav', section:'people', route:true },
  // Pay Rate History (owner request 2026-10-15) -- deliberately a NARROWER permission than
  // every sibling 'people' panel above (payroll.view, not analytics.store/analytics.labor):
  // wage data is a different sensitivity tier. The real enforcement boundary is Supabase RLS
  // (get_my_role() in ('admin','owner','vp','do') on the underlying tables -- 'vp' added
  // 2026-11-11, fresh-eyes role audit, raising VP to DO's level after an owner-flagged
  // inconsistency; see supabase/schema-payroll-view-add-vp-2026-11-11.sql) -- this key only
  // gates the nav entry, same relationship every permission key here has to its own RLS.
  { id:'pay-rate-history', label:'Pay Rate History', icon:'💰', perm:'payroll.view', kind:'nav', section:'people', route:true },
  // Time Off (Vacation + PTO) -- owner request 2026-12-05, schema live + real build 2026-12-06.
  // perm:null -- every logged-in role is a potential requester; the panel itself differentiates
  // My Time Off / Approvals / Admin internally (RLS-enforced server-side too, not just UI).
  // Promoted out of Test Kitchen 2026-12-09 (owner: "no one else has stress tested anything yet
  // ... Time Off probably needs to come out of test kitchen now, it will go live to a lot of
  // people soon") -- the one-field kind: flip the panel was already set up for; section:'people'
  // was its real home at the time, unchanged by that promotion.
  // Pulled OUT of People & HR 2026-12-14 (owner request: "move time off from the people in HR
  // section and the side sidebar to the top underneath Home and district view as its own
  // persistent item on the sidebar navigation") -- section:'pinned' now (see SECTIONS' own
  // comment on that id), which shell.js's AppSidebar renders directly, right under Home/District
  // View, as a plain always-on item rather than a member of a collapsible section.
  { id:'time-off', label:'Time Off', icon:'📅', perm:null, kind:'nav', section:'pinned', route:true },
  // Daily Review (Notes 75, owner 2026-11-12 night) -- "answer the questions up front each day":
  // Sales/Service/Controls/FOB vs target for yesterday, one store at a time, Service daypart-
  // called-out (engine/daily-review.js). GM-only for now; Supervisor/OM notes still pending.
  // kind:'test-kitchen' with its real eventual section:'operations' set from day one (same
  // tier as Visit Readiness, which this sits beside) -- standing promotion rule (dispatch #61).
  { id:'daily-review', label:'Daily Review', icon:'🧭', perm:'analytics.store', kind:'test-kitchen', section:'operations', route:true, tkOrder:20 },
  // Bonus Scoreboard (card req-1797474900004, 2026-12-17): Open-to-11pm OEPE (the bonus metric) per
  // store and patch, YTD, vs each store's yearly bonus OEPE target. kind:'test-kitchen' with its real
  // section:'operations' set from day one. Engine src/engine/bonus-oepe.js; hours list store_dt_hours.
  { id:'bonus-scoreboard', label:'Bonus Scoreboard', icon:'🏅', perm:'analytics.store', kind:'test-kitchen', section:'operations', route:true, tkOrder:25 },
  { id:'dar-daypart', label:'DAR Analysis', icon:'⏱', perm:'analytics.store', kind:'optional', section:'analytics', aliases:['DAR'] },
  // perm 'data.opsVisibility', not 'data.upload' (RBAC audit §4.4, task #88, 2026-12-06) -- this
  // panel's real content is cross-stream pull health + org-wide GitHub Actions sync triggers,
  // not "upload your own store's file," which is what data.upload actually gates elsewhere.
  { id:'data-manager', label:'Data Manager', icon:'🗄', perm:'data.opsVisibility', kind:'nav', section:'admin' },
  { id:'delivery-mix', label:'3PO Delivery', icon:'🛵', perm:'analytics.store', kind:'nav', section:'operations', route:true },
  { id:'dialedin', label:'DI Calibration', icon:'◎', perm:'analytics.forecasting', kind:'nav', section:'forecasting', route:true },
  { id:'dicompare', label:'DI Compare', icon:'⚡', perm:'analytics.forecasting', kind:'test-kitchen', section:'forecasting', route:true, tkOrder:7 },
  // Promoted out of hiding 2026-12-13 (owner review, dec-panel-readiness-promotions).
  { id:'district-lens', label:'District Lens', icon:'🌐', perm:'analytics.district', kind:'nav', section:'analytics' },
  { id:'dt-sos', label:'DT Speed of Service', icon:'🚗', perm:'analytics.store', kind:'nav', section:'analytics', route:true },
  { id:'news', label:'Local News', icon:'📰', perm:'analytics.store', kind:'nav', section:'analytics', route:true },
  // count-cycle CONVERTED 2026-08-28 (dispatch #189, owner-approved 2026-08-10) from a
  // standalone route:true entry to kind:'hub-tab' -- same "opens a hub and selects a tab, no
  // sidebar entry of its own" pattern this registry already uses for fcst-accuracy/
  // targets-editor/sched-retention etc (see the `kind` field doc above). Opening 'count-cycle'
  // now selects EOMDashboardPanel's Count Cycle tab and routes to 'eom-dashboard', exactly
  // like 'targets-editor' selects PerformanceReviewsPanel's Customize>Targets tab. Its own
  // component (CountCycleSection, src/views/count-cycle-panel.js) is reused as-is, not deleted.
  // perm corrected 'analytics.store' -> 'analytics.district' 2026-12-06 (RBAC audit §4.7/§3.11,
  // task #88) -- this is a doc-only fix. The real redirect handler (App.js, modal==='count-cycle')
  // has always enforced perm('analytics.district'), the stricter check, so this field was
  // misleading (not under-enforcing) and nothing here changes live behavior.
  { id:'count-cycle', label:'Count Cycle', icon:'📋', perm:'analytics.district', kind:'hub-tab', section:'inventory-food-cost', host:'eom-dashboard' },
  // perm widened 'analytics.district' -> 'analytics.store' 2026-09-28 (owner: "Narrower fix, store
  // specific at that level unless overridden in settings") so manager/gm/sm_am_dm can reach the
  // panel at all -- they land on the single-store 'mystore' recap tab (eom-dashboard.js's
  // SINGLE_STORE_ROLES), not the full district dashboard the other 9 tabs still need
  // analytics.district-caliber scope to make sense of. See eom-supervisor.js's own comment for why
  // its Supervisor Rollup tab needing no separate internal perm check still holds.
  { id:'eom-dashboard', label:'Inventory Control', icon:'📦', perm:'analytics.store', kind:'nav', section:'inventory-food-cost', route:true },
  // eom-summary RETIRED 2026-08-28 (dispatch #202, owner-approved) — folded into the Inventory
  // Control hub (eom-dashboard.js) as a new "Supervisor Rollup" mode/tab, alongside Scoreboard/
  // EOM Count/Cadence/Count Cycle, same "harvest-then-remove" pattern dispatch #189 used for
  // count-cycle (below). kind:'internal' (no sidebar entry any more) but the id stays registered
  // so panel-registry.test.js's dispatch<->registry pairing keeps passing, and
  // onOpenModal('eom-summary') (App.js) still resolves — it now redirects into eom-dashboard's
  // Supervisor Rollup tab instead of opening the old standalone ModalShell. section: updated to
  // 'inventory-food-cost' (its real new home, matching eom-dashboard's own section) rather than
  // left at the stale 'operations' — CLAUDE.md's "section: must be truthful even when nothing
  // renders it" rule, same correction count-cycle's own entry made below.
  // Permission scoping (measured, not assumed — dispatch #202's explicit check): eom-summary's
  // perm was already 'analytics.district', identical to eom-dashboard's own registry-level perm
  // above — no widening, no narrowing, no internal gate needed for the new tab.
  { id:'eom-summary', label:'EOM Supervisor', icon:'📊', perm:'analytics.district', kind:'internal', section:'inventory-food-cost', host:'eom-dashboard' },
  // fcst-accuracy CONVERTED 2026-08-24 (dispatch #106 Phase B) from a standalone route:true
  // entry to kind:'hub-tab' -- same "opens a hub and selects a tab, no sidebar entry of its
  // own" pattern this registry already uses for sched-summary/labor-analysis/skills-matrix
  // etc (see the `kind` field doc above). Opening 'fcst-accuracy' now selects
  // ForecastReportsPanel's Forecast Accuracy tab and routes to 'forecast-reports' below, exactly
  // like 'labor-analytics' selects SchedulingHubPanel's Analytics tab and routes to 'sched-hub'.
  // Its own panel component (ForecastAccuracyPanel, src/views/analytics.js) is unchanged.
  { id:'fcst-accuracy', label:'Forecast Accuracy', icon:'🎯', perm:'analytics.forecasting', kind:'hub-tab', section:'forecasting', host:'forecast-reports' },
  // route:true — Dispatch #121: converted from a small ModalShell+iframe to a real URL-addressable
  // page (RoutePanelShell in App.js), per memory/panel-contract.md's standing conversion rule.
  { id:'fcst-ref', label:'Fcst Reference', icon:'📐', perm:'analytics.forecasting', kind:'test-kitchen', section:'forecasting', route:true, tkOrder:8 },
  // disabledWhen:'noStore' (dispatch #61) -- the one per-item option in the old hand-built
  // shell.js list (`navPBeta('forecast-audit', { disabled: !selStore })`). Declared here so the
  // derived Test Kitchen loop doesn't need to special-case this id -- shell.js maps the key to
  // the actual `!selStore` predicate (the registry has no access to component-local state).
  { id:'forecast-audit', label:'Forecast Audit', icon:'🔬', perm:'analytics.forecasting', kind:'test-kitchen', section:'forecasting', tkOrder:10, disabledWhen:'noStore' },
  // forecast-exceptions — Forecasting Command Center Phase 2 (memory/plan-forecasting-command-
  // center-2026-11-04.md §6, "the exception rail", built 2026-12-05). Phase 1 (both owner-model
  // ports, src/engine/owner-sales-forecast.js + owner-labor-tpph-forecast.js) already shipped;
  // this is the small panel reading their existing REVIEW/trend flags via the new pure union
  // layer src/engine/forecast-exceptions.js — no new forecasting math. kind:'test-kitchen' per
  // the standing rule every new panel starts there; section:'forecasting' given from day one
  // since that's its real eventual home (the plan doc's own "exception rail" sits at the top of
  // the eventual unified Forecasting landing page, alongside every other panel in this section).
  // route:true from day one — a standalone, linkable list, same shape as composite-indices/
  // visit-readiness, not an overlay.
  { id:'forecast-exceptions', label:'Forecast Exceptions', icon:'🚨', perm:'analytics.forecasting', kind:'test-kitchen', section:'forecasting', route:true, tkOrder:24 },
  // NEW 2026-08-24 (dispatch #106 Phase B) — one parent entry, route:true, replacing the two
  // former standalone route entries above/below (fcst-accuracy, lifelenz-bridge — both now
  // kind:'hub-tab', see their own comments), each now an internal tab of ForecastReportsPanel
  // (src/features/forecast-reports.js — a thin shell, reuses ForecastAccuracyPanel/
  // LifeLenzBridgePanel as-is, no logic duplicated into it). Takes fcst-accuracy's old tkOrder
  // slot (5) since it's the primary of the two merged reports. kind:'test-kitchen' — same
  // status either former entry had, not a promotion.
  // Label "Forecast Reports" — owner-confirmed 2026-08-24 ("Forecast Reports > approved"),
  // choosing it over the dispatch's other candidate, "Forecasting Center". Not a proposal
  // anymore; do not re-open the naming question. See memory/dispatch-106.md's Resolution section.
  { id:'forecast-reports', label:'Forecast Reports', icon:'🎯', perm:'analytics.forecasting', kind:'test-kitchen', section:'forecasting', route:true, tkOrder:5 },
  // feature-requests -- RETIRED as a nav entry (dispatch #194, 2026-08-28, owner-approved
  // 2026-08-10): its content (SEED_ITEMS roadmap history, the Supabase-backed submit/vote/
  // dev-notes flow, category/priority taxonomy) was harvested into Task Queue as a `type` field
  // ('task' | 'feature_request') -- src/views/task-queue.js's own header comment has the full
  // merge shape. Same pattern as calendar-manager just above: kind:'internal' keeps the id
  // registered (satisfies panel-registry.test.js's dispatch<->registry pairing) with no sidebar
  // link of its own, so the old ?modal=feature-requests deep link still redirects (into Task
  // Queue, pre-filtered to type:'feature_request' -- App.js's onOpenModal) instead of doing
  // nothing.
  { id:'feature-requests', label:'Feature Requests', icon:'💡', perm:null, kind:'internal', section:'analytics', host:'task-queue' },
  { id:'fob-analysis', label:'Food Cost', icon:'🥗', perm:'analytics.store', kind:'nav', section:'inventory-food-cost', route:true },
  // Dispatch #188 -- merged into Food Cost as an "End of Month" mode (per the owner's
  // 2026-08-10 decision, memory/decisions-panel-inventory-2026-08-10.md). kind:'internal'
  // (no sidebar entry any more; open it from Food Cost's own mode tabs) but route:true is
  // DELIBERATELY kept -- not just left over -- so an old ?panel=fob-eom bookmark still
  // validates through routing.js's isRoutePanelId() and reaches the routePanel==='fob-eom'
  // redirect effect in App.js (goRoute('fob-analysis') + initial EOM mode) instead of 404ing
  // to the default view. Removing route:true here would silently break that link.
  { id:'fob-eom', label:'End of Month', icon:'📋', perm:'analytics.store', kind:'internal', section:'inventory-food-cost', route:true, host:'fob-analysis' },
  // QSRSoft Forms dashboard. ⚠️ The comment here used to say "Slice 3's pull script hasn't
  // shipped yet" -- stale; it shipped at v5.474 (#1309, see SAGE's query_forms tool, same
  // rollup this panel reads). route:true added (2026-10-16, Reports Hub Tier 1) so this
  // proven, live-data panel (shipped v5.098, iterated through v5.474) is reachable from the
  // Reports Hub catalog -- kind stays 'test-kitchen' per the one-field-flip promotion
  // convention; promoting it out of Test Kitchen is a separate, not-yet-made decision.
  { id:'forms-completion', label:'Form Completions', icon:'✅', perm:'analytics.store', kind:'nav', section:'forms', tkOrder:9, route:true },
  // MCDOK People confidential review forms (Crew/Crew Trainer/Maintenance/Shift Manager Review)
  // -- a SEPARATE source from forms-completion above (qsr_forms_reviews, not qsr_forms_completion;
  // see src/engine/forms-reviews.js's header). kind:'test-kitchen' for the same reason
  // forms-completion started there: new, unproven panel against a real pull, not fake data.
  { id:'forms-reviews', label:'Review Forms', icon:'⭐', perm:'analytics.store', kind:'test-kitchen', section:'forms', tkOrder:16 },
  { id:'forms-library', label:'Forms Library', icon:'🗂', perm:null, kind:'nav', section:'forms' },
  { id:'forms-print', label:'Printable Forms', icon:'🖨', perm:null, kind:'nav', section:'forms' },
  // Owner request 2026-09-01: fillable, cloud-saved version of every published form pulled by
  // scripts/qsrsoft-forms-pull.mjs (not just the blank/print-only forms-print above) -- saved to
  // Supabase per store/day. New panel, built route:true from day one (RoutePanelShell already
  // lives inside ChecklistFillPanel), same treatment dispatch #123 gave 'crew-schedule'.
  { id:'checklist-fill', label:'Digital Checklists', icon:'📝', perm:null, kind:'nav', section:'forms', route:true },
  // Squadle tablet food-safety checklists (task #105 Phase 2 UI, 2026-11-14) -- the pull/loader
  // shipped 2026-11-13 with deliberately no consuming panel yet (memory/finding-hme-squadle-
  // integration-2026-11-06.md's own "Phase 2" note); this is that panel. kind:'test-kitchen' for
  // the same reason forms-completion/forms-reviews started there -- new, unproven panel against a
  // real pull only 1-2 days old. route:true from day one, same treatment checklist-fill/crew-
  // schedule got (dispatch #123's convention).
  { id:'squadle-checklist', label:'Food Safety Checklists', icon:'🍔', perm:'analytics.store', kind:'test-kitchen', section:'forms', tkOrder:21, route:true },
  // Promoted out of hiding 2026-12-13 (owner review, dec-panel-readiness-promotions): "review
  // and consider promoting, it is good."
  { id:'gm-brief', label:'GM Letters', icon:'👨‍💼', perm:'analytics.store', kind:'nav', section:'tools' },
  // Owner-answered 2026-08-21 (dispatch #54 Job B): "They would be more Operations" -- moved out
  // of People alongside visit-readiness below.
  { id:'graded-visits', label:'Graded Visits', icon:'📋', perm:'analytics.store', kind:'nav', section:'operations', route:true },
  // Dispatch #231 follow-on (2026-09-05) -- browsing panel over the raw customer_complaints rows
  // the Complaint Contacts/100K review metric already consumes (autoPopulateKPIs). Same section
  // as Graded Visits (owner: "it can live there") -- both are Propel-sourced case/record browsers.
  { id:'customer-complaints', label:'Customer Complaints', icon:'📮', perm:'analytics.store', kind:'nav', section:'operations', route:true },
  // Dispatch #196 -- the former single 'help' entry split in two, and BOTH now carry the
  // real section:'help' (not 'admin') -- SECTIONS below has always declared a 'help' section
  // (label 'Help') that no panel actually used until now, exactly the "inert section" pattern
  // CLAUDE.md's own kind/section rule warns about. Grouped together here out of declaration
  // order on purpose, same precedent as the Planning cluster above (panelsForSection() renders
  // in array order, and this pairing -- "learn the app" then "fix the app" -- is a deliberate
  // reading order, not alphabetical).
  //   'workflow' (was 'help') -- the daily/weekly onboarding checklist. Its modal already
  //   titled itself "Workflow Guide" and its content was already workflow-shaped; only the
  //   registry label/id were stale. id CHANGED (help -> workflow): this app has no URL-based
  //   ?modal= deep-linking for non-route panels (checked -- no `searchParams`/`get('modal')`
  //   reads anywhere), every "deep link" is an in-code onOpenModal('help') call site, and all
  //   three were found and updated in the same PR (App.js's two onOpenModal chains, shell.js's
  //   user-menu item) -- so a stale id costing a truthful label forever was the worse trade,
  //   not a broken bookmark.
  { id:'workflow', label:'Workflow', icon:'🧭', perm:null, kind:'nav', section:'help' },
  // 'troubleshoot' -- the genuinely NEW panel (no prior surface existed anywhere in the app).
  // Two modes (End User / Developer), src/views/troubleshooting.js. Inherits the '?' icon
  // 'help' used to carry -- the owner's own framing is "Help should MEAN troubleshooting", so
  // the icon universally read as "help" now sits on the panel that actually does that job.
  { id:'troubleshoot', label:'Troubleshooting', icon:'?', perm:null, kind:'nav', section:'help' },
  // 'role-explainer' -- fresh-eyes role audit (2026-11-11, §4 Q11a): a plain-language "what you
  // can do" screen, generated from the SAME PANELS/PERMISSION_GROUPS data the admin Roles &
  // Permissions table reads, not a hand-written second description. perm:null -- every role,
  // including the top tier, can see what its own account is set up for; route:true since this is
  // a real destination someone might want linked to them (e.g. "go check your own access here").
  { id:'role-explainer', label:'What You Can Do', icon:'🧭', perm:null, kind:'nav', section:'help', route:true },
  // 'account-setup' -- the splash a brand-new sign-up (role `manager`, the DB default) sees until an admin assigns a
  // real role and stores (owner 2026-12-15: "just a splash page informing them their account is being set up").
  // kind:'internal' so it is never a sidebar/search entry (it is reached by the shell's own landing logic, or an admin
  // previewing it at ?panel=account-setup); section:'help' because it is an explanation of the account, not data.
  // No `host` (so it is deliberately absent from nested search too: it is a landing page, not a destination anyone looks for).
  // perm:null (visible in the legacy model to every role, like role-explainer) -- the BUNDLE model is what narrows a
  // role down to it: bundle B24 is the only thing `manager` holds. No data, no loads.
  { id:'account-setup', label:'Account Setup', icon:'', perm:null, kind:'internal', section:'help', route:true },
  // 'legal' -- bl-8 (2026-12-09): no Terms of Use / Privacy Policy surface existed anywhere in
  // the app before this (checked: no 'privacy'/'terms' panel or route, per
  // memory/plan-legal-ip-protection-2026-11-04.md §4). Static reference content, same shape as
  // role-explainer -- perm:null (every account holder is bound by these terms, so every role must
  // be able to read them), route:true (a real destination worth linking from a footer or a signup
  // flow). Source text lives in legal/TERMS_OF_USE.md and legal/PRIVACY_POLICY.md -- drafts
  // pending attorney review, see legal/README.md.
  { id:'legal', label:'Terms & Privacy', icon:'📜', perm:null, kind:'nav', section:'help', route:true },
  // Dispatch #54 Job A found this had NO sidebar entry at all (only reachable via ?modal=inventory
  // deep link). Job B's Inventory & Food Cost section gives it a real one for the first time --
  // the owner's own list explicitly named it ("plus Inventory and Product Mix").
  // Renamed 2026-12-13 (dec-panel-readiness-renames item 8, owner's own suggestion: "On-Hand and
  // Product Usage").
  { id:'inventory', label:'On-Hand and Product Usage', icon:'📦', perm:'analytics.store', kind:'nav', section:'inventory-food-cost', route:true },
  // Moved from section:'admin' to 'help' (Rowan's 2026-12-08 structure pitch, Finding 3) -- the
  // richest help-content source in the app was sitting next to Settings/Panel Manager instead of
  // beside Workflow/Troubleshooting/What You Can Do, where a new user actually looks for help.
  { id:'kb', label:'Knowledge Base', icon:'📖', perm:null, kind:'nav', section:'help' },
  { id:'labor-allocation', label:'Labor Allocation', icon:'', perm:'analytics.store', kind:'hub-tab', section:'scheduling', host:'sched-hub' },
  { id:'labor-analysis', label:'Labor Analysis', icon:'', perm:'analytics.store', kind:'hub-tab', section:'scheduling', host:'sched-hub' },
  { id:'labor-analytics', label:'Labor Analytics', icon:'', perm:'analytics.labor', kind:'hub-tab', section:'scheduling', host:'sched-hub' },
  // Live Ops -- relocated OUT of the Signals panel into its own standalone panel (owner
  // decision 2026-12-11, verbatim: "Live Ops really doesn't belong in Signals... That's how
  // it is generally used in restaurants. no one will look for it in Signals."). Signals' whole
  // mission is correlation discovery (Scanner, Signal Lab); Live Ops is the real-time
  // "what's happening right now" hour-by-hour operational table (sales pace vs plan, OEPE/
  // R2P/KVS by station, DT parked%, labor vs need, TPPH, baseline anomalies) a GM checks
  // mid-shift -- an unrelated job that happened to share one panel. Pure relocation, not an
  // RBAC change: same perm as Signals itself (analytics.store) -- Live Ops was already in
  // every tier's default Signals tab set (see SIGNALS_ANALYST_TAB_IDS's own comment in
  // signals.js), so this neither widens nor narrows who can see it. section:'daily' (not
  // 'analytics', where Signals itself lives) -- it groups with Needs Attention/Daily Brief/
  // Curated Home/Date-Range Report, the other "check this now, today" panels, not with the
  // correlation-discovery tools. The real component (LiveOpsTab) is unchanged, still defined in
  // src/views/signals.js and imported into src/views/live-ops.js's LiveOpsPanel wrapper --
  // only where/how it renders moved, not its internals.
  // Relabeled "Daily Activity Feed" (owner ask, 2026-12-13, "for consistency with users") --
  // label-only, same precedent as Guest Voice's 2026-12-09 rename: the id/route/perm/section and
  // every internal identifier (LiveOpsTab, LiveOpsPanel, liveOpsExportSpec, etc.) are unchanged.
  { id:'live-ops', label:'Daily Activity Feed', icon:'⚡', perm:'analytics.store', kind:'nav', section:'daily', route:true },
  // 'leader-one-pager' (Leadership One-Pager) retired as its OWN route (dispatch #190,
  // owner-approved 2026-08-10 decision list) — merged into 'above-store' (Above-Store One-Pager)
  // below, behind a Rollup/Leadership scope selector inside AboveStoreOnePager. Its content
  // (cascade selector, opportunity $, action plan, Weekly Review exports) is now
  // LeadershipCascadeBody (src/views/one-pager.js), embedded there; a stale
  // ?panel=leader-one-pager link redirects to 'above-store' via routing.js's
  // LEGACY_PANEL_REDIRECTS. Re-registered kind:'internal'/host:'above-store' 2026-12-13 (owner
  // report: not findable in nav search) -- the fully-dropped id meant nestedSearchPanels()
  // (which only reads PANELS entries with a host field) had nothing to find, unlike every other
  // tab-folded-into-a-hub retirement (channel-intel, record-day, etc), which kept a stub entry
  // for exactly this reason. App.js's onOpenModal('leader-one-pager') branch sets
  // aboveStoreInit:{view:'leadership'} then routes, same destination the legacy URL redirect
  // already lands on.
  { id:'leader-one-pager', label:'Leadership One-Pager', icon:'📄', perm:'analytics.district', kind:'internal', section:'reports', host:'above-store' },
  // 'lfz-gap' (LifeLenz Gap) RETIRED (owner decision, live, 2026-12-06 — "retire lfz-gap,
  // consolidate to lifelenz-bridge as the survivor"), per the master RBAC/panel-readiness
  // audit's §4.7 finding (memory/master-rbac-release-recommendation-2026-12-05.md): both panels
  // answered the same question (Meridian vs LifeLenz forecast accuracy) via two independently-
  // maintained code paths, lfz-gap had already drifted into a wrong number once in production
  // (the 2026-10-16 live-recompute fix, src/features/lifelenz.js's LifelenzGapPanel header
  // comment) before being fixed, and lifelenz-bridge's own Accuracy mode (dispatch #105 Part 2)
  // is the more carefully leak-free design — it compares two independently-RECORDED numbers
  // (forecast_snapshots for Meridian, ds.schedRows/auto-pulled lifelenz_schedule for LifeLenz)
  // rather than live-recomputing one side via forecastDay against a manually-uploaded Labor
  // Analysis file the way lfz-gap did, the exact mechanism that produced its 2026-10-16 drift.
  // lfz-gap's one capability lifelenz-bridge's Accuracy mode doesn't reproduce — an all-stores-
  // at-once ranking table (Meridian-wins/LifeLenz-wins tally, sortable by gap/$ impact) plus a
  // pre/post-Sep-2025-cutover era split — was deliberately NOT ported: it's built on exactly the
  // manual-upload + live-recompute pattern this retirement is removing, and already runs against
  // CLAUDE.md's "auto/emailed-first" standing rule (ds.laborRows is last-resort-fill manual data,
  // not the auto-pulled streams Accuracy mode already prefers). A cross-store rollup is a
  // legitimate future ask, but it belongs as a new mode on Accuracy built on its own leak-free
  // sources, not a port of the retired code. Kept as a kind:'internal' registry entry rather
  // than deleted outright -- same "harvest, retire the id in place" pattern as every other
  // merged-away panel in this file (feature-requests/time-punches/eom-summary/top-bottom/
  // count-cycle/fob-eom/calendar-manager) -- so a stale `onOpenModal('lfz-gap')` call (an old
  // Test Kitchen click handler cached in a browser, a SAGE ticket reference, etc.) still
  // resolves to a real registry id instead of failing panel-registry.test.js's dispatch/
  // registry sync checks, and App.js's modal dispatcher redirects it straight to
  // lifelenz-bridge's tab, same shape as dispatch #194 did for 'feature-requests'. kind:'internal'
  // means it renders nowhere -- neither the sidebar nor ⚗ TEST KITCHEN -- same as its siblings
  // above. section stays 'forecasting', its real (if now-inert) home, per CLAUDE.md's "section
  // must be truthful even when nothing renders it" rule. The component itself (LifelenzGapPanel,
  // src/features/lifelenz.js) and its dedicated test
  // (dispatch-lifelenz-gap-live-recompute-2026-10-16.test.js) were deleted in the same change.
  { id:'lfz-gap', label:'LifeLenz Gap', icon:'📊', perm:'analytics.forecasting', kind:'internal', section:'forecasting', host:'forecast-reports' },
  //
  // lifelenz-bridge CONVERTED 2026-08-24 (dispatch #106 Phase B) from a standalone route:true
  // entry to kind:'hub-tab', same pattern as fcst-accuracy above — opens ForecastReportsPanel's
  // "MBI vs LifeLenz Accuracy" tab (the name dispatch #105 confirmed with the owner, unchanged
  // by the merge) and routes to 'forecast-reports'. Its own panel component (LifeLenzBridgePanel,
  // src/features/lifelenz.js) is unchanged.
  { id:'lifelenz-bridge', label:'MBI vs LifeLenz Accuracy', icon:'🌉', perm:'analytics.forecasting', kind:'hub-tab', section:'forecasting', host:'forecast-reports' },
  // Renamed 2026-12-13 (dec-panel-readiness-renames item 7) -- owner flagged this nav label
  // and the panel's own on-screen title disagreeing ("Market Intelligence" in the sidebar opens
  // to a panel titled "Location Intelligence"). Both now say "Market Intelligence (AI)" -- see
  // location-intel.js's RoutePanelShell title/embedded header, fixed in the same pass.
  { id:'loc-intel', label:'Market Intelligence (AI)', icon:'🗺', perm:'analytics.store', kind:'nav', section:'analytics', route:true },
  // Loss Prevention Summary (Reports redesign Phase 2 proof-of-concept, 2026-10-15) -- the
  // first report built on the new ReportShell (date range + LocationSelector + Run, then
  // Print/CSV/Excel/PDF export, all for free -- components/ReportShell.js). Reuses exactly the
  // 16 metric-source.js keys Phase 1 just gave a real, agreed-upon direction to. perm matches
  // every other store-level operational report's own gate (analytics.store), not a new,
  // narrower one -- loss-prevention $/counts are already visible through Controls/Security,
  // unlike payroll.view's deliberately tighter wage-data boundary.
  // Renamed 2026-12-13 (dec-panel-readiness-renames item 3, owner: "Controls Summary").
  { id:'loss-prevention', label:'Controls Summary', icon:'🛡️', perm:'analytics.store', kind:'nav', section:'reports', route:true },
  // Custom Report Builder (Reports redesign Phase 4, 2026-10-16) -- pick any metrics from the
  // Phase 1 reconciled catalog, side by side, over a date range/scope, save and share (owner
  // decision 2: shareable across roles, data stays accessible_locs-scoped per viewer). Also
  // built on ReportShell, same perm tier as Loss Prevention -- none of the metric catalog's
  // entries are payroll.view-gated today (the picker itself filters any that would be, see
  // engine/custom-report.js's customReportCatalog), so analytics.store is the correct floor.
  { id:'custom-reports', label:'Custom Report Builder', icon:'🧩', perm:'analytics.store', kind:'nav', section:'reports', route:true },
  // Reports redesign Phase 5 (2026-10-16, owner request "let's do them all") -- six new base
  // reports, all built on ReportShell at the same perm tier as every other store-level
  // operational report above. Each icon below is confirmed unused anywhere else in this file
  // before being picked, so none needs an "icon has another owner" footnote in
  // shell-nav-snapshot.test.js -- there is no second owner to leave behind.
  { id:'controls-food-cost-link', label:'Controls ↔ Food Cost Linkage', icon:'🔗', perm:'analytics.store', kind:'nav', section:'reports', route:true },
  { id:'weather-impact', label:'Weather Impact', icon:'🌦️', perm:'analytics.store', kind:'nav', section:'reports', route:true },
  { id:'price-change-impact', label:'Price Change Impact', icon:'🎚️', perm:'analytics.store', kind:'nav', section:'reports', route:true },
  // Location Dossier (task #79, Phase 1) — "everything we know about one store," factual tier +
  // top findings, across Current/28-Day/Last Month/L3M/YTD. Single-store only this phase; the
  // patch/operator/state rollup views are a planned Phase 4.
  { id:'location-dossier', label:'Location Dossier', icon:'📋', perm:'analytics.store', kind:'nav', section:'reports', route:true },
  { id:'item-velocity', label:'Item Velocity', icon:'🔥', perm:'analytics.store', kind:'nav', section:'reports', route:true },
  { id:'channel-mix', label:'Channel Mix', icon:'🔀', perm:'analytics.store', kind:'nav', section:'reports', route:true },
  { id:'labor-opportunity-cost', label:'Labor Opportunity Cost', icon:'⏱️', perm:'analytics.store', kind:'nav', section:'reports', route:true },
  // Reports redesign Tier 3 (2026-10-16, owner request "go ahead with all of these") -- store ×
  // day-of-week cash-variance pattern, built privacy-safe by construction: no register-number
  // field exists in this app's data model and naming individuals is out of scope per this
  // repo's "verify, don't accuse" convention (see engine/cash-variance-pattern.js's header).
  { id:'cash-variance-pattern', label:'Cash Variance Pattern', icon:'🧾', perm:'analytics.store', kind:'nav', section:'reports', route:true },
  // 2026-10-17, owner: "And, yes, build it" -- live version of the owner's own Excel FOB
  // reference table (Loc / L3M / L6W / LM / MTD / Projected / Trend), off auto-pulled streams
  // instead of a manual paste. See engine/fob-reference.js's header for the qsr_fob
  // cumulative-MTD-snapshot handling.
  // Renamed 'FOB Reference Table' -> 'Projections Trend' (owner review, Panel Readiness renames,
  // 2026-12-13, corrected after an initial wrong guess at the panel being renamed): the owner's
  // own description of the rename -- "directly tied to monthly projections I upload... look at the
  // metrics in the dropdown, they are identical and in order of the monthly uploaded projections"
  // -- matches this panel exactly, not fob-eom/fob-analysis. The 16-metric dropdown
  // (FOB_REFERENCE_METRICS in engine/fob-reference.js) IS the same set of per-store target
  // columns the monthly target-setting workbook uses, confirmed by this panel's own pre-existing
  // header/guide text ("meant to inform target-setting in the master workbook... this is a
  // target-SETTING aid, not a live KPI dashboard") -- id/engine file names unchanged, label only.
  { id:'fob-reference-table', label:'Projections Trend', icon:'📋', perm:'analytics.store', kind:'nav', section:'reports', route:true },
  // Owner request 2026-11-15: "a new report that focuses solely on the monthly targets and
  // daily targets (separate tabs) that shows clearly what the current target is vs the actual
  // results." See engine/targets-vs-actual.js's header for which metrics live in which tab and
  // why.
  { id:'targets-vs-actual', label:'Targets vs Actual', icon:'🎯', perm:'analytics.store', kind:'nav', section:'reports', route:true },
  // Owner request 2026-11-17: "give a report that shows specifically DT OEPE w/o parked for the
  // following periods for each location: MTD, LM, Last 30 Days, Last 45 Days, Last 90 days and
  // YTD." See engine/dt-oepe-report.js's header -- METRIC_SOURCES.oepe already IS the w/o-parked
  // formula, only the 6 period windows needed building.
  { id:'dt-oepe-report', label:'DT OEPE w/o Parked', icon:'⏱️', perm:'analytics.store', kind:'nav', section:'reports', route:true, aliases:['OEPE'] },
  // Owner request 2026-11-18, explicitly "separate from previous work" (the whole-day DT OEPE
  // w/o Parked report above): same w/o-parked formula, broken out by daypart. First ask was
  // nights only (4pm-close/5pm-7pm/7pm-close); same-day follow-up ("adding multiple dayparts
  // would be helpful, even a start/end time selector") widened it to Breakfast/Lunch/Dinner
  // too, plus an arbitrary custom hour-of-day range -- renamed from 'night-oepe-report'
  // accordingly. See engine/daypart-oepe-report.js's header for the hour_slot mapping.
  { id:'daypart-oepe-report', label:'OEPE w/o Parked by Daypart', icon:'🕐', perm:'analytics.store', kind:'nav', section:'reports', route:true, aliases:['OEPE'] },
  // Owner request 2026-11-17: "That's the Spot-Check Ruler — Thank you, can we add that to
  // reports?" The worksheet (task #129) already existed but only opened reactively from Count
  // Cycle/Curated Home; this gives it an always-available, store-pickable Reports entry. See
  // views/spot-check-ruler-report.js's header.
  // Renamed 2026-12-13 (dec-panel-readiness-renames item 5, owner: "Weekly Inventory Check").
  { id:'spot-check-ruler-report', label:'Weekly Inventory Check', icon:'📋', perm:'analytics.store', kind:'nav', section:'reports', route:true },
  // Owner request 2026-10-19: "Conversion Efficiency Ratio" reports from McDonald's corporate
  // Owner Operator Reports (food usage vs. target by raw item). Manual-upload-only for now --
  // no self-service API known to exist for this corporate program; see
  // parsers/conversion-efficiency.js's own header.
  { id:'conversion-efficiency', label:'Conversion Efficiency Ratio', icon:'🍟', perm:'analytics.store', kind:'nav', section:'reports', route:true },
  // Owner request 2026-10-19 ("do the same for oil efficiency reports") -- same program as
  // conversion-efficiency above, see parsers/oil-efficiency.js's own header.
  { id:'oil-efficiency', label:'Oil Efficiency', icon:'🛢️', perm:'analytics.store', kind:'nav', section:'reports', route:true },
  // Owner request 2026-10-21: real, in-app, read/write visual floor-plan view of a store's
  // Equipment Profile survey data (src/views/equipment-layout.js's own header has the full
  // design rationale, incl. why it's single-store-only for v1). Promoted to nav 2026-11-17
  // (owner request) alongside fixing the dead-end "Type it in instead" manual-entry path and
  // adding in-app new-catalog-item support -- the one-field flip this file's own promotion
  // convention always intended.
  { id:'equipment-layout', label:'Layout Planner', icon:'🗺️', perm:'analytics.store', kind:'nav', section:'operations', route:true },
  // Owner request 2026-11-02: "add a link to the equipment survey as well as build out a landing
  // panel for the results in the app" -- the crew-walkthrough share link (create/list/revoke) plus
  // a cross-store rollup of what's been logged (src/views/equipment-results.js). kind:'nav' (not
  // test-kitchen) since this is the direct thing the owner asked to be real and findable now.
  { id:'equipment-results', label:'Equipment Results', icon:'📋', perm:'analytics.store', kind:'nav', section:'operations', route:true },
  { id:'metric-lineage', label:'Metric Lineage', icon:'🔍', perm:null, kind:'nav', section:'admin' },
  { id:'model-assign', label:'Forecast Models', icon:'🎯', perm:'analytics.forecasting', kind:'test-kitchen', section:'forecasting', tkOrder:3 },
  { id:'monthly-proj', label:'Monthly Proj', icon:'', perm:'analytics.store', kind:'hub-tab', section:'planning', host:'planning' },
  { id:'morning-brief', label:'Daily Brief', icon:'☀️', perm:'analytics.brief', kind:'nav', section:'daily', route:true },
  // Curated Home Phase 1 (memory/plan-overnight-notes-72-2026-11-06.md §2, task #92) -- same
  // underlying correlation engine as Daily Brief, just role-cascaded voice + a user-chosen
  // format on top (src/views/curated-home.js). Same perm/section as Daily Brief since it reads
  // the exact same data under the exact same gate; kind:'nav' (not test-kitchen) since the
  // mechanism is real and already verified end-to-end, not an unproven experiment -- see that
  // PR's own body for why this ships as its own panel rather than replacing the Command/Home
  // view outright.
  { id:'curated-home', label:'Curated Home', icon:'🧭', perm:'analytics.brief', kind:'nav', section:'daily', route:true },
  // Role front doors (card 6): the landing screen for store-altitude roles (GM, SM/AM/DM) and patch-altitude roles
  // (Area Supervisor, OM, DO). Both ride in bundle B1 (Home) so any role that holds Home can open its own front door;
  // VP/admin keep the full Home. See src/engine/role-front-door.js for who lands where.
  { id:'my-store-today', label:'My Store Today', icon:'🏪', perm:'analytics.brief', kind:'nav', section:'daily', route:true },
  { id:'patch-front-door', label:'My Patch', icon:'📍', perm:'analytics.brief', kind:'nav', section:'daily', route:true },
  // 'my-reports' (Reports Hub) moved up to declare FIRST among section:'reports' entries --
  // see that entry's own comment near 'above-store' above (Rowan's 2026-12-08 structure pitch,
  // Finding 4). Relabeled 'My Reports' -> 'Reports Hub' (Phase 3, 2026-10-16): this id now opens
  // the categorized Reports Hub (reports-hub.js), which embeds the old My Reports picker as its
  // own tab rather than being that picker itself -- id/perm/route unchanged, so no legacy-redirect
  // needed. NOT labeled bare 'Reports' -- that string is already this panel's own SECTION
  // header (SECTIONS below), so the two would render as two adjacent, identical-looking "Reports"
  // text nodes in the sidebar (and a permission denial that hides only the nav item would be
  // invisible in the rendered text, since the section header's "Reports" stays either way --
  // caught by shell-nav-snapshot.test.js's HIDDEN_WHEN_DENIED check before this shipped).
  { id:'one-pager', label:'Store One-Pager', icon:'📄', perm:'analytics.store', kind:'nav', section:'reports', route:true },
  // Opportunity $ v1 (memory/design-opportunity-dollars.md) -- flagship "every performance gap
  // becomes recoverable dollars" panel. kind:'test-kitchen' with its real eventual section:
  // 'analytics' set from day one (promotion is a `kind:` flip only, dispatch #61); it sits next
  // to the At-A-Glance headline tile that already links here (onOpenModal('opportunity-dollars')).
  { id:'opportunity-dollars', label:'Opportunity $', icon:'💰', perm:'analytics.district', kind:'nav', section:'analytics', tkOrder:13, route:true },
  { id:'operator-summary', label:'Org Summary', icon:'📊', perm:'analytics.district', kind:'nav', section:'reports', route:true },
  { id:'pace-target', label:'Pace Target', icon:'', perm:'analytics.store', kind:'hub-tab', section:'planning', host:'planning' },
  { id:'panel-manager', label:'Panel Manager', icon:'🧩', perm:'settings.view', kind:'nav', section:'admin' },
  // perf-calc — RETIRED as a standalone/optional panel (dispatch #199, 2026-08-28): folded into
  // Performance Review -> Customize -> Calculator (performance-calculator.js's
  // PerformanceCalculatorSection), the same "opens a hub and selects a tab, no sidebar entry"
  // move dispatch #135 item 3 did for targets-editor above. kind:'hub-tab' keeps the id
  // registered (satisfies panel-registry.test.js's dispatch<->registry pairing) without a Panel
  // Manager toggle or sidebar entry; onOpenModal('perf-calc') redirects into Performance
  // Reviews' Customize tab instead of no-oping. perm left at 'analytics.store' as a record of
  // the PANEL's old gate — the actual redirect checks perm('reviews.customize'), the
  // Customize tab's real (narrower) gate; see performance-calculator.js's header comment for
  // why that access-control narrowing is a deliberate, flagged side effect of this move.
  { id:'perf-calc', label:'Performance Calc', icon:'🧮', perm:'analytics.store', kind:'hub-tab', section:'people', host:'perf-reviews' },
  // section:'people' -- the standalone 'hr' section (owner decision, 2026-09-25) was merged back
  // into 'people' (owner decision, 2026-11-05: "Merge them is fine") after both sections sat thin
  // for a while (HR had this one member; People had three unrelated-feeling ones). 'perf-calc'
  // just above was already (correctly, if coincidentally) tagged section:'people' the whole time
  // -- it's a hub-tab nested inside Performance Reviews, so its section now truthfully matches
  // its real host again instead of disagreeing with it.
  { id:'perf-reviews', label:'Performance Reviews', icon:'📋', perm:'reviews.view', kind:'nav', section:'people', route:true },
  { id:'pmix', label:'Product Mix', icon:'🍔', perm:'analytics.store', kind:'optional', section:'inventory-food-cost' },
  // Dispatch #212 — first slice: per-item margin (menu price vs. unit_food_cost +
  // unit_paper_cost) off qsr_product_mix, the same stream ProductMixPanel ('pmix' above)
  // already lazy-fills. kind:'test-kitchen' for now; real eventual section given from day
  // one (matches ProductMixPanel's own section:'inventory-food-cost'), per CLAUDE.md's
  // panel-registry promotion rule -- flip kind: to ship it for real, nothing else.
  // Promoted out of Test Kitchen 2026-09-01 (owner: "We should make it a URL page for
  // starters") -- one-field flip per CLAUDE.md's promotion rule, section unchanged.
  { id:'pricing-engine', label:'Pricing Engine', icon:'💲', perm:'analytics.store', kind:'nav', section:'tools', route:true },
  // perm 'analytics.district' (RBAC audit §4.6, task #88, 2026-12-06) -- kept in sync with the
  // real App.js dispatch-site check (App.js, modal==='priority-brief'). Promoted out of hiding
  // 2026-12-13 (owner review, dec-panel-readiness-promotions) -- the constants.js OPTIONAL_PANELS
  // twin entry this comment used to point to was removed in the same pass, since this panel no
  // longer needs a Panel Manager toggle. route:true added the same day by a separate Panel
  // Readiness batch (RoutePanelShell conversion) -- kept; both changes compose cleanly now that
  // kind:'nav' makes route:true meaningful again.
  { id:'priority-brief', label:'Priority Actions', icon:'🎯', perm:'analytics.district', kind:'nav', section:'notifications', route:true },
  // Owner req 2026-09-01, verbatim: "allow anyone to sign up or opt in to whichever reports they
  // want emailed to them." perm:null -- deliberately open to any authenticated role, matching
  // that framing (this only lets a user manage their OWN subscription rows; it grants no new data
  // access). Distinct from 'my-reports' (saved, scope/period-configurable report LAUNCHES) -- see
  // src/views/email-digest-subscriptions-panel.js's own header for the full distinction.
  { id:'email-digests', label:'Email Digests', icon:'📧', perm:null, kind:'nav', section:'notifications' },
  // label/icon corrected 2026-08-21 (dispatch #54 Job A): was 'Proj Workflow'/lock, a stale
  // label from the PRUNED duplicate nav line in shell.js (the live line has said
  // 'Projections'/▦ since v4.517 -- the registry was built from the pruned line, not the live
  // one). Today's UI wins.
  // section corrected 2026-08-21 (dispatch #55 Part A) -- was 'planning', which is false and
  // went unnoticed only because kind:'test-kitchen' makes section: inert. Left wrong, a future
  // promotion would have dropped Projections into the Planning section's owner-approved four
  // links (#516) instead of Forecasting and Labor Projections where it belongs.
  { id:'proj', label:'Projections', icon:'▦', perm:'analytics.forecasting', kind:'nav', section:'forecasting', route:true },
  // 'proj-brief' RETIRED (topbar/status-strip audit, 2026-12-08, owner-approved live) -- it was
  // the standalone "📋 Pre-Brief" topbar shortcut's own registry entry, with no other caller:
  // its sole opener (AppTopbar's dedicated button) is removed in the same pass, which left
  // App.js's showProjBriefSA state, its anyModalOpen entry, both onOpenModal handlers and its
  // render block genuinely dead (verified by grep -- nothing else referenced any of it), so all
  // of it is deleted together rather than left as an orphan. `PreForecastBrief` itself
  // (src/features/projections.js) is UNCHANGED and stays fully reachable via Projections' own
  // embedded "📋 Brief & Refresh" button -- that flow uses its own separate `showPFBrief` local
  // state inside ProjectionWorkflow and never touched this id at all.
  { id:'promo-roi', label:'Promo / Discount ROI', icon:'🎟️', perm:'analytics.store', kind:'nav', section:'operations', route:true },
  { id:'pvsa', label:'Proj vs Actuals', icon:'◑', perm:'analytics.forecasting', kind:'nav', section:'forecasting', route:true },
  // Quick-Capture Phase 1 (memory/plan-overnight-notes-72-2026-11-06.md §1, task #101) -- the
  // "‼ Log something" top-bar button (AppTopbar, shell.js), same topbar-button-not-sidebar-link
  // treatment as 'sage' above. perm:null is deliberate and UNCHANGED by the 2026-12-08 topbar
  // audit -- logging an event about your own store's day is a self-service action every
  // signed-in user should have, not a gated analytics panel (unlike 'sage' above, which lost
  // its perm:null in that same audit). What that audit DID fix here: this panel was already
  // reachable through the systemwide kill switch generically (Panel Manager's "Core panels" ->
  // Analytics section -> 🔒 Everyone, same as any other kind:'nav' panel), but AppTopbar's own
  // dedicated button and both onOpenModal('quick-capture') handlers in App.js bypassed it
  // entirely -- an admin flipping the kill switch off still left a live, working topbar button.
  // Both now check seesPanel(PANEL_BY_ID['quick-capture']) before rendering/opening, same as the
  // sidebar nav entry already did.
  { id:'quick-capture', label:'Log Something', icon:'‼', perm:null, kind:'nav', section:'analytics' },
  // 'ranking' -- dispatch #203 merged Record Days and Top/Bottom Performers into this panel as
  // modes (store-dash.js's LeaderboardPanel); relabeled Rankings -> Leaderboards to reflect the
  // three questions it now answers. Survived as the id/route because it was the most-established
  // of the three (already kind:'nav', route:true here, vs record-day's 'optional' and
  // top-bottom's 'test-kitchen' below).
  { id:'ranking', label:'Leaderboards', icon:'🏆', perm:'analytics.store', kind:'nav', section:'reports', route:true },
  // 'record-day' -- RETIRED (dispatch #203, 2026-08-28): folded into 'ranking' (LeaderboardPanel)
  // as its Record Days mode. kind:'internal' (id kept for the dispatch<->registry pairing test,
  // same "kept registered so old deep links redirect" pattern as channel-intel/time-punches);
  // onOpenModal('record-day') now redirects into LeaderboardPanel's Record Days mode instead of
  // no-oping. See store-dash.js's LeaderboardPanel header comment for the full reasoning.
  { id:'record-day', label:'Record Days', icon:'🏆', perm:'analytics.store', kind:'internal', section:'analytics', host:'ranking' },
  // Renamed 2026-12-13 (dec-panel-readiness-renames item 6). Owner's fuller description once
  // asked for a name: "an analysis of Sales and vs projection, Guest counts, tpph, labor and avg
  // check with our custom scoring added" -- a holistic daily performance scorecard, not a plain
  // date-range export. Picked "Daily Performance Scorecard" on that description; owner asked for
  // help naming this one, so flag if it doesn't land right.
  { id:'report', label:'Daily Performance Scorecard', icon:'📅', perm:null, kind:'nav', section:'daily', route:true },
  { id:'revintel', label:'Revenue', icon:'◈', perm:'analytics.store', kind:'optional', section:'analytics', route:true },
  // perm 'analytics.sageBeta' as of 2026-12-08 (topbar/status-strip audit, owner-approved live)
  // -- was perm:null since day one, i.e. zero role gate on both the sidebar nav entry AND the
  // dedicated always-visible topbar button (App.js's modal router had no guard of its own
  // either). See permissions.js's own comment on this key for why it's admin/owner only.
  { id:'sage', label:'SAGE', icon:'🧠', perm:'analytics.sageBeta', kind:'nav', section:'analytics' },
  // aliases:['TPPH'] (topbar audit, 2026-12-08) -- Transactions Per [Paid/Productive] Hour is
  // computed and shown inside this hub's Labor Analysis tab (kind:'hub-tab', not independently
  // searchable -- see panelsForSection()'s own nav-only scope), so the hub itself is the
  // reachable destination a "TPPH" search should land on.
  { id:'sched-hub', label:'Scheduling', icon:'🗓', perm:'analytics.store', kind:'nav', section:'scheduling', route:true, aliases:['TPPH'] },
  // Schedule Retention Report (dispatch #134) -- permanent, per-location report: pick a store +
  // a period, see every LifeLenz business week in it side by side (same rollup() metrics
  // Schedule Summary already computes), to check whether a store retained training from a
  // schedule workshop. Dispatch #140 item 1 moved it into the Scheduling & Labor hub as a tab
  // (owner: "It could move into the Schedule Dashboard as a logical home") -- converted
  // nav+route:true -> kind:'hub-tab', same "opens a hub and selects a tab, no sidebar entry of
  // its own" pattern as targets-editor/fcst-accuracy/lifelenz-bridge above. Old deep links
  // (modal==='sched-retention') now open the hub and select the Training Retention tab instead
  // of a standalone panel.
  { id:'sched-retention', label:'Training Retention', icon:'🎓', perm:'analytics.store', kind:'hub-tab', section:'scheduling', host:'sched-hub' },
  // Dispatch #141 -- cross-store Patch/Operator/Org/State rollup of the above ("who is driving
  // this"), a sibling hub tab, same kind/section shape.
  { id:'sched-retention-rollup', label:'Retention Rollup', icon:'📊', perm:'analytics.store', kind:'hub-tab', section:'scheduling', host:'sched-hub' },
  { id:'sched-summary', label:'Sched Summary', icon:'', perm:'analytics.store', kind:'hub-tab', section:'scheduling', host:'sched-hub' },
  // 'scheduling' -- NOT deleted (RBAC audit §4.7/task #88 recommended deleting it as "byte-for-
  // byte redundant with sched-hub"; measured, not just reasoned through, before acting on that:
  // App.js's own comment on its `modal==='scheduling'` branch says "Legacy per-panel ids
  // deep-link to the right tab" -- this IS the sched-hub folding's preserved legacy-redirect id,
  // the exact same "its own id stays registered" pattern count-cycle/sched-retention/
  // sched-retention-rollup all use deliberately, not an accidental duplicate. Deleting it was
  // tried and reverted: panel-registry.test.js's "every onOpenModal handler is registered"
  // ratchet (dispatchIds() vs PANEL_BY_ID) fails immediately, because App.js still dispatches
  // `modal==='scheduling'` and always will, for the same backward-compat reason count-cycle's
  // redirect was kept. Kept as-is; only the label/perm/kind/section SHAPE match sched-hub's,
  // which is expected for a legacy alias of the same tab, not a sign it's safe to remove.
  { id:'scheduling', label:'Scheduling', icon:'', perm:'analytics.store', kind:'hub-tab', section:'scheduling' },
  // Static nav gate only (admin/supervisor always match, manager sees the entry per
  // permissions.js's comment) -- the REAL RLS-tier check, including the manager
  // org_config.gm_identity_reveal_enabled condition this key can't express, happens live inside
  // src/views/security-panel.js's securityPanelAccess(). Never treat `perm:'security.view'`
  // alone as sufficient for a manager.
  { id:'security', label:'Security', icon:'🔒', perm:'security.view', kind:'nav', section:'people', route:true },
  { id:'settings', label:'Organization Settings', icon:'⚙', perm:'settings.view', kind:'nav', section:'admin' },
  // 2026-12-10 split -- personal scope (display name/theme/Your Access/Terms), no perm gate,
  // same "every account holder" reasoning as role-explainer/legal just below.
  { id:'user-settings', label:'My Settings', icon:'👤', perm:null, kind:'nav', section:'help' },
  // Renamed 2026-12-13 (dec-panel-readiness-renames item 9, owner: "Intelligence Signals (AI)").
  { id:'signals', label:'Intelligence Signals (AI)', icon:'📡', perm:'analytics.store', kind:'nav', section:'analytics', route:true },
  // section:'scheduling', not 'people' -- confirmed via App.js's own modal router
  // (modal==='skills-matrix' sets setSchedTab('skills') and routes to 'sched-hub'): this is a
  // Scheduling hub tab, same as sched-summary/labor-analysis/labor-analytics just above it. The
  // old section:'people' tag was inert (an unrelated grouping from a panel that never rendered
  // under "People" in the sidebar) -- caught and fixed alongside the 2026-11-05 People/HR merge.
  { id:'skills-matrix', label:'Skills Matrix', icon:'', perm:'analytics.store', kind:'hub-tab', section:'scheduling', host:'sched-hub' },
  { id:'smart-targets-v2', label:'Smart Targets V2', icon:'', perm:'analytics.store', kind:'hub-tab', section:'planning', host:'planning' },
  { id:'smg-voice', label:'Guest Voice', icon:'💬', perm:'analytics.store', kind:'nav', section:'operations', route:true },
  // Manual per-store rating tracker (Staged Experiments / Risk Tracking backlog, 2026-09-07) --
  // replaces a `store_assessments` table that had tracked an "8/20 stores rated" progress
  // figure for months but never actually existed in Supabase (settled via a live service-role
  // read: PGRST205). kind:'test-kitchen' per the standing rule -- every new panel starts here
  // regardless of who requested it, so promotion later is a one-field kind flip, nothing else.
  { id:'store-assessments', label:'Store Assessments', icon:'🗒️', perm:'analytics.store', kind:'test-kitchen', section:'operations', route:true, tkOrder:14 },
  { id:'store-kb', label:'Store KB', icon:'📍', perm:'analytics.store', kind:'internal', section:'admin', host:'settings' },
  // Stream Health (task #Wren-1, owner request 2026-12-04) -- "a single place showing, for
  // every data stream Meridian pulls or accepts: what it is, its source, its pull frequency,
  // its current measured freshness, and a refresh button where one exists." Sibling nav entry
  // next to Data Manager (same perm, same section), not folded into it -- route:true/kind:'nav'
  // from day one: this is a finished tool the owner asked for directly, not an experiment, and
  // he explicitly wants it "in front of me" now, so it skips the test-kitchen staging every
  // brand-new/unproven panel otherwise starts in. See src/views/stream-health.js's own header.
  // perm 'data.opsVisibility' as of 2026-12-06 (RBAC audit §4.4) -- see data-manager's own note
  // above; same panel pair, same perm change, same reasoning.
  { id:'stream-health', label:'Stream Health', icon:'📡', perm:'data.opsVisibility', kind:'nav', section:'admin', route:true },
  { id:'targets', label:'Targets', icon:'', perm:null, kind:'internal', section:'planning' },
  // Targets Editor (dispatch #132 item 3) -- company/state/patch/store override cascade for
  // Performance Review target fields that have no (or an adjustable) workbook source. Dispatch
  // #135 item 3 moved its UI into Performance Review -> Customize -> Targets (owner: "this does
  // not need it's own panel, should be inside Customize on Perf Review dashboard") -- converted
  // nav -> kind:'hub-tab', same "opens a hub and selects a tab, no sidebar entry of its own"
  // pattern as fcst-accuracy/lifelenz-bridge above. Old deep links (modal==='targets-editor')
  // now open perf-reviews and select Customize > Targets instead of a standalone panel.
  { id:'targets-editor', label:'Targets Editor', icon:'🎯', perm:'reviews.customize', kind:'hub-tab', section:'people', host:'perf-reviews' },
  // Dispatch #194 -- absorbed Feature Requests (id:'feature-requests', retired above): the panel
  // now carries a `type` field ('task' | 'feature_request') distinguishing the two entry kinds
  // within one list. See src/views/task-queue.js's header comment for the merge shape.
  { id:'task-queue', label:'Task Queue', icon:'⚡', perm:null, kind:'nav', section:'analytics', route:true },
  // time-punches — RETIRED as a standalone/nav route (dispatch #197, 2026-08-28, owner live in
  // this session: "Crew Schedule and Time punches can be merged to same page also. It makes
  // sense."). Was built (dispatch #138) as an explicit companion to 'crew-schedule' just above --
  // same section:'people', same route:true, same ordinary panel RBAC (perm:'analytics.store'
  // backstopped by qsr_punch_times' own accessible_locs RLS, supabase/schema-qsr-punch-times.sql),
  // same un-tokenized-name convention (dispatch #126, same directive as Crew Schedule's #125) --
  // and that pairing is exactly why the owner asked for the merge. Its content is now the
  // "Punches" tab of CrewSchedulePanel (src/views/crew-schedule-panel.js, which imports the
  // TimePunchesTab body directly from src/views/time-punches-panel.js). kind:'internal' keeps the
  // id registered (satisfies panel-registry.test.js's dispatch<->registry pairing check) without a
  // sidebar entry, so onOpenModal('time-punches') still redirects into 'crew-schedule''s Punches
  // tab instead of dying -- same pattern as corr-explorer's retirement just above. `route:true` is
  // DROPPED here (a real bookmarked `?panel=time-punches` link still resolves, via routing.js's
  // LEGACY_PANEL_REDIRECTS, which redirects it to 'crew-schedule' at the URL-parsing layer -- same
  // mechanism as 'leader-one-pager', not the kind:'internal'-alone pattern corr-explorer/
  // calendar-manager use, because unlike those two this id WAS already its own route:true entry
  // with real bookmarkable links to preserve).
  { id:'time-punches', label:'Time Punches', icon:'🕐', perm:'analytics.store', kind:'internal', section:'people', host:'crew-schedule' },
  // Dispatch #77 -- gated on analytics.district (a general leaderboard, not a Security panel;
  // must NOT inherit security.view), kind:'test-kitchen' with its real eventual section:'analytics'
  // set from day one, per the standing rule (promotion is a `kind:` flip only, dispatch #61).
  // 'top-bottom' -- RETIRED from Test Kitchen (dispatch #203, 2026-08-28): folded into 'ranking'
  // (LeaderboardPanel) as its Top/Bottom mode, promoting it out of Test Kitchen in the same move
  // per CLAUDE.md's standing one-field `kind` flip promotion rule -- kind:'test-kitchen' ->
  // kind:'internal' rather than 'nav', since it no longer has its own nav entry (it's reachable
  // through 'ranking' now). tkOrder dropped (no longer a Test Kitchen panel). Same "kept
  // registered so old deep links redirect" pattern as record-day just above.
  { id:'top-bottom', label:'Top/Bottom Performers', icon:'🏆', perm:'analytics.district', kind:'internal', section:'analytics', host:'ranking' },
  // Performance Trends (owner-requested 2026-09-14) -- Current MTD (completed days only) / Last
  // complete month / Two months back, one table for All locations plus OK/FL breakouts,
  // sortable by Top/Bottom 25%/50%, reusable for Labor %, FOB % and every other primary metric
  // via engine/trend-report.js's thin registry over metric-source.js. kind:'test-kitchen' with
  // its real eventual section:'analytics' set from day one, per the standing promotion rule
  // (dispatch #61) -- cross-store rollup, same perm tier as Top/Bottom Performers.
  { id:'trend-report', label:'Performance Trends', icon:'📊', perm:'analytics.district', kind:'nav', section:'analytics', route:true, tkOrder:15 },
  // YoY Trends (task #90, design doc memory/plan-yoy-trend-dashboard-2026-11-05.md) -- a
  // monthly-bucketed, calendar-accurate current-year vs N-prior-years line for any
  // PERFORMER_METRICS key, rolled up across any LocationSelector scope. Distinct from Performance
  // Trends (sequential period-over-period) and Trend Explorer (single-store, exploratory,
  // single-metric-any-window) -- confirmed a genuine gap by auditing both before building.
  // kind:'test-kitchen' with its real eventual section:'analytics' set from day one, per the
  // standing promotion rule (dispatch #61) -- same perm tier as Performance Trends (a cross-store
  // rollup panel).
  { id:'yoy-trends', label:'YoY Trends', icon:'📅', perm:'analytics.district', kind:'test-kitchen', section:'analytics', route:true, tkOrder:19 },
  // Delivery Reconciliation (owner request 2026-12-03, memory/plan-delivery-platform-
  // reconciliation-2026-12-03.md) -- UI over the Uber Eats manual-upload ingestion (PR #2127)
  // and the payout-period-derivation + per-order tax-check engine (PR #2129,
  // src/engine/delivery-reconciliation.js). Store-scoped audit report -- same
  // perm:'analytics.store' tier as the other 'reports' panels (FOB Reference Table, Cash
  // Variance Pattern) it sits alongside. kind:'test-kitchen' with its real eventual
  // section:'reports' set from day one, per the standing promotion rule (dispatch #61) -- it's
  // new and unproven (DoorDash not built yet, Uber Eats history still backfilling), not because
  // 'reports' is the wrong home for it.
  { id:'delivery-reconciliation', label:'Delivery Reconciliation', icon:'🧾', perm:'analytics.store', kind:'test-kitchen', section:'tools', route:true, tkOrder:22 },
  // Trend Explorer (owner-requested 2026-09-05, memory/project-trends-panel.md) -- pick any
  // registry metric + store, a date range and a daily/weekly/monthly/yearly frequency, see the
  // series as a sparkline + table, and get a day-of-week diagnostic read plus what else moves
  // with it (reusing Signals' own Scanner correlation engine). Single-store only in v1 -- see
  // src/engine/trend-explorer.js's header comment.
  { id:'trends', label:'Trend Explorer', icon:'📈', perm:'analytics.store', kind:'nav', section:'analytics', route:true },
  { id:'unified-targets', label:'Unified Targets', icon:'', perm:'analytics.store', kind:'hub-tab', section:'planning', host:'planning' },
  { id:'visit-readiness', label:'Visit Readiness', icon:'🛡️', perm:'analytics.store', kind:'nav', section:'operations', route:true },
  // 'weekly-count-status' (owner req, 2026-10-11) -- the standalone, printable/exportable sibling
  // of Count Cycle's own "hub-tab" compliance view (count-cycle, inventory-food-cost section,
  // above): same underlying engine (count-cycle.js), but a flat district roster meant for team
  // distribution rather than an exceptions-first troubleshooting screen. Linked from Count
  // Cycle's own "🗓 Weekly Count Status report" button and from My Reports.
  { id:'weekly-count-status', label:'Weekly Count Status', icon:'🗓', perm:'analytics.store', kind:'nav', section:'reports', route:true },
  // Promoted out of hiding + renamed 2026-12-13 (owner review, dec-panel-readiness-promotions +
  // dec-panel-readiness-renames item 2, owner: "What Happened?"). Note: an older comment on
  // 'analysis'/'intelligence' sections (near PANEL_SECTIONS below) says this panel "stays
  // kind:'optional'" -- that was a 2026-08-21 default, superseded by this explicit owner call.
  { id:'why-engine', label:'What Happened?', icon:'🔬', perm:'analytics.ai', kind:'nav', section:'analysis' },
  { id:'yearly-proj', label:'Yearly Proj', icon:'', perm:'analytics.store', kind:'hub-tab', section:'planning', host:'planning' },
];

// ── Dead navigation, measured 2026-08-07 ────────────────────────────────────
// Both lists are pinned by src/__tests__/panel-registry.test.js so they cannot grow.
// Neither is fixed here: wiring an orphan up or deleting vestigial state is a behaviour
// change, and Phase 1 ships as a pure refactor. Recorded so the decision is visible.

/** Panels with a render line in App.js that NOTHING sets true. Real, complete, unreachable.
 *  ForecastAudit was removed from this list 2026-08-10 (issue #114) — it was never actually
 *  orphaned (live at src/features/projections.js:1808, three real entry points); it now also
 *  has a standalone nav entry (id 'forecast-audit' in PANELS above) wired to the same
 *  showAudit state this list used to describe as unreachable.
 *  dev-dashboard removed 2026-08-10 (issue #123) — deleted outright, not reinstated. Its Data
 *  Audit tab (the only part with no live equivalent) is now DataManagerPanel's Coverage tab;
 *  its Settings Dump moved into the LIVE DevDashboard (management.js:27); its Engine Trace tab
 *  was dropped (superseded by the standalone ForecastAudit panel above).
 *  ai-insights removed 2026-08-10 (issue #128) — deleted outright, not reinstated. Its category
 *  taxonomy is now a facet on TaskQueuePanel. The "scanners auto-file findings" idea it was
 *  designed for but never built was NOT ported into runScan — the owner settled that design
 *  separately in issue #134 (a standalone Insight Ledger panel with situation-key dedup), so
 *  the auto-filer belongs there, not bolted onto AIBacktestScanner. The owner confirmed
 *  mf_insights (its localStorage journal) held nothing worth migrating.
 *  anomalies removed 2026-08-10 (issue #127) — deleted outright, not reinstated. Its one real
 *  capability (event-tagged DOW-baseline exclusion) is now ported into runScan (the live AI
 *  Backtest Scanner) in analytics.js; everything else about the panel had drifted from its own
 *  engine's actual field names and would have rendered blank even if it were reachable.
 *
 *  ⭐ THIS LIST IS NOW EMPTY, as of 2026-08-10 — every panel that had a render line in App.js
 *  with nothing able to set it true has been harvested and deleted (issues #114/#123/#127/#128).
 *  Empty is the resting state, not an achievement: an entry appearing here means a panel was
 *  built and then orphaned, and the fix is to harvest what's worth keeping and delete the rest,
 *  not to let it accumulate. panel-registry.test.js enforces that anything openable is listed
 *  in the reachable tables above. */
export const ORPHANS = [
];

/** State that survived the Notes 24 hub consolidation: only ever reset, never opened,
 *  never rendered. Harmless (always false) but each one is counted in anyModalOpen. */
export const VESTIGIAL_STATE = [
  'showLaborAnalysis', 'showLaborAnalytics', 'showMonthlyProj', 'showPace', 'showSchedSum',
  'showScheduling', 'showSkillsMatrix', 'showSmartTargetsV2', 'showUnifiedTargets', 'showYearly',
];

// Section order + display labels for the v2 sidebar (owner's specified IA, Notes 54; regrouped
// dispatch #54 Job B, 2026-08-21). This is now the ACTUAL sidebar order — shell.js's AppSidebar
// renders by iterating this array + panelsForSection(), not a hand-built literal list (Job A's
// "v1 stays literal until v2 is adopted" note no longer applies; v2 is adopted as of Job B).
export const SECTIONS = [
  // 'pinned' (owner request 2026-12-14: "move time off from the People & HR section... to the
  // top underneath Home and district view as its own persistent item") -- declared here so
  // panelsForSection()/navIndex (shell.js's global nav search) keep treating its members as a
  // real, placement-truthful group (same CLAUDE.md "section: must be truthful" rule the other
  // entries below already follow), but shell.js's AppSidebar deliberately EXCLUDES 'pinned' from
  // the normal per-section render loop -- its members render directly, right after Home/District
  // View, as plain always-on nav items with no collapsible header, not as a labeled section. Same
  // "declared in SECTIONS, rendered elsewhere" shape 'admin' already uses (pulled out and
  // rendered LAST instead of in-order) -- this is the same move, pulled to the FRONT instead.
  { id:'pinned',             label:'Pinned' },
  { id:'daily',              label:'Daily' },
  { id:'notifications',      label:'Notifications' },
  { id:'reports',            label:'Reports' },
  { id:'planning',           label:'Planning' },
  { id:'operations',         label:'Operations' },
  { id:'inventory-food-cost', label:'Inventory & Food Cost' },
  { id:'scheduling',         label:'Scheduling & Labor' },
  // 'hr' (added 2026-09-25 per notes-67-queue.md §1's HR grouping ask) merged back into 'people'
  // 2026-11-05 (owner: "Merge them is fine") -- both sections had sat thin for a while (HR had
  // only Performance Reviews; People had three members that didn't obviously belong together
  // either). Relabeled 'People & HR' rather than inventing a new combined vocabulary.
  { id:'people',             label:'People & HR' },
  { id:'analytics',          label:'Analytics' },
  { id:'analysis',           label:'Analysis' },
  { id:'forecasting',        label:'Forecasting and Labor Projections' },
  { id:'forms',              label:'Forms' },
  { id:'intelligence',       label:'Intelligence' },
  // Dispatch #196: this section id existed since Job B (2026-08-21) but no panel ever set
  // section:'help' -- inert, exactly the pattern CLAUDE.md's kind/section rule warns about.
  // Now truthfully populated by 'workflow' and 'troubleshoot' (see PANELS above).
  // 'tools' (v6.200, Reports hub card, owner-approved 2026-12-16): new home for Delivery Reconciliation,
  // GM Letters and Pricing Engine, moved out of Reports / Inventory & Food Cost. No panel id changed.
  { id:'tools',              label:'Tools' },
  { id:'help',               label:'Help' },
  { id:'admin',              label:'Admin' },
];
// 'inventory-food-cost' and 'analysis' are NEW (Job B, owner-answered 2026-08-21):
//   - Inventory & Food Cost: "all inventory and food cost related items should be grouped
//     together" -- Food Cost, End of Month, Inventory Control, Count Cycle, Inventory, Product Mix.
//   - Analysis: Metric Correlations, Why Engine (both stay kind:'optional' -- Panel Manager
//     toggle-able, hidden by default; this section only governs where they'd group IF enabled,
//     it does not make them always-visible).
// 'performance' (Job A's temporary today-accurate placeholder for the ad hoc "PERFORMANCE"
// header) is RETIRED -- its three members (operator-summary/ranking -> reports, planning ->
// planning) now have real owner-decided homes. See memory/dispatch54-job-b.md.

export const PANEL_BY_ID = Object.fromEntries(PANELS.map(p => [p.id, p]));

/** Panels a caller may see, for one section. `sees` is a predicate over a FULL panel object --
 * normally App.js's seesPanel(panel), which composes today's perm-key + disabledPanels +
 * systemwide-kill-switch formula with any panel_access_overrides row
 * (src/engine/permissions.js's canSeePanel; dispatch 2026-12-06).
 *
 * This parameter used to be `can`, a bare perm-KEY predicate (`can(p.perm)`) -- disabledPanels
 * and the global kill switch were deliberately left to a SEPARATE trailing `panelOk()` check at
 * every call site, so a panel a role's perm key excluded never even reached this array for
 * panelOk to have a say over. That shape is exactly what let an explicit ALLOW override (which
 * is supposed to resurrect a panel the role's own template would otherwise hide) silently never
 * work for anything reached through this function -- shell.js's renderSection/navIndex never
 * saw the panel in the first place, so no later check could ever add it back. Taking the FULL
 * decision predicate here closes that gap: there is no longer a separate panelOk pass needed
 * after this filter, and callers should not add one back. */
export function panelsForSection(sectionId, sees, { includeTestKitchen = false } = {}) {
  return PANELS.filter(p =>
    p.section === sectionId &&
    (p.kind === 'nav' || (includeTestKitchen && p.kind === 'test-kitchen')) &&
    sees(p));
}

/** Panels a caller may see, for the ⚗ TEST KITCHEN block (dispatch #61). Derived from
 * kind:'test-kitchen' + the visibility filter, ordered by `tkOrder` -- NOT declaration order,
 * which is alphabetical and does not match the curated order the sidebar has always rendered
 * (see memory/dispatch-61.md). Promoting a panel out of Test Kitchen is now just flipping its
 * `kind:` -- it drops out of this filter and picks up wherever its `section:` already routes it,
 * with no second edit in shell.js and no duplicate render.
 * `sees` is the same full-panel predicate panelsForSection takes now (see its own comment above
 * for why this changed from a bare perm-key predicate, dispatch 2026-12-06). */
export function testKitchenPanels(sees) {
  return PANELS
    .filter(p => p.kind === 'test-kitchen' && sees(p))
    .sort((a, b) => a.tkOrder - b.tkOrder);
}

const _SECTION_LABEL = Object.fromEntries(SECTIONS.map(s => [s.id, s.label]));

/** Nested sub-screens, for nav search only (owner ask 2026-12-13: "add nested panels to search
 * function... make sure Sage has this info as well"). shell.js's navIndex deliberately excludes
 * every kind:'internal'/'hub-tab' panel by construction (panelsForSection/testKitchenPanels only
 * ever return 'nav'/'test-kitchen') -- that's still correct for a bare dead redirect, but it also
 * hid every REAL nested destination this registry already knows about (Food Cost's End of Month
 * mode, Inventory Control's Supervisor Rollup tab, etc). This is the one place that gap closes:
 * every `host`-carrying PANELS entry (see the `host` field's own doc comment above PANELS, which
 * also lists the two kind:'internal'/'hub-tab' ids deliberately left without a `host` and why)
 * becomes one findable, clickable search result, built entirely from that SAME entry's own
 * label/perm/aliases -- not a second hand-written list that could drift from it.
 * `sees` is the same full-panel predicate panelsForSection/testKitchenPanels already take; it is
 * applied to the NESTED entry's own perm (which already matches its real onOpenModal(id) branch's
 * perm(...) check in every case measured for this dispatch), not the host's, so an id can be
 * hidden even when its host panel is visible (e.g. a narrower hub-tab perm like
 * 'reviews.customize' on 'targets-editor' vs its host's own 'reviews.view').
 * Label reads "<host label> › <this panel's own label>" (e.g. "Food Cost › End of Month") so it
 * can never be mistaken for a top-level destination with the same bare name; `groupLabel` is the
 * host's SECTION label (e.g. "Inventory & Food Cost"), matching what every other navIndex source
 * already puts in that slot, rather than repeating the host's own panel label a second time. */
export function nestedSearchPanels(sees) {
  return PANELS
    .filter(p => p.host && sees(p))
    .map(p => {
      const host = PANEL_BY_ID[p.host];
      return {
        id: p.id,
        label: (host ? host.label + ' › ' : '') + p.label,
        icon: p.icon || (host && host.icon) || '🔎',
        groupLabel: _SECTION_LABEL[host && host.section] || (host ? host.label : 'Nested'),
        aliases: p.aliases,
      };
    });
}

/** "Where is X" directory for SAGE (owner ask 2026-12-13: "Make sure Sage has this info as
 * well"). Built from the exact same PANELS/SECTIONS data nav search's navIndex/
 * nestedSearchPanels() read above -- deliberately not a second, hand-written list of panel
 * names, which is exactly the kind of copy this codebase keeps finding has drifted (CLAUDE.md's
 * "check whether a helper exists" rule). sage.js's buildSystemPrompt calls this with a role-only
 * predicate (hasPermission(userRole, p.perm)) rather than the full app-session `sees` shell.js
 * uses, since a system-prompt build has a role id but no live panel_access_overrides/kill-switch
 * context -- close enough for "where do I find X" (worst case it names a panel the asking user's
 * own overrides happen to additionally restrict; the real UI's own gate is still what decides
 * whether a click actually opens it).
 *
 * Returns one entry per populated section: { section: <section label>, panels: [{ label,
 * children: [<nested sub-screen labels>] }] } -- `children` carries the SAME nested-destination
 * labels nestedSearchPanels() surfaces (count-cycle's "Count Cycle" under Inventory Control's
 * "Count Cycle" tab, etc), minus the "<host> › " prefix nestedSearchPanels() needs for a flat
 * search result list but a nested directory doesn't (the host is already the heading SAGE would
 * read; repeating it on every child would be noise, not clarity).
 * Test Kitchen panels are kept in their OWN separate bucket (second return value) rather than
 * under their eventual `section:` -- that's where they really render today (see this file's own
 * kind/section doc comment above PANELS), and telling SAGE a panel lives under "Reports" when a
 * user would actually find it under ⚗ TEST KITCHEN would be a wrong answer, not a close one.
 * Deliberately excludes kind:'optional' (Panel Manager toggles) -- their visibility depends on
 * per-device panelVis state this function has no way to know, so including them risks SAGE
 * confidently naming a panel that specific user never turned on. */
export function navigationDirectory(sees) {
  const childrenByHost = {};
  for (const p of PANELS) {
    if (!p.host || !sees(p)) continue;
    (childrenByHost[p.host] = childrenByHost[p.host] || []).push(p.label);
  }
  const bySection = {};
  const testKitchen = [];
  for (const p of PANELS) {
    if (p.kind === 'nav' && sees(p)) {
      const entry = { label: p.label, children: childrenByHost[p.id] || [] };
      (bySection[p.section] = bySection[p.section] || []).push(entry);
    } else if (p.kind === 'test-kitchen' && sees(p)) {
      testKitchen.push({ label: p.label, children: childrenByHost[p.id] || [] });
    }
  }
  const sections = SECTIONS
    .map(s => ({ section: s.label, panels: bySection[s.id] || [] }))
    .filter(s => s.panels.length);
  return { sections, testKitchen };
}

/** Single visibility gate. Replaces the duplicate check in nav AND in onOpenModal.
 * `sees` is the same full-panel predicate panelsForSection/testKitchenPanels take (dispatch
 * 2026-12-06) -- previously a bare perm-key predicate (`can(p.perm)`), which could not express
 * an ALLOW override bypassing p.perm entirely. Currently unused by any real call site (App.js's
 * onOpenModal does its own per-modal perm(...) checks, not this) -- kept + updated for the
 * tests that exercise it directly and as the one obvious place a future modal-open gate should
 * route through instead of re-deriving the composition inline. */
export function canOpen(id, sees) {
  const p = PANEL_BY_ID[id];
  if (!p) return false;          // unknown id — caller should treat as a bug, not a no-op
  return sees(p);
}

/** True when this signed-in user's ENTIRE visible panel surface — across EVERY panel in PANELS,
 * every `kind` (nav/optional/test-kitchen/hub-tab/internal/orphan alike, not just the ones a
 * nav section renders) — reduces to exactly the Time Off panel. `sees` is the same full-panel
 * predicate panelsForSection/testKitchenPanels/canOpen already take above (normally App.js's
 * seesPanel(panel) = canSeePanel(panel, {roleId, userId, roles, overrides, globalList}),
 * src/engine/permissions.js, dispatch 2026-12-06's panel_access_overrides wiring).
 *
 * Checking EVERY panel, not just the subset a nav section would render, is the whole point:
 * an optional/hub-tab/internal panel the role can still see — most commonly one of the several
 * `perm:null` panels this registry already has ('about', 'workflow', 'troubleshoot', 'sage',
 * 'kb', 'forms-library', 'forms-print', 'role-explainer', 'quick-capture', 'email-digests',
 * 'report', 'task-queue' — none of these are gated by a role's perm key at all, so a plain
 * role-template narrowing never hides them) — would still be reachable from elsewhere in
 * App.js's render path (onOpenModal, a route panel) even though it would never show up as a
 * sidebar NAV entry. A caller who only scanned `kind:'nav'` entries would wrongly call this
 * person "restricted" while they could still open a dozen other panels by URL or button.
 *
 * Always false for a user with no matching Time Off panel access at all — restriction to
 * nothing is not the same thing as restriction to Time Off only.
 *
 * Today this is false for every one of this app's real role templates (DEFAULT_ROLES,
 * src/engine/permissions.js), because panel_access_overrides has zero live rows as of this
 * writing AND several panels above carry `perm:null`, so every role can already see at least
 * one panel besides Time Off with no override involved at all. It only starts returning true
 * once a real, deliberately narrow override row set (or an equivalently narrow custom role) denies
 * every one of those too. See
 * src/__tests__/dispatch-minimal-timeoff-shell-2026-12-06.test.js for the proof that this stays
 * false for every real role template today, so the minimal shell this function gates
 * (src/app/shell-minimal.js) never activates for an existing user. */
export function isRestrictedToTimeOffOnly(sees) {
  if (typeof sees !== 'function') return false;
  const timeOff = PANEL_BY_ID['time-off'];
  if (!timeOff || !sees(timeOff)) return false;
  // 'account-setup' (the new-sign-up splash) is ignored: a Time-Off-only lockdown written BEFORE that panel existed has
  // no DENY row for it, and a user who also sees only that splash is still, for every practical purpose, Time-Off-only.
  return PANELS.every(p => p.id === 'time-off' || p.id === ACCOUNT_SETUP_PANEL_ID || !sees(p));
}

export const ACCOUNT_SETUP_PANEL_ID = 'account-setup';

/** True when the viewer's ENTIRE visible panel surface is the Account Setup splash and nothing else -- i.e. a brand-new
 *  sign-up (role `manager`, bundle B24 only). App.js renders the splash INSTEAD of the real sidebar/topbar/Home for this
 *  person, so no data tile, store list or panel is ever mounted for an account that has no real role yet. Checked AFTER
 *  isRestrictedToTimeOffOnly: someone who ALSO holds a per-person Time Off ALLOW gets the Time Off shell, exactly as today.
 *  Pure; always false when the splash itself is not visible. */
export function isRestrictedToAccountSetupOnly(sees) {
  if (typeof sees !== 'function') return false;
  const splash = PANEL_BY_ID[ACCOUNT_SETUP_PANEL_ID];
  if (!splash || !sees(splash)) return false;
  return PANELS.every(p => p.id === ACCOUNT_SETUP_PANEL_ID || !sees(p));
}

/** The role of every uninvited sign-up -- the only role the Account Setup splash is ever for. */
export const UNASSIGNED_SIGNUP_ROLE = 'manager';

/** App.js's whole Account Setup decision as one pure function, so the call site is testable with real inputs instead of string
 *  checks. `viewAsActive` = an admin/owner is previewing a role ("View as Manager"): the standalone splash has no top bar and
 *  therefore no exit control, so it must NEVER take over a preview -- the normal shell (which carries the view-as exit) renders.
 *  Backstop for the unassigned sign-up role: when `roleId` is that role and it sees NO panel other than the splash -- including
 *  seeing nothing at all (a hand-edited/blank bundle list, a DENY or hold on the splash itself) -- it still gets the splash,
 *  because the normal shell's Home renders regardless of panel visibility and would show an unvetted person the dashboard. */
export function shouldRenderAccountSetupSplash({ sees, viewAsActive = false, timeOffOnly = false, roleId = null } = {}) {
  if (viewAsActive || timeOffOnly) return false;
  if (isRestrictedToAccountSetupOnly(sees)) return true;
  if (roleId !== UNASSIGNED_SIGNUP_ROLE || typeof sees !== 'function') return false;
  return PANELS.every(p => p.id === ACCOUNT_SETUP_PANEL_ID || !sees(p));
}

/** The role App.js runs under once the signed-in user's own profile read has settled. A real profile row wins. Anything else --
 *  no row, an error, an outage -- fails CLOSED to the new-sign-up role for a real signed-in user on a real host, instead of
 *  staying on the local-dev 'admin' convenience default (which paints the full admin shell for someone nobody has vetted).
 *  `localhost` keeps the dev behavior (AuthGate bypasses auth there). A signed-in admin whose read blinks sees the splash until
 *  a reload: that is the price of never defaulting an unreadable identity to admin. */
export function roleAfterProfileRead({ data, error, current, localhost = false }) {
  if (data?.role) return data.role;
  if (localhost) return current;
  return UNASSIGNED_SIGNUP_ROLE;
}
