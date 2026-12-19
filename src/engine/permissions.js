// Meridian — Permission Engine
// Roles are org-configurable (not hardcoded). Each role has a level (lower = more authority),
// a set of permission toggles, and optional metadata. Level 1 roles always bypass all checks.
//
// Dispatch #148 (Performance Review continuity, Phase 1) — the real 7-rung reviewer-hierarchy
// ladder, replacing the old 3-tier stub (admin/area_supervisor/manager only). Per
// memory/plan-performance-review-continuity-2026-08-26.md decision #4 (sharpened by #6), the
// real ladder a review chain walks is:
//   SM/AM/DM (one rung, 3 titles) → GM → AS → OM → DO → VP → Owner/Developer (top)
// `level` continues to mean "lower = more authority" (level 1 = top), consistent with the
// existing scheme, so `sm_am_dm`=7 (bottom) up through `owner`=1 (top).
//
// 'admin' and 'manager' are KEPT UNCHANGED (id, level, permissions, color, system) rather than
// renamed/collapsed into the new ladder -- flagged as a genuine ambiguity in dispatch-148.md
// ("unclear yet whether they collapse into GM/Owner or stay distinct utility roles"). Real live
// profiles.role values already use these exact id strings (schema.sql's `get_my_role()` /
// `profiles.role` check constraint), so renaming or renumbering them is a live-user-affecting
// change this dispatch does not have standing to make silently. See this dispatch's PR body for
// the explicit open question this leaves for the PM.
//
// PANELS is imported here (not the other way around — panel-registry.js itself imports nothing)
// strictly for timeOffLockdownPanelIds()/buildTimeOffOnlyOverrideRows() below, so the "deny every
// OTHER registered panel" list is derived from the real registry rather than hand-maintained.
import { PANELS, PANEL_BY_ID, UNASSIGNED_SIGNUP_ROLE } from '../app/panel-registry.js';
// The 5-tier default-nav preset (task #88 Stage 2) -- DEFAULT_ROLES below is run through it so the
// code defaults and an org's persisted Settings -> Roles list (admin.js's "Apply 5-tier preset")
// resolve through the exact same formula. That module imports only panel-registry.js, never this
// file, so there is no import cycle.
import { applyTierPreset } from './rbac-tier-preset.js';
// Panel bundles (Claude role and panel plan, 2026-12-15, cards 2-4): panels are OFF by default; a role
// sees a panel only when one of its `enabledBundles` holds it. Imports nothing -- no cycle.
// NOTE: DEFAULT_ROLES carry NO `enabledBundles` EXCEPT `manager` (['B24'], the Account Setup splash only). A role is on the
// bundle model only when a PERSISTED role says so (the migration script or the "Switch to panel bundles" button write it, from
// ROLE_DEFAULT_BUNDLES); otherwise a role appended by mergeMissingDefaultRoles, or the defaults used on a failed org_config
// fetch, would flip to bundle mode at deploy and break "inert until migrated". `manager` is the one deliberate exception: it is
// the role of every uninvited sign-up, whose tenant-less profile cannot read org_config at all and therefore runs on exactly
// these defaults -- it must fail CLOSED (splash only), never onto the legacy ~83-panel manager template. No live profile holds
// the role today, so nobody loses anything; reconcileSignupRoleBundles (below) applies the same rule to a persisted list.
import { ROLE_DEFAULT_BUNDLES, isPanelInBundles } from './panel-bundles.js';

const ORG_ROLES_KEY = 'mf_org_roles_v1';
const ORG_ROLES_PRESET_SNAPSHOT_KEY = 'mf_org_roles_preset_snapshot_v1';

// ── Permission registry ────────────────────────────────────────────────────────
// Single source of truth for what permission keys exist and how they're grouped.
export const PERMISSION_GROUPS = [
  {
    group: 'Performance Reviews',
    items: [
      { key: 'reviews.view',      label: 'View reviews' },
      { key: 'reviews.create',    label: 'Create & edit reviews' },
      { key: 'reviews.submit',    label: 'Submit reviews for approval' },
      { key: 'reviews.approve',   label: 'Approve or return reviews' },
      { key: 'reviews.delete',    label: 'Delete reviews' },
      { key: 'reviews.customize', label: 'Customize scoring weights & thresholds' },
    ],
  },
  {
    group: 'Analytics & Intelligence',
    items: [
      { key: 'analytics.dashboard',   label: 'Command Center / Dashboard' },
      { key: 'analytics.store',       label: 'Store analytics & detail' },
      { key: 'analytics.district',    label: 'District / multi-store views' },
      { key: 'analytics.labor',       label: 'Labor analytics' },
      { key: 'analytics.forecasting', label: 'Forecasting tools' },
      { key: 'analytics.brief',       label: 'Morning Brief' },
      { key: 'analytics.ai',          label: 'AI Scan, Why Engine, insights' },
      { key: 'analytics.integrity',   label: 'Data integrity & audit tools' },
      // Signals' analyst-grade tabs (task #88 Stage 2, owner-approved 2026-12-06 -- memory/
      // master-rbac-release-recommendation-2026-12-05.md §2/§1). The Signals PANEL stays open to
      // every tier (its LiveOps tab is in every tier's default set), so a whole-panel
      // disabledPanels entry can't express this; this key gates just the Scanner / Signal Lab /
      // Graveyard tabs inside SignalsPanel. District altitude and up (om/do/vp + level-1).
      { key: 'analytics.signalsLab',  label: 'Signals analyst tabs (Scanner, Signal Lab)' },
      // Topbar/status-strip audit (2026-12-08, owner-approved live) -- SAGE had
      // perm:null (panel-registry.js) from day one, i.e. zero role gate, plus a dedicated
      // always-visible topbar button with no permission guard of its own (App.js's modal
      // router). Owner approved gating it to admin/owner only; widened 2026-12-17 (owner: "Sage let's go
      // for supervisors and up") to area_supervisor, om, do and vp. GM, sm_am_dm, manager and the
      // department roles stay off (GM is planned later). Named 'sageBeta' (not plain
      // 'analytics.sage') because this is an access-control trim on a shipped tool, not a new
      // capability grant -- the key name says what it actually does today (admin/owner-only
      // preview), not what it might become once a broader rollout decision is made.
      { key: 'analytics.sageBeta', label: 'SAGE AI advisor' },
    ],
  },
  {
    group: 'Administration',
    items: [
      { key: 'data.upload',        label: 'Upload data files' },
      // Split off `data.upload` (task #88 / RBAC audit §4.4, owner-approved 2026-12-06):
      // `data.upload` was designed around "who can upload their own store's Ops Report/FOB
      // Excel" (a legitimate Store-tier need, still gated by this key alone -- see shell.js's
      // "↑ Load files" item) but was ALSO the sole gate on Data Manager / Stream Health, whose
      // real content is cross-stream pull health + triggering org-wide GitHub Actions sync
      // workflows for every store, not "upload a file." Those are two different questions that
      // shared one key -- this key answers the second one. District altitude (om/do/vp) and
      // above, not Patch (area_supervisor) or Store (gm/sm_am_dm/manager): confirmed by reading
      // every ROLE_PERMISSION_TEMPLATES entry below, not assumed.
      { key: 'data.opsVisibility',  label: 'View data-stream health & trigger org-wide syncs (Data Manager / Stream Health)' },
      { key: 'settings.view',      label: 'View settings panel' },
      { key: 'settings.edit',      label: 'Edit app settings & preferences' },
      { key: 'users.manage.all',   label: 'Full user management (Admin Panel)' },
      { key: 'users.manage.lower', label: 'Manage lower-level users' },
    ],
  },
  {
    group: 'Payroll',
    items: [
      // Owner request 2026-10-15 (pay-rate history): wage data is a different sensitivity tier
      // from everything else analytics.labor already covers (store-level AROP, scheduling) --
      // deliberately its own key, not folded into analytics.labor, so it can stay Owner/Admin/
      // DO-only while labor analytics stays broadly available. The actual enforcement boundary
      // is Supabase RLS (get_my_role() in ('admin','owner','do') on employee_pay_rate_changes/
      // lifelenz_shift_pay) -- this key only gates the nav entry + load, same "UI-layer gate,
      // RLS is the real boundary" relationship every other permission key here has.
      { key: 'payroll.view', label: 'Pay rate history & payroll impact (wage data)' },
    ],
  },
  {
    group: 'Projections & Targets Ownership',
    items: [
      // Owner request 2026-11-07: "designate someone... in charge of projections for an
      // organization as that should not be spread across all roles." Default baseline per the
      // owner's own words ("safe to assign to DO/VP and above") is DO/VP and above (admin/owner/
      // vp/do); everyone else needs an explicit src/engine/panel-ownership.js grant (named
      // delegation, e.g. for a different operator/org) to pass canOwnPanel(). Owner also
      // confirmed Smart Targets' "Apply as Official" and the Monthly/Yearly Targets editors are
      // "the same zone" as Projections lock/edit -- one key gates all four write actions.
      { key: 'projections.own', label: 'Lock/edit Projections, Smart Targets Apply-as-Official, Monthly/Yearly Targets' },
    ],
  },
  {
    group: 'Security',
    items: [
      // Static baseline only -- admin/supervisor always match security_findings' RLS tier, but
      // that policy ALSO allows manager when org_config.gm_identity_reveal_enabled is true, which
      // this static per-role template can't express (it's an org-wide runtime flag, not a role
      // property). src/views/security-panel.js's securityPanelAccess() does the real, live check
      // for manager -- this key only decides whether the nav entry is worth attempting at all
      // (manager: true, so they see it and the panel resolves the real answer; the panel itself
      // never trusts this key alone).
      { key: 'security.view', label: 'View Security panel (loss-prevention findings)' },
      // Owner request 2026-10-17 (app_access_log). Deliberately its own key, tighter than
      // payroll.view's ('admin','owner','do') — this is oversight OF a DO's own logins/panel
      // views too, not something a DO reviews for others. Enforcement boundary is Supabase RLS
      // (get_my_role() in ('admin','owner') on app_access_log) — same "UI-layer gate, RLS is
      // the real boundary" relationship every other permission key here has.
      { key: 'security.auditLog', label: 'View access/audit log (admin/owner only)' },
    ],
  },
];

// Flat list of all permission keys (derived — do not hardcode elsewhere)
export const ALL_PERMISSION_KEYS = PERMISSION_GROUPS.flatMap(g => g.items.map(i => i.key));

// ── Default permission sets ────────────────────────────────────────────────────
const ADMIN_PERMS = Object.fromEntries(ALL_PERMISSION_KEYS.map(k => [k, true]));

const SUPERVISOR_PERMS = {
  'reviews.view':           true,
  'reviews.create':         true,
  'reviews.submit':         true,
  'reviews.approve':        true,   // scoped to accessible_locs at the data layer
  'reviews.delete':         false,
  'reviews.customize':      false,
  'analytics.dashboard':    true,
  'analytics.store':        true,
  'analytics.district':     true,
  'analytics.labor':        true,
  'analytics.forecasting':  true,
  'analytics.brief':        true,
  'analytics.ai':           true,
  'analytics.integrity':    false,
  'analytics.signalsLab':   false,  // Patch -- §2: Scanner/Signal Lab are Store/Patch-excluded
  'analytics.sageBeta':     true,  // supervisors and up (owner 2026-12-17: "Sage let's go for supervisors and up") -- see that key's own comment
  'data.upload':            true,
  // Patch altitude -- recommended OUT of the sync-trigger surface (RBAC audit §4.4/§2); OM_PERMS
  // below overrides this back to true at District altitude, where the panels' content actually
  // matches.
  'data.opsVisibility':     false,
  'settings.view':          false,
  'settings.edit':          false,
  'users.manage.all':       false,
  'users.manage.lower':     true,
  'security.view':          true,
  'payroll.view':           false,
  'security.auditLog':      false,
  'projections.own':        false,
};

const MANAGER_PERMS = {
  'reviews.view':           true,
  'reviews.create':         true,
  'reviews.submit':         true,
  'reviews.approve':        false,
  'reviews.delete':         false,
  'reviews.customize':      false,
  'analytics.dashboard':    true,
  'analytics.store':        true,
  'analytics.district':     false,
  'analytics.labor':        true,
  'analytics.forecasting':  false,
  'analytics.brief':        true,
  'analytics.ai':           false,
  'analytics.integrity':    false,
  'analytics.signalsLab':   false,
  'analytics.sageBeta':     false, // admin/owner only -- see that key's own comment
  'data.upload':            false,
  'data.opsVisibility':     false,
  'settings.view':          false,
  'settings.edit':          false,
  'users.manage.all':       false,
  'users.manage.lower':     false,
  'payroll.view':           false,
  // true, not false: a manager's REAL access is org_config.gm_identity_reveal_enabled, a runtime
  // flag this static template can't see. Set true so the nav entry appears and
  // securityPanelAccess() resolves the live answer -- false here would hide the entry from every
  // manager even when their org has the flag on, which is looser-by-omission in the wrong
  // direction (a manager who SHOULD have access getting none) rather than the direction this
  // build is careful about (nobody sees more than RLS allows).
  'security.view':          true,
  'security.auditLog':      false,
  'projections.own':        false,
};

// ── office_staff (owner ask, live, 2026-12-06) ──────────────────────────────────
// "when adding user manually, add roles for admin, owner and office staff" -- no exact permission
// spec was given beyond that one sentence, so this is a JUDGMENT CALL, flagged explicitly here and
// in the PR body for the owner to sanity-check, not asserted as obviously correct: a straight copy
// of MANAGER_PERMS (no elevated operational-data access -- same conservative baseline a brand-new
// store-level signup gets) rather than a hand-tuned template. Office staff's one must-have --
// "full ability to use Time Off" -- doesn't actually need a permission key at all: the `time-off`
// panel is registered with `perm: null` (panel-registry.js), i.e. open to every role regardless of
// template, same as `about`/`sage`/`kb`/etc. Everything else "office/administrative" MANAGER_PERMS
// already grants (reviews.view/create/submit, the Morning Brief, Store analytics/labor/dashboard)
// carries over unchanged. If the owner wants office_staff to see LESS than manager in some
// specific area, that is a one-line override here, not a reason to block shipping this baseline.
const OFFICE_STAFF_PERMS = { ...MANAGER_PERMS };

// ── Maintenance / IT-Tech / People & Training departments (owner ask, live, 2026-12-12) ────────
// "I also have company maintenance team, it/tech team, people/training team and office staff" --
// company-wide department teams, the same shape office_staff already is (a non-operational
// utility role, not a store/district org-chart tier), so these three follow OFFICE_STAFF_PERMS'
// own precedent exactly: a straight copy of MANAGER_PERMS as the conservative baseline, flagged
// here (not asserted correct) because no permission spec beyond the team names was given. If any
// of these three should see MORE or LESS than a manager in some specific area -- Maintenance
// seeing FOB/inventory more broadly, IT/Tech seeing Data Manager/stream health, People & Training
// seeing onboarding/roster tools -- that's a follow-up one-line override here, not a reason to
// hold this baseline back.
const MAINTENANCE_PERMS     = { ...MANAGER_PERMS };
const IT_TECH_PERMS         = { ...MANAGER_PERMS };
const PEOPLE_TRAINING_PERMS = { ...MANAGER_PERMS };

// ── Store Support (owner ask, live, 2026-12-12) ─────────────────────────────────
// Mario Reeves -- a dedicated, full-time above-store role with no org-chart peer: solely
// responsible for preparing every Oklahoma location for its annual RGR (Running Great
// Restaurants) graded visit, ~20 visits/year, 2+ weeks prep each. Owner's own framing: "You can
// make him simply above store, if you'd like or Store Support" -- picked Store Support since his
// job is a genuine cross-store operational function (closer to AS/OM territory than an
// office/admin department), not a store-level or coaching-authority role. Same conservative
// baseline as office_staff/maintenance/it_tech/people_training above -- a straight MANAGER_PERMS
// copy, flagged as a judgment call rather than hand-tuned, since the only spec given is the job
// description, not a permission list. If Store Support should see MORE than a manager (deeper
// Visit Readiness / Graded Visits access across every OK store, which is literally this role's
// whole job) that's a follow-up one-line override here, not a reason to hold this baseline back.
const STORE_SUPPORT_PERMS = { ...MANAGER_PERMS };

// ── The 7-rung review-hierarchy ladder (dispatch #148) ─────────────────────────
// SM/AM/DM (bottom, level 7) → GM → AS (`area_supervisor`, id reused from the old 3-tier stub --
// same concept, same real profiles.role values) → OM → DO → VP → Owner/Developer (top, level 1).
const OWNER_PERMS = { ...ADMIN_PERMS };

const VP_PERMS = {
  'reviews.view':           true,
  'reviews.create':         true,
  'reviews.submit':         true,
  'reviews.approve':        true,
  'reviews.delete':         false,
  'reviews.customize':      false,
  'analytics.dashboard':    true,
  'analytics.store':        true,
  'analytics.district':     true,
  'analytics.labor':        true,
  'analytics.forecasting':  true,
  'analytics.brief':        true,
  'analytics.ai':           true,
  'analytics.integrity':    true,
  'analytics.signalsLab':   true,   // Executive -- inherited by DO_PERMS' spread
  'analytics.sageBeta':     true,  // supervisors and up (owner 2026-12-17: "Sage let's go for supervisors and up") -- see that key's own comment
  'data.upload':            true,
  // District/Executive altitude -- the tier Data Manager/Stream Health's content actually
  // matches (RBAC audit §4.4/§2). Inherited by DO_PERMS' spread below with no override needed.
  'data.opsVisibility':     true,
  'settings.view':          true,
  'settings.edit':          false,
  'users.manage.all':       false,
  'users.manage.lower':     true,
  'security.view':          true,
  // Owner-corrected 2026-11-11 (fresh-eyes role audit) -- was `false` here with DO_PERMS
  // overriding it to `true`, so a VP (level 2, outranks DO's level 3) saw LESS than the role
  // reporting to them. Owner: "They should be equal in settings > Role up to DO level" -- raised
  // VP to match DO rather than lowering DO. `security.auditLog` was NOT part of this fix -- it
  // was already `false` for both VP and DO (a wrong claim in the audit doc corrected before this
  // edit, not carried into the fix).
  'payroll.view':           true,
  'security.auditLog':      false, // stays false in DO_PERMS too -- see that key's own comment
  // DO/VP and above (owner-stated 2026-11-07) -- true here, inherited by DO_PERMS' spread below.
  'projections.own':        true,
};

const DO_PERMS = {
  ...VP_PERMS,
  'analytics.integrity':    false,
  // payroll.view no longer needs an override here -- VP_PERMS now already carries `true` (see
  // that key's own comment above, 2026-11-11) and this line would just reassert the same value.
  // Left out deliberately rather than kept as a no-op override, so a future VP_PERMS change can't
  // silently be undone by this spread.
};

const OM_PERMS = {
  ...SUPERVISOR_PERMS,
  'analytics.integrity':    true,
  // District altitude -- SUPERVISOR_PERMS (area_supervisor, Patch) sets this false; OM is the
  // lowest District rung and the recommended floor for Data Manager/Stream Health (§4.4/§2).
  'data.opsVisibility':     true,
  // District -- same floor as data.opsVisibility just above (§2: Scanner/Signal Lab default-visible
  // at District/Executive only).
  'analytics.signalsLab':   true,
};

const GM_PERMS = {
  'reviews.view':           true,
  'reviews.create':         true,
  'reviews.submit':         true,
  'reviews.approve':        true,   // approves SM/AM/DM reviews for their own store
  'reviews.delete':         false,
  'reviews.customize':      false,
  'analytics.dashboard':    true,
  'analytics.store':        true,
  'analytics.district':     false,
  'analytics.labor':        true,
  'analytics.forecasting':  false,
  'analytics.brief':        true,
  'analytics.ai':           false,
  'analytics.integrity':    false,
  'analytics.signalsLab':   false,
  'analytics.sageBeta':     false, // admin/owner only -- see that key's own comment
  'data.upload':            true,
  'data.opsVisibility':     false,
  'settings.view':          false,
  'settings.edit':          false,
  'users.manage.all':       false,
  'users.manage.lower':     true,
  'security.view':          true,
  'payroll.view':           false,
  'security.auditLog':      false,
  'projections.own':        false,
};

const SM_AM_DM_PERMS = {
  'reviews.view':           true,   // their own review only, at the data layer
  'reviews.create':         false,
  'reviews.submit':         false,
  'reviews.approve':        false,
  'reviews.delete':         false,
  'reviews.customize':      false,
  'analytics.dashboard':    true,
  'analytics.store':        true,
  'analytics.district':     false,
  'analytics.labor':        true,
  'analytics.forecasting':  false,
  'analytics.brief':        true,
  'analytics.ai':           false,
  'analytics.integrity':    false,
  'analytics.signalsLab':   false,
  'analytics.sageBeta':     false, // admin/owner only -- see that key's own comment
  'data.upload':            false,
  'data.opsVisibility':     false,
  'settings.view':          false,
  'settings.edit':          false,
  'users.manage.all':       false,
  'users.manage.lower':     false,
  'security.view':          true,
  'payroll.view':           false,
  'security.auditLog':      false,
  'projections.own':        false,
};

export const ROLE_PERMISSION_TEMPLATES = {
  admin:           ADMIN_PERMS,
  owner:           OWNER_PERMS,
  vp:              VP_PERMS,
  do:              DO_PERMS,
  om:              OM_PERMS,
  area_supervisor: SUPERVISOR_PERMS,
  gm:              GM_PERMS,
  sm_am_dm:        SM_AM_DM_PERMS,
  manager:         MANAGER_PERMS,
  office_staff:    OFFICE_STAFF_PERMS,
  maintenance:     MAINTENANCE_PERMS,
  it_tech:         IT_TECH_PERMS,
  people_training: PEOPLE_TRAINING_PERMS,
  store_support:   STORE_SUPPORT_PERMS,
};

// ── Built-in roles ─────────────────────────────────────────────────────────────
// Ordered top (most authority, level 1) to bottom (least authority, level 7+) for readability;
// `level` is the field that actually governs authority, not array order.
//
// Wrapped in applyTierPreset (task #88 Stage 2, owner-approved 2026-12-06): every tiered role's
// disabledPanels is (the literal below − §2's IN for its tier) ∪ §2's OUT for its tier -- see
// src/engine/rbac-tier-preset.js's header for the exact rule, and for why some §2 entries are
// deliberately NOT expressed as disabledPanels. The literal arrays below are the PRE-preset
// baseline (e.g. gm's 2026-11-03 trim) and stay as written so the preset's "§2 is silent -> keep
// what was there" behavior is visible and testable, not folded away.
export const DEFAULT_ROLES = applyTierPreset([
  // Pre-existing system/utility roles -- kept exactly as they were (see file-header note).
  { id: 'admin',           label: 'Admin',            level: 1, color: '#f59e0b', system: true,  permissions: ADMIN_PERMS, description: 'Full access to everything, including settings and user management.', descriptionDraft: true },
  // The 7-rung review-hierarchy ladder (new, dispatch #148).
  // Label changed 2026-12-09 (owner go-ahead, same-day RBAC dispatch): "Owner" in this app's
  // RBAC sense is Fletcher (owner + developer); "Owner / Operator" is the label a business
  // owner/operator (Ryan, Gary, etc.) actually recognizes themselves in. The `id`/`level`/
  // `permissions` are UNCHANGED -- this is a label-only change, zero RLS/schema impact, since
  // every RLS policy and every hasPermission() check keys off the `id` ('owner'), never the
  // label. Genuine engineering/developer-only capability is now its own additive, non-RLS
  // `profiles.is_developer` boolean flag -- see its three real gates (App.js's PanelManagerPanel
  // hold, management.js's "Dev" Settings section, task-queue.js's Feature-Request
  // dev_notes field) -- deliberately NOT folded into this role id, for the same "don't touch the
  // 24+ hardcoded role-literal RLS policies" reason recorded the night this was scoped.
  { id: 'owner',           label: 'Owner / Operator', level: 1, color: '#f5bc00', system: true,  permissions: OWNER_PERMS, description: 'Business owner/operator -- sees everything, same top tier as Admin.', descriptionDraft: true },
  { id: 'vp',              label: 'VP',                level: 2, color: '#8b5cf6', system: true,  permissions: VP_PERMS, description: 'All stores, results only.', descriptionDraft: true },
  { id: 'do',              label: 'DO (District Ops)', level: 3, color: '#6366f1', system: true,  permissions: DO_PERMS, description: 'Director of operations.', descriptionDraft: true },
  { id: 'om',              label: 'OM (Ops Manager)',  level: 4, color: '#0ea5e9', system: true,  permissions: OM_PERMS, description: 'Over several supervisors.', descriptionDraft: true },
  // disabledPanels (Panel Readiness triage, 2026-12-13 -- owner review flagged "District Lens:
  // currently ungated or wrong-gated"). Measured against the real canSeePanel(): true for
  // area_supervisor, because SUPERVISOR_PERMS carries analytics.district:true (needed for
  // priority-brief, a real Patch-tier panel on the SAME key) -- but district-lens is kind:
  // 'optional', so rbac-tier-preset.js's own PATCH_OUT entry for it (and master-rbac-release-
  // recommendation-2026-12-05.md §2's explicit "district-lens (too abstract at this altitude
  // despite having the permission)" finding) never actually takes effect: EXPRESSIBLE_KINDS
  // only lets a disabledPanels entry suppress 'nav'/'test-kitchen' panels, and an optional
  // panel's own Panel Manager toggle runs through the identical canSeePanel/sees() gate, so
  // nothing ever narrowed it. One explicit disabledPanels entry here closes exactly that gap --
  // district-lens stops being toggle-able (and visible if already toggled on) for AS, with zero
  // change to the broader analytics.district key other Patch-tier panels still need. Deliberately
  // NOT a widening of EXPRESSIBLE_KINDS (which would also affect aiscan/model-assign/dialedin,
  // the other "despite having the permission" findings in that same §2 paragraph) -- those were
  // not part of this dispatch's named scope and are flagged separately, not silently swept in.
  { id: 'area_supervisor', label: 'AS (Area Supervisor)', level: 5, color: '#3b82f6', system: false, permissions: SUPERVISOR_PERMS, description: '3 to 4 stores.', descriptionDraft: true,
    disabledPanels: ['district-lens'] },
  // disabledPanels (owner-approved 2026-11-03, memory/plan-role-based-panel-gating-2026-11-03.md)
  // -- panels that pass the analytics.store gate (so they'd render by default) but read as
  // multi-store/strategic analytical tooling never named in the real GM Routines doc that plan
  // was built from (pricing/margin modeling, promo ROI modeling as opposed to promo-entry
  // validation which stays visible via Food Cost, cross-store comparison/correlation tools, and
  // the Reports Hub's newer analytical deep-dives). A GM with no panel named here behaves exactly
  // as before this change -- this is purely a trim, not a new restriction mechanism.
  // ⚠️ This literal is the PRE-preset baseline, not the effective list: applyTierPreset (above)
  // removes every id §2 puts IN the Store tier (loc-intel/trends/signals/conversion-efficiency/
  // oil-efficiency/weather-impact/item-velocity/channel-mix/cash-variance-pattern) and adds §2's
  // Store OUT. 'ranking' survives because §2 never mentions it for Store.
  { id: 'gm',              label: 'GM (General Manager)', level: 6, color: '#14b8a6', system: true,  permissions: GM_PERMS, description: 'One store.', descriptionDraft: true,
    disabledPanels: ['pricing-engine', 'promo-roi', 'loc-intel', 'trends', 'signals', 'ranking',
      'conversion-efficiency', 'oil-efficiency', 'weather-impact', 'price-change-impact',
      'item-velocity', 'channel-mix', 'labor-opportunity-cost', 'cash-variance-pattern',
      'controls-food-cost-link', 'fob-reference-table', 'loss-prevention', 'custom-reports'] },
  { id: 'sm_am_dm',        label: 'SM / AM / DM',      level: 7, color: '#84cc16', system: true,  permissions: SM_AM_DM_PERMS, description: 'Shift, assistant and department managers.', descriptionDraft: true },
  // Pre-existing system/utility role -- kept exactly as it was (see file-header note).
  // system:true (changed 2026-12-09, owner ask) -- this is the DB default every new, unconfigured
  // signup gets (`profiles.role default 'manager'`), so deleting it is a real lockout risk for
  // anyone still on that default, not a cosmetic choice; it now can't be deleted from the UI,
  // same protection every other system role already has.
  { id: 'manager',         label: 'Manager',          level: 7, color: '#22c55e', system: true, permissions: MANAGER_PERMS, enabledBundles: ['B24'],  // FAIL CLOSED: a tenant-less sign-up cannot read org_config, so it runs on THIS list -- it must see only the Account Setup splash, never the legacy 83-panel template
    description: 'Default role for new signups -- every account that signs up without being assigned a role lands here automatically. Deleting it would leave those accounts with no valid role, so it can’t be removed. Until an admin assigns a real role and stores, this role sees only the Account Setup page (no Time Off, no data).' },
  // office_staff -- owner ask, live, 2026-12-06 (see OFFICE_STAFF_PERMS' own comment above for the
  // judgment-call flag on its permission template). level:7 -- outside the store/district
  // operational ladder entirely (never a staff_assignments target, never a buildDirectReports
  // overseer/report), so it's placed at the ladder's least-authoritative rung rather than given a
  // level that would imply it outranks or reports into any operational tier. Deliberately absent
  // from rbac-tier-preset.js's TIER_OF_ROLE map (not a store/patch/district/executive tier role at
  // all) -- applyTierPreset above passes an unmapped role id through untouched, so this entry is
  // unaffected by the 5-tier preset, per this dispatch's own "don't touch that work" instruction.
  { id: 'office_staff',    label: 'Office Staff',     level: 7, color: '#94a3b8', system: false, permissions: OFFICE_STAFF_PERMS, description: 'Back office.', descriptionDraft: true },
  // Maintenance / IT-Tech / People & Training -- owner ask, live, 2026-12-12 (see
  // MAINTENANCE_PERMS' own comment above for the judgment-call flag on their shared permission
  // template). level:7, system:false -- same placement as office_staff immediately above: outside
  // the store/district operational ladder entirely (never a staff_assignments target, never a
  // buildDirectReports overseer/report, never in rbac-tier-preset.js's TIER_OF_ROLE map), company-
  // wide department teams rather than a store/patch/district tier.
  { id: 'maintenance',     label: 'Maintenance Department',      level: 7, color: '#eab308', system: false, permissions: MAINTENANCE_PERMS, description: 'Company maintenance team -- equipment and repairs.', descriptionDraft: true },
  { id: 'it_tech',         label: 'IT/Tech Department',          level: 7, color: '#06b6d4', system: false, permissions: IT_TECH_PERMS, description: 'Company IT and technology team.', descriptionDraft: true },
  { id: 'people_training', label: 'People and Training Department', level: 7, color: '#ec4899', system: false, permissions: PEOPLE_TRAINING_PERMS, description: 'Company people and training team.', descriptionDraft: true },
  // Store Support -- owner ask, live, 2026-12-12 (see STORE_SUPPORT_PERMS' own comment above).
  // level:7, same placement reasoning as the department roles directly above: this role has no
  // reports and reports to no one (never a staff_assignments target, never in
  // rbac-tier-preset.js's TIER_OF_ROLE map), so it sits outside the store/district ladder entirely
  // rather than being given a level that would imply it outranks or reports into an operational
  // tier. Real operational reach (all 27 stores vs. all OK stores vs. one store) is carried by
  // `accessible_locs` at invite time, not by this role's `level`.
  { id: 'store_support',   label: 'Store Support',    level: 7, color: '#8b5cf6', system: false, permissions: STORE_SUPPORT_PERMS, description: 'Above-store support for graded-visit preparation.', descriptionDraft: true },
]);

// ── "N levels above" resolver (dispatch #148) ──────────────────────────────────
// Pure function: given two role ids and a ladder (an array of role-like objects each carrying
// `id` and `level`, e.g. DEFAULT_ROLES or a caller-supplied subset), returns how many rungs
// apart they are on that ladder -- a positive integer if `roleId` sits below `aboveRoleId`
// (i.e. `aboveRoleId` has more authority / a numerically lower level), or null if either id
// isn't found in the ladder. Does NOT special-case any role (e.g. the unconditional
// Admin/Developer "root override" from the plan doc's decision #6-C is a separate, explicit
// check a caller adds on top of this -- this function only knows about ladder distance).
// Intentionally standalone and NOT wired into any review-locking/visibility UI yet -- that's
// later build-sequencing work (person/store assignment model) per dispatch-148.md scope.
export function levelsAbove(roleId, aboveRoleId, ladder) {
  const list = ladder || DEFAULT_ROLES;
  const role  = list.find(r => r.id === roleId);
  const above = list.find(r => r.id === aboveRoleId);
  if (!role || !above || role.level == null || above.level == null) return null;
  return role.level - above.level; // positive = `above` truly outranks `role`
}

// ── Review-role → ladder mapping (dispatch #149) ───────────────────────────────
// review-engine.js's ROLE_KEYS (GM/AM/DM/SM/AS/OM) is a distinct, review-specific taxonomy from
// this file's ladder ids -- AM/DM/SM all collapse onto the single 'sm_am_dm' rung (same
// functional level, split by pay classification per the plan doc's decision #5), not three
// separate rungs. Mirrored in SQL by supabase/schema.sql's review_role_to_ladder() function
// (used by the review_overrides RLS insert policy) -- keep both in sync if either side changes;
// this is the same de-sync risk the plan doc's "Recommended data-shape approach" section already
// flags for any SQL-side reimplementation of a JS rule.
export const REVIEW_ROLE_TO_LADDER = {
  GM: 'gm', AM: 'sm_am_dm', DM: 'sm_am_dm', SM: 'sm_am_dm', AS: 'area_supervisor', OM: 'om',
};

// ── Locked-actual override authorization (dispatch #149) ───────────────────────
// Per memory/plan-performance-review-continuity-2026-08-26.md decision #4, the owner's own
// worked example: "anyone 2 levels above the reviewed person. So if a GM is being reviewed then
// the Supervisor does the review, The OM or DO or higher would be the only ones to override a
// result" -- PLUS an unconditional Admin/Developer override regardless of ladder distance
// (decision #6-C, "Root override escape hatch... a safety valve so a ladder bug or a vacant
// reviewer slot can never lock out the people actually responsible for data integrity").
// `reviewRole` is a review-engine.js ROLE_KEYS value (e.g. 'GM'), NOT a ladder id -- resolved
// via REVIEW_ROLE_TO_LADDER above before the ladder-distance check. Pure and testable; does not
// touch RLS -- supabase/schema.sql's review_overrides INSERT policy enforces the identical rule
// server-side (via its own SQL role_level()/review_role_to_ladder() functions), which is the
// actual enforcement boundary this client-side check only mirrors for the UI.
export function canOverrideLockedActual(callerRoleId, reviewRole, ladder) {
  if (callerRoleId === 'admin' || callerRoleId === 'owner') return true;
  const ladderRoleId = REVIEW_ROLE_TO_LADDER[reviewRole];
  if (!ladderRoleId) return false;
  const diff = levelsAbove(ladderRoleId, callerRoleId, ladder);
  return diff != null && diff >= 2;
}

// ── Departure auto-finalize approval authority (dispatch #162) ─────────────────
// Plan doc resolved item B (memory/plan-performance-review-continuity-2026-08-26.md), owner's own
// words: "Do the auto finalize but require approval in the ability to override it. The approval
// and potential override should come from a job title code qualified to perform the review or
// above." That is a DIFFERENT, LOWER bar than canOverrideLockedActual's ">=2 rungs" (that check
// answers "who may override a LOCKED ACTUAL mid-review", decision #4's own separate worked
// example: "The OM or DO or higher would be the only ones to override a result") -- here, the
// person's own NORMAL REVIEWER already qualifies (decision #4's other worked example, same
// paragraph: "if a GM is being reviewed then the Supervisor does the review" -- one rung up, i.e.
// levelsAbove(...) === 1), or anyone further above. Built from the EXACT SAME primitives
// canOverrideLockedActual uses -- levelsAbove(), REVIEW_ROLE_TO_LADDER, and the identical
// unconditional Admin/Developer escape hatch (decision #6-C) -- just gated at >=1 rung instead of
// >=2, because it answers a different question ("who may finalize/approve this person's review",
// not "who may override one locked KPI cell"). canOverrideLockedActual itself is UNCHANGED --
// dispatch #162's scope is explicit that decision #4's existing mechanism is reused, not modified.
export function canApproveDeparture(callerRoleId, reviewRole, ladder) {
  if (callerRoleId === 'admin' || callerRoleId === 'owner') return true;
  const ladderRoleId = REVIEW_ROLE_TO_LADDER[reviewRole];
  if (!ladderRoleId) return false;
  const diff = levelsAbove(ladderRoleId, callerRoleId, ladder);
  return diff != null && diff >= 1;
}

// ── Persistence ────────────────────────────────────────────────────────────────
// getOrgRoles()/syncOrgRolesFromSupabase() always PREFERRED a persisted role list wholesale over
// DEFAULT_ROLES -- correct for a genuinely org-configured list, but it means any org that
// persisted a role list BEFORE dispatch #148 added the 7-rung ladder (vp/do/om/gm/sm_am_dm/owner)
// never sees any of those new roles appear anywhere -- confirmed live 2026-08-26: production's
// persisted 'org_roles' predates #148 and only ever had admin/area_supervisor/manager (+ a stray
// custom 'owner_0nct' role a user had added by hand as a stand-in before #148 shipped the real
// 'owner' id -- unassignable to any profile since #148's CHECK constraint doesn't allow that id;
// confirmed zero live profiles use it, and deleted). mergeMissingDefaultRoles() closes this
// additively -- appends any DEFAULT_ROLES id missing from the persisted list, never touches or
// reorders an existing persisted entry -- so the next ladder addition doesn't repeat this masking.
export function mergeMissingDefaultRoles(roles) {
  const have = new Set(roles.map(r => r.id));
  const missing = DEFAULT_ROLES.filter(r => !have.has(r.id)).map(r => ({ ...r, permissions: { ...r.permissions } }));
  return missing.length ? [...roles, ...missing] : roles;
}

// A THIRD instance of the same "persisted list wins wholesale" masking, measured live 2026-12-06
// (task #88 Stage 2): production's persisted org_config.org_roles (last saved 2026-11-13) predates
// every permission key added since -- e.g. its vp/do entries carry no `payroll.view`,
// `projections.own` or `data.opsVisibility` key at all. hasPermission() reads a missing key as
// false (`!!undefined`), so Stage 1's `data.opsVisibility` split (#2201) silently took Data
// Manager / Stream Health AWAY from om/do/vp in production instead of keeping it for them, and VP
// has never actually received the owner's 2026-11-11 payroll.view correction. A missing key is
// never an owner decision (RolesTab writes an explicit true/false for anything it toggles), so
// this fills ONLY absent keys, ONLY on the 9 built-in role ids, from that role's own code template
// -- an explicitly persisted value (true or false) is never touched, and a custom role gets
// nothing filled (fail closed, same as hasPermission for an unknown key).
export function mergeMissingPermissionKeys(roles) {
  return roles.map(r => {
    const tpl = ROLE_PERMISSION_TEMPLATES[r?.id];
    if (!tpl) return r;
    const have = r.permissions || {};
    const missing = Object.keys(tpl).filter(k => !(k in have));
    if (!missing.length) return r;
    return { ...r, permissions: { ...have, ...Object.fromEntries(missing.map(k => [k, tpl[k]])) } };
  });
}

// The 7 rungs dispatch #148 defined the real ladder over -- see DEFAULT_ROLES' own "7-rung
// review-hierarchy ladder" comment above. 'admin'/'manager' are DELIBERATELY excluded (kept
// "exactly as they were", per that same file-header note) -- their level never gets reconciled.
const LADDER_ROLE_IDS = new Set(['owner', 'vp', 'do', 'om', 'area_supervisor', 'gm', 'sm_am_dm']);

// A second, real bug found live alongside the masking one above (2026-08-26): 'area_supervisor'
// already existed in production's persisted role list BEFORE #148 (level 3, its pre-ladder
// value) -- mergeMissingDefaultRoles() correctly left it untouched since it wasn't MISSING, but
// #148 re-leveled area_supervisor to 5 as part of the real ladder, so the stale persisted level
// silently survived and made Area Supervisor outrank OM (level 4) -- backwards from the intended
// AS -> OM -> DO -> VP -> Owner reporting chain, confirmed live via the Roles & Permissions panel
// (Area Supervisor showed Level 3, tied with DO, above OM's Level 4). Unlike label/color/
// permissions (which may be real org customizations, left alone), `level` is structurally
// load-bearing for every levelsAbove()/canOverrideLockedActual() ladder-distance calculation, so
// it is reconciled to the canonical DEFAULT_ROLES value for the 7 official ladder ids ONLY --
// 'admin'/'manager' keep whatever level they were persisted with, matching #148's explicit design.
export function reconcileLadderLevels(roles) {
  return roles.map(r => {
    if (!LADDER_ROLE_IDS.has(r.id)) return r;
    const canonical = DEFAULT_ROLES.find(d => d.id === r.id);
    if (!canonical || r.level === canonical.level) return r;
    return { ...r, level: canonical.level };
  });
}

// A FOURTH instance of the same "persisted list wins wholesale" masking, measured live
// 2026-12-09: this org's saved role list predates two later code-side decisions and neither
// mergeMissingDefaultRoles (role not missing) nor reconcileLadderLevels ('owner'/'manager' are
// both deliberately excluded from ladder reconciliation, see that function's own note -- a
// label isn't a level either way) ever corrects an already-persisted value. Unlike
// reconcileLadderLevels, this is NOT a standing policy that keeps re-applying forever -- it is
// two named, one-time corrections for two specific known-stale literal values, each tied to a
// real owner decision:
//   - 'owner' label 'Owner / Developer' -> 'Owner / Operator' (2026-12-09 rename, see
//     DEFAULT_ROLES' own comment on this id -- label-only, zero RLS/schema impact).
//   - 'manager' level 6 -> 3 (owner-confirmed 2026-12-09: 3 is correct, matching the
//     "pre-existing role, kept as-is" baseline DEFAULT_ROLES' own comment describes).
// A role already carrying some OTHER label/level never matches these literal checks, so this
// never clobbers a deliberate future customization -- it only catches the exact stale values
// those two decisions left behind.
// Two more one-time corrections added same day (2026-12-09): 'manager' moved from system:false to
// system:true (own request: block delete in-app) and picked up a 'description' field explaining
// why it can't be deleted. Both are additive fields a persisted org's saved role object predates
// entirely (no prior value to have drifted from), so 'from' is the field's previous absence
// (undefined) rather than a wrong literal -- same reconciliation mechanism, same one-time scope.
const KNOWN_STALE_VALUES = [
  { id: 'owner',   field: 'label',       from: 'Owner / Developer', to: 'Owner / Operator' },
  { id: 'manager', field: 'level',       from: 6,                   to: 3 },
  // 3 -> 7 (owner decision 2026-12-15): `manager` is the DEFAULT role of every new sign-up, i.e. a person with no
  // role assigned yet -- it belongs at the bottom rung, not level 3 beside DO. At level 3 it out-ranked GM (6) in
  // review_overrides' RLS rule (role_level(GM) - role_level(caller) >= 2 passed for a brand-new account) and in
  // Time Off's blackout-override picker. Chained after the 6 -> 3 line above so a list still carrying 6 lands on 7.
  { id: 'manager', field: 'level',       from: 3,                   to: 7 },
  // The description gained the Account Setup sentence (2026-12-15): a saved list still carrying the previous exact text is brought forward.
  { id: 'manager', field: 'description', from: "Default role for new signups -- every account that signs up without being assigned a role lands here automatically. Deleting it would leave those accounts with no valid role, so it can’t be removed.",
    to: "Default role for new signups -- every account that signs up without being assigned a role lands here automatically. Deleting it would leave those accounts with no valid role, so it can’t be removed. Until an admin assigns a real role and stores, this role sees only the Account Setup page (no Time Off, no data)." },
  { id: 'manager', field: 'system',      from: false,               to: true },
  { id: 'manager', field: 'description', from: undefined,
    to: "Default role for new signups -- every account that signs up without being assigned a role lands here automatically. Deleting it would leave those accounts with no valid role, so it can’t be removed. Until an admin assigns a real role and stores, this role sees only the Account Setup page (no Time Off, no data)." },
];
// The new-sign-up role fails CLOSED (v6.166 review). `manager` is the role of every uninvited sign-up, and a sign-up with a NULL
// tenant cannot read org_config at all, so its role list is whatever the client falls back to. Two persisted shapes would
// otherwise hand that person real panels, so both are normalized to the Account Setup bundle on every load:
//   - no `enabledBundles` at all (a list saved before the bundle model): the legacy manager template shows ~83 panels, Time Off
//     included, and the splash would never render;
//   - the superseded owner decision "manager = Time Off + Help" (B3 + B16, in either order).
// A manager an admin DELIBERATELY gave some other bundle list is left alone (this only catches those two exact shapes).
const SIGNUP_ROLE_ID = 'manager';
const SIGNUP_BUNDLES = ['B24'];
export function reconcileSignupRoleBundles(roles) {
  return roles.map(r => {
    if (!r || r.id !== SIGNUP_ROLE_ID) return r;
    const have = r.enabledBundles;
    // absent, undefined, null, non-array or EMPTY: all grant nothing, which leaves the normal shell (whose Home renders regardless of
    // panel visibility) in front of an unvetted sign-up -- so they all mean "missing".
    const missing = !('enabledBundles' in r) || !Array.isArray(have) || have.length === 0;
    const superseded = Array.isArray(have) && have.length === 2 && have.includes('B3') && have.includes('B16');
    return (missing || superseded) ? { ...r, enabledBundles: [...SIGNUP_BUNDLES] } : r;
  });
}
export function reconcileKnownStaleValues(roles) {
  return roles.map(r => {
    let next = r;
    for (const k of KNOWN_STALE_VALUES) {
      if (k.id === next.id && next[k.field] === k.from) next = { ...next, [k.field]: k.to };
    }
    return next;
  });
}

// One-line role descriptions (card 5(5), 2026-12-15). Fills `description` ONLY where a persisted role
// has none -- an owner-edited or already-saved description is never touched -- so the Roles &
// Permissions screen shows one on every role even for an org whose saved list predates them. The
// wording is Claude's reading and carries `descriptionDraft:true` (rendered "Claude's reading --
// Fletcher to confirm"); editing a role's description in the UI is not offered, so a confirmed
// text is written by the owner/Claude via org_config and simply drops the flag.
export function mergeMissingRoleDescriptions(roles) {
  return roles.map(r => {
    if (r?.description) return r;
    const d = DEFAULT_ROLES.find(x => x.id === r?.id);
    if (!d?.description) return r;
    return { ...r, description: d.description, descriptionDraft: !!d.descriptionDraft };
  });
}

// The org_roles migration to the bundle model (card 2/3/5), as a PURE function over the persisted
// list so the live write, the tests and the rollback doc all use the one definition:
//   - every built-in role id gets `enabledBundles` from ROLE_DEFAULT_BUNDLES (card 3), set FROM THE
//     CARD, not translated from its old disabledPanels (card 2 DON'T);
//   - the old `disabledPanels` array is left EXACTLY as it was (never deleted) -- it is the rollback
//     path: delete `enabledBundles` from a role and it is back on the legacy opt-out behavior;
//   - missing built-in roles (the four department roles, store_support, ...) are appended from
//     DEFAULT_ROLES so org_roles holds all 14 (card 5(2));
//   - OM KEEPS payroll.view (owner decision 2026-12-16, reversing card 5(3)'s drop: "they can keep the view") -- the
//     migration never touches any role's `permissions`; descriptions fill where absent (card 5(5));
//   - custom (non-built-in) roles are left untouched and stay on legacy behavior.
// A role that ALREADY carries `enabledBundles` is left exactly as it is (the owner may have edited it in the Roles
// screen) unless `{ force: true }` -- a second full --apply must not reset those.
export function buildBundleMigration(persisted, { force = false } = {}) {
  const withAll = mergeMissingDefaultRoles(Array.isArray(persisted) ? persisted : []);
  return mergeMissingRoleDescriptions(withAll).map(r => {
    const start = ROLE_DEFAULT_BUNDLES[r.id];
    if (!start) return r;
    if (!force && usesBundles(r)) return r;
    return { ...r, enabledBundles: [...start] };
  });
}

// The load-time normalization every persisted role list goes through (getOrgRoles / syncOrgRolesFromSupabase), as
// one function so the migration script can see a live list exactly the way the app will.
export function normalizeOrgRoles(list) {
  return reconcileSignupRoleBundles(mergeMissingRoleDescriptions(mergeMissingPermissionKeys(reconcileKnownStaleValues(reconcileLadderLevels(mergeMissingDefaultRoles(list))))));
}

export function getOrgRoles() {
  try {
    const raw = localStorage.getItem(ORG_ROLES_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length) return normalizeOrgRoles(parsed);
    }
  } catch {}
  return DEFAULT_ROLES.map(r => ({ ...r, permissions: { ...r.permissions } }));
}

export function saveOrgRoles(roles) {
  try { localStorage.setItem(ORG_ROLES_KEY, JSON.stringify(roles)); } catch {}
}

export async function syncOrgRolesFromSupabase(sb) {
  if (!sb) return null;
  try {
    const { data } = await sb.from('org_config').select('data').eq('key', 'org_roles').maybeSingle();
    if (data?.data && Array.isArray(data.data) && data.data.length) {
      const merged = normalizeOrgRoles(data.data);
      saveOrgRoles(merged);
      return merged;
    }
  } catch {}
  return null;
}

export async function pushOrgRolesToSupabase(sb, roles) {
  if (!sb) return;
  try {
    await sb.from('org_config').upsert({
      key: 'org_roles', data: roles, updated_at: new Date().toISOString(),
    });
  } catch {}
}

// ── One-level undo for "Apply 5-tier preset" (owner request, 2026-12-09) ──────────────────────
// A single snapshot of the role list as it stood immediately BEFORE the preset was applied --
// not a history stack, not per-action. Saved only by applyPreset() itself (admin.js), restored
// only by revertPreset() (admin.js), and cleared the moment either happens so the UI never offers
// to "revert" twice or revert something else. Gated the same way the Apply button already is
// (fullAccess, i.e. users.manage.all -- level-1 roles bypass checks entirely per hasPermission) --
// no new permission key for this, same restriction the owner asked the preset action itself to
// already have ("by me only" reads as the same door this already has, not a new one).
export function savePresetSnapshot(roles) {
  const snapshot = { roles, savedAt: new Date().toISOString() };
  try { localStorage.setItem(ORG_ROLES_PRESET_SNAPSHOT_KEY, JSON.stringify(snapshot)); } catch {}
  return snapshot;
}

export function getPresetSnapshot() {
  try {
    const raw = localStorage.getItem(ORG_ROLES_PRESET_SNAPSHOT_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return (parsed && Array.isArray(parsed.roles) && parsed.roles.length) ? parsed : null;
  } catch { return null; }
}

export function clearPresetSnapshot() {
  try { localStorage.removeItem(ORG_ROLES_PRESET_SNAPSHOT_KEY); } catch {}
}

export async function pushPresetSnapshotToSupabase(sb, snapshot) {
  if (!sb) return;
  try {
    if (snapshot) {
      await sb.from('org_config').upsert({ key: 'org_roles_preset_snapshot', data: snapshot, updated_at: new Date().toISOString() });
    } else {
      await sb.from('org_config').delete().eq('key', 'org_roles_preset_snapshot');
    }
  } catch {}
}

export async function syncPresetSnapshotFromSupabase(sb) {
  if (!sb) return null;
  try {
    const { data } = await sb.from('org_config').select('data').eq('key', 'org_roles_preset_snapshot').maybeSingle();
    const snapshot = (data?.data && Array.isArray(data.data.roles) && data.data.roles.length) ? data.data : null;
    if (snapshot) { try { localStorage.setItem(ORG_ROLES_PRESET_SNAPSHOT_KEY, JSON.stringify(snapshot)); } catch {} }
    return snapshot;
  } catch { return null; }
}

// ── Permission checks ──────────────────────────────────────────────────────────
export function getRoleById(roleId, roles) {
  return (roles || getOrgRoles()).find(r => r.id === roleId) || null;
}

export function hasPermission(roleId, permKey, roles) {
  const role = getRoleById(roleId, roles || getOrgRoles());
  if (!role) return false;
  if (role.level <= 1) return true; // level-1 roles bypass all checks
  // One decision, not two (card 2(h), 2026-12-15): for a role on bundles, the SAGE permission is
  // DERIVED from whether its bundles hold the 'sage' panel, so the permission switch and the panel
  // entry can no longer disagree (they did: sageBeta only on admin/owner yet the SAGE panel on for GM).
  if (permKey === 'analytics.sageBeta' && usesBundles(role)) return isPanelInBundles('sage', role.enabledBundles);
  return !!role.permissions?.[permKey];
}

// Gate for internal data-pipeline/engineering commentary (which backend system is sourcing a
// column right now, a raw table/field name, a pending schema migration, and the like) that is
// meaningless or alarming to an end user and is owner-directed to be admin/developer-only
// (dispatch 2026-12-13, owner verbatim: "hide it from all users except admin/developer at this
// time"). Matches the existing `userRole === 'admin' || userRole === 'owner'` convention already
// used for the Settings "🗄 Data"/"🔄 Data Pulls" gate (management.js) and the top-tier checks in
// shift-roster.js/security-panel.js/time-off.js, OR'd with the independent, additive
// `profiles.is_developer` flag (see its three other gates: App.js's PanelManagerPanel kill
// switch, management.js's "🛠 Dev" tab, task-queue.js's dev_notes field). Deliberately NOT the
// same thing as `role.level <= 1` above -- this is a narrower, string-literal admin/owner check
// so a future non-top-tier role never silently inherits pipeline-internals visibility through a
// level comparison it was never meant to satisfy.
export function canSeePipelineDetail(userRole, isDeveloper) {
  return userRole === 'admin' || userRole === 'owner' || !!isDeveloper;
}

// Returns true if myRole can manage targetRole (strictly lower authority → higher level number)
export function canManageRole(myRoleId, targetRoleId, roles) {
  const r = roles || getOrgRoles();
  const mine   = getRoleById(myRoleId, r);
  const target = getRoleById(targetRoleId, r);
  if (!mine || !target) return false;
  // `manager` is the UNASSIGNED sign-up role (every new account lands there). At level 3 only VP and above out-ranked
  // it; moving it to level 7 (2026-12-15) would have let GM/AS/OM/DO -- who carry users.manage.lower -- see and manage
  // every unassigned sign-up org-wide. Keep the earlier reach: VP (level 2) and above only. UI-layer only; the RLS
  // policies hardcode role names and never read levels for this.
  if (target.id === UNASSIGNED_SIGNUP_ROLE) return mine.level <= UNASSIGNED_SIGNUP_MANAGER_MAX_LEVEL;
  return mine.level < target.level;
}
// UNASSIGNED_SIGNUP_ROLE is defined ONCE, in the dependency-free panel-registry.js (this file imports it above); re-exported so
// existing importers keep working.
export { UNASSIGNED_SIGNUP_ROLE };
export const UNASSIGNED_SIGNUP_MANAGER_MAX_LEVEL = 2;

// ── Per-role panel visibility (owner request 2026-11-02 — "role-based panel active/inactive
// toggles") ──────────────────────────────────────────────────────────────────────────────────
// A DIFFERENT, finer-grained gate than PERMISSION_GROUPS/hasPermission: most panels share a
// perm key with several siblings (e.g. several panels key off 'analytics.store'), so toggling a
// permission off hides a whole group, not one panel. `disabledPanels` is an optional array on a
// role object (same org_config/org_roles JSON blob RolesTab already persists -- no new table,
// no schema change) naming panel-registry ids explicitly turned off for that role. Opt-OUT,
// matching this app's existing default -- a panel is visible unless named here, same as every
// kind:'nav' panel already being on by default (OPTIONAL_PANELS is the one existing opt-IN
// list, and is a separate, device-local, non-role-scoped mechanism -- see shell.js/App.js's
// panelVis). Same two early-exits as hasPermission (unknown role -> fail closed; level-1 -> full
// bypass) so the two checks read as one consistent rule, not two different ones.
export function isPanelEnabledForRole(panelId, roleId, roles) {
  const role = getRoleById(roleId, roles || getOrgRoles());
  if (!role) return false;
  if (role.level <= 1) return true; // level-1 roles bypass all checks
  // Bundle mode (card 2, 2026-12-15): OFF by default -- a panel is visible only if one of the
  // role's enabledBundles holds it. A panel in no bundle is therefore admin/owner-only. A role with
  // no `enabledBundles` array (a persisted list not yet migrated) keeps the legacy opt-OUT
  // disabledPanels behavior so shipping this code changes nobody until the org_roles migration runs.
  if (usesBundles(role)) return isPanelInBundles(panelId, role.enabledBundles);
  return !(role.disabledPanels || []).includes(panelId);
}

// True when this role is on the bundle (off-by-default) model rather than legacy disabledPanels.
// `in`, not Array.isArray: a hand-edited null/string `enabledBundles` must NOT silently revert the role to
// the broader legacy path -- it stays on the bundle model and, being no valid list, grants nothing (fail closed).
export function usesBundles(role) {
  return !!role && typeof role === 'object' && 'enabledBundles' in role && role.enabledBundles !== undefined;
}

// ── Systemwide panel HOLD (org_config 'globally_disabled_panels' -- the identifier keeps its old name) ─────────
// Owner request 2026-11-12: "for developer/admin role add a secondary toggle to disable systemwide". Reworded
// 2026-12-15 (owner: it is a pause, not a kill): a panel id named here is ON HOLD -- paused for every role EXCEPT
// admin/owner, who still see it so the fix can be checked, until the condition for turning it back on is met
// (src/engine/panel-bundles.js's KILL_SWITCH_PANELS carries each group's reason and condition). Separate from, and
// stronger than, disabledPanels (per-role) and Panel Manager's own panelVis (per-device, opt-in). Same
// localStorage-cache + sync-from-Supabase shape as getOrgRoles/syncOrgRolesFromSupabase just above (zero new
// schema), for the same reason: the caller (App.js's panelEnabled, read on every render) must stay synchronous.
const GLOBAL_DISABLED_PANELS_KEY = 'mf_global_disabled_panels_v1';

export function getGloballyDisabledPanels() {
  try {
    const raw = localStorage.getItem(GLOBAL_DISABLED_PANELS_KEY);
    if (raw) { const parsed = JSON.parse(raw); if (Array.isArray(parsed)) return parsed; }
  } catch {}
  return [];
}

export function saveGloballyDisabledPanels(ids) {
  try { localStorage.setItem(GLOBAL_DISABLED_PANELS_KEY, JSON.stringify(ids || [])); } catch {}
}

export async function syncGloballyDisabledPanelsFromSupabase(sb) {
  if (!sb) return null;
  try {
    const { data } = await sb.from('org_config').select('data').eq('key', 'globally_disabled_panels').maybeSingle();
    if (data?.data && Array.isArray(data.data)) {
      saveGloballyDisabledPanels(data.data);
      return data.data;
    }
  } catch {}
  return null;
}

export async function pushGloballyDisabledPanelsToSupabase(sb, ids) {
  if (!sb) return;
  try {
    await sb.from('org_config').upsert({ key: 'globally_disabled_panels', data: ids, updated_at: new Date().toISOString() });
  } catch {}
}

// ⚠️ SEMANTICS CHANGED 2026-12-15 (card 2(g)): this pure list check has no role knowledge -- canSeePanel and
// isPanelKilledForRole exempt admin/owner BEFORE consulting it, so the list is a HOLD for every role except
// admin/owner. (The 2026-11-12 intent, hide it even from the developer's own login, is retired; Panel Manager's
// copy says so.) `globalList` defaults to the cached list so callers that already have it in state can pass it
// directly (avoids a redundant localStorage read on every render).
export function isPanelGloballyEnabled(panelId, globalList) {
  return !(globalList || getGloballyDisabledPanels()).includes(panelId);
}

// ── Panel access overrides — the reconciled seam for BOTH outstanding access-control asks
// (dispatch, 2026-12-05) ───────────────────────────────────────────────────────────────────────
// Two backlog items were flagged "to be reconciled, not built twice": (1) per-user panel
// restriction ahead of outside-operator logins, and (2) letting a role grant panels BEYOND its
// own template to roles it manages. Both want the exact same primitive — a scoped ALLOW/DENY
// override on top of the existing role-template check — so this is ONE mechanism serving both,
// not two. Full design (exact Supabase schema, check-order rationale, admin-UI shape) is in
// memory/plan-panel-access-overrides-2026-12-05.md. ✅ The real table IS live now
// (`supabase/schema-panel-access-overrides-2026-12-06.sql`, run live #2189) and this seam IS wired
// into the real render path (App.js's `seesPanel`, #2191) — re-measured directly against the live
// code 2026-12-10, not assumed; do not re-raise either as pending. What stayed open until this
// dispatch was §6's one real precedence judgment call — see `canSeePanel`'s own header comment
// below for the decision and its exact consequence.
//
// An override row's shape (matches the real `panel_access_overrides` table exactly):
//   { scope_type: 'user'|'role', scope_id: <profiles.id or a role id>, panel_id: <panel-registry id>,
//     mode: 'allow'|'deny' }
export const PANEL_OVERRIDE_MODES = ['allow', 'deny'];

// Picks the single most-specific override that applies to (panelId, roleId, userId), or null if
// none does. A user-scoped row always outranks a role-scoped row for the same panel — the whole
// point of ask #1 is to restrict (or grant) one specific person regardless of what their role's
// template says, so the more specific scope has to win, never average or merge with the broader
// one. Multiple rows at the same specificity for the same panel is a data-integrity question for
// whatever admin UI writes these (last-one-found wins here; the real UI should make it
// unrepresentable, e.g. one row per (scope, panel)).
export function resolvePanelOverride(overrides, { panelId, roleId, userId } = {}) {
  const list = overrides || [];
  const userRow = userId && list.find(o => o && o.scope_type === 'user' && o.scope_id === userId && o.panel_id === panelId);
  if (userRow) return userRow.mode === 'deny' ? 'deny' : 'allow';
  const roleRow = roleId && list.find(o => o && o.scope_type === 'role' && o.scope_id === roleId && o.panel_id === panelId);
  if (roleRow) return roleRow.mode === 'deny' ? 'deny' : 'allow';
  return null;
}

// The composed gate a panel's visibility SHOULD resolve through once overrides exist. Today,
// App.js/shell.js compute `(!p.perm || perm(p.perm)) && panelOk(p.id)` inline at five call sites
// (panelEnabled/perm, both defined once in App.js); this function reproduces that exact formula
// (so calling it with `overrides` omitted/empty changes NOTHING about current behavior — verified
// by the "parity" tests alongside this function) while adding the one splice point both asks need.
//
// ⚠️ PRECEDENCE CORRECTED 2026-12-10 (decision dec-panel-override-admin-bypass-2026-12-05,
// resolved on The Pass) — this used to have the DENY override win even over a level-1 role's
// unconditional bypass (see the still-live `buildTimeOffOnlyOverrideRows`/`timeOffLockdownPanelIds`
// comments below, and `memory/plan-panel-access-overrides-2026-12-05.md` §6, for the exact open
// question this answers). Two designs were put to the owner: (1) a per-user DENY wins even over
// admin/owner's unconditional bypass, or (2) admin/owner stay unconditionally un-restrictable,
// with DENY (and any future ALLOW-beyond-template grant) only ever applying below that tier.
// Owner's verbatim answer: "I think 2 is the better choice, if i am missing something, please
// walk me through it further as to consequences" — OPTION 2 is what ships. The load-bearing
// consequence, spelled out so a future reader doesn't have to re-derive it: a per-user "Time Off
// only" lockdown (`buildTimeOffOnlyOverrideRows`) written while someone holds a role BELOW
// admin/owner still holds through any later role change EXCEPT a promotion to admin/owner
// specifically — that one promotion deliberately unlocks everything, by the same design that
// makes admin/owner un-restrictable in the first place. There is no way to build "even admin/owner
// can be denied this one panel" under option 2 — that was option 1, and the owner didn't pick it.
//
// Precedence, deliberately in this order (recorded here so the design doc and the code can never
// drift on it):
//   1. Admin/owner's level-1 bypass -- short-circuits to true BEFORE the hold and before any override lookup. An
//      unrecognized roleId does NOT get this (getRoleById returns null, level check fails closed, same direction
//      hasPermission/isPanelEnabledForRole already fail in).
//   2. The systemwide hold (isPanelGloballyEnabled) -- for every other role it wins over everything below,
//      including a per-person ALLOW. (Before 2026-12-15 this ran first and hid the panel from admin/owner too.)
//   3. An explicit DENY override, for every role below level 1 — restricts a specific person (or
//      every holder of a specific role) regardless of what their role's own template says.
//   4. An explicit ALLOW override, for every role below level 1 — grants the panel even if the
//      role's own template/perm key or disabledPanels would otherwise hide it. This is the
//      load-bearing choice for ask #2: "grant additional panel access... beyond the fixed ladder"
//      is meaningless if ALLOW can only ever narrow, the way disabledPanels does today.
//   5. No override at all → fall through to exactly today's role-template logic, unchanged.
// "Time Off only" is a persisted INTENT, not a snapshot of which panels existed when it was applied. One user-scoped override row with
// this panel_id and mode 'deny' marks the person restricted; canSeePanel then shows them the Time Off panel and nothing else, whatever
// the registry holds today or later.  It uses the existing panel_access_overrides table (panel_id is free text), so there is no schema
// change.  The per-panel rows buildTimeOffOnlyOverrideRows still writes remain for backward compatibility (and for older clients).
// Admin/owner are unaffected (the level-1 bypass in canSeePanel runs first, same as every other override).
export const TIMEOFF_ONLY_SENTINEL = '__timeoff_only__';
export function hasTimeOffOnlySentinel(overrides, userId) {
  if (!userId || !Array.isArray(overrides)) return false;
  return overrides.some(o => o && o.scope_type === 'user' && o.scope_id === userId && o.panel_id === TIMEOFF_ONLY_SENTINEL && o.mode === 'deny');
}

export function canSeePanel(panel, { roleId, userId, roles, overrides, globalList } = {}) {
  if (!panel) return false;
  const role = getRoleById(roleId, roles);
  // ⚠️ CHANGED 2026-12-15 (card 2(g)/4, owner-approved plan): the systemwide list is a HOLD for every role EXCEPT
  // admin/owner -- the level-1 bypass runs BEFORE it, so admin/owner still see (and can verify) a panel that is
  // on hold for everyone else. It used to run AFTER, which hid the panel from admin/owner too (the 2026-11-12
  // "including your own" semantics). Everything below the level-1 tier keeps its order:
  // hold -> DENY -> ALLOW -> role (bundles, or legacy perm + disabledPanels).
  if (role && role.level <= 1) return true; // admin/owner — unconditionally un-restrictable
  if (!isPanelGloballyEnabled(panel.id, globalList)) return false;
  if (hasTimeOffOnlySentinel(overrides, userId)) {
    // Fail closed: only Time Off (unless that panel itself is explicitly denied for this person); every other panel, including
    // ones added to the registry after the restriction was written, is hidden.
    return panel.id === 'time-off' && resolvePanelOverride(overrides, { panelId: panel.id, roleId, userId }) !== 'deny';
  }
  const override = resolvePanelOverride(overrides, { panelId: panel.id, roleId, userId });
  if (override === 'deny') return false;
  if (override === 'allow') return true;
  // Bundle mode (card 2): the bundle decides, alone. The panel's own `perm` key is NOT consulted --
  // that duplicate switch is exactly what made SAGE show for GM while its permission said no
  // (card 2(h)). A role not yet migrated (no enabledBundles) keeps the legacy composition below.
  if (usesBundles(role)) return isPanelInBundles(panel.id, role.enabledBundles);
  const permOk = !panel.perm || hasPermission(roleId, panel.perm, roles);
  return permOk && isPanelEnabledForRole(panel.id, roleId, roles);
}

// Click-path twin of canSeePanel (card 2, 2026-12-15). App.js's onOpenModal chains are lines like
// `perm('analytics.forecasting') && goRoute('proj')` -- the OLD perm key, not the sidebar's decision. For a
// role on bundles the bundle decides, so a panel the sidebar shows (GM + `proj`, GM lacks that perm key) must
// also OPEN. Returns a perm-shaped function bound to the modal: `sees(panel)` for a bundle role opening a
// registry panel, otherwise the real `perm`. A colon-suffixed modal ('ranking:score') resolves to its panel.
export function panelGateFor(modal, { roleId, roles, perm, sees, heldIds }) {
  const pn = PANEL_BY_ID[String(modal).split(':')[0]];
  const role = getRoleById(roleId, roles);
  // A panel ON HOLD is closed to everyone but admin/owner in EVERY mode -- a role still on the legacy model falls
  // back to the bare perm() below, which knows nothing about the hold list (the forms-reviews modal chain did).
  if (pn && Array.isArray(heldIds) && heldIds.includes(pn.id) && !(role && role.level <= 1)) return () => false;
  return (pn && usesBundles(role)) ? (() => sees(pn)) : perm;
}

// The App.js route guard as a pure function: may the user stay on `routePanel`? 'legal' (Terms & Privacy) is the
// one deliberate exemption -- reached from the profile menu, in no bundle by design, and a compliance page every
// signed-in user must be able to read. Everything else must pass `sees`.
export function routeStillAllowed(routePanel, sees) {
  if (!routePanel || routePanel === 'legal') return true;
  return !!sees(PANEL_BY_ID[routePanel]);
}

// Is `panelId` switched off for this role by the systemwide list? admin/owner (level 1) are never
// killed -- see canSeePanel. Exposed so App.js's panelEnabled() composes the same rule instead of
// re-deriving it (that function used to apply the list with no bypass).
export function isPanelKilledForRole(panelId, roleId, roles, globalList) {
  const role = getRoleById(roleId, roles);
  if (role && role.level <= 1) return false;
  return !isPanelGloballyEnabled(panelId, globalList);
}

// ── "Time Off only" — the GENUINE hard lockdown, not a role-template approximation (dispatch
// 2026-12-06, follow-on to the 2026-12-05 wiring above) ─────────────────────────────────────────
// PR #2194 shipped "Time Off only" as (a) pin the new user to `manager` (the lowest-privilege
// role template) + (b) one belt-and-suspenders ALLOW override for 'time-off'. That is an honest
// approximation, not an independent restriction: "every other panel is hidden" was never actually
// enforced — it fell out of `manager`'s own permission template, which still says yes to every
// perm:null panel (about/workflow/troubleshoot/sage/kb/forms-library/forms-print/role-explainer/
// quick-capture/email-digests/report/task-queue — none of these are gated by ANY perm key) and to
// whatever `manager`'s template grants under its real perm keys. If this person's role is EVER
// changed (promoted back, reassigned, a future bulk role-migration script), or if `manager`'s own
// template is ever widened for an unrelated reason, there is nothing independently denying them
// the rest of the app — the "restriction" was never its own fact, just a side effect of a role
// choice. canSeePanel's own DENY-applies-below-the-admin/owner-tier precedence (above) exists
// specifically to make a REAL per-person restriction possible; this is that mechanism applied to
// every panel but one, so the restriction survives every failure mode above that does NOT involve
// the admin/owner tier specifically — a role change to any OTHER role (including a promotion back
// to e.g. `om`/`vp`/`do`, or `manager`'s own template being widened) leaves the lockdown exactly
// as locked. ⚠️ One failure mode is deliberately NOT covered, per decision
// dec-panel-override-admin-bypass-2026-12-05 (owner picked "admin/owner stay unconditionally
// un-restrictable" over "DENY wins even over admin/owner"): a promotion to `admin` or `owner`
// specifically unlocks everything, because canSeePanel's level-1 bypass now runs BEFORE the
// override lookup. That is not a gap in this mechanism — it is the explicit, chosen behavior of
// the tier above it; this mechanism still does everything it was asked to do for every role it
// actually applies to.
//
// `timeOffLockdownPanelIds` is built from PANELS itself, not a hand-maintained list — matches
// this file's own "derived, not hardcoded" convention (see ALL_PERMISSION_KEYS above) so a panel
// added to the registry later is automatically included the next time this is computed. The one
// honest residual gap (recorded, not hidden): a row set written TODAY denies every panel that
// exists TODAY. A brand-new panel added to the registry AFTER these rows are written has no DENY
// row of its own and falls through to this person's role template (manager's own perms, or
// perm:null) until the lockdown is re-applied. That is a real staleness risk, same shape as any
// allow-list that isn't re-derived — flagged here rather than asserted away; closing it for good
// would mean a schema-level default-deny flag on the profile (a genuine product-judgment call —
// Tier C, not something to add unattended) rather than more rows, and is left as that explicit
// follow-on decision, not built here.
// ✅ CLOSED 2026-12-19 (v6.257) without schema: buildTimeOffOnlyOverrideRows now also writes the TIMEOFF_ONLY_SENTINEL row, which
// canSeePanel honours on its own (Time Off only, whatever the registry holds). The per-panel rows above stay for older clients.
export function timeOffLockdownPanelIds(panels) {
  return (panels || PANELS).map(p => p.id).filter(id => id !== 'time-off');
}

// The exact panel_access_overrides rows a "Time Off only" flag should write for one profile: an
// explicit DENY for every other registered panel (closing the gap above — this holds through any
// role change EXCEPT a promotion to admin/owner specifically, which is the one tier canSeePanel's
// level-1 bypass deliberately never lets a DENY reach, per dec-panel-override-admin-bypass-2026-12-05)
// plus a belt-and-suspenders ALLOW for 'time-off' itself (so they keep seeing it even if some
// future role template narrows it, or panel_access_overrides' own table is ever cleared).
// Pure — callers (src/views/time-off.js's AddUserManuallyModal, src/views/admin.js's per-user
// Panel Access editor) pass the result straight to a batch write
// (src/lib/supabase.js's savePanelAccessOverridesBatch) rather than one round trip per panel.
export function buildTimeOffOnlyOverrideRows(userId, { panels, note } = {}) {
  if (!userId) return [];
  const theNote = note || 'Time Off only lockdown';
  // The sentinel row first: it is the row that actually makes the restriction durable (see TIMEOFF_ONLY_SENTINEL).
  const rows = [{ scope_type: 'user', scope_id: userId, panel_id: TIMEOFF_ONLY_SENTINEL, mode: 'deny', note: theNote }];
  rows.push(...timeOffLockdownPanelIds(panels).map(panelId => ({
    scope_type: 'user', scope_id: userId, panel_id: panelId, mode: 'deny', note: theNote,
  })));
  rows.push({ scope_type: 'user', scope_id: userId, panel_id: 'time-off', mode: 'allow', note: theNote });
  return rows;
}

// Default permissions for a brand-new role at a given level. Picks the closest built-in template
// at or below the requested level (i.e. the least-privileged built-in that's still >= as
// authoritative) so a new role dropped between two existing rungs gets a sane starting point --
// extended from a flat 3-way split to match the 7-rung ladder (dispatch #148).
export function defaultPermissionsForLevel(level) {
  if (level <= 1) return { ...ADMIN_PERMS };
  if (level <= 2) return { ...VP_PERMS };
  if (level <= 3) return { ...DO_PERMS };
  if (level <= 4) return { ...OM_PERMS };
  if (level <= 5) return { ...SUPERVISOR_PERMS };
  if (level <= 6) return { ...GM_PERMS };
  return { ...SM_AM_DM_PERMS };
}

// Generate a unique ID for a new role from its label
export function makeRoleId(label) {
  const base = label.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
  const suffix = Math.random().toString(36).slice(2, 6);
  return `${base}_${suffix}`;
}
