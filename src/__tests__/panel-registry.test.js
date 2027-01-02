import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { PANELS, SECTIONS, PANEL_BY_ID, panelsForSection, testKitchenPanels, canOpen,
         ORPHANS, VESTIGIAL_STATE } from '../app/panel-registry.js';

// ── Registry integrity ───────────────────────────────────────────────────────
// The registry is only useful if it can't silently drift from the code it describes.
// These tests read App.js and shell.js and assert the registry still matches them, so
// adding a panel without registering it FAILS rather than quietly working in one place
// and not the other — which is exactly how DevDashboard, AIInsightsLog, AnomalyPanel and
// ForecastAudit ended up with render lines nothing could reach.

const APP   = readFileSync(new URL('../app/App.js', import.meta.url), 'utf8');
const SHELL = readFileSync(new URL('../app/shell.js', import.meta.url), 'utf8');

const dispatchIds = () => {
  const i = APP.indexOf('onOpenModal: (modal) => {');
  // Window bumped 22000 -> 24000 (2026-12-11, Live Ops relocation): same trap the previous two
  // bumps' own comments already warned about, hit again -- the new 'live-ops' dispatch line
  // (plus its explanatory comment) added to the 'signals' handler pushed the dispatcher's last
  // real branch ('forms-library') to end offset 22367, out of the 22000-char window, failing
  // this test with the same misleading "unopenable" message. Measured this time (bounded
  // correctly by the SECOND, unrelated 'onOpenModal: (modal) => {' occurrence, not by scanning
  // to EOF, which would wrongly sweep in later/nested onOpenModal handlers' own modal==='...'
  // branches): 24000 leaves ~1,600 chars of headroom, not a re-measured exact fit either.
  // Re-measure (see the node snippet this comment summarizes: find i and the NEXT
  // 'onOpenModal: (modal) => {' occurrence, slice between them, matchAll `modal\s*===\s*'...'`,
  // check the last match's end offset) before assuming this headroom still holds.
  const seg = APP.slice(i, i + 24000);
  return new Set([...seg.matchAll(/modal\s*===\s*'([a-z0-9:_-]+)'/g)].map(m => m[1]));
};
// Dispatch #54 Job A moved most nav items from literal onOpenModal('id') call sites to
// navP('id')/navPBeta('id') lookups against PANEL_BY_ID -- both forms are real nav entries,
// so both are counted here or this check silently loses its teeth for every migrated item.
const navIds = () =>
  new Set([...SHELL.matchAll(/(?:onOpenModal|navPBeta|navP)\('([a-z0-9:_-]+)'/g)].map(m => m[1]));

describe('registry shape', () => {
  it('has no duplicate ids', () => {
    expect(PANELS.length).toBe(new Set(PANELS.map(p => p.id)).size);
  });

  it('every panel has a label and a known kind and section', () => {
    const kinds = new Set(['nav', 'hub-tab', 'optional', 'test-kitchen', 'internal']);
    const sects = new Set(SECTIONS.map(s => s.id));
    for (const p of PANELS) {
      expect(p.label, p.id).toBeTruthy();
      expect(kinds.has(p.kind), `${p.id} kind=${p.kind}`).toBe(true);
      expect(sects.has(p.section), `${p.id} section=${p.section}`).toBe(true);
    }
  });
});

describe('registry matches the live code', () => {
  it('every nav item in shell.js is registered', () => {
    const missing = [...navIds()].filter(id => !PANEL_BY_ID[id]);
    expect(missing, `nav ids not in the registry: ${missing.join(', ')}`).toEqual([]);
  });

  it('every onOpenModal handler is registered', () => {
    // A handler with no registry entry means a panel that can be opened but that the
    // registry — and therefore the v2 nav — knows nothing about.
    const missing = [...dispatchIds()].filter(id => !PANEL_BY_ID[id] && !id.includes(':'));
    expect(missing, `dispatch ids not in the registry: ${missing.join(', ')}`).toEqual([]);
  });

  it('every registered panel has a dispatch handler', () => {
    // The reverse: a registry entry nothing can open is a dead menu item.
    const d = dispatchIds();
    const orphans = PANELS.filter(p => !d.has(p.id)).map(p => p.id);
    expect(orphans, `registered but unopenable: ${orphans.join(', ')}`).toEqual([]);
  });

  it('optional panels use the labels and icons Panel Manager shows', () => {
    // OPTIONAL_PANELS is what the Panel Manager renders. If the registry disagrees, the
    // same panel is called two different things in two places. (The first cut of this
    // registry titleized the ids — "Pmix", "Aiscan" — and dropped the real labels.)
    const CONST = readFileSync(new URL('../constants.js', import.meta.url), 'utf8');
    const seg = CONST.slice(CONST.indexOf('const OPTIONAL_PANELS'));
    const body = seg.slice(0, seg.indexOf('\n]'));
    const bad = [];
    for (const m of body.matchAll(/id:'([^']+)',\s*label:'([^']+)',\s*icon:'([^']*)'/g)) {
      const [, id, label, icon] = m;
      const p = PANEL_BY_ID[id];
      if (!p) { bad.push(`${id}: missing from registry`); continue; }
      if (p.label !== label) bad.push(`${id}: label registry='${p.label}' constants='${label}'`);
      if (p.icon !== icon) bad.push(`${id}: icon registry='${p.icon}' constants='${icon}'`);
    }
    expect(bad).toEqual([]);
  });

  it('nav items read label/icon/perm from the registry, not a duplicated literal', () => {
    // Dispatch #54 Job A replaced per-item pis('perm','Label','icon', ()=>onOpenModal('id'))
    // literals with navP('id')/navPBeta('id') lookups against PANEL_BY_ID specifically so
    // label/icon/perm can't drift between shell.js and the registry again -- there's only one
    // copy now. This is a ratchet against backsliding: a new hardcoded pis/pi literal for an id
    // already in the registry means the drift this refactor eliminated is creeping back.
    const migrated = new Set([...SHELL.matchAll(/navPBeta?\('([a-z0-9:_-]+)'/g)].map(m => m[1]));
    const relapsed = [...SHELL.matchAll(/pis?\('[a-z.]*',\s*'[^']+',\s*'[^']*',\s*\(\)\s*=>\s*onOpenModal\('([a-z0-9:_-]+)'\)/g)]
      .map(m => m[1]).filter(id => migrated.has(id) || PANEL_BY_ID[id]);
    expect(relapsed, `id(s) re-hardcoded instead of using navP/navPBeta: ${relapsed.join(', ')}`).toEqual([]);
  });

  it('navPBeta has no re-hardcoded literal id call sites (dispatch #61)', () => {
    // Before dispatch #61, ⚗ TEST KITCHEN was a hand-maintained list of literal navPBeta('id')
    // calls in shell.js, and this test asserted every one of them was kind:'test-kitchen' (or a
    // named beta-gated exception outside it: Forecast Brief/Market Intelligence/Store One-Pager,
    // an ordinary kind:'nav' panel hidden under betaMode via renderSection's BETA_HIDDEN_EXTRAS).
    // Derivation removed the literal calls entirely -- shell.js now calls navPBeta(p.id, ...)
    // dynamically inside a .map() over testKitchenPanels(), so "nothing sneaks into Test Kitchen
    // that isn't kind:'test-kitchen'" is true by construction (see the membership test below).
    // What can still regress is a NEW hardcoded navPBeta('literal-id') call reappearing outside
    // that derivation -- exactly how the original list started -- so this guard now just watches
    // for that pattern's return.
    const literalCalls = [...SHELL.matchAll(/navPBeta\('([a-z0-9:_-]+)'/g)].map(m => m[1]);
    expect(literalCalls, `hardcoded navPBeta('id') call(s): ${literalCalls.join(', ')}`).toEqual([]);
    expect(SHELL).toMatch(/testKitchenPanels\(/);
  });

  it('testKitchenPanels() returns exactly the registry\'s kind:\'test-kitchen\' panels, ordered by tkOrder', () => {
    const registryIds = PANELS.filter(p => p.kind === 'test-kitchen').map(p => p.id).sort();
    const derivedIds = testKitchenPanels(() => true).map(p => p.id).sort();
    expect(derivedIds).toEqual(registryIds);

    const orders = testKitchenPanels(() => true).map(p => p.tkOrder);
    expect(orders, 'every test-kitchen panel needs a distinct tkOrder').toEqual([...orders].sort((a, b) => a - b));
    expect(new Set(orders).size).toBe(orders.length);
  });
});

describe('every showX has exactly one owner', () => {
  // Panel visibility lives in ~85 `useState` booleans. Each should be openable AND
  // rendered. The two ways that breaks are pinned below so they cannot grow: a new
  // orphan or a new vestigial state fails this suite instead of accumulating quietly.

  const declared = new Set([...APP.matchAll(/const \[(show[A-Za-z0-9]+),\s*set/g)].map(m => m[1]));
  const rendered = new Set([...APP.matchAll(/(show[A-Za-z0-9]+)\s*&&/g)].map(m => m[1]));
  const opened = new Set(
    [...APP.matchAll(/set(Show[A-Za-z0-9]+)\(\s*([^)]*)/g)]
      .filter(m => m[2].trim() !== 'false' && m[2].trim() !== '')
      .map(m => 'show' + m[1].slice(4)));

  it('the set of unreachable panels has not grown', () => {
    const unreachable = [...declared].filter(s => rendered.has(s) && !opened.has(s)).sort();
    expect(unreachable).toEqual(ORPHANS.map(o => o.state).sort());
  });

  it('the set of vestigial state has not grown', () => {
    const vestigial = [...declared].filter(s => !rendered.has(s)).sort();
    expect(vestigial).toEqual([...VESTIGIAL_STATE].sort());
  });

  const live = [...declared].filter(s => rendered.has(s) && opened.has(s));

  it('every openable panel is counted in anyModalOpen', () => {
    // anyModalOpen pauses AtAGlance's recomputation while a panel covers it. A panel
    // missing here means the dashboard keeps recomputing behind it — the exact bug the
    // flag was added to fix. Fifteen panels had drifted out by v4.855.
    const i = APP.indexOf('const anyModalOpen');
    const chain = new Set([...APP.slice(i, i + 2200).matchAll(/(show[A-Za-z0-9]+)/g)].map(m => m[1]));
    const missing = live.filter(s => !chain.has(s)).sort();
    expect(missing, `not in anyModalOpen: ${missing.join(', ')}`).toEqual([]);
  });

  it('AtAGlance/StoreDash/OrgView actually check anyModalOpen, not just define it', () => {
    // v4.212 added anyModalOpen specifically to stop AtAGlance (and StoreDash/OrgView) from
    // fully re-rendering while hidden behind a modal — confirmed via profiler as the dominant
    // cost in a 177-second interaction. The OR-chain itself is guarded by the test above, but
    // that only proves the variable is comprehensive, not that anything reads it. It silently
    // regressed to unused (2026-08-09, found via a real ?clicktrace=1 capture showing the App
    // tree render again dominating interaction time) while the chain-completeness test kept
    // passing the whole time. Anchor on the actual render call sites so "defined but unused"
    // fails loudly instead of quietly reintroducing the original bug.
    const mustGate = [
      /view===['"]command['"]\s*&&\s*!anyModalOpen\s*&&\s*!routePanel\s*&&\s*(?:homeFor\([^{]*\{[^}]*\},\s*)?h\(AtAGlance/, // homeFor: the owner's front page shares the slot, behind the same gate
      /view===['"]store['"]&&selStore&&!anyModalOpen&&!routePanel&&(?:drillStoreView&&)?h\(StoreDash/, // drillStoreView: View-as preview may leave no store to drill into
      /view===['"]patch['"]&&!anyModalOpen&&!routePanel&&h\(OrgView/,
      /view===['"]org['"]&&!anyModalOpen&&!routePanel&&h\(OrgView/,
    ];
    const missing = mustGate.filter(re => !re.test(APP)).map(re => re.source);
    expect(missing, `render call sites not gated on !anyModalOpen: ${missing.join(', ')}`).toEqual([]);
  });

  it('every openable panel is closed by the Escape hatch', () => {
    // v4.215 added Escape as a universal way out of a stuck modal. That only holds if
    // every panel is listed; sixteen were not by v4.855.
    const j = APP.indexOf("if(e.key!=='Escape') return;");
    const esc = new Set([...APP.slice(j, j + 4000).matchAll(/setShow([A-Za-z0-9]+)\(false\)/g)]
      .map(m => 'show' + m[1]));
    const missing = live.filter(s => !esc.has(s)).sort();
    expect(missing, `not closed by Escape: ${missing.join(', ')}`).toEqual([]);
  });

  it('every other showX is both openable and rendered', () => {
    const known = new Set([...ORPHANS.map(o => o.state), ...VESTIGIAL_STATE]);
    const broken = [...declared].filter(s => !known.has(s) && !(opened.has(s) && rendered.has(s)));
    expect(broken).toEqual([]);
  });
});

describe('route panels (Dispatch27 Workstream E)', () => {
  // route:true panels are URL-synced via src/app/routing.js and render as a full-page view
  // (App.js's routePanel state) instead of a showX-gated modal — see panel-registry.js's field
  // comment and memory/dispatch-27.md for the "would I ever want to send someone a link to
  // this?" rule this implements.
  const ROUTE_IDS = PANELS.filter(p => p.route).map(p => p.id);

  it('is exactly the sixty-seven panels converted so far (Dispatch27 + Dispatch #55 Part B + #106 + #121 + #123 + #134 + #138 + #160 + #192 + #205 + #206 + #207, minus #140, #189, #190 and #197, plus Digital Checklists, Pricing Engine, Events Phase 3, Trend Explorer, Customer Complaints, Store Assessments, Weekly Count Status, Pay Rate History, Loss Prevention Summary, Custom Report Builder, the six Reports redesign Phase 5 base reports, Form Completions, Cash Variance Pattern, Access Log, FOB Reference Table, Conversion Efficiency Ratio, Oil Efficiency, Layout Planner, Equipment Results, Curated Home, Launch Planner, YoY Trends (task #90, fifty-nine -> sixty), What You Can Do (fresh-eyes role audit, 2026-11-11, §4 Q11a, sixty -> sixty-one), Daily Review (Notes 75, sixty-one -> sixty-two), Location Dossier (task #79 Phase 1, 2026-11-13, sixty-two -> sixty-three), Food Safety Checklists (task #105 Phase 2 UI, Squadle, 2026-11-14, sixty-three -> sixty-four), Targets vs Actual (owner request, 2026-11-15, sixty-four -> sixty-five), OEPE w/o Parked by Daypart (owner request, 2026-11-18, shipped nights-only then widened same-day, sixty-five -> sixty-six), and Delivery Reconciliation (owner request, 2026-12-03, sixty-six -> sixty-seven); count has since drifted further ahead of this title via Composite Indices/Stream Health/Forecast Exceptions -- see the in-body comments above `ROUTE_IDS` for the current running tally, now seventy)', () => {
    // Ratchet, not a ceiling: adding a twentieth route panel is a real routing change (a new
    // App.js render-gate wire-up via goRoute, not a label flip) -- fails loudly so the next
    // one is a deliberate choice, not route:true copy-pasted onto an ordinary modal. The
    // original four (dicompare/fcst-accuracy/proj/report) were Dispatch27 Workstream E;
    // Dispatch #55 Part B (Job C Batch 1) added the other six as the first overlay-to-page
    // conversion batch. Dispatch #105's correction (2026-08-24) briefly grew this to eleven by
    // adding lifelenz-bridge ("MBI vs LifeLenz Accuracy") as its own route:true entry; dispatch
    // #106 Phase B (same day) merged it AND fcst-accuracy into one new route:true entry,
    // 'forecast-reports' (ForecastReportsPanel, an internal-tab shell over both), converting
    // both former entries to kind:'hub-tab' -- net eleven -> ten. Two more landed the same day,
    // concurrently: dispatch #121 converted 'fcst-ref' (Forecasting Reference) from a small
    // ModalShell+iframe to a real route (ten -> eleven), and dispatch #123 added 'crew-schedule'
    // (Crew Schedule Lookup) as route:true from day one, per the owner's own explicit ask for a
    // URL page (eleven -> twelve). Dispatch #134 added 'sched-retention' (Training Retention
    // report) as route:true from day one, per its own explicit ask (twelve -> thirteen). Dispatch
    // #140 item 1 then moved it into the Scheduling & Labor hub as a tab (kind:'hub-tab'), the
    // same "route:true -> hub-tab" demotion #106 did for fcst-accuracy/lifelenz-bridge above --
    // net back down to twelve. Dispatch #138 added 'time-punches' (Time Punches) as route:true
    // from day one, same "would I ever want to send someone a link to this?" reasoning as its
    // 'crew-schedule' sibling (twelve -> thirteen). Dispatch #160 (panel-contract adoption pass,
    // memory/panel-contract.md item 4) converted 'above-store' (Above-Store One-Pager) and
    // 'leader-one-pager' (Leadership One-Pager) -- both genuine "send someone a link to this
    // rollup/review" destinations, same test the existing thirteen already passed, shell swapped
    // to RoutePanelShell inside each component (thirteen -> fifteen). Dispatch #189 (owner-
    // approved 2026-08-10) then converted 'count-cycle' (Count Cycle) to kind:'hub-tab', folded
    // into 'eom-dashboard' (Inventory Control) as a tab -- same "route:true -> hub-tab" demotion
    // #106/#140 did above (fifteen -> fourteen). Dispatch #190 then merged 'leader-one-pager'
    // INTO 'above-store' behind a Rollup/Leadership scope selector (owner's 2026-08-10 "three
    // one-pagers -> two" decision) -- its content survives as LeadershipCascadeBody
    // (one-pager.js), embedded rather than separately routed, so that registry entry retires too
    // (fourteen -> thirteen) while 'above-store' itself is unchanged here. Dispatch #192 (URL
    // migration batch 1, owner-affirmed "convert pages to urls except where specified") then
    // added the next six: 'attention' (Needs Attention) and 'ranking' (Rankings) had their
    // hand-rolled backdrop/header refactored to RoutePanelShell inside the component, same
    // treatment as #55's count-cycle; 'security' and 'signals' had no internal chrome and are
    // wrapped in RoutePanelShell directly at the App.js call site, same treatment as #55's
    // fob-analysis/fob-eom; 'promo-roi' also had its hand-rolled backdrop refactored internally
    // AND was lazy-wrapped (previously a static top-level import); 'morning-brief' had no
    // internal chrome (wrapped at the call site) and was also lazy-wrapped (previously a static
    // top-level import) (thirteen -> nineteen). Dispatch #197 (2026-08-28) then merged
    // 'time-punches' (Time Punches) into 'crew-schedule' (Crew Schedule Lookup) as a Punches tab
    // — same "route:true -> internal, folded into a sibling as a tab" demotion #106/#140/#189
    // did above, except landing on kind:'internal' (a saved `?panel=time-punches` deep link still
    // needs to resolve, via routing.js's LEGACY_PANEL_REDIRECTS) rather than kind:'hub-tab'
    // (nineteen -> eighteen). Dispatch #205 (URL migration batch 2, same owner-affirmed policy as
    // #192) added six more: 'one-pager' (Store One-Pager) and 'graded-visits' (Graded Visits) had
    // their hand-rolled backdrop/header refactored to RoutePanelShell inside the component, same
    // treatment as #192's attention/ranking; 'visit-readiness' and 'operator-summary' got the
    // same treatment (each also had a Scope/Controls bar that had no subHeader slot to live in,
    // so it moved into the body, same "severity chips" move #192's AttentionPanel made);
    // 'operator-summary' specifically had TWO hand-rolled backdrops under one component (an
    // empty-state early return and the main body), same "two backdrops, one component" shape
    // FOBAnalysisPanel had under dispatch #188; 'brief' (Forecast Brief / LocationBrief) had no
    // internal chrome of its own (previously wrapped in an external ModalShell at the App.js call
    // site) and is now wrapped in RoutePanelShell directly at the call site instead, same
    // treatment as #192's security/signals; 'delivery-mix' (3PO Delivery) already had no
    // hand-rolled backdrop (already ModalShell-based) so this was a pure shell swap, no ratchet
    // interaction (eighteen -> twenty-four). Dispatch #206 (URL migration batch 3, closing out
    // the "default to route:true" candidate list from #205's own scoping pass) added the final
    // seven: 'dt-sos' (DT Speed of Service), 'news' (Local News), and 'loc-intel' (Market
    // Intelligence, also lazy-wrapped -- previously a static top-level import) each had one
    // hand-rolled backdrop refactored to RoutePanelShell inside the component, same treatment as
    // #205's one-pager/graded-visits; 'inventory' (Inventory Intelligence) had TWO hand-rolled
    // backdrops under one component (an empty-state early return and the main body), same
    // "two backdrops, one component" shape #205's operator-summary/#188's FOBAnalysisPanel had;
    // 'smg-voice' (SMG VOICE) also had two hand-rolled backdrops under one component (its own
    // empty-state early return and main body), but written with a zIndex sitting between inset:0
    // and background: (the same regex-evasion shape one-pager.js's zIndex:4000 case carried under
    // dispatch #160), so converting it does NOT move ratchet-modal-backdrop-bypass.test.js's
    // CEILING; 'task-queue' (Task Queue) was an opaque full-page position:fixed wrapper (not the
    // rgba(0,0,0 backdrop pattern at all), converted for routing/chrome reasons but likewise not
    // moving that ratchet -- see that test file's own CEILING comment for the full accounting on
    // both; 'my-reports' (My Reports / ReportSubscriptions) was already ModalShell-based, zero
    // hand-rolled backdrop, so this was a pure shell swap like #205's delivery-mix, plus its
    // legacy `feature-requests` alias (dispatch #194) stays a plain onOpenModal branch that now
    // calls goRoute('task-queue') instead of setShowTaskQueue(true) -- see routing.js's
    // LEGACY_PANEL_REDIRECTS comment for why it does NOT also need a routing.js entry (it was
    // never itself route:true, so there's no legacy `?panel=` URL value to redirect)
    // (twenty-four -> thirty-one). Dispatch #207 then added the last named holdout, 'planning'
    // (Planning Hub) -- PlanningHubPanel is a module-level function inline in App.js, same shape
    // as SchedulingHubPanel ('sched-hub' above, converted under #55 Part B), and took the exact
    // same treatment: hand-rolled backdrop -> RoutePanelShell in place, tab-strip pulled into a
    // local tabBar var, zero file extraction. 'events' (Events & Tags) was scoped and explicitly
    // deferred, not converted -- its chrome lives in two different delegate components rather
    // than the hub itself, a genuinely different shape (thirty-one -> thirty-two). 2026-09-01:
    // 'checklist-fill' (Digital Checklists) is a brand-new panel, not a conversion -- built
    // route:true from day one, same as #123's 'crew-schedule' above (thirty-two -> thirty-three).
    // 'pricing-engine' promoted OUT of Test Kitchen the same day (owner: "make it a URL page
    // for starters") -- kind:'test-kitchen' -> kind:'nav', route:true (thirty-three -> thirty-four).
    // Events Phase 3 (a), 2026-09-04: 'events' -- deferred right above as "scoped and explicitly
    // deferred, not converted" -- IS now converted. src/views/events-panel.js's EventsPanel gave
    // it one real shell (RoutePanelShell) instead of the two-delegate-components shape that
    // deferral was about; 'event-impact' folded in as an Impact pill and flipped kind:'internal'
    // (see panel-registry.js's own comment on that entry) rather than becoming a second route id
    // (thirty-four -> thirty-five). 2026-09-05: 'trends' (Trend Explorer) is a brand-new panel,
    // not a conversion -- built route:true from day one, same as 'checklist-fill'/'crew-schedule'
    // above (thirty-five -> thirty-six). Same day, 'customer-complaints' (Customer Complaints) --
    // dispatch #231's own explicitly-deferred follow-on ("a drill-down/detail view, if ever
    // wanted, is a separate follow-on, not bundled in here") -- is a brand-new panel, also built
    // route:true from day one (thirty-six -> thirty-seven). 2026-09-07: 'store-assessments'
    // (Store Assessments) is a brand-new panel (Staged Experiments / Risk Tracking backlog,
    // memory/backlog-open-2026-09-06.md §12) -- built route:true from day one, same as
    // 'trends'/'customer-complaints' above, even though kind:'test-kitchen' (the standing
    // kind/section rule applies regardless of route status -- a panel can be both "not shown in
    // nav yet" and "has a real URL once opened") (thirty-seven -> thirty-eight). 2026-09-14:
    // 'trend-report' (Performance Trends) is a brand-new panel (owner request, "make it a home
    // inside MBI") -- built route:true from day one, same as 'store-assessments' above, also
    // kind:'test-kitchen' (thirty-eight -> thirty-nine). 2026-10-11: 'weekly-count-status'
    // (Weekly Count Status) is a brand-new panel (owner req) -- built route:true from day one,
    // same as every other brand-new entry above (thirty-nine -> forty). 2026-10-15:
    // 'pay-rate-history' (Pay Rate History, owner request) is a brand-new panel -- built
    // route:true from day one, same treatment as every entry above (forty -> forty-one).
    // Same day, 'loss-prevention' (Loss Prevention Summary) -- the Reports-redesign Phase 2
    // proof-of-concept report, the first built on the new ReportShell -- also built route:true
    // from day one (forty-one -> forty-two). 2026-10-16: 'custom-reports' (Custom Report
    // Builder, Reports-redesign Phase 4) -- also built route:true from day one, same ReportShell
    // treatment as 'loss-prevention' above (forty-two -> forty-three). Same day, Reports-
    // redesign Phase 5 (owner request "let's do them all") adds six more base reports in one
    // batch -- 'controls-food-cost-link', 'weather-impact', 'price-change-impact',
    // 'item-velocity', 'channel-mix', 'labor-opportunity-cost' -- every one also built
    // route:true from day one, same ReportShell treatment (forty-three -> forty-nine). Same
    // day, Reports Hub Tier 1 cross-listing adds route:true to 'forms-completion' (the one
    // proven panel in that batch that still used the old modal-state pattern; the other seven
    // cross-listed panels were already route:true) (forty-nine -> fifty). Same day, Tier 3 adds
    // one brand-new report, 'cash-variance-pattern', route:true from day one, same ReportShell
    // treatment as every report since Phase 2 (fifty -> fifty-one). Same owner request ("usage
    // logs/reports for auditing"), 'access-log' adds its own route:true (fifty-one -> fifty-two)
    // -- admin/owner-only, kind stays 'test-kitchen' per the standing rule for a brand-new,
    // unproven panel. 2026-10-17, owner: "And, yes, build it" -- 'fob-reference-table' (the
    // live Excel FOB reference table) adds its own route:true (fifty-two -> fifty-three).
    // 2026-10-19, owner: "How can we best pull them from my email and store them and begin
    // analyzing the data in app" -- 'conversion-efficiency' (Conversion Efficiency Ratio) is a
    // brand-new report, built route:true from day one, same ReportShell treatment as every
    // report since Phase 2 (fifty-three -> fifty-four). Same day, owner: "do the same for oil
    // efficiency reports... build out to app" -- 'oil-efficiency' (Oil Efficiency) is a second
    // brand-new report, same program and same ReportShell treatment (fifty-four -> fifty-five).
    // 2026-10-21: owner asked to make real a claude.ai Artifact mockup he'd been iterating on
    // (a visual drag-and-drop store equipment layout tool) -- 'equipment-layout' (Layout
    // Planner) is a brand-new, real read/write panel wired to equipment_catalog/
    // equipment_survey_entries, route:true from day one (fifty-five -> fifty-six).
    // 2026-11-02, owner: "add a link to the equipment survey as well as build out a landing
    // panel for the results in the app" -- 'equipment-results' (Equipment Results) is a
    // brand-new panel (survey-link create/list/revoke + a cross-store logged-equipment rollup),
    // route:true and kind:'nav' from day one, the direct thing asked for (fifty-six -> fifty-seven).
    // 2026-11-06: 'curated-home' (Curated Home, memory/plan-overnight-notes-72-2026-11-06.md §2,
    // task #92) -- same Morning Brief correlation engine, role-cascaded voice + a user-chosen
    // format on top; route:true and kind:'nav' from day one, same treatment as every nav panel
    // above (fifty-seven -> fifty-eight). Same day, owner approved the New Store Launch Planner
    // ("Build it now") -- 'launch-planner' (Launch Planner), an occasional-use tool (one
    // in-flight store opening/relocation at a time), route:true and kind:'nav' from day one, same
    // treatment (fifty-eight -> fifty-nine). See memory/project-new-store-launch-planner.md.
    // 2026-11-12: 'daily-review' (Daily Review, Notes 75) is a brand-new panel, route:true and
    // kind:'test-kitchen' from day one per the standing rule for an unproven panel
    // (sixty-one -> sixty-two).
    // 2026-11-13: 'location-dossier' (Location Dossier, task #79 Phase 1) is a brand-new report
    // ("everything we know about one store" -- factual tier + top findings, across Current/
    // 28-Day/Last Month/L3M/YTD), built on ReportShell like every Phase 5 report, route:true and
    // kind:'nav' from day one (sixty-two -> sixty-three).
    // 2026-11-14: 'squadle-checklist' (Food Safety Checklists, task #105 Phase 2 UI) is the first
    // UI consumer of the Squadle tablet food-safety checklist pull that shipped 2026-11-13 with
    // deliberately no consuming panel yet -- route:true and kind:'test-kitchen' from day one, same
    // treatment forms-completion/forms-reviews got as new/unproven panels (sixty-three -> sixty-four).
    // 2026-11-15: 'targets-vs-actual' (Targets vs Actual, owner request) is a brand-new report --
    // Monthly/Daily target-vs-actual, per store, built on ReportShell like every other Phase 5
    // report -- route:true and kind:'nav' from day one (sixty-four -> sixty-five).
    // 2026-11-18: 'daypart-oepe-report' (OEPE w/o Parked by Daypart, owner request, explicitly
    // "separate from previous work" vs. 'dt-oepe-report') is a brand-new report -- same w/o-
    // parked formula and 6 period windows, broken out by daypart (first shipped nights-only as
    // 'night-oepe-report', then widened same-day to Breakfast/Lunch/Dinner + a custom range and
    // renamed accordingly) -- route:true and kind:'nav' from day one (sixty-five -> sixty-six).
    // 2026-12-03: 'delivery-reconciliation' (Delivery Reconciliation, owner request -- UI over
    // the Uber Eats manual-upload + payout-period/tax-check engine from PRs #2127/#2129) is a
    // brand-new panel -- route:true and kind:'test-kitchen' from day one, same treatment every
    // other new/unproven panel above got (sixty-six -> sixty-seven).
    // 2026-12-04: 'composite-indices' (Composite Indices -- Profit-Leak Index + Operational
    // Coherence Score, memory/vision-and-roadmap.md Workstream E) is a brand-new panel -- built
    // route:true and kind:'test-kitchen' from day one, same treatment every other new/unproven
    // panel above got (sixty-seven -> sixty-eight).
    // 2026-12-04: 'stream-health' (Stream Health, owner request -- "a single place showing,
    // for every data stream... what it is, its source, its pull frequency, its current
    // measured freshness, and a refresh button") is a brand-new panel -- route:true AND
    // kind:'nav' from day one (not test-kitchen: a finished tool built to the owner's own
    // explicit spec, not an experiment) (sixty-eight -> sixty-nine).
    // 2026-12-05: 'forecast-exceptions' (Forecast Exceptions, Forecasting Command Center Phase 2
    // "exception rail" -- memory/plan-forecasting-command-center-2026-11-04.md) is a brand-new
    // panel -- route:true and kind:'test-kitchen' from day one, same treatment every other
    // new/unproven panel above got (sixty-nine -> seventy).
    // 2026-12-06: 'time-off' (Time Off, owner request 2026-12-05 -- the real Vacation/PTO
    // build, schema already live) is a brand-new panel -- route:true and kind:'test-kitchen'
    // from day one, same treatment every other new/unproven panel above got (seventy -> seventy-one).
    // 2026-12-09: promoted out of Test Kitchen (owner: going live to a lot of people soon) --
    // kind:'test-kitchen' -> kind:'nav', the usual one-field flip; route:true unchanged.
    // 2026-12-09: 'legal' (Terms & Privacy, bl-8) is a brand-new panel -- route:true and
    // kind:'nav' from day one, same treatment every other new/finished panel above got (a real
    // destination worth linking to, not an experiment). Measured count at time of this addition:
    // 73 -> 74 (re-measured programmatically against the array below, not trusted from this
    // comment's own prior running tally, which had already drifted from the real count before
    // this edit -- see CLAUDE.md's standing warning about narrative comments like this one).
    // 2026-12-11: 'live-ops' (Live Ops) is a brand-new route:true/kind:'nav' panel-registry
    // entry -- NOT a new feature, a relocation: the real LiveOpsTab component (src/views/
    // signals.js, unchanged) moved out from under the Signals panel into its own standalone
    // panel (owner decision -- see src/views/live-ops.js's header comment). route:true/
    // kind:'nav' from day one, matching what it already effectively was as Signals' default
    // landing tab (74 -> 75).
    // 2026-12-13 (Panel Readiness triage Batch 1, memory/plan-panel-readiness-triage-2026-12-13.md
    // §Batch 1) -- five long-standing showX modals converted to route:true in one pass:
    // 'revintel' (Revenue) carried its own ModalShell internally (shell-inside-component, same
    // treatment as pricing-engine); 'priority-brief' (Priority Actions / DistrictPriorityBrief)
    // had its OWN hand-rolled position:fixed backdrop with NO ModalShell/RoutePanelShell at the
    // App.js call site at all -- the exact anti-pattern ratchet-modal-backdrop-bypass.test.js
    // tracks -- now RoutePanelShell inside the component; 'opportunity-dollars' (Opportunity $)
    // swapped its internal ModalShell for RoutePanelShell, same shell-inside-component shape;
    // 'dialedin' (DI Calibration) and 'pvsa' (Proj vs Actuals) had no internal chrome at all
    // (wrapped in ModalShell at the App.js call site only) and are now wrapped in RoutePanelShell
    // directly at that same call site, same treatment as #192's security/signals (75 -> 80).
    // 2026-12-13 (Store Compare rebuild, owner: "go with making it cross domain") -- 'compare'
    // carried its own ModalShell internally (shell-inside-component, same treatment as
    // revintel/pricing-engine) -- now RoutePanelShell inside the component (80 -> 81).
    // 2026-12-17 (card 6, role front doors): 'my-store-today' and 'patch-front-door' added (83 -> 85).
    expect(ROUTE_IDS.slice().sort()).toEqual([
      'above-store', 'access-log', 'account-setup', 'attention', 'bonus-scoreboard', 'brief', 'cash-variance-pattern', 'channel-mix', 'checklist-fill', 'compare', 'composite-indices', 'controls-food-cost-link', 'conversion-efficiency', 'crew-schedule', 'curated-home', 'custom-reports', 'customer-complaints',
      'daily-review', 'daypart-oepe-report', 'delivery-mix', 'delivery-reconciliation', 'dialedin', 'dicompare', 'dt-oepe-report', 'dt-sos', 'eom-dashboard', 'equipment-layout', 'equipment-results', 'events', 'fcst-ref', 'fob-analysis', 'fob-eom', 'fob-reference-table', 'forecast-exceptions', 'forecast-reports', 'forms-completion', 'graded-visits',
      'inventory', 'item-velocity', 'labor-opportunity-cost', 'launch-planner', 'legal', 'live-ops', 'loc-intel', 'location-dossier', 'loss-prevention', 'morning-brief', 'my-reports', 'my-store-today', 'news', 'oil-efficiency', 'one-pager',
      'operator-summary', 'opportunity-dollars', 'patch-front-door', 'pay-rate-history', 'perf-reviews', 'planning', 'price-change-impact', 'pricing-engine', 'priority-brief', 'proj', 'promo-roi', 'pvsa', 'ranking',
      'report', 'revintel', 'role-explainer', 'sched-hub', 'security', 'signals', 'smg-voice', 'spot-check-ruler-report', 'squadle-checklist', 'store-assessments', 'stream-health', 'targets-vs-actual', 'task-queue', 'time-off', 'trend-report', 'trends', 'visit-readiness',
      'weather-impact', 'weekly-count-status', 'yoy-trends',
    ]);
  });

  it('every route panel is opened via goRoute(...), not a showX(true) call', () => {
    for (const id of ROUTE_IDS) {
      const re = new RegExp(`goRoute\\('${id}'\\)`);
      expect(re.test(APP), `${id}: no goRoute('${id}') call site found in App.js`).toBe(true);
    }
  });

  it('every route panel renders under a routePanel===id gate, not a showX one', () => {
    for (const id of ROUTE_IDS) {
      const re = new RegExp(`routePanel===['"]${id}['"]`);
      expect(re.test(APP), `${id}: no routePanel==='${id}' render gate found in App.js`).toBe(true);
    }
  });

  it('every route panel\'s DEEP LINK reaches its route -- modal===id and goRoute(id) in the same branch', () => {
    // The gap the two tests above cannot see, and the exact failure mode dispatch #55 Part B
    // named as primary: "a conversion that renders the panel but breaks its deep link."
    // Those tests only prove goRoute('id') and routePanel==='id' exist SOMEWHERE in App.js.
    // Delete the `modal==='id'` branch entirely and both still pass -- the panel opens fine
    // from the nav while every saved link, bookmark and in-app deep link to it silently does
    // nothing. This asserts the two halves are actually connected: the modal-dispatch branch
    // for an id calls goRoute for THAT SAME id.
    //
    // Verified 2026-08-21 against all ten route panels, the original four (Dispatch27) as well
    // as Part B's six -- every one already pairs correctly, so this is a ratchet on working
    // behaviour rather than a fix. App.js has no render-level test harness (nothing in
    // src/__tests__ mounts it, checked), so this source-level pairing is the strongest
    // available check short of building one; it is strictly more than the existence tests
    // above, not a substitute for a real render.
    const unpaired = ROUTE_IDS.filter(id => {
      const re = new RegExp(`modal===['"]${id}['"][^\\n]*goRoute\\('${id}'\\)`);
      return !re.test(APP);
    });
    expect(unpaired, `deep link broken -- modal===<id> branch does not call goRoute(<id>): ${unpaired.join(', ')}`).toEqual([]);
  });

  it('Dispatch #55 Part B: no setShowX(true) call site survives for the six converted booleans', () => {
    // The exact regression class the dispatch calls out: a panel that renders fine via its new
    // routePanel gate while a stale setShowX(true) call site sits unnoticed elsewhere (the #366
    // shape -- engine right, call site unwired, just inverted). A working render is not proof the
    // old modal-open path was actually removed; grep for it directly.
    const REMOVED_SETTERS = [
      'setShowSchedHub', 'setShowPerfReviews', 'setShowFOB', 'setShowFOBEOM',
      'setShowEOMDash', 'setShowCountCycle',
    ];
    const stillCalledTrue = REMOVED_SETTERS.filter(fn => new RegExp(`${fn}\\(\\s*true\\s*\\)`).test(APP));
    expect(stillCalledTrue, `stale setX(true) call site(s): ${stillCalledTrue.join(', ')}`).toEqual([]);
    // And the state itself should be gone entirely -- not just unused -- since nothing else in
    // this batch needs the modal-visibility boolean once the panel is routed.
    const stillDeclared = REMOVED_SETTERS.filter(fn => new RegExp(`const \\[show${fn.slice(7)},\\s*${fn}\\]`).test(APP));
    expect(stillDeclared, `stale useState declaration(s): ${stillDeclared.join(', ')}`).toEqual([]);
  });

  it('Dispatch #192: no setShowX(true) call site survives for the six converted booleans', () => {
    // Same regression class as #55 Part B above, for this batch's six: attention/ranking/
    // security/signals/promo-roi/morning-brief.
    const REMOVED_SETTERS = [
      'setShowAttention', 'setShowRanking', 'setShowSecurity', 'setShowSignals',
      'setShowPromoRoi', 'setShowMorningBrief',
    ];
    const stillCalledTrue = REMOVED_SETTERS.filter(fn => new RegExp(`${fn}\\(\\s*true\\s*\\)`).test(APP));
    expect(stillCalledTrue, `stale setX(true) call site(s): ${stillCalledTrue.join(', ')}`).toEqual([]);
    const stillDeclared = REMOVED_SETTERS.filter(fn => new RegExp(`const \\[show${fn.slice(7)},\\s*${fn}\\]`).test(APP));
    expect(stillDeclared, `stale useState declaration(s): ${stillDeclared.join(', ')}`).toEqual([]);
  });

  it('Dispatch #205: no setShowX(true) call site survives for the six converted booleans', () => {
    // Same regression class as #55 Part B / #192 above, for this batch's six: one-pager/brief/
    // visit-readiness/graded-visits/operator-summary/delivery-mix.
    const REMOVED_SETTERS = [
      'setShowOnePager', 'setShowBrief', 'setShowVisitReady', 'setShowGradedVisits',
      'setShowOperatorSummary', 'setShowDeliveryMix',
    ];
    const stillCalledTrue = REMOVED_SETTERS.filter(fn => new RegExp(`${fn}\\(\\s*true\\s*\\)`).test(APP));
    expect(stillCalledTrue, `stale setX(true) call site(s): ${stillCalledTrue.join(', ')}`).toEqual([]);
    const stillDeclared = REMOVED_SETTERS.filter(fn => new RegExp(`const \\[show${fn.slice(7)},\\s*${fn}\\]`).test(APP));
    expect(stillDeclared, `stale useState declaration(s): ${stillDeclared.join(', ')}`).toEqual([]);
  });

  it('Dispatch #206: no setShowX(true) call site survives for the seven converted booleans', () => {
    // Same regression class as #55 Part B / #192 / #205 above, for this batch's seven: dt-sos/
    // news/inventory/loc-intel/my-reports/smg-voice/task-queue.
    const REMOVED_SETTERS = [
      'setShowDtSoS', 'setShowNews', 'setShowInventory', 'setShowLocIntel',
      'setShowReportSubs', 'setShowSMGVoice', 'setShowTaskQueue',
    ];
    const stillCalledTrue = REMOVED_SETTERS.filter(fn => new RegExp(`${fn}\\(\\s*true\\s*\\)`).test(APP));
    expect(stillCalledTrue, `stale setX(true) call site(s): ${stillCalledTrue.join(', ')}`).toEqual([]);
    const stillDeclared = REMOVED_SETTERS.filter(fn => new RegExp(`const \\[show${fn.slice(7)},\\s*${fn}\\]`).test(APP));
    expect(stillDeclared, `stale useState declaration(s): ${stillDeclared.join(', ')}`).toEqual([]);
  });

  it('Dispatch #207: no setShowPlanningHub(true) call site survives', () => {
    // Same regression class as #55 Part B / #192 / #205 / #206 above, for this dispatch's single
    // converted boolean: planning (Planning Hub) -- six old open-call sites (modal==='planning',
    // 'monthly-proj', 'pace-target', 'yearly-proj', 'unified-targets', 'smart-targets-v2') all
    // rewired to goRoute('planning'), each keeping its setPlanningTab(...) companion call as-is.
    const REMOVED_SETTERS = ['setShowPlanningHub'];
    const stillCalledTrue = REMOVED_SETTERS.filter(fn => new RegExp(`${fn}\\(\\s*true\\s*\\)`).test(APP));
    expect(stillCalledTrue, `stale setX(true) call site(s): ${stillCalledTrue.join(', ')}`).toEqual([]);
    const stillDeclared = REMOVED_SETTERS.filter(fn => new RegExp(`const \\[show${fn.slice(7)},\\s*${fn}\\]`).test(APP));
    expect(stillDeclared, `stale useState declaration(s): ${stillDeclared.join(', ')}`).toEqual([]);
  });

  it('Panel Readiness triage Batch 1 (2026-12-13): no setShowX(true) call site survives for the five converted booleans', () => {
    // Same regression class as #55 Part B / #192 / #205 / #206 / #207 above, for this batch's
    // five: revintel/priority-brief/opportunity-dollars/dialedin/pvsa.
    const REMOVED_SETTERS = [
      'setShowRevIntel', 'setShowPriorityBrief', 'setShowOpportunity', 'setShowDialedIn', 'setShowPVSA',
    ];
    const stillCalledTrue = REMOVED_SETTERS.filter(fn => new RegExp(`${fn}\\(\\s*true\\s*\\)`).test(APP));
    expect(stillCalledTrue, `stale setX(true) call site(s): ${stillCalledTrue.join(', ')}`).toEqual([]);
    const stillDeclared = REMOVED_SETTERS.filter(fn => new RegExp(`const \\[show${fn.slice(7)},\\s*${fn}\\]`).test(APP));
    expect(stillDeclared, `stale useState declaration(s): ${stillDeclared.join(', ')}`).toEqual([]);
  });

  it('Store Compare rebuild (2026-12-13): no setShowCompare(true) call site survives', () => {
    // Same regression class as #55 Part B / #192 / #205 / #206 / #207 / Panel Readiness Batch 1
    // above, for this dispatch's single converted boolean: compare (Store Compare).
    const REMOVED_SETTERS = ['setShowCompare'];
    const stillCalledTrue = REMOVED_SETTERS.filter(fn => new RegExp(`${fn}\\(\\s*true\\s*\\)`).test(APP));
    expect(stillCalledTrue, `stale setX(true) call site(s): ${stillCalledTrue.join(', ')}`).toEqual([]);
    const stillDeclared = REMOVED_SETTERS.filter(fn => new RegExp(`const \\[show${fn.slice(7)},\\s*${fn}\\]`).test(APP));
    expect(stillDeclared, `stale useState declaration(s): ${stillDeclared.join(', ')}`).toEqual([]);
  });

  it('Dispatch #206: the legacy feature-requests alias still redirects into the routed Task Queue', () => {
    // 'task-queue' becoming route:true means its old sibling id ('feature-requests', dispatch
    // #194's Feature-Requests->Task-Queue merge, kind:'internal' in the registry) must keep
    // landing on the SAME routed panel, pre-filtered -- not just resolve to routePanel===null.
    // 'task-queue' itself is covered by the generic ROUTE_IDS pairing test above; this asserts
    // the alias's own branch shares that exact goRoute call and still sets the pre-filter.
    expect(APP).toMatch(/modal==='feature-requests'\)\s*\{setTqInitialType\('feature_request'\);goRoute\('task-queue'\);\}/);
  });
});

describe('helpers', () => {
  it('panelsForSection returns only nav panels the caller may see', () => {
    const admin = panelsForSection('operations', () => true);
    const none  = panelsForSection('operations', () => false);
    expect(admin.length).toBeGreaterThan(0);
    expect(admin.every(p => p.kind === 'nav')).toBe(true);
    // Every Operations panel is permission-gated, so a caller with no perms sees none.
    expect(none.length).toBe(0);
  });

  it('test-kitchen panels are excluded unless asked for', () => {
    const off = PANELS.filter(p => p.kind === 'test-kitchen')
      .every(p => !panelsForSection(p.section, () => true).includes(p));
    expect(off).toBe(true);
  });

  it('canOpen is false for an unknown id rather than permissive', () => {
    // Failing open here would let a typo bypass permissions entirely.
    expect(canOpen('definitely-not-a-panel', () => true)).toBe(false);
  });

  it('canOpen honours the permission', () => {
    const gatedPanel = PANELS.find(p => p.perm);
    expect(canOpen(gatedPanel.id, () => false)).toBe(false);
    expect(canOpen(gatedPanel.id, () => true)).toBe(true);
  });
});
