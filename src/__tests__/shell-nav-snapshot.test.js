// @ts-nocheck
// Dispatch #54 Job A wired shell.js's AppSidebar to read label/icon/perm from panel-registry.js
// as a pure refactor (nav rendered identically). Job B adopted section-driven rendering for
// real: AppSidebar now iterates SECTIONS + panelsForSection() instead of a hand-built literal
// list, and the owner's regroup decisions (memory/dispatch54-job-b.md) landed as section: edits
// -- so THIS baseline is the real visual change Job B intentionally ships (Visit Readiness/
// Graded Visits -> Operations; Calendar/Events & Tags/Event Impact folded into Planning behind
// the hub, in the owner's own stated order; a new Inventory & Food Cost section; Forms Library/
// Printable Forms -> Forms; Org Summary/Rankings -> Reports). A test only asserting the
// registry's own shape (panel-registry.test.js) would pass unchanged even if shell.js never
// picked up any of this -- this one renders the actual consumer via react-dom/server (no jsdom
// needed for static markup) and asserts the exact ordered text content.
import { describe, it, expect } from 'vitest';
import * as React from 'react';
import ReactDOMServer from 'react-dom/server';
import { PANEL_BY_ID, SECTIONS } from '../app/panel-registry.js';

// AppSidebar reads window.innerWidth/addEventListener at mount and performance.now() for a
// render-time instrumentation mark -- neither exists in vitest's node environment.
global.window = global.window || {
  innerWidth: 1200, addEventListener(){}, removeEventListener(){}, dispatchEvent(){},
};
global.performance = global.performance || { now: () => 0 };

const { AppSidebar } = await import('../app/shell.js');

const h = React.createElement;

// Every visible text node in DOM order, full permissions + betaMode off (so both the regular
// sections AND ⚗ Test Kitchen render), no optional panels shown (panelVis:{}) and no stores
// (so the Needs Attention badge is 0 -- deterministic, no badge span rendered).
function renderNavTexts(permFn) {
  const props = {
    view: 'command', setView: () => {}, selStore: 'X', stores: [], ds: {},
    // navStyle:'classic' (2026-10-07 nav regroup pilot) -- this whole file's purpose predates
    // and is unrelated to the new grouping; it asserts the flat registry-driven render (Test
    // Kitchen/permission gates/promotion mechanics), which v2's default would collapse behind a
    // closed "🔷 Deep Dive" toggle and hide from a flat text dump. v2's own behavior has its own
    // dedicated test file (nav-regroup-v2.test.js).
    settings: { districtName: 'Test', navStyle: 'classic' }, onOpenModal: () => {}, onLoadFiles: () => {},
    onSaveSession: () => {}, onRestoreSession: () => {}, loadMsg: '', perm: permFn || (() => true),
    betaMode: false, panelVis: {}, initialCollapsed: false,
    // Card 10 (2026-12-15): the footer's 'v<version>' line is admin/developer-only now. This file
    // snapshots the admin/developer chrome (it ends in 'v—'); a non-admin's footer has no version
    // line and is asserted in dispatch-third-check-card10-dev-detail-2026-12-15.test.js.
    canSeeDevDetail: true,
  };
  const html = ReactDOMServer.renderToStaticMarkup(h(AppSidebar, props));
  return html.replace(/<[^>]+>/g, '|').split('|')
    .map(s => s.trim().replace(/&amp;/g, '&'))
    .filter(Boolean);
}

// Captured 2026-08-21, from the section-driven render immediately after Job B landed, then
// re-captured the same day for dispatch #55 Part A: the ONLY change was the LifeLenz Bridge ->
// Recommended WFM Forecast Adjustments rename (notes-67-queue.md:82, dispatch-54.md:149).
// proj/lfz-gap/lifelenz-bridge's section: corrections (planning/scheduling -> forecasting) and
// the section's own label rename (Forecasting -> Forecasting and Labor Projections) are BOTH
// inert here -- all ten forecasting-section members stay kind:'test-kitchen', so the section
// still renders no header, and Test Kitchen (kind-driven, not section-driven) is unaffected by
// a section: edit. That is Part A's whole point: metadata becomes truthful with zero nav motion.
// Re-captured again 2026-08-24 for dispatch #105's correction: the SAME panel (lifelenz-bridge)
// renamed a second time, "Recommended WFM Forecast Adjustments" -> "MBI vs LifeLenz Accuracy"
// -- owner-confirmed replacing the earlier "Forecast Reconciliation" proposal -- as the tool grew
// a real date-range control plus a genuine backward-looking accuracy view. Only that one label
// text changed; position (tkOrder 11, still kind:'test-kitchen') is untouched.
// Re-captured again 2026-08-24 for dispatch #106 Phase B: fcst-accuracy ("Forecast Accuracy")
// and lifelenz-bridge ("MBI vs LifeLenz Accuracy") merged into one new test-kitchen entry,
// forecast-reports ("Forecast Reports", tkOrder 5 -- fcst-accuracy's old slot). Both former
// entries flipped to kind:'hub-tab', which renders NOWHERE in the sidebar (same as
// sched-summary/labor-analytics), so their old labels/icons ('Forecast Accuracy', 🌉/'MBI vs
// LifeLenz Accuracy') drop out of this snapshot entirely, replaced by one 'Forecast Reports'
// entry at Test Kitchen's tkOrder-5 slot.
// Re-captured again 2026-08-25 for dispatch #123: 'Crew Schedule' (Crew Schedule Lookup) added
// as a new kind:'nav', section:'people', route:true entry -- lands first in the People section
// (PANELS' declaration order is alphabetical by id, and 'crew-schedule' sorts before
// 'perf-reviews'/'security'). Re-captured again same day for dispatch #125's RBAC re-decision:
// perm flipped from 'security.view' to 'analytics.store' (ordinary panel RBAC, once the panel
// stopped gating on an identity reveal) -- text content unaffected, only the permission-gate
// tables below change.
// Re-captured again 2026-08-25 for dispatch #140 item 1: 'sched-retention' (Training Retention)
// moved from a standalone kind:'nav' sidebar entry into the Scheduling & Labor hub as a tab
// (kind:'hub-tab', same demotion #106 did for fcst-accuracy/lifelenz-bridge) -- 'Training
// Retention' and its unique 🎓 icon drop out of the sidebar snapshot entirely, same as
// 'sched-summary'/'labor-analytics' render nowhere today.
// Re-captured again 2026-08-25 for dispatch #138: 'time-punches' (Time Punches) added as a new
// kind:'nav', section:'people', route:true entry, companion to 'crew-schedule'. It lands LAST in
// the People section -- panelsForSection() preserves PANELS' declaration order, and 'time-punches'
// is declared alphabetically after 'targets-editor'/'task-queue' (i.e. after 'security', the
// section's other two nav members), not adjacent to 'crew-schedule'.
// Re-captured again 2026-08-28 for dispatch #188, #189, #190 and #191, landing together:
// 'fob-eom' (End of Month) converted from a standalone kind:'nav'/route:true entry to
// kind:'internal' (folded into Food Cost as an EOM mode, dispatch #188); 'count-cycle' (Count
// Cycle) converted from a standalone kind:'nav'/route:true entry to kind:'hub-tab' (folded into
// Inventory Control as a tab, dispatch #189) -- same demotion #106/#140 did for fcst-accuracy/
// lifelenz-bridge/sched-retention; 'leader-one-pager' (Leadership One-Pager) retired entirely
// (folded into Above-Store One-Pager behind a Rollup/Leadership scope selector, dispatch #190);
// and 'calendar-manager' ('Calendar', 📅) merged into Events & Tags as a Calendar mode (App.js's
// EventsAndTagsPanel) and flipped to kind:'internal' (dispatch #191). All four drop out of this
// snapshot entirely; their shared icons (📋 for the first three) stay in the DOM via other
// owners (Graded Visits/Performance Reviews), just not via any of these labels any more.
// Events Phase 3 (a), 2026-09-04: EventsAndTagsPanel itself was later retired (src/views/
// events-panel.js's EventsPanel absorbed it), 'events' relabeled "Events & Tags" -> "Events" and
// flipped route:true, and 'event-impact' folded in the same way calendar-manager was in #191 --
// flipped to kind:'internal'. Planning is two links now (hub · Events), not three.
// Re-captured 2026-08-28 for dispatch #196: the former single 'help' entry (Admin section,
// '?' icon) split in two, BOTH now under a real 'Help' section header (SECTIONS has always
// declared this section id -- it just had zero members until now, an inert-section pattern
// CLAUDE.md's kind/section rule flags). 'Workflow' (was 'help', same "Workflow Guide" modal
// content, new '🧭' icon) and 'Troubleshooting' (genuinely new panel, inherits the old '?'
// icon) render together right after Forms, in that order -- the section sits where SECTIONS
// declares it (right before Admin), and Forms is the section immediately before it that
// actually renders anything (Forecasting/Intelligence between them are both all-hidden/
// all-test-kitchen, same as before this dispatch). Admin loses its '?'/'Help' pair, since
// 'help' no longer has a section:'admin' member.
// Re-captured again 2026-08-28 for dispatch #194: 'feature-requests' ('Feature Requests', 💡)
// retired entirely -- merged into Task Queue with a `type` field (harvest-then-remove, per the
// owner's 2026-08-10 decision). 💡 had no other owner, so both the label and the icon drop out
// of this snapshot; 'Task Queue'/'⚡' stays exactly where it was (same id, same slot).
// Re-captured again 2026-08-28 for dispatch #197: 'time-punches' ('Time Punches', 🕐) merged into
// 'crew-schedule' (Crew Schedule Lookup) as a Punches tab (owner, live in session: "Crew Schedule
// and Time punches can be merged to same page also"). kind:'nav' -> kind:'internal', so the
// People section loses this entry entirely -- 🕐 had no other owner, so both the label and the
// icon drop out of this snapshot, same "harvest, no other icon claims it" shape as #194's 💡
// above. 'Crew Schedule'/'🗓' (People section) is unchanged -- same id, same slot, now a
// Schedule/Punches tab strip internally.
// Re-captured again 2026-08-28 for dispatch #202: 'eom-summary' ('EOM Supervisor', 📊) folded
// into the Inventory Control hub as a Supervisor Rollup tab, kind:'nav' -> kind:'internal', same
// demotion #189 gave 'count-cycle' above. 'EOM Supervisor' drops out of the Operations section
// entirely -- Operations is now just the 3PO Delivery/Graded Visits/Promo/Guest Voice/Visit
// Readiness five, all analytics.store. Its 📊 icon stays in the DOM via Org Summary
// (operator-summary, still kind:'nav') and LifeLenz Gap (still kind:'test-kitchen'), neither
// affected by this retirement -- same "shared icon, other owner survives" shape as #188/#189's
// own 📋 note above.
// Re-captured again 2026-08-28 for dispatch #203 (landed same session as #202 above, on top of
// its Operations-section change): 'ranking' relabeled 'Rankings' -> 'Leaderboards' (Reports
// section, unchanged slot) now that it covers all three merged questions. 'top-bottom'
// ('Top/Bottom Performers', 🏆, Test Kitchen) is RETIRED (kind:'test-kitchen' -> kind:'internal',
// folded into 'ranking' as a mode) -- both the label and its 🏆 drop out of ⚗ TEST KITCHEN
// entirely (🏆 is still present once, on Leaderboards in the Reports section, from 'ranking'
// itself -- same "harvest, no other icon claims it in THIS section" shape as #194/#197's drops).
// Re-captured again 2026-09-05 for the new Trend Explorer panel (owner-requested, memory/
// project-trends-panel.md): a brand-new kind:'nav', section:'analytics', route:true, perm:
// 'analytics.store' entry, declared after 'task-queue' -- so it lands last in the Analytics
// section, right after Task Queue, same "declaration order = render order" rule as every other
// recapture note above.
// Re-captured again 2026-09-07 for the new Store Assessments panel (Staged Experiments / Risk
// Tracking backlog, memory/backlog-open-2026-09-06.md §12): a brand-new kind:'test-kitchen',
// section:'operations', route:true, perm:'analytics.store' entry, tkOrder:14 -- lands LAST in
// ⚗ TEST KITCHEN, right after Opportunity $ (tkOrder:13), sorted by tkOrder not declaration
// order (testKitchenPanels()'s own sort, see panel-registry.js).
// Re-captured again 2026-09-14 for the new Performance Trends panel (owner request -- Current
// MTD/last month/two-months-back store-level report, reusable across metrics): a brand-new
// kind:'test-kitchen', section:'analytics', route:true, perm:'analytics.district' entry,
// tkOrder:15 -- lands LAST in ⚗ TEST KITCHEN, right after Store Assessments (tkOrder:14).
// Re-captured again 2026-09-19 (backlog survey candidate #2, "Save/Restore Session -- relocate
// in nav"): 'Save Session'/'Restore Session' dropped from the bottom of this list entirely.
// They were two bare navItem() calls tacked on after the SECTIONS/Admin render loop with no
// panel-registry.js id/section/perm -- exactly the dangling end-of-list pattern the section:
// rule exists to prevent, and 'Save Session' duplicated a home it already had (ProfileMenu's
// account-icon dropdown, 'Save session to file'). Both actions now live ONLY in ProfileMenu
// (shell.js) -- 'Restore session from file' added there as a new item right after the existing
// Save one, so Restore finally has a real home instead of none. Neither action is a modal/route
// panel, so neither belongs in panel-registry.js's PANELS array; ProfileMenu was already the
// established home for this exact class of action (theme toggle, Load files, Workflow guide).
// Re-captured again 2026-09-25 (notes-67-queue.md §1, owner decisions on the IA reorg planning
// pass, PR after the 2026-09-25 backlog correction): 'Above-Store One-Pager'/'My Reports'/'Store
// One-Pager' moved section:'analytics' -> section:'reports' (owner: "yes move all three"),
// landing in declaration order (above-store < my-reports < one-pager < operator-summary <
// ranking by id) right before the section's existing 'Org Summary'/'Leaderboards' pair --
// Reports now reads Above-Store One-Pager, My Reports, Store One-Pager, Org Summary,
// Leaderboards. 'Performance Reviews' moved section:'people' -> a brand-new section:'hr' (owner:
// "new HR section") -- SECTIONS declares 'hr' immediately after 'people', so a new 'HR' header +
// 'Performance Reviews' now renders right after People's remaining two members (Crew Schedule,
// Security) and right before Analytics. Icons: 📄 (Above-Store One-Pager) and 🗂 (My Reports)
// keep their sole ownership in their new slot -- neither was shared with anything else in
// Analytics or Reports. 📋 (Performance Reviews) is still shared with Graded Visits
// (Operations) and fob-eom's old un-rendered claim -- unaffected, per the established
// "icon has another owner" reasoning used throughout this file's own history above.
// 2026-10-15: 'Pay Rate History' (owner request, perm payroll.view) is a brand-new People
// entry, landing right after 'Crew Schedule' (declaration order in panel-registry.js) and
// before 'Security'. Its 💰 icon is shared with 'Opportunity $' (Analytics, perm
// analytics.district) -- see that permission's own updated note in HIDDEN_WHEN_DENIED below.
// Same day: 'Loss Prevention Summary' (Reports redesign Phase 2 proof-of-concept, perm
// analytics.store) is a brand-new Reports entry, landing right after 'Above-Store One-Pager'
// (declaration order again). Its 🛡️ icon is shared with 'Visit Readiness' -- same permission
// on both, so no new "icon has another owner" complication (see HIDDEN_WHEN_DENIED below).
// 2026-10-16 (Reports redesign Phase 3): 'My Reports' relabeled 'Reports Hub' -- the id/perm/
// icon/route are all unchanged (it now opens the categorized Reports Hub, which embeds the old
// My Reports picker as its own tab), only the sidebar label text changed. NOT labeled bare
// 'Reports' -- that string is already this entry's own section header text (see
// panel-registry.js's own comment on this entry for why that collision matters: a denied
// permission hiding only the nav item would otherwise be invisible in this very snapshot, since
// the section header's "Reports" stays rendered either way). HIDDEN_WHEN_DENIED's
// 'analytics.dashboard' entry below updated to match.
// Same day (Reports redesign Phase 4): 'Custom Report Builder' (🧩, perm analytics.store) is a
// brand-new Reports entry, landing right after 'Loss Prevention Summary' (declaration order).
// Its icon is not shared with anything else currently rendered in this snapshot.
// Same day (Reports redesign Phase 5, owner request "let's do them all"): six more Reports
// entries land right after 'Custom Report Builder' (declaration order in panel-registry.js) --
// 'Controls ↔ Food Cost Linkage' (🔗), 'Weather Impact' (🌦️), 'Price Change Impact' (🎚️),
// 'Item Velocity' (🔥), 'Channel Mix' (🔀), 'Labor Opportunity Cost' (⏱️). Every one of those six
// icons was confirmed unused anywhere else in panel-registry.js before being picked, so none
// needs the "icon has another owner" treatment either in this array or in HIDDEN_WHEN_DENIED
// below.
// 2026-11-05: the standalone 'HR' section (added 2026-09-25) merged back into 'People',
// relabeled 'People & HR' (owner: "Merge them is fine" -- both sections had sat thin: HR had
// only Performance Reviews, People had three members that didn't obviously belong together
// either). 'HR' drops out of EXPECTED entirely as its own header text; 'Performance Reviews'
// (now section:'people', same perm:'reviews.view', unchanged icon/route) renders in its PANELS
// declaration-order slot among the section's other nav members -- between 'Pay Rate History'
// and 'Security' (perf-reviews is declared earlier in panel-registry.js than security; see
// panelsForSection()'s declaration-order contract, exercised throughout this file's own
// history) -- NOT appended after them as it visually was when 'HR' was a separate, later-
// rendered section. Same pass fixed 'skills-matrix''s inert section:'people' tag (a Scheduling
// hub tab, confirmed via App.js's own modal router, never rendered under People) to
// section:'scheduling' -- no visible effect here, since kind:'hub-tab' already rendered nowhere
// in this snapshot either way.
// 2026-11-10 (task #90): 'YoY Trends' (new kind:'test-kitchen', perm:'analytics.district',
// tkOrder:19) landed in the Test Kitchen list by tkOrder. ('Layout Planner', tkOrder:18, sat
// right before it until its own 2026-11-17 promotion out of Test Kitchen into main nav.)
// Its calendar icon already has another owner (the perm:null 'Date-Range Report' entry, which
// renders regardless of any permission denial) -- see HIDDEN_WHEN_DENIED's 'analytics.district'
// entry below, which only gains the new label, not the icon.
// 2026-12-09: Time Off promoted out of Test Kitchen (kind:'test-kitchen' -> kind:'nav', the
// usual one-field flip -- owner: going live to a lot of people soon). Its section was always
// 'people' (set from day one per the standing promotion rule), so '📅'/'Time Off' now renders
// in declaration order right after 'Pay Rate History' instead of at the tail of the Test
// Kitchen block. Test Kitchen's own census drops from 16 to 15 (see the two ratchet tests below).
// 2026-12-14: Time Off pulled back OUT of People & HR (owner request: move it "to the top
// underneath Home and district view as its own persistent item on the sidebar navigation") --
// section:'pinned' now (panel-registry.js), which shell.js renders directly, right after
// 'District View' and before the 'Daily' section header, with no section label of its own
// (same plain-item treatment as 'Home'/'District View', not a collapsible section member).
// '📅'/'Time Off' moves from its old slot inside 'People & HR' (between 'Pay Rate History' and
// 'Performance Reviews') to right after '⊞'/'District View'.
// Re-captured again 2026-12-13 for dec-panel-readiness-promotions/-renames: 5 panels promoted
// kind:'optional' -> kind:'nav' (owner review) -- 'priority-brief' (Notifications), 'gm-brief'
// (Reports), 'district-lens'/'why-engine' (Analytics/Analysis -- 'why-engine' also populates a
// brand-new 'Analysis' section header, previously all-hidden), 'aiscan' (Intelligence --
// likewise a brand-new section header). 7 straight relabels, same slot each: 'Date-Range Report'
// -> 'Daily Performance Scorecard', 'Loss Prevention Summary' -> 'Controls Summary', 'Spot-Check
// Ruler' -> 'Weekly Inventory Check', 'Inventory' -> 'On-Hand and Product Usage', 'Forecast
// Brief' -> 'Performance Brief (AI)', 'Market Intelligence' -> 'Market Intelligence (AI)',
// 'Signals' -> 'Intelligence Signals (AI)', 'Anomaly Scan' -> 'Historical Sales Anomaly
// Scanner', 'Why Engine' -> 'What Happened?'. An 8th relabel landed later the same day once the
// owner corrected a wrong initial guess at which panel item 4 of the rename batch meant: 'FOB
// Reference Table' -> 'Projections Trend' (owner: "directly tied to monthly projections I
// upload... look at the metrics in the dropdown, they are identical and in order" -- matches
// fob-reference-table's own 16-metric dropdown and pre-existing "target-SETTING aid" guide text,
// not fob-eom/targets-vs-actual, which were the wrong guesses).
// Re-captured a third time the same day for the Store Compare cross-domain rebuild (owner: "go
// with making it cross domain") -- 'compare' promoted kind:'optional' -> kind:'nav'/route:true,
// so '⇄ Store Compare' now renders unconditionally in Analytics, in declaration order (ahead of
// the other same-day promotions below it in panel-registry.js).
// 2026-12-29: 'Access Log' promoted out of Test Kitchen (owner request) -- now in Admin.
const EXPECTED =['M','Meridian','Test','⌂','Home','⊞','District View','Time Off','Daily','🔴','Needs Attention','⚡','Daily Activity Feed','☀️','Daily Brief','🧭','Curated Home','🏪','My Store Today','📍','My Patch','📅','Daily Performance Scorecard','Notifications','🎯','Priority Actions','📧','Email Digests','Reports','🗂','Reports Hub','📄','Above-Store One-Pager','🛡️','Controls Summary','🧩','Custom Report Builder','🔗','Controls ↔ Food Cost Linkage','🌦️','Weather Impact','🎚️','Price Change Impact','📋','Location Dossier','🔥','Item Velocity','🔀','Channel Mix','⏱️','Labor Opportunity Cost','🧾','Cash Variance Pattern','📋','Projections Trend','🎯','Targets vs Actual','⏱️','DT OEPE w/o Parked','🕐','OEPE w/o Parked by Daypart','📋','Weekly Inventory Check','🍟','Conversion Efficiency Ratio','🛢️','Oil Efficiency','📄','Store One-Pager','📊','Org Summary','🏆','Leaderboards','🗓','Weekly Count Status','Planning','🎯','Planning','◷','Events','🚀','Launch Planner','Operations','🛵','3PO Delivery','📋','Graded Visits','📮','Customer Complaints','🗺️','Layout Planner','📋','Equipment Results','🎟️','Promo / Discount ROI','💬','Guest Voice','🛡️','Visit Readiness','Inventory & Food Cost','📦','Inventory Control','🥗','Food Cost','📦','On-Hand and Product Usage','Scheduling & Labor','🗓','Scheduling','People & HR','🗓','Crew Schedule','💰','Pay Rate History','📋','Performance Reviews','🔒','Security','Analytics','🔭','Performance Brief (AI)','⇄','Store Compare','🌐','District Lens','🚗','DT Speed of Service','📰','Local News','🗺','Market Intelligence (AI)','💰','Opportunity $','‼','Log Something','🧠','SAGE','📡','Intelligence Signals (AI)','⚡','Task Queue','📊','Performance Trends','📈','Trend Explorer','Analysis','🔬','What Happened?','Forecasting and Labor Projections','◎','DI Calibration','▦','Projections','◑','Proj vs Actuals','Forms','✅','Form Completions','🗂','Forms Library','🖨','Printable Forms','📝','Digital Checklists','Intelligence','🔍','Historical Sales Anomaly Scanner','Tools','👨‍💼','GM Letters','💲','Pricing Engine','Help','🧭','Workflow','?','Troubleshooting','🧭','What You Can Do','📜','Terms & Privacy','📖','Knowledge Base','👤','My Settings','⚗ TEST KITCHEN','🎯','Forecast Models','🎯','Forecast Reports','⚡','DI Compare','📐','Fcst Reference','🔬','Forecast Audit','🗒️','Store Assessments','⭐','Review Forms','📅','YoY Trends','🧭','Daily Review','🍔','Food Safety Checklists','🧾','Delivery Reconciliation','🧮','Composite Indices','🚨','Forecast Exceptions','🏅','Bonus Scoreboard','Admin','ℹ️','About','🪪','Access Log','🗄','Data Manager','🔍','Metric Lineage','🧩','Panel Manager','⚙','Organization Settings','📡','Stream Health','No data','v—'];

// Part A's verification bar (tighter than Job B's): the nav must be IDENTICAL to the pre-Part-A
// baseline except for exactly one lost label and one gained label. Frozen here so the diff is
// asserted directly rather than left implicit in EXPECTED's equality above.
const PRE_PART_A_LABEL = 'LifeLenz Bridge';
const POST_PART_A_LABEL = 'MBI vs LifeLenz Accuracy';

describe('AppSidebar renders the section-driven nav (dispatch #54 Job B)', () => {
  it('produces the exact post-regroup text content, in order', () => {
    expect(renderNavTexts()).toEqual(EXPECTED);
  });

  it('the Planning section is exactly two links, hub first -- not five exploded tabs (dispatch #191 folded Calendar in; Events Phase 3 (a), 2026-09-04, folded Event Impact in too)', () => {
    const texts = renderNavTexts();
    const start = texts.indexOf('Planning'); // the section header
    const slice = texts.slice(start, start + 5);
    expect(slice).toEqual(['Planning', '🎯', 'Planning', '◷', 'Events']);
  });

  it('Inventory & Food Cost holds all six named panels -- three real nav entries plus End of Month (internal) and Count Cycle (hub-tab) and Product Mix (reachable once enabled)', () => {
    // Dispatch #188 -- fob-eom dropped out of the sidebar: still section:'inventory-food-cost'
    // (truthful per CLAUDE.md's "section: must be truthful even when nothing renders it" rule)
    // but kind:'internal' now, not kind:'nav' -- it's reachable only via Food Cost's own EOM
    // mode / the ?panel=fob-eom redirect, never its own sidebar entry.
    // Dispatch #189 -- count-cycle dropped out of the sidebar too: kind:'hub-tab' (same
    // "section stays truthful even though nothing renders it" rule), reachable only via
    // Inventory Control's Count Cycle tab.
    const invFoodCost = ['fob-analysis', 'fob-eom', 'eom-dashboard', 'count-cycle', 'inventory', 'pmix']
      .map(id => PANEL_BY_ID[id].section);
    expect(invFoodCost.every(s => s === 'inventory-food-cost')).toBe(true);
    expect(PANEL_BY_ID['fob-eom'].kind).toBe('internal');
    expect(PANEL_BY_ID['count-cycle'].kind).toBe('hub-tab');
    // Only pmix stays kind:'optional' (Panel Manager toggle) -- the other three (fob-analysis,
    // eom-dashboard, inventory) are ordinary always-visible nav entries, confirmed present in
    // the rendered text above.
    // 'Inventory' -> 'On-Hand and Product Usage' 2026-12-13 (dec-panel-readiness-renames item 8,
    // owner's own suggestion) -- same panel (id:'inventory'), new label only.
    const texts = renderNavTexts();
    for (const label of ['Food Cost', 'Inventory Control', 'On-Hand and Product Usage']) {
      expect(texts).toContain(label);
    }
    // Neither End of Month nor Count Cycle has its own sidebar entry any more -- both reachable
    // only via their respective host panel's mode/tab.
    expect(texts).not.toContain('End of Month');
    expect(texts).not.toContain('Count Cycle');
  });
});

// ── Permission dimension ─────────────────────────────────────────────────────
// The snapshot above renders with perm:()=>true, so it CANNOT see a permission gate being
// dropped -- a nav item that should vanish for a GM would still render identically under full
// access and the test would stay green. So: for each permission the registry uses, deny exactly
// that one and assert the exact SET of text nodes that disappear. Re-captured 2026-08-21
// alongside the Job B baseline above (same external-oracle render, not derived from the code it
// checks).
//
// Two permissions legitimately hide nothing in the sidebar (analytics.ai, analytics.labor) --
// they gate panels reached elsewhere. Empty arrays record that on purpose; if one of them
// suddenly starts hiding a nav item, that is a real change worth failing on.
//
// Note the sets are text nodes, not panels: an icon shared with a still-visible item does not
// disappear. Job B changed one of these on purpose -- 📦 no longer disappears when
// analytics.district is denied, because 'Inventory' (perm analytics.store, unaffected) now also
// renders and shares that icon with 'Inventory Control' (perm analytics.district). Before Job B,
// 'Inventory' had no sidebar entry at all, so this collision didn't exist.
const HIDDEN_WHEN_DENIED = {
  // 2026-12-13: 'aiscan' and 'why-engine' promoted kind:'optional' -> kind:'nav' (dec-panel-
  // readiness-promotions), both perm analytics.ai. Both also populate a section header that was
  // previously all-hidden -- 'Intelligence' (aiscan alone) and 'Analysis' (why-engine alone) --
  // so denying analytics.ai now empties both sections and their headers vanish too (same "fully
  // empty -> header vanishes" shape 'Operations'/'Scheduling & Labor' already demonstrate
  // elsewhere in this map). Neither icon joins: '🔍' (aiscan) is also owned by 'metric-lineage'
  // (perm:null, always renders); '🔬' (why-engine) is also owned by 'Forecast Audit' (perm
  // analytics.forecasting, a different permission) -- see that entry's own updated note.
  'analytics.ai': ['Analysis', 'Historical Sales Anomaly Scanner', 'Intelligence', 'What Happened?'],
  // '🧭' deliberately excluded here -- shared with Workflow's own icon (Help section), which has
  // a different perm and stays visible when analytics.brief alone is denied.
  // 'Forecast Brief' -> 'Performance Brief (AI)' 2026-12-13 (dec-panel-readiness-renames item 7).
  'analytics.brief': ['Daily Brief', 'Curated Home', 'My Store Today', 'My Patch', 'Performance Brief (AI)', '☀️', '🔭', '🏪', '📍'],
  // dispatch #191 (2026-08-28): 'Calendar' dropped out of this list -- calendar-manager is
  // kind:'internal' now (merged into Events & Tags), no longer a sidebar entry to hide at all.
  // Events Phase 3 (a), 2026-09-04: 'Event Impact'/'📈' dropped the same way -- event-impact is
  // kind:'internal' now too (merged into Events as an Impact pill), nothing left to hide.
  // 2026-10-16: label changed 'My Reports' -> 'Reports Hub' (Phase 3) -- same id/perm, text node only.
  'analytics.dashboard': ['Reports Hub'],
  // dispatch #202 (2026-08-28): 'EOM Supervisor' dropped out -- kind:'internal' now, renders
  // nowhere in the sidebar regardless of permission, so an analytics.district denial can't hide
  // text that was never rendered in the first place. 📊 stays absent from this list (unchanged --
  // it was never here even when EOM Supervisor carried it, since LifeLenz Gap, perm
  // analytics.forecasting, always kept it rendering under an analytics.district-only denial).
  // dispatch #203 (2026-08-28, same session) ALSO dropped 'Top/Bottom Performers' from this list
  // -- top-bottom is kind:'internal' now (merged into 'ranking'/Leaderboards as a mode), no longer
  // a sidebar entry to hide at all (same "renders nowhere in the sidebar any more" shape as
  // fob-eom/count-cycle/time-punches/eom-summary above).
  // 2026-09-14: 'trend-report' (Performance Trends) added as a new perm:'analytics.district'
  // test-kitchen panel -- its label joins this list. Its icon ('📊') does NOT, because 'lfz-gap'
  // (LifeLenz Gap, perm analytics.forecasting, unaffected by this denial) already shares it, the
  // same "icon has another owner" reasoning as the 📦/Inventory note above this map.
  // 2026-09-28: 'Inventory Control' (eom-dashboard) dropped OUT of this list -- its own registry
  // perm widened 'analytics.district' -> 'analytics.store' (owner RBAC decision, "Narrower fix,
  // store specific at that level unless overridden in settings"), so an analytics.district-only
  // denial no longer touches it at all. It moves to the 'analytics.store' entry below instead.
  // 2026-10-15: '💰' dropped out of this entry -- 'Pay Rate History' (People section, perm
  // payroll.view, see its own new entry below) now also carries 💰, so denying
  // analytics.district alone no longer removes every 💰 text node (Opportunity $ keeps
  // rendering as its own separate denial, but the icon itself has a second owner now), same
  // "icon has another owner" shape as 📦/🏆 elsewhere in this map.
  // 2026-11-10: 'YoY Trends' (task #90) joins this list -- same perm:'analytics.district' tier
  // as 'Performance Trends'. Its calendar icon does NOT join: 'Date-Range Report' (perm:null)
  // already owns it and renders regardless of any permission denial.
  // 2026-12-06: '📊' joins this list for the first time -- lfz-gap (perm analytics.forecasting)
  // retired (owner decision, consolidated into lifelenz-bridge), and it was the only thing
  // keeping 📊 rendering under an analytics.district-only denial (see that permission's own
  // updated note above). Its two remaining owners, 'Org Summary' and 'Performance Trends', are
  // BOTH already perm analytics.district, so denying it now removes every 📊 text node too --
  // same "icon has another owner... until it doesn't" pattern this file already tracks for 🏆
  // (dispatch #77/#203) and 📦 (dispatch #189/2026-09-28).
  // 2026-12-13: 'district-lens' and 'priority-brief' promoted kind:'optional' -> kind:'nav'
  // (dec-panel-readiness-promotions), both perm analytics.district. 'District Lens' joins with
  // its icon '🌐' (unique, confirmed via panel-registry.js grep). 'Priority Actions' joins
  // without its icon '🎯' -- 'planning' and 'targets-vs-actual' (both perm analytics.store,
  // kind:'nav', unaffected by this denial) already own it, same "icon has another owner" shape
  // this map uses throughout.
  'analytics.district': ['Above-Store One-Pager', 'District Lens', 'District View', 'Opportunity $', 'Org Summary', 'Performance Trends', 'Priority Actions', 'YoY Trends', '⊞', '🌐', '📊'],
  // dispatch #106 Phase B (2026-08-24): 'Forecast Accuracy' and 'MBI vs LifeLenz Accuracy' no
  // longer render as their own nav text at all (both are now kind:'hub-tab', which renders
  // nowhere in the sidebar) -- replaced by the merged 'Forecast Reports' entry. '🌉' had no
  // other owner so it drops out of this hidden-set entirely, not just off this one label.
  // 2026-12-05: 'Forecast Exceptions' (Forecasting Command Center Phase 2 "exception rail")
  // joins this list, same perm:'analytics.forecasting' tier as its siblings. Its icon ('🚨')
  // joins too -- no other panel owns it yet.
  // 2026-12-06: 'LifeLenz Gap' dropped out of this list -- lfz-gap retired (owner decision,
  // consolidated into lifelenz-bridge, see panel-registry.js's own comment on this id). Its
  // icon ('📊') was never in this list to begin with (its two owners, Org Summary and
  // Performance Trends, are both perm analytics.district, a different permission) -- see that
  // entry's own updated note below for what DID change there.
  // 2026-12-13: '🔬' drops out of this list -- 'why-engine' (promoted kind:'nav', perm
  // analytics.ai, a DIFFERENT permission) now also owns it alongside 'Forecast Audit' here, so
  // denying analytics.forecasting alone no longer removes every '🔬' text node (why-engine's
  // "What Happened?" keeps rendering). Same "icon has another owner" shape this map uses
  // throughout; see 'analytics.ai' below for where '🔬' moved.
  'analytics.forecasting': ['DI Calibration', 'DI Compare', 'Fcst Reference', 'Forecast Audit', 'Forecast Exceptions', 'Forecast Models', 'Forecast Reports', 'Forecasting and Labor Projections', 'Proj vs Actuals', 'Projections', '▦', '◎', '◑', '📐', '🚨'],
  'analytics.labor': [],
  // Dispatch #77 -- '🏆' dropped out of this list: it used to uniquely belong to 'Rankings' and
  // 'Record Days' (both perm analytics.store), so denying analytics.store removed every 🏆 text
  // node. Top/Bottom Performers (perm analytics.district) then also rendered with 🏆, so denying
  // ONLY analytics.store stopped removing the icon from the DOM -- the district-gated panel
  // still showed it.
  // Dispatch #203 (2026-08-28) REVERSES that: Top/Bottom Performers no longer has its own sidebar
  // entry at all (merged into 'ranking'/Leaderboards as a mode, kind:'internal'), so 🏆 is once
  // again uniquely owned by the single Leaderboards entry, perm analytics.store. '🏆' goes back
  // into this list, alongside the relabeled 'Leaderboards' ('Rankings' before this dispatch).
  // dispatch #123 (2026-08-25) briefly dropped '🗓' out of this list ('Crew Schedule' was gated
  // 'security.view' then, so 'Scheduling' alone kept the icon visible under an analytics.store
  // denial). Dispatch #125's RBAC re-decision (same day) moved 'Crew Schedule' to
  // perm:'analytics.store' too, so now BOTH 🗓-owning panels are gated by the same permission --
  // 🗓 (and 'Crew Schedule' itself) go back to disappearing when analytics.store is denied, same
  // as any icon with no other owner.
  // dispatch #134 (2026-08-25) added 'Training Retention' (perm analytics.store, unique 🎓 icon)
  // to the Scheduling & Labor section, joining this list; dispatch #140 item 1 (same day) moved
  // it into the hub as a kind:'hub-tab' tab, so it renders nowhere in the sidebar any more --
  // both 'Training Retention' and '🎓' drop back out, same as 'Sched Summary'/'Scheduling' (the
  // OTHER hub-tab siblings) never appeared here either.
  // dispatch #138 (2026-08-25) added 'Time Punches' (perm analytics.store, unique 🕐 icon) to the
  // People section, joining this list.
  // dispatch #188 (2026-08-28) dropped 'End of Month' from this list -- fob-eom is kind:'internal'
  // now (no sidebar entry of its own, folded into Food Cost as a mode), so denying
  // analytics.store no longer hides that text node; its shared 📋 icon stays (Graded Visits/
  // Performance Reviews still render it).
  // dispatch #189 (2026-08-28) converted 'Count Cycle' to kind:'hub-tab' (folded into
  // Inventory Control), same "renders nowhere in the sidebar any more" demotion as 'Training
  // Retention' above -- 'Count Cycle' also drops out of this list. Both landed together, so
  // this list loses both entries at once; the shared 📋 icon stays IN the DOM regardless
  // (Graded Visits and Performance Reviews carry it too, neither gated by analytics.store alone
  // -- Graded Visits IS, so 📋 was never removable by this denial in the first place; unaffected
  // either way).
  // dispatch #197 (2026-08-28) merged 'Time Punches' into 'Crew Schedule' as a Punches tab
  // (kind:'nav' -> kind:'internal') -- same "renders nowhere in the sidebar any more" demotion
  // as 'Count Cycle'/'Training Retention' above. Both 'Time Punches' and its unique 🕐 icon drop
  // out of this list; 'Crew Schedule' and 🗓 are unaffected (unique-owner reasoning already
  // covered by the dispatch #125 note above).
  // dispatch #202 (2026-08-28): 'Operations' (the section header itself) joins this list.
  // EOM Supervisor was the section's one non-analytics.store member -- with it gone, all five
  // remaining Operations members (3PO Delivery/Graded Visits/Promo/Guest Voice/Visit Readiness)
  // are perm:'analytics.store', so denying it now empties the section entirely and
  // panelsForSection()/renderSection() drop the header too, same "fully empty -> header vanishes"
  // behavior 'Scheduling & Labor' already demonstrates below (see the next test).
  // dispatch #203 (2026-08-28, same session) relabeled 'Rankings' -> 'Leaderboards' and added
  // '🏆' back into this list -- see the dispatch #77/#203 note above 'analytics.forecasting'.
  // 'Pricing Engine'/'💲' (dispatch #212, 2026-08-29) added -- kind:'test-kitchen',
  // perm:'analytics.store' (looser than 'Opportunity $'/'💰', which is analytics.district),
  // so it joins THIS hidden-set, same shape as every other analytics.store Test Kitchen
  // panel (e.g. 'Form Completions' above).
  // 'Trend Explorer'/'📈' (2026-09-05) added -- brand-new kind:'nav', perm:'analytics.store'
  // entry; 📈 has no other owner in the sidebar (event-impact, the icon's former other user, is
  // kind:'internal' now, see the analytics.brief note above), so it disappears entirely too.
  // 2026-09-07: 'Store Assessments' (perm analytics.store, unique 🗒️ icon) joins this list --
  // Test Kitchen panels are gated by the SAME perm() check as any other panel (betaMode is a
  // separate, additive gate, not a substitute for perm), so denying analytics.store hides it too.
  // 2026-09-28: 'Inventory Control' joins this list (perm widened from analytics.district, see
  // the analytics.district entry's own note above). Its icon 📦 joins too -- previously 📦 had
  // TWO owners (Inventory Control @ analytics.district, 'Inventory' @ analytics.store), so an
  // analytics.store-only denial never removed it (Inventory Control alone kept it rendering).
  // Now both owners share analytics.store, so denying it removes both text nodes AND the icon --
  // the same "icon has another owner... until it doesn't" pattern this file already tracks for
  // 🏆 (dispatch #77/#203 note above). This also empties 'Inventory & Food Cost' ENTIRELY under
  // this denial for the first time -- Food Cost/Inventory were already analytics.store, and
  // Inventory Control was the section's one surviving non-store member (see the analytics.store
  // denial test's own updated comment below); fob-eom/count-cycle/pmix render nowhere in this
  // perm:()=>true-but-optional-hidden baseline regardless of any perm. So the section header
  // joins this list too, same "fully empty -> header vanishes" behavior 'Operations'/'Scheduling
  // & Labor' already demonstrate.
  // 2026-10-15: 'Loss Prevention Summary' (Reports redesign Phase 2 proof-of-concept) joins
  // this list -- perm:'analytics.store', same as every other store-level operational report.
  // Its icon '🛡️' already has another owner (Visit Readiness) under this SAME permission, so
  // the icon stays in the list unchanged -- only the new label text is added.
  // 2026-10-16: 'Custom Report Builder' (Reports redesign Phase 4) joins this list the same
  // way -- perm:'analytics.store'. Its icon '🧩' does NOT join: Panel Manager already owns
  // '🧩' under a DIFFERENT permission (settings.view), so denying analytics.store alone leaves
  // that icon on screen (Panel Manager still renders) -- only the new label text is added.
  // 2026-10-16 (Reports redesign Phase 5): the six new base reports all share this exact
  // permission tier, so their labels AND icons all join this list -- each icon was confirmed
  // unused anywhere else in panel-registry.js, so there is no second owner to leave behind.
  // 2026-10-19: 'Oil Efficiency' (owner request, same program as Conversion Efficiency Ratio
  // above) joins the same way, perm:'analytics.store'. Its icon '🛢️' was confirmed unused
  // anywhere else in panel-registry.js before being picked.
  // 2026-11-02: 'Equipment Results' (equipment-survey link management + cross-store results
  // panel) joins the same way, perm:'analytics.store'. Its icon '📋' does NOT join: 'Performance
  // Reviews' already owns '📋' under a DIFFERENT permission (reviews.view), same "icon has
  // another owner" shape as 'Custom Report Builder'/🧩 above -- only the new label text is added.
  // 2026-12-11: 'Live Ops' (relocated out of Signals into its own panel, owner decision) joins
  // the same way, perm:'analytics.store' -- same perm Signals itself always had, a pure
  // relocation. Its icon '⚡' does NOT join: 'Task Queue' (perm:null) and 'DI Compare' (perm
  // analytics.forecasting) both already own it under different/no permission, so denying
  // analytics.store alone never removes every ⚡ text node -- same "icon has another owner"
  // shape as the rest of this map. Relabeled 'Daily Activity Feed' 2026-12-13 (label-only,
  // owner ask) -- same entry, same perm, text only.
  // 2026-12-13: 'gm-brief' promoted kind:'optional' -> kind:'nav' (dec-panel-readiness-
  // promotions), perm analytics.store -- 'GM Letters' joins with its icon '👨‍💼' (unique). Four
  // straight relabels, same perm, no icon change: 'Loss Prevention Summary' -> 'Controls
  // Summary', 'Market Intelligence' -> 'Market Intelligence (AI)', 'Signals' -> 'Intelligence
  // Signals (AI)', 'Spot-Check Ruler' -> 'Weekly Inventory Check', 'Inventory' -> 'On-Hand and
  // Product Usage' (dec-panel-readiness-renames).
  // 2026-12-13 (same day): 'Store Compare' joins too -- promoted kind:'optional'->'nav', same
  // perm ('analytics.store') it already carried as a Panel Manager toggle. Its icon '⇄' joins
  // too -- confirmed unused anywhere else in panel-registry.js before this promotion.
  // 2026-12-17 (v6.200, Reports hub card): 'Tools' is a new section (GM Letters + Pricing Engine moved in, both
  // perm analytics.store), so denying analytics.store now also hides its header, like every other all-store-perm section.
  'analytics.store': ['3PO Delivery', 'Bonus Scoreboard', 'Cash Variance Pattern', 'Channel Mix', 'Composite Indices', 'Controls Summary', 'Controls ↔ Food Cost Linkage', 'Conversion Efficiency Ratio', 'Crew Schedule', 'Custom Report Builder', 'Customer Complaints', 'DT OEPE w/o Parked', 'DT Speed of Service', 'Daily Activity Feed', 'Daily Review', 'Delivery Reconciliation', 'Equipment Results', 'Food Cost', 'Food Safety Checklists', 'Form Completions', 'GM Letters', 'Graded Visits', 'Guest Voice', 'Intelligence Signals (AI)', 'Inventory & Food Cost', 'Inventory Control', 'Item Velocity', 'Labor Opportunity Cost', 'Launch Planner', 'Layout Planner', 'Leaderboards', 'Local News', 'Location Dossier', 'Market Intelligence (AI)', 'OEPE w/o Parked by Daypart', 'Oil Efficiency', 'On-Hand and Product Usage', 'Operations', 'Price Change Impact', 'Pricing Engine', 'Projections Trend', 'Promo / Discount ROI', 'Review Forms', 'Scheduling', 'Scheduling & Labor', 'Store Assessments', 'Store Compare', 'Store One-Pager', 'Targets vs Actual', 'Tools', 'Trend Explorer', 'Visit Readiness', 'Weather Impact', 'Weekly Count Status', 'Weekly Inventory Check', '✅', '⭐', '⏱️', '🌦️', '🍔', '🍟', '🎚️', '🏅', '🏆', '🎟️', '💬', '💲', '📈', '📦', '📮', '📰', '🔀', '🔗', '🔥', '🕐', '🗓', '🗒️', '🗺', '🗺️', '🚀', '🚗', '🛡️', '🛢️', '🛵', '🥗', '🧮', '🧾', '👨‍💼', '⇄'],
  // 2026-12-04: '📡' drops out of this list -- 'Stream Health' (new, perm 'data.upload', a
  // DIFFERENT permission) now also owns icon '📡' (same as 'Signals' here), so denying
  // analytics.store alone no longer removes every '📡' text node from the sidebar (Stream
  // Health still renders) -- same "icon has another owner" convention 'settings.view'/'🧩'
  // below already demonstrates in the other direction.
  // 2026-12-06 (RBAC audit §4.4, task #88): Data Manager/Stream Health's registry perm moved
  // from 'data.upload' to the new, narrower 'data.opsVisibility' -- data.upload now gates ZERO
  // sidebar entries (its only other consumer, shell.js's "↑ Load files" item, isn't a sidebar
  // nav label this render-based test can see at all), so denying it hides nothing here.
  'data.upload': [],
  // 'Stream Health' (same perm as Data Manager) joins this list -- its icon '📡' does NOT
  // join, for the same reason in reverse: 'Signals' (analytics.store) still renders it.
  'data.opsVisibility': ['Data Manager', 'Stream Health', '🗄'],
  // 2026-10-15: 'Pay Rate History' (People section, owner request) is a brand-new entry, perm
  // payroll.view. '💰' does NOT join this list -- 'Opportunity $' (perm analytics.district)
  // already owns that icon, same "icon has another owner" shape noted on that entry above.
  'payroll.view': ['Pay Rate History'],
  // 'Targets Editor' (dispatch #132 item 3) is no longer a standalone nav entry as of dispatch
  // #135 item 3 -- it moved into Performance Review > Customize > Targets (converted to
  // kind:'hub-tab' in panel-registry.js, same "opens a hub and selects a tab" pattern as
  // fcst-accuracy/lifelenz-bridge). A reviews.customize denial therefore hides nothing in the
  // SIDEBAR any more -- the Customize tab itself (inside Performance Reviews) is where that
  // permission now gates visibility, which this nav-only snapshot doesn't reach.
  'reviews.customize': [],
  // 2026-11-05: 'HR' DROPS OUT of this list -- the section merged back into 'People' (see
  // EXPECTED's own recapture note above), which has three other members (Crew Schedule, Pay
  // Rate History, Security) that don't share perm:'reviews.view'. Denying it now removes only
  // 'Performance Reviews' itself; the combined 'People & HR' header stays rendered, since the
  // section is far from empty -- the opposite of the "fully empty -> header vanishes" shape
  // this list demonstrates for 'Operations'/'Scheduling & Labor' elsewhere.
  'reviews.view': ['Performance Reviews'],
  // 'Crew Schedule' no longer carries perm:'security.view' as of dispatch #125 (moved to
  // analytics.store, see above) -- 🔒 is unique to 'Security' so it disappears with it.
  'security.view': ['Security', '🔒'],
  // 2026-10-16: '🧩' drops out of this list -- Custom Report Builder (perm 'analytics.store',
  // a DIFFERENT permission) now also owns icon '🧩', so denying settings.view alone no longer
  // removes every '🧩' text node from the sidebar (Custom Report Builder still renders) --
  // same "icon has another owner" convention this file applies everywhere else.
  // 'My Settings'/👤 ('user-settings') stays visible when settings.view is denied -- it has no
  // perm gate (2026-12-10 split), unlike 'Organization Settings'/'Panel Manager' here.
  'settings.view': ['Panel Manager', 'Organization Settings', '⚙'],
  // 2026-12-08 (topbar/status-strip audit): 'SAGE' gated for the first time -- new perm key
  // 'analytics.sageBeta' (admin/owner only, see permissions.js's own comment on it). '🧠' has
  // no other owner.
  'analytics.sageBeta': ['SAGE', '🧠'],
};

describe('AppSidebar permission gates survive the Job B section-driven render', () => {
  it('denying each permission hides exactly the expected set of nav text', () => {
    const all = new Set(renderNavTexts());
    const actual = {};
    for (const perm of Object.keys(HIDDEN_WHEN_DENIED)) {
      const shown = new Set(renderNavTexts(x => x !== perm));
      actual[perm] = [...all].filter(t => !shown.has(t)).sort();
    }
    const expected = Object.fromEntries(
      Object.entries(HIDDEN_WHEN_DENIED).map(([k, v]) => [k, [...v].sort()]));
    expect(actual).toEqual(expected);
  });

  it('denying analytics.store hides a whole empty section header too (Scheduling & Labor has no other-permission member)', () => {
    // sched-hub is the ONLY Scheduling & Labor nav member (sched-retention, dispatch #134,
    // moved into the hub as a tab under dispatch #140 item 1 and no longer renders in the
    // sidebar at all) -- gated on analytics.store, so denying it should make the "Scheduling &
    // Labor" header itself vanish (panelsForSection returns [], renderSection returns null), not
    // leave a bare empty header behind. A section-driven nav that only hid children would fail
    // this exact case, and a pure-registry test could not see it either way -- this is the
    // render-based check that can.
    const shown = renderNavTexts(x => x !== 'analytics.store');
    expect(shown).not.toContain('Scheduling & Labor');
    // Operations, by contrast, used to keep a member (EOM Supervisor, perm analytics.district)
    // whose header correctly SURVIVED an analytics.store-only denial. Dispatch #202 folded EOM
    // Supervisor into the Inventory Control hub, so Operations no longer has a non-store member
    // either -- re-measured fresh (not assumed): it now behaves exactly like 'Scheduling & Labor'
    // above, confirming this is still per-section-emptiness, not a special case for one section.
    expect(shown).not.toContain('Operations');
    expect(shown).not.toContain('EOM Supervisor');
    // 2026-09-28: Inventory & Food Cost ALSO lost its own "keeps a member, header survives"
    // status this same way -- eom-dashboard's perm widened analytics.district -> analytics.store
    // (owner RBAC decision), so Inventory Control is no longer a non-store member either. Food
    // Cost/Inventory/Inventory Control are now all analytics.store, so this section behaves
    // exactly like Scheduling & Labor/Operations above -- re-measured fresh, not assumed.
    expect(shown).not.toContain('Inventory & Food Cost');
    expect(shown).not.toContain('Inventory Control');
    // Reports takes over as the "keeps a member, header survives" contrast case -- Above-Store
    // One-Pager and Org Summary are both perm analytics.district, unaffected by this denial,
    // alongside Store One-Pager/Leaderboards (analytics.store, which DO disappear) and My Reports
    // (analytics.dashboard, also unaffected but a different perm entirely).
    expect(shown).toContain('Reports');
    expect(shown).toContain('Above-Store One-Pager');
    expect(shown).not.toContain('Store One-Pager');
  });
});

// ── Dispatch #55 Part A (SUPERSEDED 2026-08-24 by dispatch #106 Phase B) ─────────────────────
// Part A was pure metadata (three section: corrections + a section-label rename, all inert
// while every forecasting-section member stayed kind:'test-kitchen') plus one cosmetic rename,
// verified below by "the nav moves by exactly one renamed label, in either direction." That
// bar no longer describes live behavior: dispatch #106 Phase B converted lifelenz-bridge from
// kind:'test-kitchen' to kind:'hub-tab', which renders in NEITHER the regular sections NOR
// Test Kitchen (see panelsForSection/testKitchenPanels in panel-registry.js) -- so
// POST_PART_A_LABEL ('MBI vs LifeLenz Accuracy') no longer renders standalone in ANY
// dimension, not just under betaMode. The panel itself is unchanged and still reachable, now
// as one of ForecastReportsPanel's two internal tabs (exercised by App.js-level tests, not
// this sidebar-only render). Updated to assert the new invariant rather than delete the
// history -- PRE_PART_A_LABEL and POST_PART_A_LABEL constants are kept for their doc value.

describe('Part A membership diff (superseded) -- neither the old nor the renamed label renders standalone any more', () => {
  it('PRE_PART_A_LABEL and POST_PART_A_LABEL are both absent, across every dimension', () => {
    // full-access / betaMode-on / betaMode-off / optional-panels-visible -- same four
    // dimensions Part A's own verification bar used, kept for continuity.
    const base = {
      view: 'command', setView: () => {}, selStore: 'X', stores: [], ds: {},
      settings: { districtName: 'Test', navStyle: 'classic' }, onOpenModal: () => {}, onLoadFiles: () => {},
      onSaveSession: () => {}, onRestoreSession: () => {}, loadMsg: '', perm: () => true,
    };
    const dimensions = {
      'full-access, betaMode off': { ...base, betaMode: false, panelVis: {} },
      'betaMode on': { ...base, betaMode: true, panelVis: {} },
      'optional panels visible': { ...base, betaMode: false, panelVis: { pmix: true, corr_explorer: true, why_engine: true } },
    };
    for (const [label, props] of Object.entries(dimensions)) {
      const html = ReactDOMServer.renderToStaticMarkup(h(AppSidebar, props));
      const texts = html.replace(/<[^>]+>/g, '|').split('|')
        .map(s => s.trim().replace(/&amp;/g, '&')).filter(Boolean);
      const hasPre = texts.includes(PRE_PART_A_LABEL);
      const hasPost = texts.includes(POST_PART_A_LABEL);
      expect(hasPre, `[${label}] '${PRE_PART_A_LABEL}' must not render standalone`).toBe(false);
      // dispatch #106 Phase B: kind:'hub-tab' renders nowhere in the sidebar, in every
      // dimension -- unlike the old kind:'test-kitchen' behavior this block used to assert.
      expect(hasPost, `[${label}] '${POST_PART_A_LABEL}' must not render standalone (folded into 'Forecast Reports')`).toBe(false);
    }
  });

  it('Access Log sits in Admin, shows even with Test Kitchen hidden, and only for someone allowed to open it (2026-12-29)', () => {
    const texts = (betaMode, perm) => ReactDOMServer.renderToStaticMarkup(h(AppSidebar, {
      view: 'command', setView: () => {}, selStore: 'X', stores: [], ds: {}, panelVis: {}, betaMode, perm,
      settings: { districtName: 'Test', navStyle: 'classic' }, onOpenModal: () => {}, onLoadFiles: () => {},
      onSaveSession: () => {}, onRestoreSession: () => {}, loadMsg: '',
    })).replace(/<[^>]+>/g, '|').split('|').map(s => s.trim()).filter(Boolean);
    for (const betaMode of [true, false]) {
      const t = texts(betaMode, () => true);
      expect(t.filter(x => x === 'Access Log')).toHaveLength(1);
      expect(t.indexOf('Access Log')).toBeGreaterThan(t.indexOf('Admin'));
      expect(texts(betaMode, k => k !== 'security.auditLog')).not.toContain('Access Log');
    }
  });

  it('⚗ TEST KITCHEN still exists and its panels still vanish under betaMode:true, exactly as before Part A', () => {
    const off = renderNavTexts();
    expect(off).toContain('⚗ TEST KITCHEN');
    const testKitchenIds = Object.values(PANEL_BY_ID).filter(p => p.kind === 'test-kitchen');
    // Dispatch #77 added 'Top/Bottom Performers' as a real new test-kitchen panel (12th) --
    // bumped from 11, a deliberate census change, not drift. Opportunity $ v1 adds a 13th,
    // same reasoning (memory/design-opportunity-dollars.md). Dispatch #106 Phase B (2026-08-24)
    // then merged fcst-accuracy + lifelenz-bridge into one new test-kitchen entry,
    // forecast-reports -- 13 - 2 + 1 = 12. This test's own name ("Part A must not change...")
    // predates that merge; the ratchet still belongs here as the single place the current
    // census is asserted. Dispatch #203 (2026-08-28) promoted 'Top/Bottom Performers' OUT of
    // Test Kitchen entirely (kind:'test-kitchen' -> kind:'internal', merged into 'ranking'/
    // Leaderboards as a mode) -- 12 - 1 = 11, a deliberate shrink, not drift. Dispatch #212
    // (2026-08-29) added 'pricing-engine' (Pricing Engine, 💲) as a new kind:'test-kitchen'
    // panel -- 11 + 1 = 12, a deliberate growth, not drift. 2026-09-01 (owner: "make it a URL
    // page for starters") promoted 'pricing-engine' OUT of Test Kitchen (kind:'nav',
    // route:true) -- 12 - 1 = 11, a deliberate shrink, not drift. 2026-09-07 added
    // 'store-assessments' (Store Assessments) as a new kind:'test-kitchen' panel, per the
    // standing rule that every new panel starts in Test Kitchen regardless of who requested
    // it -- 11 + 1 = 12, a deliberate growth, not drift. 2026-09-14 added 'trend-report'
    // (Performance Trends) as a new kind:'test-kitchen' panel -- 12 + 1 = 13, a deliberate
    // growth, not drift. 2026-10-08 added 'forms-reviews' (Review Forms) as a new
    // kind:'test-kitchen' panel -- 13 + 1 = 14, a deliberate growth, not drift. 2026-10-17
    // added 'access-log' (Access Log, app_access_log) as a new kind:'test-kitchen' panel, per
    // the standing rule that every new panel starts there -- 14 + 1 = 15, a deliberate growth,
    // not drift. 2026-10-21 added 'equipment-layout' (Layout Planner) as a new
    // kind:'test-kitchen' panel -- 15 + 1 = 16, a deliberate growth, not drift. 2026-11-07
    // promoted 'proj' (Projections), 'pvsa' (Proj vs Actuals), and 'dialedin' (DI Calibration)
    // OUT of Test Kitchen (owner: "I agree they need to come out of the test kitchen" -- all
    // three were load-bearing weekly-workflow panels per CLAUDE.md's own Workflow Guide, not
    // experiments) -- 16 - 3 = 13, a deliberate shrink, not drift. 2026-11-10 added 'yoy-trends'
    // (YoY Trends, task #90) as a new kind:'test-kitchen' panel, per the standing rule that
    // every new panel starts there -- 13 + 1 = 14, a deliberate growth, not drift. 2026-11-12
    // added 'daily-review' (Daily Review, Notes 75) as a new kind:'test-kitchen' panel --
    // 14 + 1 = 15, a deliberate growth, not drift. 2026-11-14 added 'squadle-checklist' (Food
    // Safety Checklists, task #105 Phase 2 UI) as a new kind:'test-kitchen' panel -- 15 + 1 = 16,
    // a deliberate growth, not drift. 2026-11-17 promoted 'equipment-layout' (Layout Planner)
    // OUT of Test Kitchen into main nav (owner request, alongside fixing its manual-entry and
    // new-catalog-item gaps) -- 16 - 1 = 15, a deliberate shrink, not drift. 2026-12-03 added
    // 'delivery-reconciliation' (Delivery Reconciliation, owner request -- UI over the Uber Eats
    // manual-upload + payout-period/tax-check engine from PRs #2127/#2129) as a new
    // kind:'test-kitchen' panel, per the standing rule that every new panel starts there --
    // 15 + 1 = 16, a deliberate growth, not drift. 2026-12-04 added 'composite-indices'
    // (Composite Indices, memory/vision-and-roadmap.md Workstream E) as a new kind:'test-kitchen'
    // panel, per the standing rule that every new panel starts there -- 16 + 1 = 17, a deliberate
    // growth, not drift. 2026-12-05 two changes landed same-day: added 'forecast-exceptions'
    // (Forecast Exceptions, the Forecasting Command Center Phase 2 "exception rail" --
    // memory/plan-forecasting-command-center-2026-11-04.md) as a new kind:'test-kitchen' panel
    // (17 + 1 = 18), and promoted 'opportunity-dollars' (Opportunity $) and 'forms-completion'
    // (Form Completions) OUT of Test Kitchen (owner assigned this from the compiled backlog --
    // both were explicitly called out by a prior real-estate review as proven, non-experimental
    // panels that should have been promoted the same week three sibling panels were, and simply
    // never got the one-line kind: flip) (18 - 2 = 16) -- net 17 + 1 - 2 = 16, deliberate, not drift.
    // 2026-12-06 added 'time-off' (Time Off, owner request 2026-12-05 -- the real Vacation/PTO
    // build, schema already live) as a new kind:'test-kitchen' panel, per the standing rule that
    // every new panel starts there -- 16 + 1 = 17, a deliberate growth, not drift.
    // Same day, 'lfz-gap' (LifeLenz Gap) RETIRED -- owner decision, live, consolidated into
    // lifelenz-bridge (see panel-registry.js's own comment on this id; master RBAC audit
    // §4.7). Flipped kind:'test-kitchen' -> kind:'internal' (same pattern as every other
    // merged-away panel in this file), so it drops out of this census -- 17 - 1 = 16, a
    // deliberate shrink, not drift.
    // 2026-12-09: 'time-off' promoted OUT of Test Kitchen (kind:'test-kitchen' -> kind:'nav',
    // the usual one-field flip -- owner: going live to a lot of people soon) -- 16 - 1 = 15, a
    // deliberate shrink, not drift.
    expect(testKitchenIds.length, 'ratchet: ids may change (proj/pvsa/dialedin promoted 2026-11-07; yoy-trends added 2026-11-10; daily-review added 2026-11-12; squadle-checklist added 2026-11-14; equipment-layout promoted 2026-11-17; delivery-reconciliation added 2026-12-03; composite-indices added 2026-12-04; forecast-exceptions added + opportunity-dollars + forms-completion promoted 2026-12-05; time-off added 2026-12-06 + promoted out 2026-12-09; trend-report promoted 2026-12-15; lfz-gap retired 2026-12-06; access-log promoted 2026-12-29), the CENSUS must not drift silently').toBe(14);
    for (const p of testKitchenIds) expect(off).toContain(p.label);

    const html = ReactDOMServer.renderToStaticMarkup(h(AppSidebar, {
      view: 'command', setView: () => {}, selStore: 'X', stores: [], ds: {},
      settings: { districtName: 'Test', navStyle: 'classic' }, onOpenModal: () => {}, onLoadFiles: () => {},
      onSaveSession: () => {}, onRestoreSession: () => {}, loadMsg: '', perm: () => true,
      betaMode: true, panelVis: {},
    }));
    const on = html.replace(/<[^>]+>/g, '|').split('|')
      .map(s => s.trim().replace(/&amp;/g, '&')).filter(Boolean);
    expect(on).not.toContain('⚗ TEST KITCHEN');
    for (const p of testKitchenIds) expect(on).not.toContain(p.label);
  });

  // Owner-caught bug (2026-11-12, live): "I just toggled District Lens to on in Panel Manager
  // but I can't find it." The optional-panel row (kind:'optional', a different category from
  // kind:'test-kitchen' right above) used to use the SAME betaMode-gated helper as Test Kitchen
  // items, so it vanished under betaMode:true too, regardless of panelVis -- District Lens
  // specifically, and every other optional panel. Classic mode renders it flat (no header-click
  // needed), unlike v2's collapsible Deep Dive header (covered in nav-regroup-v2.test.js).
  it('an optional panel toggled on in panelVis still renders in classic mode under betaMode:true', () => {
    const html = ReactDOMServer.renderToStaticMarkup(h(AppSidebar, {
      view: 'command', setView: () => {}, selStore: 'X', stores: [], ds: {},
      settings: { districtName: 'Test', navStyle: 'classic' }, onOpenModal: () => {}, onLoadFiles: () => {},
      onSaveSession: () => {}, onRestoreSession: () => {}, loadMsg: '', perm: () => true,
      betaMode: true, panelVis: { 'district-lens': true },
    }));
    const texts = html.replace(/<[^>]+>/g, '|').split('|')
      .map(s => s.trim().replace(/&amp;/g, '&')).filter(Boolean);
    expect(texts).toContain('District Lens');
  });
});

describe('the promotion test (dispatch #55 Part A / CLAUDE.md "kind is lifecycle, section is placement")', () => {
  // The owner's own reason for the standing rule: flipping kind to 'nav' should land a panel
  // under the right section header with "no second decision to make." A test that only checks
  // panel.section === 'forecasting' would pass even if renderSection/panelsForSection were
  // broken -- the #366 shape this repo has already paid for once (engine right, call site
  // unwired). This renders the ACTUAL consumer with the flip applied, same standard as the
  // membership-diff tests above.
  //
  // Dispatch #61 (2026-08-22): promotion IS now the one-field flip. ⚗ TEST KITCHEN used to be a
  // separate, hand-maintained list of literal navPBeta('id') calls in shell.js (the block
  // starting "PRUNE (Notes 24, v4.517)"), not derived from panel.kind -- so a real promotion was
  // still two edits (flip kind: here, AND delete the navPBeta('id') line there), and skipping
  // the second edit rendered the panel TWICE (measured on fcst-accuracy, CLAUDE.md 2026-08-21).
  // Test Kitchen is now derived from kind:'test-kitchen' (testKitchenPanels() in
  // panel-registry.js), so the moment kind flips here the panel drops out of that filter by
  // construction -- asserted below through the real render, not the registry, per the standing
  // revert-sensitive bar (a registry-level check can't tell "derived" from "derived but still
  // also hardcoded").
  const testKitchenPanels = Object.values(PANEL_BY_ID).filter(p => p.kind === 'test-kitchen');

  it('covers all sixteen current Test Kitchen panels (ratchet: fails loudly if the census moves)', () => {
    // 13 -> 12: dispatch #106 Phase B merged fcst-accuracy + lifelenz-bridge (both
    // kind:'test-kitchen') into one new kind:'test-kitchen' entry, forecast-reports.
    // 12 -> 11: dispatch #203 promoted 'top-bottom' OUT of Test Kitchen (kind:'test-kitchen' ->
    // kind:'internal'), merged into 'ranking'/Leaderboards as a mode.
    // 11 -> 12: dispatch #212 (2026-08-29) added 'pricing-engine' (Pricing Engine) as a new
    // kind:'test-kitchen' panel.
    // 12 -> 11: 2026-09-01 promoted 'pricing-engine' OUT of Test Kitchen (kind:'nav',
    // route:true) -- owner: "make it a URL page for starters."
    // 11 -> 12: 2026-09-07 added 'store-assessments' (Store Assessments) as a new
    // kind:'test-kitchen' panel (Staged Experiments / Risk Tracking backlog).
    // 12 -> 13: 2026-09-14 added 'trend-report' (Performance Trends).
    // 13 -> 14: 2026-10-08 added 'forms-reviews' (Review Forms).
    // 14 -> 15: 2026-10-17 added 'access-log' (Access Log, app_access_log).
    // 15 -> 16: 2026-10-21 added 'equipment-layout' (Layout Planner).
    // 16 -> 13: 2026-11-07 promoted 'proj'/'pvsa'/'dialedin' OUT of Test Kitchen (owner-approved
    // -- see the identical note on the ratchet above).
    // 13 -> 14: 2026-11-10 added 'yoy-trends' (YoY Trends, task #90).
    // 14 -> 15: 2026-11-12 added 'daily-review' (Daily Review, Notes 75).
    // 15 -> 16: 2026-11-14 added 'squadle-checklist' (Food Safety Checklists, task #105 Phase 2 UI).
    // 16 -> 15: 2026-11-17 promoted 'equipment-layout' (Layout Planner) OUT of Test Kitchen.
    // 15 -> 16: 2026-12-03 added 'delivery-reconciliation' (Delivery Reconciliation).
    // 16 -> 17: 2026-12-04 added 'composite-indices' (Composite Indices, memory/vision-and-
    // roadmap.md Workstream E).
    // 17 -> 18: 2026-12-05 added 'forecast-exceptions' (Forecast Exceptions, Forecasting
    // Command Center Phase 2 -- memory/plan-forecasting-command-center-2026-11-04.md). Same day,
    // 18 -> 16: promoted 'opportunity-dollars' (Opportunity $) and 'forms-completion' (Form
    // Completions) OUT of Test Kitchen -- both had been explicitly recommended for promotion in
    // a 2026-11-07 real-estate review alongside three sibling panels that WERE promoted that
    // week; these two simply never got the flip. Net 17 + 1 - 2 = 16.
    // 16 -> 17: 2026-12-06 added 'time-off' (Time Off, owner request 2026-12-05 -- real build).
    // 17 -> 16: same day, 'lfz-gap' (LifeLenz Gap) RETIRED -- owner decision, consolidated into
    // lifelenz-bridge (panel-registry.js's own comment on this id; master RBAC audit §4.7).
    // Flipped kind:'test-kitchen' -> kind:'internal', same pattern as every other merged-away
    // panel in this file.
    // 16 -> 15: 2026-12-09 promoted 'time-off' OUT of Test Kitchen (kind:'test-kitchen' ->
    // kind:'nav', the usual one-field flip -- owner: going live to a lot of people soon).
    // 15 -> 14: 2026-12-29 promoted 'access-log' to the Admin section (owner request).
    expect(testKitchenPanels.length).toBe(14);
  });

  it.each(testKitchenPanels.map(p => [p.id, p]))('promoting %s renders it under its own section header, exactly once, and no longer under Test Kitchen', (id, panel) => {
    const sectionMeta = SECTIONS.find(s => s.id === panel.section);
    expect(sectionMeta, `${id}: section '${panel.section}' is not a real SECTIONS id`).toBeTruthy();
    const originalKind = panel.kind;
    try {
      panel.kind = 'nav'; // simulate promotion on the live registry object, restored below
      const texts = renderNavTexts();
      const headerIdx = texts.indexOf(sectionMeta.label);
      expect(headerIdx, `${id}: header '${sectionMeta.label}' did not render after promotion`).toBeGreaterThan(-1);
      const allHeaders = new Set(SECTIONS.map(s => s.label));
      let end = texts.length;
      for (let i = headerIdx + 1; i < texts.length; i++) {
        if (allHeaders.has(texts[i])) { end = i; break; }
      }
      const underHeader = texts.slice(headerIdx, end);
      expect(underHeader, `${id}: label '${panel.label}' did not render under '${sectionMeta.label}'`).toContain(panel.label);

      // The actual defect this dispatch fixes: a promoted panel used to also still render under
      // the old hardcoded ⚗ TEST KITCHEN list. Assert it now appears exactly once in the whole
      // sidebar, and the header itself survives (ten panels remain, not zero).
      const occurrences = texts.filter(t => t === panel.label).length;
      expect(occurrences, `${id}: '${panel.label}' rendered ${occurrences} time(s) after promotion (want exactly 1 -- it must not also still render under ⚗ TEST KITCHEN)`).toBe(1);
      expect(texts).toContain('⚗ TEST KITCHEN');
    } finally {
      panel.kind = originalKind; // never leave the shared registry singleton mutated
    }
  });
});
