// @ts-nocheck
// ── 5-tier RBAC default-nav preset (task #88 Stage 2, owner-approved 2026-12-06) ─────────────────
// The implementation of memory/master-rbac-release-recommendation-2026-12-05.md §2 ("Per-role
// minimum release set"). Owner, live 2026-12-06: "go ahead and dispatch the 5-tier RBAC preset" --
// that is the Tier C sign-off §8 of that doc requires. Full write-up of what shipped and why:
// memory/dispatch-rbac-5tier-preset-2026-12-06.md.
//
// WHAT THIS IS: per-tier IN / OUT lists of panel-registry ids, transcribed from §2, plus ONE pure
// function (applyTierPresetToRole) that turns them into a role's `disabledPanels` array -- the
// existing, already-live opt-OUT mechanism (src/engine/permissions.js's isPanelEnabledForRole).
// Zero new schema. One new permission key (`analytics.signalsLab`, the Signals tab gate -- see
// permissions.js) is the only thing here that is not disabledPanels.
//
// WHAT disabledPanels ACTUALLY DOES (measured, not assumed -- read shell.js + App.js before writing
// this): it hides a panel from the sidebar, ⚗ Test Kitchen, and nav search (all three go through
// seesPanel -> canSeePanel). It does NOT block App.js's onOpenModal(...) dispatch (each branch
// checks only perm(...)), routed URLs, or the Reports Hub catalog (which filters on perm keys
// only). That is exactly §2's "OUT of default set (stays reachable)" semantics, which is why §1
// names it as the mechanism.
//
// THREE KINDS OF §2 ENTRY THIS FILE DELIBERATELY DOES NOT PUT IN disabledPanels:
//   1. kind:'optional' panels (aiscan, compare, district-lens, why-engine, ...). Already hidden by
//      default for every role -- they only appear once someone switches them on in Panel Manager.
//      Adding one to disabledPanels would ALSO remove the Panel Manager route (the OPTIONAL_PANELS
//      sidebar pass runs through the same seesPanel), i.e. it would make an "OUT of default set,
//      stays reachable" panel unreachable. So an optional panel in an OUT list is already
//      satisfied as-is; an optional panel in an IN list is only *removed* from disabledPanels (so
//      Panel Manager can surface it) -- per-role default-ON for an optional panel is not something
//      disabledPanels can express (panelVis is per-device, not per-role).
//   2. kind:'hub-tab' / kind:'internal' ids (monthly-proj, fcst-accuracy, labor-allocation,
//      store-kb, lfz-gap, top-bottom, ...). None of them render in the nav, so a disabledPanels
//      entry for one is inert -- nothing reads it. Listing them would look like enforcement and be
//      none. They are kept in the IN/OUT lists (so the transcription of §2 is complete and the
//      tests can see them) but filtered out by EXPRESSIBLE_KINDS below.
//   3. data-manager / stream-health. Already gated by the `data.opsVisibility` permission key
//      (RBAC Stage 1, #2201) -- District+ only. A perm key also blocks App.js's direct
//      onOpenModal/route dispatch, which is the "remove from reachable set" §2/§4.4 actually asks
//      for and which disabledPanels cannot do. Doubling it up in disabledPanels would only make a
//      future per-role grant of the perm key silently not show the nav entry.
//
// HOW A TIER IS APPLIED TO A ROLE (applyTierPresetToRole):
//     next disabledPanels = (existing − tier IN) ∪ (tier OUT, expressible kinds only)
//   §2 wins wherever it speaks. Where §2 is SILENT about a panel, the role's existing setting is
//   kept -- e.g. GM's 2026-11-03 owner-approved 'ranking' trim stays, because §2 never mentions
//   'ranking' for the Store tier. The same formula is used for the code defaults (DEFAULT_ROLES,
//   permissions.js) and for an org's persisted Settings → Roles list (admin.js's "Apply 5-tier
//   preset" button), so both converge on one answer.
//
// INHERITANCE: IN is cumulative upward (§2's own "everything in Store's set, plus:" wording), OUT
// is NOT -- each tier's OUT is exactly what §2 lists for that tier, and a tier's own OUT beats an
// inherited IN (Executive's "most operationally granular Store/Patch tools" case).
//
// PENDING: a handful of §2 IN entries carry an explicit precondition ("once it gets a decision
// line", "once scoping bug fixed"). Each one's precondition was re-measured on 2026-12-06 (see the
// memory file); the ones NOT yet met are treated as OUT of default until it ships, and moving one
// to IN later is a one-line deletion from the relevant PENDING map. Two §2 preconditions were
// measured MET and are therefore treated as plain IN: model-assign/dialedin's bulk-write scoping
// fix (runModelAssignmentBacktest's `locs` param, #2177 -- §2's District text predates that fix
// and says so itself: "a code fix, not a tiering decision"), and composite-indices' `stores`-prop
// fix (App.js passes scopedStores, #2200; CompositeIndicesPanel derives ALL_LOCS from it).

import { PANEL_BY_ID } from '../app/panel-registry.js';

// Role id -> tier. admin/owner are absent on purpose: level-1 bypass, out of scope per §2.
export const TIER_OF_ROLE = {
  gm: 'store', sm_am_dm: 'store', manager: 'store',
  area_supervisor: 'patch',
  om: 'district', do: 'district',
  vp: 'executive',
};

export const TIERS = ['store', 'patch', 'district', 'executive'];

// Only these kinds are affected by a disabledPanels entry in any way that matters for a default
// nav (see header, point 1 and 2). 'optional' is excluded on purpose.
export const EXPRESSIBLE_KINDS = new Set(['nav', 'test-kitchen']);

// ── Store (gm / sm_am_dm / manager) ─────────────────────────────────────────────────────────────
const STORE_IN = [
  'one-pager', 'targets-vs-actual', 'location-dossier', 'weekly-count-status',
  'spot-check-ruler-report', 'pace-target', 'unified-targets', 'targets', 'events',
  'calendar-manager', 'event-impact', 'brief', 'morning-brief', 'curated-home', 'attention',
  'quick-capture', 'sage', 'workflow', 'troubleshoot', 'role-explainer', 'task-queue',
  'eom-dashboard', 'fob-analysis', 'forms-completion', 'forms-library', 'forms-print',
  'checklist-fill', 'squadle-checklist', 'inventory', 'kb', 'about', 'report', 'email-digests',
  'record-day', 'time-punches', 'crew-schedule', 'labor-analytics', 'labor-analysis',
  'weather-impact', 'channel-mix', 'cash-variance-pattern', 'item-velocity',
  'conversion-efficiency', 'oil-efficiency', 'dt-sos', 'news', 'loc-intel', 'trends',
  'customer-complaints', 'delivery-mix', 'graded-visits',
  // Signals: the PANEL is IN at every tier (§2: "LiveOps tab stays IN"); its Scanner/Signal Lab
  // tabs are gated separately by the `analytics.signalsLab` permission key, not by this list.
  'signals',
  // Live Ops: relocated OUT of Signals into its own standalone panel (2026-12-11) -- listed here
  // explicitly, same tier, so §2's original "LiveOps tab stays IN" intent (above) keeps holding
  // for its new home too. Pure relocation, not a widen/narrow -- same perm (analytics.store) it
  // always had as a Signals tab.
  'live-ops',
];
// Listed in §2's Store IN with an explicit precondition not yet met as of 2026-12-06 (measured
// -- see memory file). OUT of the Store default until it ships; delete the line to promote.
const STORE_PENDING = {
  'loss-prevention':        '"once it gets a decision line" (§3.1) -- not built yet',
  'labor-opportunity-cost': '"once narrative gap closed" (§3.1) -- not built yet',
  'fob-reference-table':    '"needing a simplified view first" (§3.1) -- not built yet',
  // 2026-12-10 (Priya's role-panel-curation memo §2.2): same raw-table-no-decision-line defect as
  // the three above, confirmed by the identical grep (zero decisionLine/verdict hits) -- these 4
  // were the ones of her flagged 8 that are actually exposed in STORE_IN today (the other 4 she
  // flagged -- controls-food-cost-link/price-change-impact/dt-oepe-report/daypart-oepe-report --
  // are already Patch/District-only via STORE_OUT or PATCH_IN_EXTRA, never reached Store tier, so
  // there's nothing to gate for them here).
  'weather-impact':         '"lacks decisionLine" (memo §2.2, 2026-12-10) -- not built yet',
  'channel-mix':            '"lacks decisionLine" (memo §2.2, 2026-12-10) -- not built yet',
  'cash-variance-pattern':  '"lacks decisionLine" (memo §2.2, 2026-12-10) -- not built yet',
  'item-velocity':          '"lacks decisionLine" (memo §2.2, 2026-12-10) -- not built yet',
};
const STORE_OUT = [
  'above-store', 'operator-summary', 'why-engine', 'custom-reports', 'controls-food-cost-link',
  'price-change-impact', 'dt-oepe-report', 'daypart-oepe-report', 'compare', 'composite-indices',
  'dar-daypart', 'district-lens', 'aiscan', 'opportunity-dollars', 'trend-report', 'yoy-trends',
  'top-bottom', 'monthly-proj', 'yearly-proj', 'smart-targets-v2', 'dialedin', 'model-assign',
  'dicompare', 'fcst-accuracy', 'fcst-ref', 'forecast-audit', 'forecast-exceptions', 'lfz-gap',
  'lifelenz-bridge', 'proj', 'pvsa', 'launch-planner', 'labor-allocation', 'promo-roi',
  'pricing-engine', 'store-kb', 'metric-lineage', 'panel-manager', 'settings', 'access-log',
  // 'proj-brief' removed 2026-12-08 -- the registry id itself was retired (topbar audit; see
  // panel-registry.js's own comment on that id), so it is no longer a real panel-registry id
  // for this transcription-integrity test to find.
  'priority-brief', 'revintel', 'gm-brief', 'delivery-reconciliation',
];

// ── Patch (area_supervisor) ─────────────────────────────────────────────────────────────────────
const PATCH_IN_EXTRA = [
  'dt-oepe-report', 'daypart-oepe-report', 'loss-prevention', 'labor-opportunity-cost',
  'cash-variance-pattern', 'oil-efficiency', 'conversion-efficiency', 'item-velocity',
  'channel-mix', 'fob-reference-table', 'compare', 'opportunity-dollars', 'dar-daypart',
  'planning', 'monthly-proj', 'yearly-proj', 'smart-targets-v2', 'pvsa', 'lifelenz-bridge',
  // priority-brief's precondition ("once dispatch-site perm key is corrected") was met by #2201.
  'priority-brief', 'pricing-engine',
];
const PATCH_PENDING = {
  // src/engine/coaching.js's LOCS still enumerates Object.keys(STORE_NAMES) (measured 2026-12-06).
  // kind:'optional', so this pending entry changes nothing today (see header point 1) -- recorded
  // so the precondition stays visible next to the decision.
  'gm-brief': '"once scoping bug fixed" (§3.9) -- coaching.js LOCS still unscoped',
};
const PATCH_OUT = [
  'above-store', 'operator-summary', 'why-engine', 'custom-reports', 'controls-food-cost-link',
  'price-change-impact', 'district-lens', 'aiscan', 'model-assign', 'dialedin', 'fcst-accuracy',
  'store-kb', 'metric-lineage', 'panel-manager', 'settings', 'access-log', 'labor-allocation',
];

// ── District (om / do) ──────────────────────────────────────────────────────────────────────────
const DISTRICT_IN_EXTRA = [
  'above-store', 'operator-summary', 'custom-reports', 'controls-food-cost-link',
  'price-change-impact', 'dt-sos', 'ranking', 'aiscan', 'district-lens', 'opportunity-dollars',
  'trend-report', 'yoy-trends', 'fcst-accuracy', 'lifelenz-bridge', 'proj', 'pvsa',
  'monthly-proj', 'yearly-proj', 'smart-targets-v2', 'panel-manager', 'settings',
  'metric-lineage', 'data-manager', 'stream-health', 'pricing-engine',
  // §2 District lists these OUT only pending §4.1's bulk-write scoping fix ("District is otherwise
  // the right altitude... a code fix, not a tiering decision"). That fix is on main (#2177).
  'model-assign', 'dialedin',
  // pay-rate-history is DO-only by its own perm key (payroll.view) -- §2's one OM/DO divergence
  // is already expressed in permissions.js, nothing to add here. Listing it IN for both is safe:
  // IN only ever REMOVES a disabledPanels entry; it cannot grant a perm key.
  'pay-rate-history',
];
const DISTRICT_OUT = [
  'launch-planner', 'fcst-ref', 'delivery-reconciliation', 'access-log', 'store-kb',
];
// forecast-exceptions ("once graduated past test-kitchen") is deliberately NOT listed anywhere for
// District: graduation is a one-field kind: flip that will put it in the nav on its own, and a
// disabledPanels entry here would silently keep it hidden from District after that flip.

// ── Executive (vp) ──────────────────────────────────────────────────────────────────────────────
const EXEC_IN_EXTRA = [
  'why-engine', 'composite-indices', 'model-assign', 'dialedin', 'fcst-ref',
];
// launch-planner: "situational, not forced into the default set" -- silent on purpose.
const EXEC_OUT = [
  'dt-oepe-report', 'daypart-oepe-report', 'spot-check-ruler-report', 'weekly-count-status',
  'delivery-reconciliation', 'checklist-fill',
];

const uniq = (a) => [...new Set(a)];

// Permission keys the preset also GRANTS, per tier (everything else in this file is disabledPanels only).
// 'analytics.sageBeta' (owner 2026-12-17: "Sage let's go for supervisors and up"): Patch, District and Executive get it;
// Store (gm / sm_am_dm / manager) does NOT -- GM is planned later, and 'sage' being in STORE_IN above only means the
// preset never HIDES it, the permission is what keeps it off. A grant only ever sets a key to true; it never removes one.
export const TIER_PERMISSION_GRANTS = {
  'analytics.sageBeta': ['patch', 'district', 'executive'],
};
const grantsForTier = (tier) => Object.keys(TIER_PERMISSION_GRANTS).filter(k => TIER_PERMISSION_GRANTS[k].includes(tier));

function buildTiers() {
  const storePending = Object.keys(STORE_PENDING);
  const patchPending = Object.keys(PATCH_PENDING);
  const store = {
    in: STORE_IN.filter(id => !storePending.includes(id)),
    out: uniq([...STORE_OUT, ...storePending]),
    pending: { ...STORE_PENDING },
  };
  const patchInRaw = uniq([...STORE_IN, ...PATCH_IN_EXTRA]);
  const patch = {
    in: patchInRaw.filter(id => !PATCH_OUT.includes(id) && !patchPending.includes(id)),
    out: uniq([...PATCH_OUT, ...patchPending]),
    pending: { ...PATCH_PENDING },
  };
  const districtIn = uniq([...patch.in, ...DISTRICT_IN_EXTRA]).filter(id => !DISTRICT_OUT.includes(id));
  const district = {
    in: districtIn,
    // Pending entries inherit upward (the precondition hasn't shipped for anyone).
    out: uniq([...DISTRICT_OUT, ...patchPending]),
    pending: { ...PATCH_PENDING },
  };
  const executive = {
    in: uniq([...district.in, ...EXEC_IN_EXTRA]).filter(id => !EXEC_OUT.includes(id)),
    out: uniq([...EXEC_OUT, ...patchPending]),
    pending: { ...PATCH_PENDING },
  };
  return { store, patch, district, executive };
}

/** The resolved per-tier sets: { store|patch|district|executive: { in, out, pending } }. `in`/`out`
 *  are complete transcriptions of §2 (every kind, incl. hub-tab/internal/optional); use
 *  tierDisabledPanels() for what actually goes into a disabledPanels array. */
export const TIER_PRESET = buildTiers();

/** The ids from a tier's OUT list that a disabledPanels entry actually enforces (header point 1-3). */
export function tierDisabledPanels(tier) {
  const t = TIER_PRESET[tier];
  if (!t) return [];
  return t.out.filter(id => EXPRESSIBLE_KINDS.has(PANEL_BY_ID[id]?.kind));
}

/** next disabledPanels = (existing − tier IN) ∪ tierDisabledPanels(tier). Pure. Returns the role
 *  unchanged (same object) for a role id with no tier (admin/owner/custom roles). Existing entries
 *  §2 is silent about -- including unknown/retired ids -- are preserved in their original order. */
export function applyTierPresetToRole(role) {
  const tier = role && TIER_OF_ROLE[role.id];
  if (!tier) return role;
  const tin = new Set(TIER_PRESET[tier].in);
  const kept = (role.disabledPanels || []).filter(id => !tin.has(id));
  const disabledPanels = uniq([...kept, ...tierDisabledPanels(tier)]);
  const grants = grantsForTier(tier);
  const permissions = grants.length ? { ...(role.permissions || {}), ...Object.fromEntries(grants.map(k => [k, true])) } : role.permissions;
  return grants.length ? { ...role, disabledPanels, permissions } : { ...role, disabledPanels };
}

/** Applies the preset to every tiered role in a list; non-tiered roles pass through untouched. */
export function applyTierPreset(roles) {
  return (roles || []).map(applyTierPresetToRole);
}

/** Per-role diff of what applyTierPreset would change, for the admin confirm step:
 *  [{ id, label, tier, hide: [panelId...], unhide: [panelId...], grant: [permKey...] }] -- roles with no change omitted. */
export function tierPresetDiff(roles) {
  const out = [];
  for (const r of roles || []) {
    const tier = TIER_OF_ROLE[r.id];
    if (!tier) continue;
    const before = new Set(r.disabledPanels || []);
    const after = new Set(applyTierPresetToRole(r).disabledPanels);
    const hide = [...after].filter(id => !before.has(id));
    const unhide = [...before].filter(id => !after.has(id));
    const grant = grantsForTier(tier).filter(k => !r.permissions?.[k]);
    if (hide.length || unhide.length || grant.length) out.push({ id: r.id, label: r.label, tier, hide, unhide, grant });
  }
  return out;
}
