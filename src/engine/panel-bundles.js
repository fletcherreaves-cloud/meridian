// @ts-nocheck
// Meridian — Panel bundles (Claude role and panel plan, Dec 15 2026, cards 2/3/4)
//
// WHY THIS EXISTS. Until now a role's panel access was OPT-OUT: every role carried a
// `disabledPanels` list and a panel was visible unless named there, so every NEW panel showed to
// every role the day it was registered. Owner-approved change (card 2): panels are OFF by default.
// A panel is a member of one or more named BUNDLES (this file); a role carries `enabledBundles`
// (a list of bundle ids) and sees a panel only if one of its bundles holds it. A panel in no bundle
// is visible to admin/owner only (the level-1 bypass in permissions.js).
//
// ⚠️ READ BEFORE EDITING — rules from the approved plan (card 1, binding):
//   - Any panel NOT named in a bundle below stays admin/owner-only until the owner assigns it.
//     Never "default something on" by adding it to a bundle for convenience.
//   - Starred (*) bundles in card 3 are ADD-ONLY-ONCE-THE-GATE-PASSES. They are listed in
//     ROLE_PENDING_BUNDLES (with their gate) and are deliberately NOT in ROLE_DEFAULT_BUNDLES.
//     To turn one on after its gate passes, move it from the pending list to the role's live list
//     here (and in org_config 'org_roles' — see supabase/schema-panel-bundles-roles-2026-12-15.sql).
//   - Ids come from card 3 verbatim. Ids that do not exist in panel-registry.js's PANELS, and
//     bundle members that are not registry panels at all (views, dashboard tiles), are recorded in
//     BUNDLE_UNMATCHED / BUNDLE_NON_PANEL below rather than guessed at — a test pins both lists.
//
// This module imports NOTHING (permissions.js imports it, never the other way round) so the
// registry import cycle permissions.js already manages is not widened.

// Each bundle: id (stable, stored in org_roles.enabledBundles), label, panels (registry ids).
// `external` lists members card 3 names that are NOT registry panels (nothing here to gate).
export const PANEL_BUNDLES = [
  { id: 'B1',  label: 'Home',
    panels: ['curated-home'],
    external: ['Home (the landing view — always shown, scoped to the user\'s stores by accessible_locs)'] },
  { id: 'B2',  label: 'Store page',
    panels: ['location-dossier'],
    external: ['store dashboard (opened by picking a store; a view, not a registry panel)'] },
  { id: 'B3',  label: 'Time Off',
    panels: ['time-off'] },
  { id: 'B4',  label: 'Scheduling',
    panels: ['scheduling', 'sched-hub', 'crew-schedule', 'sched-summary', 'sched-retention', 'sched-retention-rollup', 'labor-allocation'] },
  { id: 'B5',  label: 'Labor',
    panels: ['labor-analysis', 'labor-analytics', 'labor-opportunity-cost', 'lfz-gap'] },
  { id: 'B6',  label: 'Sales and targets',
    panels: ['targets-vs-actual', 'unified-targets', 'targets', 'smart-targets-v2', 'pace-target', 'ranking', 'top-bottom',
      'revintel', 'trends', 'trend-report', 'yoy-trends', 'record-day', 'dar-daypart', 'report', 'my-reports'] },
  { id: 'B7',  label: 'Speed of service',
    panels: ['dt-sos', 'dt-oepe-report', 'daypart-oepe-report'] },
  { id: 'B8',  label: 'Forecasts and commits',
    // 'proj-brief' is in card 3's B8 but is NOT a registry id (retired 2026-12-08, see
    // panel-registry.js) — listed in BUNDLE_UNMATCHED, not here, so nothing is guessed.
    panels: ['proj', 'monthly-proj', 'yearly-proj', 'forecast-reports', 'fcst-accuracy', 'forecast-exceptions'] },
  { id: 'B9',  label: 'Inventory and food cost',
    panels: ['inventory', 'count-cycle', 'weekly-count-status', 'eom-dashboard', 'eom-summary', 'fob-analysis', 'fob-eom',
      'fob-reference-table', 'controls-food-cost-link', 'item-velocity', 'pmix'] },
  { id: 'B10', label: 'Equipment',
    panels: ['equipment-results', 'equipment-layout'] },
  { id: 'B11', label: 'Events and planning',
    panels: ['events', 'planning', 'calendar-manager', 'event-impact', 'news'] },
  { id: 'B12', label: 'District compare',
    panels: ['compare', 'district-lens', 'above-store', 'operator-summary', 'opportunity-dollars'],
    external: ['District View (a nav view gated by analytics.district in shell.js, not a registry panel)'] },
  { id: 'B13', label: 'Checklists',
    panels: ['squadle-checklist'] },
  { id: 'B14', label: 'AI summaries',
    panels: ['signals', 'sage', 'why-engine', 'gm-brief'],
    external: ['Intelligence Summary tile', 'AI Narrative (At-A-Glance tiles, not registry panels)'] },
  { id: 'B15', label: 'Pay',
    // "pay-rate-history and any payroll.view panel" — measured: pay-rate-history is the ONLY
    // registry panel whose perm is payroll.view (location-dossier and the Admin user card check
    // the key inline, they are not separate registry panels).
    panels: ['pay-rate-history'] },
  { id: 'B16', label: 'Help',
    panels: ['kb', 'store-kb', 'about', 'role-explainer'] },
  { id: 'B17', label: 'Admin tools',
    panels: ['data-manager', 'stream-health', 'access-log', 'panel-manager', 'settings', 'troubleshoot', 'feature-requests',
      'lifelenz-bridge', 'targets-editor', 'model-assign', 'workflow'] },
  { id: 'B18', label: 'Security',
    panels: ['security'] },
  { id: 'B19', label: 'Deep Dive and Test Kitchen',
    panels: ['corr-explorer', 'metric-lineage', 'composite-indices', 'forecast-audit', 'fcst-ref', 'perf-calc', 'pricing-engine',
      'price-change-impact', 'promo-roi', 'aiscan', 'custom-reports', 'dialedin', 'pvsa'] },

  // ── Derived sub-bundles (Claude's reading of two card-3 phrases — owner to confirm) ──────────
  // Card 3 says "B11 (events only)" for GM and "stream-health" alone for IT/Tech. A whole-bundle
  // grant would over-grant in both cases, so each gets its own named subset of the parent bundle.
  // `event-impact` and `calendar-manager` ride with `events` because they are the Events panel's
  // own Impact tab / Calendar overlay (registry: kind:'internal', retired nav entries) — hiding
  // them would break buttons inside the one panel GM IS allowed to open.
  { id: 'B11a', label: 'Events only (subset of B11)', subsetOf: 'B11',
    panels: ['events', 'event-impact', 'calendar-manager'] },
  { id: 'B17a', label: 'Stream Health only (subset of B17)', subsetOf: 'B17',
    panels: ['stream-health'] },
];

export const BUNDLE_BY_ID = Object.fromEntries(PANEL_BUNDLES.map(b => [b.id, b]));

// Card 3 names these but they are not registry panel ids (card 1: "list any id you can't match
// in your reply, rather than guessing"). Pinned by test so the list can't silently drift.
export const BUNDLE_UNMATCHED = [
  { bundle: 'B8', id: 'proj-brief', note: 'Retired registry id (topbar audit 2026-12-08); no such panel exists today.' },
];

// Named in cards 3/4 but not registry panels (views / dashboard tiles / sub-features). Nothing in
// canSeePanel can gate these; recorded so a reader sees they were considered, not forgotten.
export const BUNDLE_NON_PANEL = [
  'Home', 'store dashboard', 'District View', 'Intelligence Summary tile', 'AI Narrative',
  'Needs You Today tile', 'Controls and Integrity tile', 'Digital Sales tile', 'Product Outage panel', 'SAGE findings',
];

// The whole bundle set, in id order (what admin/owner display as "everything").
export const ALL_BUNDLE_IDS = PANEL_BUNDLES.filter(b => !b.subsetOf).map(b => b.id);

// ── Per-role default bundles (card 3 DEFAULTS) ──────────────────────────────────────────────────
// Gated (starred) bundles are NOT here — see ROLE_PENDING_BUNDLES.
// Qualifiers card 3 attaches that a panel-level bundle CANNOT express (read-only, today-only,
// own-store-first, store view) are recorded in ROLE_BUNDLE_QUALIFIERS and are NOT enforced here:
// they are data-scope concerns (RLS accessible_locs / card 6), not panel visibility.
export const ROLE_DEFAULT_BUNDLES = {
  admin:           ALL_BUNDLE_IDS,
  owner:           ALL_BUNDLE_IDS,
  vp:              ['B1', 'B2', 'B3', 'B5', 'B6', 'B7', 'B8', 'B11', 'B12', 'B15', 'B16'],
  do:              ['B1', 'B2', 'B3', 'B4', 'B5', 'B6', 'B7', 'B8', 'B10', 'B11', 'B12', 'B15', 'B16'],
  om:              ['B1', 'B2', 'B3', 'B4', 'B5', 'B6', 'B7', 'B8', 'B10', 'B11', 'B12', 'B16'],
  area_supervisor: ['B1', 'B2', 'B3', 'B4', 'B5', 'B6', 'B7', 'B8', 'B10', 'B11', 'B12', 'B16'],
  gm:              ['B1', 'B2', 'B3', 'B4', 'B5', 'B6', 'B8', 'B10', 'B11a', 'B16'],
  sm_am_dm:        ['B1', 'B2', 'B3', 'B4', 'B5', 'B16'],
  office_staff:    ['B3', 'B4', 'B16'],
  maintenance:     ['B3', 'B10', 'B16'],
  it_tech:         ['B3', 'B16', 'B18', 'B17a'],
  people_training: ['B3', 'B4', 'B16'],
  store_support:   ['B2', 'B3', 'B16'],
  manager:         ['B16'],
};

// Starred bundles: add to the role only once the gate passes.
export const BUNDLE_GATES = {
  speed:   'req-1797362800001 passes, and the Service tile and dt-sos show this week\'s data on 3 fresh loads.',
  FOB:     'the FOB tile shows this month\'s FOB % on 3 fresh loads, never "No FOB data".',
  Squadle: 'the squadle_checklist_records load finishes with no "DATA INCOMPLETE" banner on 3 fresh loads.',
  'card 7': 'card 7 closed.',
};
export const ROLE_PENDING_BUNDLES = {
  vp:        [{ bundle: 'B9', gate: 'FOB' }, { bundle: 'B14', gate: 'card 7' }],
  do:        [{ bundle: 'B9', gate: 'FOB' }, { bundle: 'B13', gate: 'Squadle' }, { bundle: 'B14', gate: 'card 7' }],
  om:        [{ bundle: 'B9', gate: 'FOB' }, { bundle: 'B13', gate: 'Squadle' }, { bundle: 'B14', gate: 'card 7' }],
  area_supervisor: [{ bundle: 'B9', gate: 'FOB' }, { bundle: 'B13', gate: 'Squadle' }, { bundle: 'B14', gate: 'card 7' }],
  gm:        [{ bundle: 'B7', gate: 'speed' }, { bundle: 'B9', gate: 'FOB' }, { bundle: 'B13', gate: 'Squadle' },
              { bundle: 'B14', gate: 'card 7', only: ['gm-brief'] }],
  sm_am_dm:  [{ bundle: 'B7', gate: 'speed' }, { bundle: 'B13', gate: 'Squadle' }],
};

export const ROLE_BUNDLE_QUALIFIERS = {
  gm:           ['B1 store view (card 6)', 'B6 own store first', 'B8 own store (GMs make the projection commits)', 'B11 events only (B11a)'],
  sm_am_dm:     ['B1 store view (card 6)', 'B4 read-only', 'B5 today only'],
  office_staff: ['B4 read-only'],
  it_tech:      ['stream-health only from B17 (B17a)'],
};

// ── Helpers (pure) ──────────────────────────────────────────────────────────────────────────────
export function bundlePanelIds(bundleIds) {
  const out = new Set();
  for (const id of bundleIds || []) for (const p of (BUNDLE_BY_ID[id]?.panels || [])) out.add(p);
  return out;
}

// True iff any of `bundleIds` holds `panelId`. An unknown bundle id grants nothing (fail closed).
export function isPanelInBundles(panelId, bundleIds) {
  if (!panelId || !Array.isArray(bundleIds)) return false;
  for (const id of bundleIds) if (BUNDLE_BY_ID[id]?.panels.includes(panelId)) return true;
  return false;
}

// Registry panels (array of {id}) that no bundle holds — admin/owner-only until assigned.
export function panelsInNoBundle(panels) {
  const held = bundlePanelIds(PANEL_BUNDLES.map(b => b.id));
  return (panels || []).filter(p => !held.has(p.id)).map(p => p.id);
}

// Bundle member ids that do not exist in the given registry array (should equal BUNDLE_UNMATCHED
// ids — and, since unmatched ids are not stored in `panels`, should be empty).
export function bundleIdsMissingFromRegistry(panels) {
  const have = new Set((panels || []).map(p => p.id));
  const missing = [];
  for (const b of PANEL_BUNDLES) for (const id of b.panels) if (!have.has(id)) missing.push(`${b.id}:${id}`);
  return missing;
}

// ── Card 4 — kill-switch list (org_config 'globally_disabled_panels') ────────────────────────────
// Each entry: why it is off, and what must be true before the owner turns it back on. Removing an
// id from the saved list brings the panel back for every role its bundles/perms already allow.
// Registry ids only; the non-panel items in card 4 are in KILL_SWITCH_NON_PANEL below.
export const KILL_SWITCH_PANELS = [
  { ids: ['morning-brief', 'attention', 'priority-brief'],
    why: 'Flag nearly every store with the same CRITICAL cash card telling the GM to run a video audit; the Dec 14 brief shows OEPE 0s for every store.',
    on: 'Card 7 passes.' },
  { ids: ['cash-variance-pattern', 'loss-prevention'],
    why: 'Cash amounts are off.',
    on: 'Cash over/short for one test week matches cash_sheet_daily for every store.' },
  { ids: ['delivery-mix', 'delivery-reconciliation', 'channel-mix', 'channel-intel'],
    why: '0 of 27 stores report digital on some loads; DoorDash and Uber data stop at Dec 4.',
    on: 'Digital mix is above 0 for 27 of 27 on 3 loads and delivery data is less than 2 days old.' },
  { ids: ['smg-voice', 'customer-complaints', 'graded-visits', 'visit-readiness'],
    why: 'Comments stop at Nov 22, complaints at Oct 19, visits at Oct 15, full-scale scores at Jul 25.',
    on: 'Each feed is under 8 days old.' },
  { ids: ['forms-completion', 'forms-reviews', 'time-punches'],
    why: 'All stop at Nov 16 (QSRSoft pause).',
    on: 'The import runs daily again.' },
  { ids: ['checklist-fill', 'store-assessments', 'spot-check-ruler-report'],
    why: 'The tables are empty.',
    on: 'One real submission from a store shows correctly.' },
  { ids: ['perf-reviews'],
    why: 'One review on record, from Sep 2.',
    on: 'A review cycle has been tested end to end with the test logins.' },
  { ids: ['skills-matrix'],
    why: 'Stops at Oct 19.',
    on: 'A current skills import has landed.' },
  { ids: ['task-queue', 'quick-capture'],
    why: 'Tasks stop at Jul 24.',
    on: 'A task created today shows only for its own store.' },
  { ids: ['oil-efficiency', 'conversion-efficiency'],
    why: 'Stop at Oct 20.',
    on: 'Current weekly data has landed.' },
  { ids: ['one-pager'],
    why: 'Stops at Jul 28.',
    on: 'It is built from current data.' },
  { ids: ['launch-planner'],
    why: 'Plan data stops at Nov 9.',
    on: 'A live store opening is being planned.' },
];
export const KILL_SWITCH_NON_PANEL = [
  'Needs You Today tile (same why/on as morning-brief: card 7)',
  'Controls and Integrity tile for store roles (same as cash-variance-pattern)',
  'Digital Sales tile (same as delivery-mix)',
  'Product Outage panel (no registry id; same as forms-completion: QSRSoft pause, import runs daily again)',
  'SAGE findings (no registry id; same as checklist-fill: empty tables)',
];
export const KILL_SWITCH_IDS = KILL_SWITCH_PANELS.flatMap(g => g.ids);
