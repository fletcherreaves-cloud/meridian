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
    panels: ['curated-home', 'my-store-today', 'patch-front-door'],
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

  // ── "Keep it as it is currently" splits (owner decision 2026-12-15, follow-up to #2458) ───────────
  // The owner said to REVERT the panels the first bundle cut newly handed to some roles: the bundle model
  // must never expose MORE than a role's current (legacy) visible panels. Each split below is the card-3
  // bundle minus exactly the members the role did not see before, so a role that gets the split instead of
  // the parent keeps every panel it had and gains none. Pinned by a subset test over every role.
  { id: 'B5a', label: 'Labor, without opportunity-cost and LifeLenz gap (subset of B5)', subsetOf: 'B5',
    panels: ['labor-analysis', 'labor-analytics'] },                                   // GM, SM/AM/DM
  { id: 'B6a', label: 'Sales and targets, without rankings/trends (subset of B6)', subsetOf: 'B6',
    panels: ['targets-vs-actual', 'unified-targets', 'targets', 'smart-targets-v2', 'pace-target', 'revintel', 'trends',
      'record-day', 'dar-daypart', 'report', 'my-reports'] },                          // GM
  { id: 'B7a', label: 'Speed of service, DT only (subset of B7)', subsetOf: 'B7',
    panels: ['dt-sos'] },                                                              // VP
  { id: 'B8a', label: 'Forecasts: monthly/yearly projections only (subset of B8)', subsetOf: 'B8',
    panels: ['monthly-proj', 'yearly-proj'] },                                         // GM
  { id: 'B12a', label: 'District compare, without district-lens/above-store/org summary (subset of B12)', subsetOf: 'B12',
    panels: ['compare', 'opportunity-dollars'] },                                      // Area Supervisor

  // ── Owner assignments of previously-unassigned panels (2026-12-15) — new bundles, not edits to B1-B19 ─
  { id: 'B20', label: 'Daily ops (owner-assigned)',
    panels: ['live-ops', 'brief'] },                                                   // OM, DO, VP
  { id: 'B21', label: 'Daily Brief and Log Something (owner-assigned)',
    // Both are ON HOLD (card 4) for now -- this bundle makes sure the roles that have them today get them back the
    // moment the hold lifts, instead of finding them in no bundle.
    panels: ['morning-brief', 'quick-capture'] },                                      // GM, SM/AM/DM, AS, OM, DO, VP
  { id: 'B22', label: 'Forms library and printable forms (owner-assigned)',
    panels: ['forms-library', 'forms-print'] },                                        // GM and up
  { id: 'B23', label: 'Priority actions (kept for Area Supervisor)',
    panels: ['priority-brief'] },                                                      // Area Supervisor (still on the hold list)
  { id: 'B24', label: 'Account setup (the new-sign-up splash)',
    // The ONLY thing the `manager` role (every new sign-up) holds: a page saying the account is being set up. No Time Off,
    // no Help, no data (owner 2026-12-15). admin/owner see it too via their bypass; nobody else is given it.
    panels: ['account-setup'] },                                                       // manager
  { id: 'B25', label: 'SAGE advisor (supervisors and up)',
    // Owner 2026-12-17: "Sage let's go for supervisors and up". SAGE itself sits in B14 (AI summaries), which those roles
    // still hold only as a pending (gated) bundle, so SAGE gets its own one-panel bundle: signals / why-engine / gm-brief
    // stay behind B14's gate. area_supervisor, om, do, vp. GM and below are NOT given it (GM is planned later).
    panels: ['sage'] },
];

// ── Splits that close the gains against the owner's LIVE saved roles (2026-12-15, follow-up to #2462) ────────────
// The first splits (B5a..B12a) were measured against DEFAULT_ROLES. The owner's live saved roles are NARROWER (his
// earlier per-role trims), and a dry run of scripts/migrate-org-roles-bundles.mjs against them showed three roles
// GAINING panels they cannot see today. Standing instruction: "keep it as it is currently" -- no role gains a panel.
// Each split below is its parent minus ONLY the named panels (a typo'd exclusion throws at import, so a split can never
// silently drop something else), so a role that gets the split instead of the parent keeps everything the parent gave it
// except the panels it does not see today. The frozen live-shape fixture test pins the zero-gain result.
const _split = (id, label, parent, without) => {
  const p = PANEL_BUNDLES.find(b => b.id === parent);
  const missing = without.filter(x => !p.panels.includes(x));
  if (missing.length) throw new Error(`panel-bundles: split ${id} excludes ${missing.join(', ')} which ${parent} does not hold`);
  PANEL_BUNDLES.push({ id, label, subsetOf: parent, panels: p.panels.filter(x => !without.includes(x)) });
};
_split('B5b',  'Labor, without the LifeLenz gap (subset of B5)', 'B5', ['lfz-gap']);                                  // AS, OM
_split('B6b',  'Sales and targets, without my-reports/revenue/trends (subset of B6)', 'B6', ['my-reports', 'revintel', 'trend-report', 'yoy-trends']);   // AS
_split('B6c',  'Sales and targets, without revenue (subset of B6)', 'B6', ['revintel']);                              // VP
_split('B8b',  'Forecasts: no proj / forecast reports / exceptions (subset of B8)', 'B8', ['proj', 'forecast-reports', 'forecast-exceptions']);          // AS
_split('B8c',  'Forecasts, without proj (subset of B8)', 'B8', ['proj']);                                             // VP
_split('B11b', 'Events and planning, without Planning (subset of B11)', 'B11', ['planning']);                         // AS
_split('B12b', 'District compare: compare only (subset of B12)', 'B12', ['district-lens', 'above-store', 'operator-summary', 'opportunity-dollars']);   // AS
_split('B12c', 'District compare, without opportunity-$ (subset of B12)', 'B12', ['opportunity-dollars']);            // VP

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
  // VP: B7a (not B7) -- the legacy VP never saw the two OEPE-without-parked reports; NO B15 (pay-rate-history is
  // payroll-sensitive and the owner's live VP does not see it -- the card-3 grant is withheld); B6c/B8c/B12c drop
  // revintel / proj / opportunity-dollars, which the live VP does not see either.
  vp:              ['B1', 'B2', 'B3', 'B5', 'B6c', 'B7a', 'B8c', 'B11', 'B12c', 'B16', 'B20', 'B21', 'B22', 'B25'],
  do:              ['B1', 'B2', 'B3', 'B4', 'B5', 'B6', 'B7', 'B8', 'B10', 'B11', 'B12', 'B15', 'B16', 'B20', 'B21', 'B22', 'B25'],
  // OM: B5b (no lfz-gap -- the live OM does not see it). B15 (Pay) KEPT -- owner decision 2026-12-16 ("they can keep the view"): the live OM
  // holds payroll.view and sees pay-rate-history today, so the bundle model must not take the panel away.
  om:              ['B1', 'B2', 'B3', 'B4', 'B5b', 'B6', 'B7', 'B8', 'B10', 'B11', 'B12', 'B15', 'B16', 'B20', 'B21', 'B22', 'B25'],
  // AS: B12b (compare only: no district-lens / above-store / operator-summary / opportunity-dollars), B23 keeps
  // priority-brief, no B20 (owner: OM/DO/VP). B5b/B6b/B8b/B11b close the remaining gains against the live saved AS.
  area_supervisor: ['B1', 'B2', 'B3', 'B4', 'B5b', 'B6b', 'B7', 'B8b', 'B10', 'B11b', 'B12b', 'B16', 'B21', 'B22', 'B23', 'B25'],
  // GM: B5a/B6a/B8a -- keeps what the GM has today; gains no forecast/ranking/trend/LifeLenz-gap panels.
  gm:              ['B1', 'B2', 'B3', 'B4', 'B5a', 'B6a', 'B8a', 'B10', 'B11a', 'B16', 'B21', 'B22'],
  sm_am_dm:        ['B1', 'B2', 'B3', 'B4', 'B5a', 'B16', 'B21'],
  office_staff:    ['B3', 'B4', 'B16'],
  maintenance:     ['B3', 'B10', 'B16'],
  // IT/Tech: no stream-health (owner: it_tech must not gain it; the B17a subset stays defined, unassigned).
  it_tech:         ['B3', 'B16', 'B18'],
  people_training: ['B3', 'B4', 'B16'],
  store_support:   ['B2', 'B3', 'B16'],
  // manager (the role every new sign-up gets): ONLY the Account Setup splash until an admin assigns a real role and
  // stores (owner 2026-12-15: "no Time Off until officially granted, and no data panels"). NEVER a store-data bundle:
  // accessible_locs NULL means unrestricted, so an sm_am_dm-like grant would expose every store. A per-person Time Off
  // ALLOW override (the Time-Off-only flow) is untouched: it still adds that one panel on top.
  manager:         ['B24'],
};

// Starred bundles: add to the role only once the gate passes.
//
// Owner 2026-12-15: B7, B9, B13, B14 should switch on AUTOMATICALLY once their gates pass -- evaluated at runtime from
// signals that already exist, with no new data loads; where no machine-checkable signal exists the bundle stays
// pending and the exact condition is documented. Audited against the code (not assumed): NO gate's full condition
// is machine-checkable today, so none auto-enables and all four stay pending. The audit, per gate:
//   - Every condition ends in "on 3 fresh loads". Nothing persists a per-load pass/fail history (no counter, no
//     log of "this load showed the tile"), and a runtime check can only see the CURRENT session's data.
//   - `speed` and `card 7` also name a request card closing on The Pass -- a human state, not a data signal.
//   - Making access depend on one viewer's session data would also make visibility differ per user and per load.
// `existing` names what a single-load check COULD read today; `missing` is what has to exist before the bundle can
// switch on by itself. When both are in place, flip `autoEnable` and add the check -- not before.
export const BUNDLE_GATE_SPECS = {
  speed: {
    condition: 'req-1797362800001 passes, and the Service tile and dt-sos show this week\'s data on 3 fresh loads.',
    autoEnable: false,
    existing: 'Single-load data freshness: stream-freshness.js STREAMS (glimpse / DAR / lifelenzDar) per dsField.',
    missing: 'A persisted per-load pass history ("3 fresh loads") and a machine-readable close state for card req-1797362800001.',
  },
  FOB: {
    condition: 'the FOB tile shows this month\'s FOB % on 3 fresh loads, never "No FOB data".',
    autoEnable: false,
    existing: 'Single-load: ds.qsrFobRows has a current-month row (STREAMS key "fob" -- NOTE that stream is paused for the QSRSoft compliance triage, so it is not updating today).',
    missing: 'A persisted per-load pass history ("3 fresh loads"); a live FOB source while the QSRSoft pull is paused.',
  },
  Squadle: {
    condition: 'the squadle_checklist_records load finishes with no "DATA INCOMPLETE" banner on 3 fresh loads.',
    autoEnable: false,
    existing: 'Single-load: the load\'s own failed-pages flag that drives the DATA INCOMPLETE banner (lib/data-source-names.js dataIncompleteMessage) and STREAMS key "squadle" freshness.',
    missing: 'A persisted per-load pass history ("3 fresh loads").',
  },
  'card 7': {
    condition: 'card 7 closed.',
    autoEnable: false,
    existing: 'None -- card 7 is a request card on The Pass.',
    missing: 'A machine-readable close state for card 7 (or the owner flips the bundle by hand).',
  },
};
// Back-compat: the plain-English condition per gate (the Roles screen prints these).
export const BUNDLE_GATES = Object.fromEntries(Object.entries(BUNDLE_GATE_SPECS).map(([k, v]) => [k, v.condition]));
// PENDING = not on yet. Each entry names its gate; the gate's exact condition, what existing signal could read it and
// what is missing are in BUNDLE_GATE_SPECS above. Nothing here auto-enables today (see that audit).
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
  gm:           ['B1 store view (card 6)', 'B6a own store first', 'B8a monthly/yearly only (owner 2026-12-15: no projection-commit panels beyond today)', 'B11 events only (B11a)'],
  sm_am_dm:     ['B1 store view (card 6)', 'B4 read-only', 'B5a today only'],
  office_staff: ['B4 read-only'],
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

// ── Card 4 — the HOLD list (org_config 'globally_disabled_panels'; identifiers keep their old names) ──────
// These panels are ON HOLD, not killed: paused for every role except admin/owner (who still see them, so they can
// check the fix) until the condition in `on` is met. Each entry: why it is on hold, and what must be true before
// the owner takes it off hold. Removing an id from the saved list brings the panel back for every role its
// bundles/perms already allow.
// Registry ids only; the non-panel items in card 4 are in KILL_SWITCH_NON_PANEL below.
// (KILL_SWITCH_* are historical identifiers -- kept so nothing that imports them breaks; the product wording is "on hold".)
export const KILL_SWITCH_PANELS = [
  // `on` is a clause that reads after "Turns back on when": (Panel Manager and "What You Can Do" show it verbatim).
  // Owner 2026-12-15 on morning-brief + quick-capture: his earlier "no" to GMs losing them is REPLACED by his later
  // explicit agreement to hold them; they stay on this list (bundle B21 already holds them for the roles that had
  // them, so they return the moment the hold lifts). The causes (CRITICAL cash cards, OEPE 0s) are being fixed by
  // #2457/#2454.
  { ids: ['morning-brief', 'attention', 'priority-brief'],
    why: 'Flag nearly every store with the same CRITICAL cash card telling the GM to run a video audit; the Dec 14 brief shows OEPE 0s for every store.',
    on: 'card 7 passes' },
  { ids: ['cash-variance-pattern', 'loss-prevention'],
    why: 'Cash amounts are off.',
    on: 'cash over/short for one test week matches cash_sheet_daily for every store' },
  { ids: ['delivery-mix', 'delivery-reconciliation', 'channel-mix', 'channel-intel'],
    why: '0 of 27 stores report digital on some loads; DoorDash and Uber data stop at Dec 4.',
    on: 'digital mix is above 0 for 27 of 27 on 3 loads and delivery data is less than 2 days old' },
  // Owner intent: hide a feed when its data is not current enough to act on. TODAY this is a manual hold -- someone
  // removes the ids once the feeds are fresh; automatic freshness hiding is a backlog item (see the memory note).
  { ids: ['smg-voice', 'customer-complaints', 'graded-visits', 'visit-readiness'],
    why: 'Comments stop at Nov 22, complaints at Oct 19, visits at Oct 15, full-scale scores at Jul 25 -- not current enough to act on.',
    on: 'the feed is under 8 days old (it reappears automatically)' },
  { ids: ['forms-completion', 'forms-reviews', 'time-punches'],
    why: 'All stop at Nov 16 (QSRSoft pause).',
    on: 'a good source is found (paused until then)' },
  { ids: ['checklist-fill', 'store-assessments', 'spot-check-ruler-report'],
    why: 'The tables are empty.',
    on: 'one real submission from a store shows correctly' },
  { ids: ['perf-reviews'],
    why: 'One review on record, from Sep 2.',
    on: 'a review cycle has been tested end to end with the test logins' },
  { ids: ['skills-matrix'],
    why: 'Stops at Oct 19.',
    on: 'a current skills import has landed' },
  { ids: ['task-queue', 'quick-capture'],
    why: 'Tasks stop at Jul 24.',
    on: 'a task created today shows only for its own store' },
  { ids: ['oil-efficiency', 'conversion-efficiency'],
    why: 'Stop at Oct 20.',
    on: 'current weekly data has landed' },
  { ids: ['one-pager'],
    why: 'Stops at Jul 28.',
    on: 'it is built from current data' },
  { ids: ['launch-planner'],
    why: 'Plan data stops at Nov 9.',
    on: 'a live store opening is being planned' },
];
export const KILL_SWITCH_NON_PANEL = [
  'Needs You Today tile (same why/on as morning-brief: card 7)',
  'Controls and Integrity tile for store roles (same as cash-variance-pattern)',
  'Digital Sales tile (same as delivery-mix)',
  'Product Outage panel (no registry id; same as forms-completion: QSRSoft pause, a good source is found)',
  'SAGE findings (no registry id; same as checklist-fill: empty tables)',
];
export const KILL_SWITCH_IDS = KILL_SWITCH_PANELS.flatMap(g => g.ids);
// Ids the owner has taken OFF the hold list (the migration script removes them from whatever is already saved).
// Empty: on 2026-12-15 he first said GMs must not lose Daily Brief / Log Something, then explicitly agreed to hold them.
export const RETIRED_KILL_IDS = [];

// ── Owner decisions on previously-unassigned panels (2026-12-15) ─────────────────────────────────────
// email-digests is deliberately in NO bundle: an explicit owner decision (admin/owner only), not an oversight.
export const EXPLICITLY_ADMIN_ONLY = ['email-digests'];
// Still unassigned and NOT decided -- admin/owner only until the owner answers. Pinned by test so a panel
// cannot slip into a bundle (or out of this list) without a deliberate edit.
// bonus-scoreboard added 2026-12-17 (new Test Kitchen panel, card req-1797474900004): no bundle decided yet.
export const OPEN_UNASSIGNED = ['daily-review', 'dicompare', 'loc-intel', 'weather-impact', 'bonus-scoreboard'];

// ── Hold copy helpers (user-facing: Panel Manager, "What You Can Do") ─────────────────────────────────
// The hold groups that currently apply, given the saved list: each group's panels that are on the list, plus the
// group's own "turns back on when" condition. Pure.
export function holdGroupsFor(savedList) {
  const on = new Set(Array.isArray(savedList) ? savedList : []);
  return KILL_SWITCH_PANELS
    .map(g => ({ ids: g.ids.filter(id => on.has(id)), why: g.why, on: g.on }))
    .filter(g => g.ids.length);
}
// One panel's hold reason + condition, or null when it is not one of the documented hold panels.
export function holdInfoFor(panelId) {
  const g = KILL_SWITCH_PANELS.find(x => x.ids.includes(panelId));
  return g ? { why: g.why, on: g.on } : null;
}
export const HOLD_ADMIN_NOTE = 'Admin and owner still see held panels, so the fix can be checked before they go back on.';
