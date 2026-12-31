// @ts-nocheck
import { confirmAction } from '../components/ConfirmDialog.js';
import * as React from 'react';
import { sendInviteLink } from '../lib/invite-send.js';
import { supabase, logAppAccess, loadPanelOwnerGrants, grantPanelOwnership, revokePanelOwnership, loadPanelAccessOverrides, savePanelAccessOverride, savePanelAccessOverridesBatch, deletePanelAccessOverride, stagePendingInvite, grantTimeOffAdmin, loadProfileRosterDates, loadLifelenzEmployeeContact, loadOrgEmailDirectory, loadAllAnnouncements, saveAnnouncement, setAnnouncementActive, deleteAnnouncement } from '../lib/supabase.js';
import { realLocs, isNoStoresScope, locsToPersist, allStoresAccessFor } from '../engine/accessible-locs.js';
import { ADMIN_USER_PROFILE_COLUMNS } from '../lib/profile-columns.js';
import { updateProfileAsAdmin, applyInviteToExistingProfile, tenantNote, TENANT_ADOPT_FAIL_NOTE } from '../lib/profile-tenant.js';
import { usePanelViewSession } from '../lib/panel-tracking.js';
import { LocationSelector, locationSelectorLocs, buildLocationHierarchy, useCustomLocationGroups } from '../components/PanelControls.js';
import {
  PERMISSION_GROUPS, DEFAULT_ROLES,
  getOrgRoles, saveOrgRoles, pushOrgRolesToSupabase,
  defaultPermissionsForLevel, makeRoleId, getRoleById,
  hasPermission, canManageRole,
  timeOffLockdownPanelIds, buildTimeOffOnlyOverrideRows, TIMEOFF_ONLY_SENTINEL,
  resolvePanelOverride, canSeePanel,
  savePresetSnapshot, getPresetSnapshot, clearPresetSnapshot,
  pushPresetSnapshotToSupabase, syncPresetSnapshotFromSupabase,
  usesBundles,
} from '../engine/permissions.js';
import { PANEL_BUNDLES, BUNDLE_BY_ID, ROLE_DEFAULT_BUNDLES, ROLE_PENDING_BUNDLES, BUNDLE_GATES } from '../engine/panel-bundles.js';
import { withAlpha } from '../utils/fmt.js';
import { PANELS, SECTIONS, PANEL_BY_ID, UNASSIGNED_SIGNUP_ROLE } from '../app/panel-registry.js';
import { applyTierPreset, tierPresetDiff } from '../engine/rbac-tier-preset.js';
import { OFFICIAL_TARGETS_PANEL, OFFICIAL_TARGETS_ASSIGNER_ROLES } from '../engine/panel-ownership.js';
import { ModalShell, Z } from '../components/ModalShell.js';
import { Avatar, StatusPill, Eyebrow, PageTitle, SegmentedPills, StepCircle } from '../components/PersonBadge.js';
import { STORE_NAMES, INV_ORG_COORDS, supervisorGroups, doGroups, omGroups, operatorGroups, DEF_SETTINGS, POSITION_TAG_SUGGESTIONS, activeStoreLocs, lazyRoster } from '../constants.js';
import { InfoIcon } from '../engine/forecast.js';
import {
  loadStaffAssignments, saveStaffAssignment, deleteStaffAssignment, setPrimaryStaffAssignment,
} from '../lib/supabase.js';
import { resolveScope, AssignmentCycleError } from '../engine/assignment-graph.js';
import { isSyntheticLifelenzEmail } from '../engine/time-off.js';
import { buildOrgStructureSuggestion } from '../engine/org-structure-match.js';

// Loaded when opened: this file is in the startup bundle, and Bulk Import (with its email preview) is an occasional admin tool.
const BulkImportTool = React.lazy(() => import('./bulk-import.js').then(m => ({ default: m.BulkImportTool })));
const h    = React.createElement;
const div  = (p,...c) => h('div',p,...c);
const span = (p,...c) => h('span',p,...c);
const btn  = (p,...c) => h('button',p,...c);
const inp  = (p)      => h('input',p);
const sel  = (p,...c) => h('select',p,...c);
const opt  = (p,t)    => h('option',p,t);
const { useState, useEffect, useCallback, useMemo } = React;

const AMBER = 'var(--amber)';
const S2    = 'var(--surf2)';
const BDR   = 'var(--bdr)';
const TEXT  = 'var(--text)';
const TEXT2 = 'var(--text2)';
const TEXT3 = 'var(--text3)';
const R     = 'var(--r)';
const SURF  = 'var(--surf)';

const inputStyle = {
  padding:'7px 10px', background:SURF, border:`1px solid ${BDR}`,
  borderRadius:R, color:TEXT, fontSize:12, outline:'none',
};

// Module-level, computed once -- same convention time-off.js's own ALL_LOCS/_locTree use, for the
// same LocationSelector/locationSelectorLocs pairing (Invite form's Store scope field below).
const ALL_LOCS = lazyRoster(() => activeStoreLocs());
const ALL_LOCS_TREE = buildLocationHierarchy(ALL_LOCS.map(l => ({ loc: l })), INV_ORG_COORDS, STORE_NAMES);

// Panels a per-user/per-role override list can cover -- same filter RolesTab's own panel-access
// toggles already use (independently-navigable kinds only, excluding hub-tab/internal/orphan).
// Hoisted to module scope so UsersTab's preview below (see PANEL_OVERRIDES_UI_ENABLED) and
// RolesTab's existing disabledPanels toggles share one definition instead of two copies drifting.
const TOGGLABLE_PANELS = PANELS.filter(p => p.kind==='nav'||p.kind==='optional'||p.kind==='test-kitchen');
const panelGroupIdOf = (p) => p.kind==='test-kitchen' ? '__tk' : (p.section||'__other');
const panelGroupLabelOf = (gid) => gid==='__tk' ? '⚗ Test Kitchen' : (SECTIONS.find(s=>s.id===gid)||{}).label || 'Other';

// ── Per-user panel access overrides — LIVE (owner approved + ran the schema 2026-12-06, wiring
// dispatch 2026-12-06) ───────────────────────────────────────────────────────────────────────
// Reconciles two overlapping backlog asks ("let an admin restrict individual users from specific
// panels" + "let a role grant panel access beyond its own template") into ONE mechanism: a
// scoped allow/deny override, resolved by permissions.js's canSeePanel/resolvePanelOverride (see
// that file's own header comment for the full design) and now wired into the REAL render path
// (App.js's seesPanel, threaded through panel-registry.js's panelsForSection/testKitchenPanels —
// see shell.js's call-site-mapping comment). Table + RLS:
// supabase/schema-panel-access-overrides-2026-12-06.sql. Full design:
// memory/plan-panel-access-overrides-2026-12-05.md.
//
// This flag started `false` (2026-12-05, a Supabase-free local-state PREVIEW of the planned UI
// shape, Save button permanently disabled) and is now `true` -- the modal below loads/saves real
// panel_access_overrides rows via src/lib/supabase.js's loadPanelAccessOverrides/
// savePanelAccessOverride/deletePanelAccessOverride. Kept as a named flag (not inlined/removed)
// in case a rollback is ever needed, same as it would be for any other Tier-B behavior flip.
const PANEL_OVERRIDES_UI_ENABLED = true;

function UserPanelAccessModal({ user, orgRoles, onClose }) {
  // Admin/owner (level-1) are unconditionally un-restrictable -- decision
  // dec-panel-override-admin-bypass-2026-12-05 (owner picked "admin/owner stay unconditionally
  // un-restrictable" over "a per-user DENY wins even over them"), wired into canSeePanel's
  // precedence (engine/permissions.js). A DENY/ALLOW row written for this person here is stored
  // (RLS allows it — the table doesn't know this person's role) but never actually consulted for
  // them, so the editor below says so rather than letting the owner write rows that silently do
  // nothing.
  const targetRole = getRoleById(user.role, orgRoles);
  const isUnrestrictable = !!targetRole && targetRole.level <= 1;
  // `baseline` holds the user's EXISTING override rows, keyed by panel id -> {id, mode} -- null
  // while the initial load is in flight. `pending` holds only the panels whose DESIRED mode
  // differs from baseline (undefined = "no pending change" for that panel, not "inherit" — an
  // explicit "back to Inherit" pending change is stored as `null`, distinguishable from "never
  // touched"). This two-layer shape (vs. the 2026-12-05 preview's single modeByPanel, which had
  // no real baseline to diff against) is what lets Save apply only what actually changed, and
  // lets re-opening this modal for a user who already has rows show their real current state
  // instead of starting blank every time.
  const [baseline, setBaseline] = useState(null);
  const [pending, setPending] = useState({});
  const [loadError, setLoadError] = useState('');
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState('');
  // "🔒 Apply Time Off only lockdown" (dispatch 2026-12-06, follow-on) -- the genuine, independent
  // restriction for an EXISTING user, same mechanism src/views/time-off.js's AddUserManuallyModal
  // now applies at invite time (engine/permissions.js's buildTimeOffOnlyOverrideRows): an explicit
  // DENY for every other registered panel + ALLOW for 'time-off', written in one batch, holding
  // through any later role change -- EXCEPT a promotion to admin/owner specifically, which
  // canSeePanel's level-1 bypass always wins over (dec-panel-override-admin-bypass-2026-12-05).
  // Separate saving/error state from the per-panel cycle-and-Save flow above -- this writes
  // immediately on click (it IS the save), rather than queuing into `pending` first.
  const [applyingLockdown, setApplyingLockdown] = useState(false);
  const [lockdownMsg, setLockdownMsg] = useState('');
  const groupIds = [...new Set(TOGGLABLE_PANELS.map(panelGroupIdOf))];

  // True once baseline (this person's REAL current override rows, just loaded/reloaded above)
  // already matches the full lockdown exactly: every panel but 'time-off' denied, 'time-off'
  // allowed. Purely a display fact ("is this person locked down right now"), not a cache of the
  // button's own effect -- recomputed from `baseline` every render, so it reflects a lockdown
  // applied from a DIFFERENT session/tab too, not just this one's own click.
  const isFullyLockedToTimeOffOnly = !!baseline && (baseline[TIMEOFF_ONLY_SENTINEL]?.mode === 'deny'
    || (timeOffLockdownPanelIds().every(id => baseline[id]?.mode === 'deny') && baseline['time-off']?.mode === 'allow'));

  const applyLockdown = async () => {
    setApplyingLockdown(true); setLockdownMsg('');
    try {
      const rows = buildTimeOffOnlyOverrideRows(user.id, { note: 'Applied via Admin > Users > 🧩 Panel Access' });
      const res = await savePanelAccessOverridesBatch(supabase, rows);
      const { error } = res;
      if (error) { setLockdownMsg(`Could not apply lockdown: ${error}`); return; }
      setPending({}); // any unsaved per-panel edits are superseded by the real written state
      reload();
      setLockdownMsg(`Applied — ${rows.length} panel rules written.` + tenantNote(res));
    } finally {
      setApplyingLockdown(false);
    }
  };

  const reload = React.useCallback(() => {
    setLoadError('');
    loadPanelAccessOverrides(supabase, { userId: user.id }).then(rows => {
      const next = {};
      for (const r of (rows || [])) {
        if (r.scope_type === 'user' && r.scope_id === user.id) next[r.panel_id] = { id: r.id, mode: r.mode };
      }
      setBaseline(next);
    }).catch(() => {
      setLoadError('Could not load this person\'s current overrides — starting from a blank slate; saving may create duplicates of rows that already exist.');
      setBaseline({});
    });
  }, [user.id]);

  useEffect(() => { setBaseline(null); setPending({}); setSaveError(''); reload(); }, [reload]);

  // The mode actually shown for a panel: a pending edit if one exists for it (including an
  // explicit `null` for "set back to Inherit"), else whatever baseline already has.
  const effectiveMode = (panelId) => Object.prototype.hasOwnProperty.call(pending, panelId)
    ? pending[panelId] : baseline?.[panelId]?.mode;

  const cycle = (panelId) => {
    const cur = effectiveMode(panelId);
    const next = cur === undefined ? 'deny' : cur === 'deny' ? 'allow' : undefined;
    setPending(prev => {
      const copy = { ...prev };
      const baselineMode = baseline?.[panelId]?.mode;
      // Cycling back to exactly what baseline already has is "no pending change" for this
      // panel, not a no-op write — drop it from `pending` rather than storing a same-as-baseline
      // entry, so changedCount (and Save) only ever reflect real deltas.
      if (next === baselineMode) delete copy[panelId];
      else copy[panelId] = next === undefined ? null : next;
      return copy;
    });
  };
  const changedCount = Object.keys(pending).length;

  const handleSave = async () => {
    setSaving(true); setSaveError('');
    try {
      for (const panelId of Object.keys(pending)) {
        const mode = pending[panelId]; // null = Inherit (delete), 'allow'|'deny' = upsert
        if (mode === null) {
          const existingId = baseline?.[panelId]?.id;
          if (existingId) {
            const { error } = await deletePanelAccessOverride(supabase, existingId);
            if (error) throw new Error(error);
          }
        } else {
          const res = await savePanelAccessOverride(supabase, {
            scope_type: 'user', scope_id: user.id, panel_id: panelId, mode, note: null,
          });
          if (res.error) throw new Error(res.error);
          if (res.tenantError) throw new Error(TENANT_ADOPT_FAIL_NOTE + res.tenantError);
        }
      }
      setPending({});
      reload(); // re-pull the real post-save state rather than reconstructing it locally
    } catch (e) {
      setSaveError(e.message || 'Save failed — some changes may not have been applied.');
    } finally {
      setSaving(false);
    }
  };

  const loading = baseline === null;

  return h(ModalShell, {
    title: 'Panel Access', subtitle: user.name || user.email,
    onClose, maxWidth: 640, scroll: true,
    footer: div({ style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', width: '100%', gap: 12 } },
      span({ style: { fontSize: 10.5, color: saveError ? '#ef4444' : TEXT3, lineHeight: 1.5 } },
        saveError || (loading ? 'Loading current access…' :
          'Changes here apply to this person specifically, regardless of role — RLS has the final say.')),
      btn({ disabled: saving || loading || changedCount === 0, onClick: handleSave,
        title: changedCount === 0 ? 'No pending changes' : undefined,
        style: { padding: '7px 14px', background: (saving || loading || changedCount === 0) ? S2 : AMBER,
          color: (saving || loading || changedCount === 0) ? TEXT3 : '#000', border: `1px solid ${BDR}`,
          borderRadius: R, fontSize: 12, fontWeight: 700,
          cursor: (saving || loading || changedCount === 0) ? 'not-allowed' : 'pointer', flexShrink: 0 } },
        saving ? 'Saving…' : (changedCount ? `Save (${changedCount})` : 'Save'))),
  },
    loadError && div({ style: { fontSize: 11, color: '#ef4444', lineHeight: 1.6, marginBottom: 10, padding: 10,
      background: 'rgba(239,68,68,.08)', borderRadius: R, border: '1px solid rgba(239,68,68,.3)' } }, loadError),
    // Admin/owner carve-out banner (dec-panel-override-admin-bypass-2026-12-05) -- shown instead
    // of letting the owner write Deny/Allow rows for this person that canSeePanel will never
    // actually consult. Informational only: the per-panel editor below still works (RLS doesn't
    // know this person's role either), it just can't do anything for them while they hold this role.
    isUnrestrictable && div({ style: { fontSize: 11, color: '#f5bc00', lineHeight: 1.6, marginBottom: 14, padding: 10,
      background: 'rgba(245,188,0,.08)', borderRadius: R, border: '1px solid rgba(245,188,0,.35)' } },
      `This person's role (${targetRole.label}) is unconditionally un-restrictable — `,
      'per-panel Deny/Allow rows and the Time Off lockdown below can be saved, but every panel ',
      'still resolves open for them regardless. Only someone below the admin/owner tier can ',
      'actually be restricted this way.'),
    div({ style: { fontSize: 11, color: TEXT3, lineHeight: 1.6, marginBottom: 14, padding: 10,
      background: S2, borderRadius: R, border: `1px solid ${BDR}` } },
      'Click a panel to cycle Inherit → Deny → Allow → Inherit. "Inherit" means this person sees ',
      'exactly what their role (', user.role || 'none assigned yet', ') normally shows; "Deny"/"Allow" ',
      'overrides that for this person specifically, regardless of role.'),
    // "🔒 Apply Time Off only lockdown" -- see the state/handler comment above for the full
    // reasoning. Shown for every user (not just ones created via the Time Off "App access"
    // toggle) since any existing user can be locked down this same way, independent of role.
    // Disabled for admin/owner targets -- "Applied" would be a lie; nothing would actually lock.
    !loading && div({ style: { display: 'flex', alignItems: 'center', gap: 8, marginBottom: 14,
      padding: 10, borderRadius: R, border: `1px solid ${isFullyLockedToTimeOffOnly ? 'rgba(34,197,94,.4)' : BDR}`,
      background: isFullyLockedToTimeOffOnly ? 'rgba(34,197,94,.08)' : 'transparent' } },
      isFullyLockedToTimeOffOnly
        ? span({ style: { fontSize: 11, fontWeight: 700, color: '#22c55e', flex: 1 } }, '🔒 Time Off only — locked (every other panel denied)')
        : span({ style: { fontSize: 11, color: TEXT2, flex: 1, lineHeight: 1.5 } },
            isUnrestrictable
              ? 'Not available for admin/owner — their panels can never be locked down, by design.'
              : 'Lock this person to Time Off only: writes an explicit Deny for every other panel in the app plus an Allow for Time Off — holds through any later role change (except a promotion to admin/owner).'),
      btn({ disabled: applyingLockdown || isUnrestrictable, onClick: applyLockdown,
        title: isUnrestrictable ? 'Admin/owner are unconditionally un-restrictable' : undefined,
        style: { padding: '6px 12px', background: applyingLockdown ? S2 : (isFullyLockedToTimeOffOnly ? 'transparent' : AMBER),
          color: applyingLockdown ? TEXT3 : (isFullyLockedToTimeOffOnly ? TEXT2 : '#000'),
          border: `1px solid ${isFullyLockedToTimeOffOnly ? BDR : AMBER}`, borderRadius: R, fontSize: 11, fontWeight: 700,
          cursor: applyingLockdown ? 'not-allowed' : 'pointer', flexShrink: 0, whiteSpace: 'nowrap' } },
        applyingLockdown ? 'Applying…' : (isFullyLockedToTimeOffOnly ? 'Re-apply' : '🔒 Apply Time Off only lockdown'))),
    lockdownMsg && div({ style: { fontSize: 11, color: lockdownMsg.startsWith('Could not') ? '#ef4444' : 'var(--good,#22c55e)',
      marginBottom: 10 } }, lockdownMsg),
    loading ? div({ style: { padding: 28, textAlign: 'center', color: TEXT3, fontSize: 12 } }, 'Loading current access…') :
    groupIds.map(gid => {
      const panels = TOGGLABLE_PANELS.filter(p => panelGroupIdOf(p) === gid);
      if (!panels.length) return null;
      return div({ key: gid, style: { marginBottom: 14 } },
        div({ style: { fontSize: 10, fontWeight: 700, color: TEXT3, textTransform: 'uppercase',
          letterSpacing: '.5px', marginBottom: 6 } }, panelGroupLabelOf(gid)),
        div({ style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fill,minmax(220px,1fr))', gap: 6 } },
          ...panels.map(p => {
            const mode = effectiveMode(p.id);
            const color = mode === 'deny' ? '#ef4444' : mode === 'allow' ? '#22c55e' : BDR;
            const bg = mode === 'deny' ? 'rgba(239,68,68,.08)' : mode === 'allow' ? 'rgba(34,197,94,.08)' : 'transparent';
            return div({ key: p.id, onClick: () => cycle(p.id),
              style: { display: 'flex', alignItems: 'center', gap: 8, padding: '5px 8px',
                borderRadius: R, background: bg, border: `1px solid ${color}`, cursor: 'pointer' } },
              span({ style: { fontSize: 11, flexShrink: 0 } }, p.icon),
              span({ style: { fontSize: 11, color: mode ? TEXT : TEXT3, flex: 1,
                whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' } }, p.label),
              span({ style: { fontSize: 9, fontWeight: 700, color, flexShrink: 0 } },
                mode === 'deny' ? 'DENY' : mode === 'allow' ? 'ALLOW' : 'inherit'));
          })
        ));
    })
  );
}

// ── Per-user Profile + Permissions Report (owner ask, 2026-12-09, same RBAC dispatch as
// is_developer/Owner-Operator relabel) -- "Somewhere in app we need to be able to generate a
// report that shows by user what their profile is... personal info on hand as well as app
// permissions granted." Placed here, as a per-row action button alongside UsersTab's existing
// "🧩 Panel Access" (above), rather than as a new Time Off tab -- this is a read-only VIEW of a
// profile + its resolved permissions, for ANY user including admin/owner (Time Off's own
// AdminReportsTab family is scoped to ELIGIBLE_ROLES only, deliberately excluding admin/owner --
// see engine/time-off.js's buildEligibleRoster comment -- which would make this report invisible
// for the two roles most likely to be audited). Same IA pattern UserPanelAccessModal and
// LocationsEditorModal already use: a button in the Users table row opens a modal scoped to that
// one person.
//
// Visibility: gated the SAME way the rest of this Users table already is -- only rendered for a
// `fullAccess` (users.manage.all) viewer, via AdminPanel's existing gate on the whole Users tab
// (see AdminPanel's `tab==='users' && fullAccess && h(UsersTab,...)` below). Per CLAUDE.md's PII
// section ("Employee NAME visibility follows existing role/scope gates, not a separate stricter
// rule") this report invents NO new, separate visibility standard. Wage data specifically
// (hourly_pay_rate) is NOT shown at all -- `loadEmployeeTenure()`'s own select carries it, but
// this report never calls that loader; the only hire-date source used is
// `loadProfileRosterDates()` (profiles.hire_date), which CLAUDE.md's own schema comment confirms
// is the deliberately NON-wage-gated twin of the LifeLenz roster's hire_date. `viewerCanSeePayroll`
// is threaded through anyway and reserved for if a wage field is ever added here later -- so a
// payroll.view check already exists at the call site rather than needing to be remembered then.
//
// Does NOT build multi-role assignment (explicitly out of scope, deferred pending its own RBAC
// pass -- same 24+ hardcoded-role-literal RLS risk as the is_developer near-miss this session
// already caught once) -- renders today's real single-role model (`user.role`) as-is.
export function UserProfileReportModal({ user, orgRoles, userRole, onClose }) {
  const [overrides, setOverrides] = useState(null); // panel_access_overrides rows (user + role scope), null = loading
  const [rosterDate, setRosterDate] = useState(undefined); // {hireDate, jobTitleCode, jobTitleStartedAt} | null, undefined = loading
  const [lifelenzContact, setLifelenzContact] = useState(undefined); // {email, cellPhone} | null, undefined = loading
  const [loadError, setLoadError] = useState('');

  // Non-wage-gated hire date/job-title-code twin (profiles.hire_date) -- see this function's own
  // header comment for why this, and not loadLifelenzHireDates()/loadEmployeeTenure(), is used.
  // viewerCanSeePayroll is NOT required for this read -- it carries no wage data.
  const viewerCanSeePayroll = hasPermission(userRole, 'payroll.view', orgRoles);

  useEffect(() => {
    if (!supabase) { setOverrides([]); setRosterDate(null); setLifelenzContact(null); return; }
    setLoadError('');
    loadPanelAccessOverrides(supabase, { userId: user.id, roleIds: [user.role] })
      .then(setOverrides)
      .catch(() => { setLoadError('Could not load panel access overrides.'); setOverrides([]); });
    loadProfileRosterDates()
      .then(rows => setRosterDate((rows || []).find(r => r.personId === user.id) || null))
      .catch(() => setRosterDate(null));
    // LifeLenz-sourced contact info (email/phone) -- only resolvable when this profile has a
    // `person` (geid) mapping set (admin.js's own "Person (assignment graph)" editor, above).
    // No mapping means no LifeLenz identity to match against -- shown as "not linked", not as an
    // error. Matched by a simple trimmed/lowercased key, same normalization spirit as engine/
    // time-off.js's own `_key()` (not exported) -- good enough for an exact geid match, which is
    // what `person` holds for a roster-sourced person; this is a DISPLAY-only match, not a
    // second identity-resolution engine -- buildEligibleRoster (Time Off) remains the canonical
    // one for anything that writes data based on the match.
    if (!user.person) { setLifelenzContact(null); return; }
    const key = String(user.person).trim().toLowerCase();
    loadLifelenzEmployeeContact()
      .then(rows => setLifelenzContact((rows || []).find(r => String(r.personKey || '').trim().toLowerCase() === key) || null))
      .catch(() => setLifelenzContact(null));
  }, [user.id, user.person, user.role]);

  const loading = overrides === null || rosterDate === undefined || lifelenzContact === undefined;

  const roleObj = getRoleById(user.role, orgRoles);
  const roleLabel = roleObj?.label || user.role || '(no role)';

  // Store/location scope, resolved to real names -- same convention UsersTab's own `locsDisplay`
  // uses, extended to list every name (not just a count) and to recognize an exact patch match.
  const locs = Array.isArray(user.accessible_locs) ? user.accessible_locs : null;
  let scopeLabel;
  if (user.role === 'admin' || user.role === 'owner') scopeLabel = 'All stores (role bypasses accessible_locs)';
  else if (isNoStoresScope(locs)) scopeLabel = 'No stores assigned yet (zero-store sign-up)';
  else if (!locs || !locs.length) scopeLabel = 'All stores (no accessible_locs restriction set)';
  else {
    const locSet = new Set(realLocs(locs).map(String));
    const patchMatch = Object.entries(supervisorGroups()).find(([, patchLocs]) =>
      patchLocs.length === locSet.size && patchLocs.every(l => locSet.has(String(l))));
    const names = realLocs(locs).map(l => STORE_NAMES[l] || l);
    scopeLabel = (patchMatch ? `${patchMatch[0]}'s patch — ` : '') + names.join(', ');
  }

  // Panel access, resolved per panel (kind: nav/optional/test-kitchen, same TOGGLABLE_PANELS
  // filter UserPanelAccessModal's editor uses above) into a readable ALLOW/DENY/role-default
  // list -- never raw override JSON. Reuses permissions.js's own canSeePanel/resolvePanelOverride
  // rather than re-deriving the resolution logic (owner directive).
  const panelRows = loading ? [] : TOGGLABLE_PANELS.map(p => {
    const override = resolvePanelOverride(overrides, { panelId: p.id, roleId: user.role, userId: user.id });
    const overrideScope = override == null ? null
      : (overrides.some(o => o.scope_type === 'user' && o.scope_id === user.id && o.panel_id === p.id) ? 'user' : 'role');
    const sees = canSeePanel(p, { roleId: user.role, userId: user.id, roles: orgRoles, overrides });
    return { panel: p, override, overrideScope, sees };
  });
  const overriddenRows = panelRows.filter(r => r.override != null);
  const deniedCount = panelRows.filter(r => !r.sees).length;

  const row = (label, value) => div({ style: { display: 'flex', gap: 10, padding: '6px 0', borderBottom: `1px solid ${BDR}`, fontSize: 12 } },
    span({ style: { color: TEXT3, flex: '0 0 170px', flexShrink: 0 } }, label),
    span({ style: { color: TEXT, flex: 1, minWidth: 0, wordBreak: 'break-word' } }, value ?? '—'));

  return h(ModalShell, {
    title: 'Profile & Permissions Report', subtitle: user.name || user.email,
    onClose, maxWidth: 640, scroll: true,
  },
    loadError && div({ style: { fontSize: 11, color: '#ef4444', lineHeight: 1.6, marginBottom: 10, padding: 10,
      background: 'rgba(239,68,68,.08)', borderRadius: R, border: '1px solid rgba(239,68,68,.3)' } }, loadError),

    div({ style: { fontSize: 10, fontWeight: 700, color: TEXT3, textTransform: 'uppercase', letterSpacing: '.5px', marginBottom: 6 } }, 'Personal info on hand'),
    div({ style: { background: S2, borderRadius: R, border: `1px solid ${BDR}`, padding: '4px 12px', marginBottom: 16 } },
      row('Name', user.name),
      row('Work email (sign-in)', user.email),
      row('LifeLenz email', loading ? 'Loading…' : (() => {
        if (!lifelenzContact) return user.person ? 'No LifeLenz contact match for this person key' : 'No LifeLenz identity link set (Person field, below)';
        // isSyntheticLifelenzEmail (engine/time-off.js, shipped same session this dispatch
        // started from) -- a LifeLenz-auto-generated `@noop.lifelenz.net` placeholder for a
        // person with no real email on file is NOT a real LifeLenz email; show that honestly
        // rather than presenting the placeholder as if it were a usable address.
        if (!lifelenzContact.email || isSyntheticLifelenzEmail(lifelenzContact.email)) return 'No real LifeLenz email on file (placeholder/none)';
        return lifelenzContact.email + (lifelenzContact.email === user.email ? ' (same as sign-in)' : '');
      })()),
      row('Phone', loading ? 'Loading…' : (lifelenzContact?.cellPhone || '—')),
      row('Hire date', loading ? 'Loading…' : (rosterDate?.hireDate ? new Date(rosterDate.hireDate).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : '—')),
      row('Job title code', loading ? 'Loading…' : (rosterDate?.jobTitleCode || '—')),
      row('Position', user.position_tag),
      row('Person (assignment graph)', user.person),
      row('Joined Meridian', user.created_at ? new Date(user.created_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : null),
    ),

    div({ style: { fontSize: 10, fontWeight: 700, color: TEXT3, textTransform: 'uppercase', letterSpacing: '.5px', marginBottom: 6 } }, 'App permissions granted'),
    div({ style: { background: S2, borderRadius: R, border: `1px solid ${BDR}`, padding: '4px 12px', marginBottom: 16 } },
      row('Role', `${roleLabel} (level ${roleObj?.level ?? '?'})`),
      row('Store / location scope', scopeLabel),
      !viewerCanSeePayroll && row('Wage data', 'Hidden — you do not hold payroll.view'),
    ),

    div({ style: { fontSize: 10, fontWeight: 700, color: TEXT3, textTransform: 'uppercase', letterSpacing: '.5px', marginBottom: 6 } },
      `Panel access overrides (${loading ? '…' : overriddenRows.length} active, out of ${panelRows.length} panels — ${loading ? '…' : deniedCount} currently denied end-to-end)`),
    loading ? div({ style: { padding: 20, textAlign: 'center', color: TEXT3, fontSize: 12 } }, 'Loading…') :
    (!overriddenRows.length
      ? div({ style: { fontSize: 11.5, color: TEXT3, padding: '8px 2px', lineHeight: 1.5 } },
          'No per-user or per-role panel_access_overrides rows apply to this person — every panel resolves purely from their role template (', roleLabel, ').')
      : div({ style: { display: 'flex', flexDirection: 'column', gap: 6 } },
          ...overriddenRows.map(r => div({ key: r.panel.id,
            style: { display: 'flex', alignItems: 'center', gap: 8, padding: '6px 10px', borderRadius: R,
              border: `1px solid ${r.override === 'deny' ? 'rgba(239,68,68,.35)' : 'rgba(34,197,94,.35)'}`,
              background: r.override === 'deny' ? 'rgba(239,68,68,.06)' : 'rgba(34,197,94,.06)' } },
            span({ style: { fontSize: 12, flexShrink: 0 } }, r.panel.icon),
            span({ style: { fontSize: 11.5, color: TEXT, flex: 1 } }, r.panel.label),
            span({ style: { fontSize: 9, color: TEXT3 } }, r.overrideScope === 'user' ? 'this person' : `role: ${roleLabel}`),
            span({ style: { fontSize: 9.5, fontWeight: 700, color: r.override === 'deny' ? '#ef4444' : '#22c55e' } },
              r.override === 'deny' ? 'DENY' : 'ALLOW'))))
    ),
    // ⚠️ CORRECTED 2026-12-10 (dec-panel-override-admin-bypass-2026-12-05) — this used to claim a
    // DENY wins even over the role bypass; the owner picked the opposite (admin/owner stay
    // unconditionally un-restrictable) and canSeePanel's precedence was flipped to match.
    !loading && div({ style: { fontSize: 10, color: TEXT3, marginTop: 10, lineHeight: 1.5 } },
      roleObj && roleObj.level <= 1
        ? 'This role is unconditionally un-restrictable — any rows shown above are stored but never actually consulted for this person; every panel resolves open regardless. See "🧩 Panel Access" to edit rows anyway (e.g. in case the role changes later).'
        : 'Resolved via permissions.js\'s canSeePanel/resolvePanelOverride — a DENY (below the admin/owner tier) overrides the role template; an ALLOW grants a panel the role template alone would hide. See "🧩 Panel Access" to change these.')
  );
}

// ── Shared Components ──────────────────────────────────────────────────────────
function RoleDot({ color, size = 10 }) {
  return div({style:{
    width:size,height:size,borderRadius:'50%',
    background:color||'#64748b',flexShrink:0,
  }});
}

function LevelBadge({ level }) {
  return span({style:{
    fontSize:9,fontWeight:700,padding:'1px 5px',borderRadius:8,
    background:'var(--surf3)',color:TEXT3,border:`1px solid ${BDR}`,
    whiteSpace:'nowrap',
  }}, `Level ${level}`);
}

// ── Users Tab ─────────────────────────────────────────────────────────────────
function UsersTab({ orgRoles, userRole, isDeveloper }) {
  const [users, setUsers]             = useState([]);
  const [loading, setLoading]         = useState(true);
  const [error, setError]             = useState('');
  // Invite wizard (owner ask, 2026-12-08, this pass: "do me one more solid pass on setting up a
  // new user... find a way to make it as simple as humanly possible. Maybe a stepped approach so
  // it is super clear that all settings are correct prior to inviting"). Replaces the single flat
  // "Invite a new user" card (role/store/tag all in one form, easy to tab past without really
  // looking) with InviteUserWizard below -- a real gated sequence where Send Invite is not even
  // reachable until Review & Confirm. The underlying mechanism is UNCHANGED: stagePendingInvite()
  // BEFORE signInWithOtp, applied ATOMICALLY by handle_new_user()'s trigger the instant the
  // profile row is created -- no polling, no post-send race. Same primitive Time Off's own invite
  // surfaces (AddUserManuallyModal/RosterInviteModal/AdminSyncTab) and Bulk Import already use;
  // see stagePendingInvite's own header comment in supabase.js for the full why.
  const [inviteWizardOpen, setInviteWizardOpen] = useState(false);
  // Owner request 2026-11-09: "I think I'd like to see the option to be able to assign
  // locations to the user... maybe we can incorporate new... control... if I had a GM and I
  // wanted to give them... access to a whole patch." Replaces the old raw comma-separated
  // accessible_locs text box with a real grouped store picker + a one-click "add a whole
  // patch" shortcut (supervisorGroups()) -- same underlying profiles.accessible_locs column,
  // just a usable editor for it. locsModalUser holds the full user row being edited, or null.
  const [locsModalUser, setLocsModalUser] = useState(null);
  const [savingLocsFor, setSavingLocsFor] = useState(null);
  // Per-user Panel Access modal (see PANEL_OVERRIDES_UI_ENABLED's header comment above) -- holds
  // the user row being edited, or null when the modal is closed.
  const [panelAccessUser, setPanelAccessUser] = useState(null);
  // Per-user Profile & Permissions Report (owner ask, 2026-12-09) -- holds the user row being
  // viewed, or null when the modal is closed. Same pattern as panelAccessUser just above.
  const [profileReportUser, setProfileReportUser] = useState(null);
  // Dispatch #151: profiles.person — admin-set mapping onto the staff_assignments reports-to
  // graph identity space (a geid for a roster-sourced role, or a plain supervisor name string
  // for AS/OM/DO — see src/engine/assignment-graph.js's header comment). Not auto-derived (no
  // reliable Supabase-login -> geid/name link exists today); this is the manual editor for it,
  // following the EXACT same inline-edit pattern as accessible_locs below, per dispatch-151.md.
  const [editingPerson, setEditingPerson] = useState({});
  const [savingPerson,  setSavingPerson]  = useState({});
  // Bulk Import (owner ask, live, 2026-12-08) -- see src/views/bulk-import.js's own header
  // comment for the full design. `users` (this component's own state, the explicit ADMIN_USER_PROFILE_COLUMNS read -- never `profiles.*`, see profile-columns.js) is reused directly for duplicate detection -- no second query.
  const [bulkImportOpen, setBulkImportOpen] = useState(false);

  const loadUsers = useCallback(async () => {
    if (!supabase) { setLoading(false); return; }
    setLoading(true); setError('');
    const { data, error: err } = await supabase
      .from('profiles').select(ADMIN_USER_PROFILE_COLUMNS).order('created_at', { ascending: false });
    if (err) setError('Could not load users: ' + err.message);
    else setUsers(data || []);
    setLoading(false);
  }, []);

  useEffect(() => { loadUsers(); }, [loadUsers]);

  const updateRole = async (userId, newRole) => {
    // A sign-up promoted out of the sign-up role keeps their zero-store marker (['__none__']) -- a real role with NO stores. Time Off's
    // Role & Stores editor confirms that; this inline dropdown must too, instead of doing it silently.
    const target = users.find(u => u.id === userId);
    if (target && isNoStoresScope(target.accessible_locs) && newRole !== UNASSIGNED_SIGNUP_ROLE
        && !(typeof window !== 'undefined' && typeof window.confirm === 'function' && window.confirm('This person will have NO stores -- they will be able to sign in as ' + newRole + ' but see no store data until you assign stores. Change the role anyway?'))) {
      return;
    }
    const { error: err, tenantError } = await updateProfileAsAdmin(supabase, userId, { role: newRole });
    if (err) { alert('Role update failed: ' + err.message); return; }
    if (tenantError) alert(TENANT_ADOPT_FAIL_NOTE + tenantError);
    setUsers(prev => prev.map(u => u.id === userId ? { ...u, role: newRole } : u));
  };

  const saveLocs = async (userId, locs) => {
    setSavingLocsFor(userId);
    // locsToPersist: never writes the zero-store sentinel next to real stores, and an EMPTY save for a zero-store person stays
    // zero-store instead of silently becoming null (= ALL stores).
    const persist = locsToPersist(locs, users.find(u => u.id === userId)?.accessible_locs);
    const { error: err, tenantError } = await updateProfileAsAdmin(supabase, userId,
      { accessible_locs: persist });
    setSavingLocsFor(null);
    if (err) { alert('Location update failed: ' + err.message); return; }
    if (tenantError) alert(TENANT_ADOPT_FAIL_NOTE + tenantError);
    setUsers(prev => prev.map(u => u.id === userId
      ? { ...u, accessible_locs: persist } : u));
    setLocsModalUser(null);
  };

  const savePerson = async (userId) => {
    setSavingPerson(prev => ({ ...prev, [userId]: true }));
    const raw = (editingPerson[userId] || '').trim();
    const { error: err } = await supabase.from('profiles')
      .update({ person: raw || null }).eq('id', userId);
    setSavingPerson(prev => ({ ...prev, [userId]: false }));
    if (err) { alert('Person mapping update failed: ' + err.message); return; }
    setUsers(prev => prev.map(u => u.id === userId ? { ...u, person: raw || null } : u));
    setEditingPerson(prev => { const n = { ...prev }; delete n[userId]; return n; });
  };

  const sortedRoles = [...orgRoles].sort((a,b)=>a.level-b.level);
  const usersGridCols = PANEL_OVERRIDES_UI_ENABLED ? '1fr 110px 1fr 1fr 230px' : '1fr 110px 1fr 1fr';
  const usersGridMinWidth = PANEL_OVERRIDES_UI_ENABLED ? 940 : 720;

  if (!supabase) return div({style:{padding:32,textAlign:'center',color:TEXT3,
    background:S2,borderRadius:R,border:`1px solid ${BDR}`}},
    div({style:{fontSize:28,marginBottom:10}},'🔌'),
    div({style:{fontWeight:600,color:TEXT2,marginBottom:6,fontSize:14}},'Supabase not configured'),
    div({style:{fontSize:12}},'Connect Supabase to manage users.'));

  return div({style:{display:'flex',flexDirection:'column',gap:20}},

    // Invite -- a stepped wizard (InviteUserWizard, below) replaces the old single flat form.
    // Owner ask, 2026-12-08 ("one more solid pass... make it as simple as humanly possible...
    // a stepped approach so it is super clear that all settings are correct prior to inviting").
    // Nothing here holds state of its own anymore -- just the trigger + the modal mount point.
    div({style:{background:S2,borderRadius:R,border:`1px solid ${BDR}`,padding:16,
      display:'flex',alignItems:'center',justifyContent:'space-between',gap:12,flexWrap:'wrap'}},
      div(null,
        div({style:{fontWeight:600,fontSize:13,color:TEXT}},'Add a new user'),
        div({style:{fontSize:11,color:TEXT3,marginTop:3,lineHeight:1.5}},
          'A short, gated sequence -- Basic Info → Role → Stores → Account Access → Review -- so every setting is checked before the invite can be sent. Onboarding several people at once? Use Bulk Import instead.')),
      div({style:{display:'flex',gap:8,flexShrink:0}},
        btn({onClick:()=>setInviteWizardOpen(true),type:'button',
          style:{padding:'8px 16px',background:AMBER,color:'#000',border:'none',borderRadius:R,cursor:'pointer',fontWeight:700,fontSize:12,whiteSpace:'nowrap'}},
          '+ Invite a new user'),
        btn({onClick:()=>setBulkImportOpen(true),type:'button',
          style:{padding:'8px 12px',borderRadius:R,border:`1px solid ${BDR}`,background:'transparent',color:TEXT,cursor:'pointer',fontWeight:700,fontSize:11.5,whiteSpace:'nowrap'}},
          '📥 Bulk Import'))
    ),

    // Role legend
    div({style:{display:'flex',gap:12,flexWrap:'wrap'}},
      ...sortedRoles.map(role => div({key:role.id,
        style:{display:'flex',alignItems:'center',gap:6,fontSize:10,color:TEXT3}},
        h(RoleDot,{color:role.color,size:8}),
        span({style:{color:TEXT2,fontWeight:500}},role.label),
        span(null,'· Level '+role.level)
      ))
    ),

    // Users table
    div({style:{background:S2,borderRadius:R,border:`1px solid ${BDR}`,overflow:'hidden',
      overflowX:'auto'}},
      div({style:{display:'grid',gridTemplateColumns:usersGridCols,minWidth:usersGridMinWidth,
        padding:'8px 14px',borderBottom:`1px solid ${BDR}`,
        fontSize:10,fontWeight:700,color:TEXT3,textTransform:'uppercase',letterSpacing:'.4px',gap:12}},
        span(null,'User'), span(null,'Role'), span(null,'Accessible Stores (blank = all)'),
        span(null,'Person (assignment graph)'),
        PANEL_OVERRIDES_UI_ENABLED && span(null,'Access / Report')
      ),
      loading && div({style:{padding:28,textAlign:'center',color:TEXT3,fontSize:12}},'Loading users…'),
      error   && div({style:{padding:14,color:'var(--crit)',fontSize:12}}, error),
      !loading&&!error&&users.length===0 &&
        div({style:{padding:28,textAlign:'center',color:TEXT3,fontSize:12}},
          'No users yet. Send an invite above to get started.'),
      !loading&&!error&&users.map((user,idx) => {
        const roleObj   = sortedRoles.find(r=>r.id===user.role);
        const _realLocs = realLocs(user.accessible_locs) || [];
        const locCount  = _realLocs.length;
        const locsDisplay = isNoStoresScope(user.accessible_locs) ? '0 stores — none assigned yet'
          : locCount === 1 ? STORE_NAMES[_realLocs[0]] || _realLocs[0]
          : locCount > 1 ? locCount + ' stores' : '';
        const isEditingPerson = editingPerson[user.id] !== undefined;
        const isSavingPerson  = savingPerson[user.id];
        return div({key:user.id,
          style:{display:'grid',gridTemplateColumns:usersGridCols,minWidth:usersGridMinWidth,
            padding:'12px 14px',gap:12,alignItems:'center',
            borderBottom:idx<users.length-1?`1px solid ${BDR}`:'none',
            background:idx%2===0?'transparent':'var(--surf2)'}},
          div({style:{minWidth:0}},
            div({style:{display:'flex',alignItems:'center',gap:8}},
              div({style:{width:28,height:28,borderRadius:'50%',flexShrink:0,
                background:roleObj?.color||'#64748b',
                display:'flex',alignItems:'center',justifyContent:'center',
                fontSize:12,fontWeight:700,color:'#000'}},
                (user.name||user.email||'?').charAt(0).toUpperCase()),
              div({style:{minWidth:0}},
                div({style:{fontWeight:600,fontSize:12,color:TEXT,
                  overflow:'hidden',textOverflow:'ellipsis',whiteSpace:'nowrap'}},
                  user.name||String(user.email||'').split('@')[0]||'(unnamed)'),
                div({style:{fontSize:10,color:TEXT3,
                  overflow:'hidden',textOverflow:'ellipsis',whiteSpace:'nowrap'}},user.email),
                user.created_at&&div({style:{fontSize:9,color:TEXT3,marginTop:1}},
                  'Joined '+new Date(user.created_at).toLocaleDateString('en-US',
                    {month:'short',day:'numeric',year:'numeric'}))
              )
            )
          ),
          // A NULL role is an uninvited sign-up nobody has assigned yet (RLS hardening D, 2026-12-16: profiles.role no longer defaults to
          // 'manager'). It is shown as its own "No role yet" entry -- NOT as Manager, or picking Manager would never fire onChange --
          // and picking any real role (Manager included) assigns it, adopting the tenant through updateProfileAsAdmin like every role write.
          sel({value:user.role||'',
            onChange:e=>{ if (e.target.value) updateRole(user.id,e.target.value); },
            style:{padding:'5px 6px',background:SURF,border:`1px solid ${user.role?BDR:AMBER}`,
              borderRadius:R,color:TEXT,fontSize:11,cursor:'pointer',width:'100%'}},
            !user.role && opt({value:'',key:'__no_role__'},'No role yet - assign one'),
            ...sortedRoles.map(r=>opt({value:r.id,key:r.id},r.label))
          ),
          user.role==='admin'
            ? div({style:{fontSize:11,color:TEXT3,fontStyle:'italic'}},'All stores (admin)')
            : div({style:{display:'flex',alignItems:'center',gap:6,cursor:'pointer'},
                onClick:()=>setLocsModalUser(user)},
                span({style:{fontSize:11,color:locsDisplay?TEXT2:TEXT3,flex:1,
                  overflow:'hidden',textOverflow:'ellipsis',whiteSpace:'nowrap'}},
                  locsDisplay||'No stores assigned — click to set'),
                span({style:{fontSize:10,color:TEXT3,flexShrink:0}},'✎')
              ),
          // Dispatch #151: profiles.person editor — same geid/supervisor-name identity space
          // staff_assignments.person/target already use (assignment-graph.js header comment).
          // Free text, admin-set, no roster validation here (a geid isn't locally verifiable
          // and a supervisor name is deliberately a plain string, per that same header comment).
          isEditingPerson
            ? div({style:{display:'flex',gap:6,alignItems:'center'}},
                inp({value:editingPerson[user.id],placeholder:'geid or supervisor name',
                  onChange:e=>setEditingPerson(prev=>({...prev,[user.id]:e.target.value})),
                  style:{flex:1,padding:'5px 8px',background:SURF,
                    border:`1px solid ${AMBER}`,borderRadius:R,color:TEXT,fontSize:11,outline:'none'}}),
                btn({onClick:()=>savePerson(user.id),disabled:isSavingPerson,
                  style:{padding:'4px 9px',background:AMBER,color:'#000',
                    border:'none',borderRadius:R,fontSize:11,fontWeight:700,
                    cursor:isSavingPerson?'not-allowed':'pointer',flexShrink:0}},
                  isSavingPerson?'…':'Save'),
                btn({onClick:()=>setEditingPerson(prev=>{const n={...prev};delete n[user.id];return n;}),
                  style:{padding:'4px 9px',background:'none',color:TEXT3,
                    border:`1px solid ${BDR}`,borderRadius:R,fontSize:11,cursor:'pointer',flexShrink:0}},
                  'Cancel')
              )
            : div({style:{display:'flex',alignItems:'center',gap:6,cursor:'pointer'},
                onClick:()=>setEditingPerson(prev=>({...prev,[user.id]:user.person||''}))},
                span({style:{fontSize:11,color:user.person?TEXT2:TEXT3,flex:1,
                  overflow:'hidden',textOverflow:'ellipsis',whiteSpace:'nowrap'}},
                  user.person||'Not mapped — click to set'),
                span({style:{fontSize:10,color:TEXT3,flexShrink:0}},'✎')
              ),
          PANEL_OVERRIDES_UI_ENABLED && div({style:{display:'flex',gap:6,flexWrap:'wrap'}},
            // "🧩 Panel Access" (WRITE) -- owner scope note, 2026-12-10: "For now, only me as
            // developer have ability to restrict... I want to make sure once invited all they
            // see are vetted and solid panels." Who can be the TARGET of a DENY is unchanged
            // (never admin/owner, canSeePanel's own precedence) -- this is the OTHER axis, who
            // can SET one. Gated to the same `profiles.is_developer` flag the Panel Manager kill
            // switch / Dev tab / Feature-Request dev_notes already use (isDeveloper, threaded
            // from App.js), NOT to fullAccess/role -- today that's effectively Fletcher alone.
            // "📋 Report" stays open to any fullAccess admin -- it's read-only, not a write gate.
            isDeveloper && btn({onClick:()=>setPanelAccessUser(user),
              style:{padding:'4px 9px',background:'none',color:TEXT2,
                border:`1px solid ${BDR}`,borderRadius:R,fontSize:10.5,cursor:'pointer',flexShrink:0}},
              '🧩 Panel Access'),
            btn({onClick:()=>setProfileReportUser(user),
              style:{padding:'4px 9px',background:'none',color:TEXT2,
                border:`1px solid ${BDR}`,borderRadius:R,fontSize:10.5,cursor:'pointer',flexShrink:0}},
              '📋 Report'))
        );
      })
    ),
    locsModalUser && h(LocationsEditorModal, {
      user: locsModalUser, saving: savingLocsFor === locsModalUser.id,
      onClose: () => setLocsModalUser(null),
      onSave: (locs) => saveLocs(locsModalUser.id, locs),
    }),
    panelAccessUser && h(UserPanelAccessModal, {
      user: panelAccessUser, orgRoles,
      onClose: () => setPanelAccessUser(null),
    }),
    profileReportUser && h(UserProfileReportModal, {
      user: profileReportUser, orgRoles, userRole,
      onClose: () => setProfileReportUser(null),
    }),
    bulkImportOpen && h(React.Suspense, { fallback: null }, h(BulkImportTool, {
      profiles: users, onChanged: loadUsers, onClose: () => setBulkImportOpen(false),
    })),
    inviteWizardOpen && h(InviteUserWizard, {
      orgRoles: sortedRoles, onClose: () => setInviteWizardOpen(false), onInvited: loadUsers,
    })
  );
}

// ── Invite User Wizard ────────────────────────────────────────────────────────
// Owner ask, 2026-12-08, this pass: "do me one more solid pass on setting up a new user...
// review method and find a way to make it as simple as humanly possible. Maybe a stepped
// approach so it is super clear that all settings are correct prior to inviting." The underlying
// WRITE is unchanged from the flat form this replaces (stagePendingInvite() before
// signInWithOtp, same atomic handle_new_user() trigger -- see that function's own header comment
// in supabase.js) -- what changes is that an admin now walks a real gated sequence instead of a
// single form where a field is easy to tab past without really looking at it. Send Invite is
// not rendered at all until the final Review & Confirm step; every earlier step's Continue is
// disabled until that step's own requirement is met.
//
// Step 4 (Account Access) folds in the SAME Time Off only / Time Off Admin / Super Admin axis
// Time Off's own AddUserManuallyModal already exposes at invite time (buildTimeOffOnlyOverrideRows/
// grantTimeOffAdmin) -- previously an admin had to go to a SECOND screen (Time Off > Users > Add
// a user manually) to set those up front; this closes that parity gap rather than leaving two
// invite surfaces with two different capability sets for the same pending_invites row. It is the
// one step genuinely optional end-to-end -- defaults to "Full Meridian access" / no Time Off
// Admin, and a normal invite can Continue through it untouched.
const WIZARD_STEPS = [
  { id: 1, label: 'Basic Info' },
  { id: 2, label: 'Role' },
  { id: 3, label: 'Stores' },
  { id: 4, label: 'Account Access' },
  { id: 5, label: 'Review' },
];
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function WizardProgress({ step }) {
  return div({ style: { display: 'flex', alignItems: 'flex-start', marginBottom: 6 } },
    ...WIZARD_STEPS.flatMap((s, i) => {
      const state = s.id < step ? 'done' : s.id === step ? 'active' : 'pending';
      const circle = div({ key: 'c' + s.id, style: { display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 5, flexShrink: 0, width: 72 } },
        h(StepCircle, { n: s.id, state, size: 26 }),
        span({ style: { fontSize: 9.5, fontWeight: 700, color: state === 'pending' ? TEXT3 : TEXT2, textAlign: 'center', lineHeight: 1.2 } }, s.label));
      if (i === WIZARD_STEPS.length - 1) return [circle];
      const line = div({ key: 'l' + s.id, style: { flex: 1, height: 2, marginTop: 12, background: s.id < step ? AMBER : BDR } });
      return [circle, line];
    }));
}

// Role picker for Step 2 -- the existing role legend already shows level+color; this reuses that
// same DEFAULT_ROLES/orgRoles data (never a second hand-maintained copy) as a clickable card list
// instead of a bare <select>, so the admin sees what they're granting (level, store scope shape)
// at the moment they pick it, not just a label.
function RolePicker({ roles, value, onChange }) {
  return div({ style: { display: 'flex', flexDirection: 'column', gap: 6 } },
    ...roles.map(r => {
      const active = r.id === value;
      return div({
        key: r.id, onClick: () => onChange(r.id),
        style: {
          display: 'flex', alignItems: 'center', gap: 10, padding: '9px 12px', borderRadius: 8, cursor: 'pointer',
          border: active ? `1.5px solid ${r.color}` : `.5px solid ${BDR}`,
          background: active ? 'var(--surf2)' : 'transparent',
        },
      },
        h(RoleDot, { color: r.color, size: 10 }),
        div({ style: { flex: 1, minWidth: 0 } },
          div({ style: { fontSize: 12.5, fontWeight: 700, color: TEXT } }, r.label),
          div({ style: { fontSize: 10.5, color: TEXT3 } }, 'Level ' + r.level + (r.level <= 1 ? ' — full access, bypasses all permission checks' : '')),
        ),
        active && span({ style: { fontSize: 13, color: r.color } }, '✓'));
    }));
}

// Exported for direct testing (same reasoning as LocationsEditorModal's own export comment) —
// UsersTab itself short-circuits to an empty "Connect Supabase" state when the `supabase` client
// is null in the test environment, so mounting the wizard directly with fake props is simpler.
export function InviteUserWizard({ orgRoles, onClose, onInvited }) {
  const [step, setStep] = useState(1);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [role, setRole] = useState('manager');
  const [locValue, setLocValue] = useState({ level: 'all', id: null });
  const customGroups = useCustomLocationGroups();
  const [positionTag, setPositionTag] = useState('');
  const [accessType, setAccessType] = useState('full');
  const [grantAdmin, setGrantAdmin] = useState(false);
  const [superAdmin, setSuperAdmin] = useState(false);
  useEffect(() => { if (!grantAdmin) setSuperAdmin(false); }, [grantAdmin]);
  const [saving, setSaving] = useState(false);
  const [sendError, setSendError] = useState('');
  const [sentTo, setSentTo] = useState(null); // null until a real invite has gone out
  const [applyNote, setApplyNote] = useState('');

  // ── Org Structure pre-population (backlog item, 2026-12-10) — a SUGGESTION only, never
  // applied until the admin clicks it. See src/engine/org-structure-match.js's own header for
  // the full matching heuristic/confidence-tier writeup. Loaded once per wizard open; the admin
  // isn't expected to re-upload the Org Structure workbook mid-invite, so no re-fetch on typing.
  const [orgDirectory, setOrgDirectory] = useState([]);
  useEffect(() => { loadOrgEmailDirectory().then(setOrgDirectory).catch(() => {}); }, []);
  // Keyed on the typed name+email so dismissing a suggestion only hides THIS suggestion — typing
  // a different name/email brings suggestions back.
  const [suggestionDismissedFor, setSuggestionDismissedFor] = useState('');
  const suggestionKey = name.trim().toLowerCase() + '|' + email.trim().toLowerCase();
  const orgSuggestion = useMemo(() => {
    if (suggestionKey === '|') return { type: 'none' };
    return buildOrgStructureSuggestion({
      name, email, directory: orgDirectory,
      groups: { supervisorGroups: supervisorGroups(), doGroups: doGroups(), omGroups: omGroups(), operatorGroups: operatorGroups() },
    });
  }, [name, email, orgDirectory]);
  const suggestionLive = orgSuggestion.type !== 'none' && suggestionDismissedFor !== suggestionKey;

  const matchConfidenceLabel = (c) => c.tier === 'fuzzy'
    ? 'fuzzy match — verify spelling'
    : c.matchedVia.some(m => m.basis === 'email') ? 'exact email match' : 'exact name match';

  // Applies one matched candidate's ROLE (+ position tag, only if that field is still blank —
  // never overwrites something the admin already typed) to the wizard's own state. Pure UI
  // wiring, not a save — nothing is persisted until "Send Invite" on step 5, same as every other
  // field in this wizard.
  const applyRoleSuggestion = (c) => {
    if (c.roleId) setRole(c.roleId);
    if (c.positionTag && !positionTag.trim()) setPositionTag(c.positionTag);
  };
  const applyStoreSuggestion = (c) => {
    if (!c.locs || !c.locs.length) return;
    setLocValue(c.locs.length === 1 ? { level: 'store', id: c.locs[0] } : { level: 'multi', ids: c.locs });
  };

  // One suggestion card, reused for both the Role step (field:'role') and the Stores step
  // (field:'stores') — shows exactly what matched and how confidently (CLAUDE.md: "measure it,
  // don't reason about it" — never claim exact when it's fuzzy, never silently pick among an
  // ambiguous set). Returns null (renders nothing) when there's nothing actionable for THIS
  // field, e.g. a directory_contact match has no role to suggest at all.
  const renderOrgSuggestion = (field) => {
    if (!suggestionLive) return null;
    const actionable = (c) => field === 'role' ? !!c.roleId : !!(c.locs && c.locs.length);
    const applyFor = (c) => field === 'role' ? applyRoleSuggestion(c) : applyStoreSuggestion(c);
    const describe = (c) => field === 'role'
      ? (orgRoles.find(r => r.id === c.roleId)?.label || c.roleId)
      : (c.locs.length === 1 ? (STORE_NAMES[c.locs[0]] || c.locs[0]) : c.locs.length + ' stores');

    if (orgSuggestion.type === 'ambiguous') {
      const candidates = orgSuggestion.candidates.filter(actionable);
      if (!candidates.length) return null;
      return div({ style: { background: 'rgba(245,188,0,.08)', border: `1px solid ${AMBER}`, borderRadius: R, padding: 10, display: 'flex', flexDirection: 'column', gap: 8 } },
        div({ style: { fontSize: 11, fontWeight: 700, color: TEXT, display: 'flex', justifyContent: 'space-between' } },
          span(null, `⚠ Multiple possible Org Structure matches for "${field === 'role' ? name || email : name || email}" — pick one, or ignore`),
          btn({ type: 'button', onClick: () => setSuggestionDismissedFor(suggestionKey), style: { background: 'none', border: 'none', color: TEXT3, cursor: 'pointer', fontSize: 12 } }, '✕')),
        ...candidates.map((c, i) => div({ key: i, style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, fontSize: 11, color: TEXT2, borderTop: i > 0 ? `1px solid ${BDR}` : 'none', paddingTop: i > 0 ? 6 : 0 } },
          span(null, h('b', null, c.name), ' — ', describe(c), ' (', matchConfidenceLabel(c), ')'),
          btn({ type: 'button', onClick: () => applyFor(c), style: { padding: '3px 9px', background: 'none', color: AMBER, border: `1px solid ${AMBER}`, borderRadius: R, fontSize: 10, fontWeight: 700, cursor: 'pointer', flexShrink: 0 } }, 'Use this'))));
    }

    const c = orgSuggestion.candidate;
    if (!actionable(c)) return null;
    return div({ style: { background: 'rgba(245,188,0,.08)', border: `1px solid ${AMBER}`, borderRadius: R, padding: 10, display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' } },
      div({ style: { fontSize: 11.5, color: TEXT2, lineHeight: 1.5 } },
        '✨ Prefill from Org Structure: ', h('b', null, describe(c)), ' for ', h('b', null, c.name),
        ' (', orgSuggestion.type === 'fuzzy' ? '⚠ ' : '', matchConfidenceLabel(c), ')',
        orgSuggestion.type === 'fuzzy' && div({ style: { fontSize: 10, color: TEXT3, marginTop: 2 } }, c.matchedVia[0]?.detail)),
      div({ style: { display: 'flex', gap: 6, flexShrink: 0 } },
        btn({ type: 'button', onClick: () => applyFor(c), style: { padding: '5px 10px', background: AMBER, color: '#000', border: 'none', borderRadius: R, fontSize: 11, fontWeight: 700, cursor: 'pointer' } }, 'Apply'),
        btn({ type: 'button', onClick: () => setSuggestionDismissedFor(suggestionKey), style: { padding: '5px 8px', background: 'none', color: TEXT3, border: `1px solid ${BDR}`, borderRadius: R, fontSize: 11, cursor: 'pointer' } }, '✕')));
  };

  const roleObj = orgRoles.find(r => r.id === role);
  const emailValid = EMAIL_RE.test(email.trim());
  const canContinue = step === 1 ? emailValid : true;

  const goNext = () => { if (canContinue) setStep(s => Math.min(5, s + 1)); };
  const goBack = () => setStep(s => Math.max(1, s - 1));

  async function send() {
    if (!emailValid) { setStep(1); return; }
    setSaving(true); setSendError('');
    const emailTrim = email.trim();
    // 'All stores' = NULL only for admin/owner; an explicit active-store list for every other role (NULL = no stores for them).
    const accessLocs = locValue.level === 'all' ? allStoresAccessFor(role) : locationSelectorLocs(locValue, ALL_LOCS_TREE);

    // An email that ALREADY has an account never reads a staged invite (handle_new_user() only runs on account creation), so
    // the role/stores go straight onto that profile instead of into a pending_invites row nobody will ever consume.
    const existing = await applyInviteToExistingProfile(supabase, emailTrim, {
      role, accessibleLocs: accessLocs, positionTag: positionTag.trim() || null });
    if (existing.existing && existing.error) {
      setSaving(false);
      setSendError(`Could not apply role/stores to their existing account (${existing.error.message}) — nothing was changed and no invite was sent.`);
      return;
    }
    const stageRes = existing.existing ? { error: null } : await stagePendingInvite({
      email: emailTrim, role, accessibleLocs: accessLocs, positionTag: positionTag.trim() || null,
      accessType, grantAdmin, superAdmin,
    });
    if (stageRes?.error) {
      setSaving(false);
      setSendError(`Could not stage role/store (${stageRes.error}) — invite NOT sent, to avoid them landing unrestricted.`);
      return;
    }

    const redirectTo = window.location.origin +
      (window.location.pathname.startsWith('/meridian') ? '/meridian/' : '/');
    const { error: err } = await sendInviteLink(supabase, emailTrim, { redirectTo, name: name.trim(), accessType: accessType === 'timeoff_only' ? 'timeoff_only' : undefined });
    if (err) { setSaving(false); setSendError('Could not send invite: ' + err.message); return; }

    // Role/store/tag are already locked in atomically (handle_new_user()'s trigger). Time Off
    // only / Time Off Admin / Super Admin are NOT trigger-applied (panel-id/table knowledge lives
    // in JS, not SQL -- see buildTimeOffOnlyOverrideRows' own header comment) -- same short
    // post-send poll-then-write Time Off's own AddUserManuallyModal already uses.
    let note = existing.existing
      ? existing.note + tenantNote(existing)
      : (existing.limitedViewNote || 'Role, store and position tag are locked in — no further action needed.');
    if (accessType === 'timeoff_only' || grantAdmin) {
      if (!existing.existing) await new Promise(r => setTimeout(r, 1500));
      const { data: prof } = await supabase.from('profiles').select('id').eq('email', emailTrim).maybeSingle();
      if (!prof?.id) {
        note += ' Their account hasn’t shown up here yet — apply ' +
          (accessType === 'timeoff_only' && grantAdmin ? '"Time Off only" and Time Off Admin ' : accessType === 'timeoff_only' ? '"Time Off only" ' : 'Time Off Admin ') +
          'from their Users row once it appears.';
      } else {
        if (accessType === 'timeoff_only') {
          const rows = buildTimeOffOnlyOverrideRows(prof.id, { note: 'Added via Admin > Users invite wizard, Time Off only' });
          const ovRes = await savePanelAccessOverridesBatch(supabase, rows);
          const overrideErr = ovRes.error;
          note += overrideErr
            ? ` Time Off only lockdown could not be saved (${overrideErr}) — apply it from their Users row (🧩 Panel Access).`
            : ` Time Off only lockdown applied (${rows.length} panel rules).` + tenantNote(ovRes);
        }
        if (grantAdmin) {
          const grRes = await grantTimeOffAdmin({ personId: prof.id, superAdmin });
          const grantErr = grRes.error;
          note += grantErr
            ? ` Time Off Admin could not be granted automatically (${grantErr}).`
            : (superAdmin ? ' Time Off Super Admin granted.' : ' Time Off Admin granted.') + tenantNote(grRes);
        }
      }
    }
    setSaving(false);
    setApplyNote(note);
    setSentTo(emailTrim);
    onInvited?.();
  }

  const accessLocsPreview = locValue.level === 'all' ? allStoresAccessFor(role) : locationSelectorLocs(locValue, ALL_LOCS_TREE);
  const storesSummary = accessLocsPreview == null ? 'All stores'
    : locValue.level === 'all' ? `All ${accessLocsPreview.length} active stores (listed)`
    : accessLocsPreview.length === 1 ? (STORE_NAMES[accessLocsPreview[0]] || accessLocsPreview[0])
    : accessLocsPreview.length + ' stores';

  function resetForAnother() {
    setStep(1); setName(''); setEmail(''); setRole('manager'); setLocValue({ level: 'all', id: null });
    setPositionTag(''); setAccessType('full'); setGrantAdmin(false); setSuperAdmin(false);
    setSendError(''); setSentTo(null); setApplyNote('');
  }

  // ── Sent confirmation (terminal state -- replaces the stepper entirely) ───────────────────
  if (sentTo) {
    return h(ModalShell, { title: 'Invite sent', subtitle: sentTo, onClose, maxWidth: 520 },
      div({ style: { padding: 18, display: 'flex', flexDirection: 'column', gap: 14 } },
        div({ style: { display: 'flex', alignItems: 'center', gap: 10 } },
          h(Avatar, { name: name || sentTo, color: roleObj?.color, size: 36 }),
          div(null,
            div({ style: { fontWeight: 700, fontSize: 13.5, color: TEXT } }, '✓ Sign-in link sent'),
            div({ style: { fontSize: 11, color: TEXT3 } }, sentTo))),
        div({ style: { fontSize: 11.5, color: TEXT2, lineHeight: 1.6 } }, applyNote),
        div({ style: { display: 'flex', gap: 8, justifyContent: 'flex-end' } },
          btn({ onClick: resetForAnother, type: 'button',
            style: { padding: '8px 14px', borderRadius: R, border: `1px solid ${BDR}`, background: 'transparent', color: TEXT, cursor: 'pointer', fontWeight: 700, fontSize: 12 } },
            '+ Invite another'),
          btn({ onClick: onClose, type: 'button',
            style: { padding: '8px 14px', borderRadius: R, border: 'none', background: AMBER, color: '#000', cursor: 'pointer', fontWeight: 700, fontSize: 12 } },
            'Done'))));
  }

  const footer = div({ style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', width: '100%' } },
    step > 1
      ? btn({ onClick: goBack, type: 'button', disabled: saving,
          style: { padding: '8px 14px', borderRadius: R, border: `1px solid ${BDR}`, background: 'transparent', color: TEXT, cursor: 'pointer', fontWeight: 700, fontSize: 12 } },
          '← Back')
      : div(),
    step < 5
      ? btn({ onClick: goNext, disabled: !canContinue, type: 'button',
          style: { padding: '8px 16px', borderRadius: R, border: 'none', background: canContinue ? AMBER : S2, color: canContinue ? '#000' : TEXT3,
            cursor: canContinue ? 'pointer' : 'not-allowed', fontWeight: 700, fontSize: 12 } },
          'Continue →')
      : btn({ onClick: send, disabled: saving, type: 'button',
          style: { padding: '9px 18px', borderRadius: R, border: 'none', background: AMBER, color: '#000', cursor: saving ? 'not-allowed' : 'pointer', fontWeight: 700, fontSize: 13, opacity: saving ? .6 : 1 } },
          saving ? 'Sending…' : 'Send Invite'));

  return h(ModalShell, {
    title: 'Invite a new user', subtitle: `Step ${step} of 5`, onClose, maxWidth: 560, scroll: true, footer,
  },
    div({ style: { padding: '16px 18px', display: 'flex', flexDirection: 'column', gap: 16 } },
      h(WizardProgress, { step }),

      // ── Step 1: Basic Info ──────────────────────────────────────────────────
      step === 1 && div({ style: { display: 'flex', flexDirection: 'column', gap: 12 } },
        h(Eyebrow, null, 'Step 1 of 5'),
        h(PageTitle, null, 'Basic info'),
        div({ style: { fontSize: 11.5, color: TEXT3 } }, 'Who this is, and where their sign-in link goes.'),
        div(null,
          div({ style: { fontSize: 10.5, fontWeight: 700, color: TEXT3, textTransform: 'uppercase', letterSpacing: '.03em', marginBottom: 4 } }, 'Full name (optional)'),
          inp({ type: 'text', placeholder: 'Dana Lee', value: name, onChange: e => setName(e.target.value), style: { ...inputStyle, width: '100%' } })),
        div(null,
          div({ style: { fontSize: 10.5, fontWeight: 700, color: TEXT3, textTransform: 'uppercase', letterSpacing: '.03em', marginBottom: 4 } }, 'Email'),
          inp({ type: 'email', placeholder: 'colleague@email.com', value: email, autoFocus: true,
            onChange: e => setEmail(e.target.value), style: { ...inputStyle, width: '100%' } }),
          email.trim() && !emailValid && div({ style: { fontSize: 10.5, color: 'var(--crit)', marginTop: 4 } }, 'Doesn’t look like a valid email address yet.')),
        div(null,
          div({ style: { fontSize: 10.5, fontWeight: 700, color: TEXT3, textTransform: 'uppercase', letterSpacing: '.03em', marginBottom: 4 } }, 'Position tag (optional)'),
          inp({ type: 'text', list: 'wizard-position-tag-options', placeholder: 'e.g. GM, AM, Office Staff', value: positionTag,
            onChange: e => setPositionTag(e.target.value), style: { ...inputStyle, width: '100%' } }),
          h('datalist', { id: 'wizard-position-tag-options' }, POSITION_TAG_SUGGESTIONS.map(t => h('option', { key: t, value: t }))))),

      // ── Step 2: Role ─────────────────────────────────────────────────────────
      step === 2 && div({ style: { display: 'flex', flexDirection: 'column', gap: 12 } },
        h(Eyebrow, null, 'Step 2 of 5'),
        h(PageTitle, null, 'Role'),
        div({ style: { fontSize: 11.5, color: TEXT3 } }, 'Sets their permission template — which panels and actions they can reach.'),
        renderOrgSuggestion('role'),
        h(RolePicker, { roles: orgRoles, value: role, onChange: setRole })),

      // ── Step 3: Store / Location Scope ──────────────────────────────────────
      step === 3 && div({ style: { display: 'flex', flexDirection: 'column', gap: 12 } },
        h(Eyebrow, null, 'Step 3 of 5'),
        h(PageTitle, null, 'Store scope'),
        (role === 'admin' || role === 'owner')
          ? div({ style: { fontSize: 11.5, color: TEXT3, lineHeight: 1.6, background: S2, borderRadius: R, padding: 10, border: `1px solid ${BDR}` } },
              `${roleObj?.label || role} always sees every store, regardless of this setting — level-1 roles bypass store scoping entirely. Leave this blank unless you want it on record for later.`)
          : div({ style: { fontSize: 11.5, color: TEXT3 } }, 'Which stores’ data this person can see. Leave blank for every store — pick specific stores, or a whole patch at once, to restrict it.'),
        renderOrgSuggestion('stores'),
        div(null,
          div({ style: { fontSize: 10.5, fontWeight: 700, color: TEXT3, textTransform: 'uppercase', letterSpacing: '.03em', marginBottom: 4 } }, 'Accessible Stores (blank = all)'),
          h(LocationSelector, { stores: ALL_LOCS.map(l => ({ loc: l })), invOrgCoords: INV_ORG_COORDS, storeNames: STORE_NAMES, customGroups, mode: 'full', variant: 'checklist', multi: true, value: locValue, onChange: setLocValue }))),

      // ── Step 4: Account Access (optional) ───────────────────────────────────
      step === 4 && div({ style: { display: 'flex', flexDirection: 'column', gap: 12 } },
        h(Eyebrow, null, 'Step 4 of 5 — optional'),
        h(PageTitle, null, 'Account access'),
        div({ style: { fontSize: 11.5, color: TEXT3, lineHeight: 1.6 } },
          'Most invites don’t need anything here — leave "Full Meridian access" selected and Continue. Only change this for a Time-Off-only account (e.g. a business owner/operator who should see nothing else).'),
        h(SegmentedPills, { value: accessType, onChange: setAccessType, options: [{ id: 'full', label: 'Full Meridian access' }, { id: 'timeoff_only', label: 'Time Off only' }] }),
        accessType === 'timeoff_only' && div({ style: { fontSize: 11, color: TEXT2, lineHeight: 1.5, background: S2, borderRadius: R, padding: 10, border: `1px solid ${BDR}` } },
          '"Time Off only" writes an explicit Deny for every other panel plus a guaranteed Allow for Time Off — independent of Role above, holds even if the role is changed later. A panel added to the app after this is applied needs the lockdown re-applied (Admin > Users > 🧩 Panel Access).'),
        div({ style: { marginTop: 4 } },
          div({ style: { fontSize: 10.5, fontWeight: 700, color: TEXT3, textTransform: 'uppercase', letterSpacing: '.03em', marginBottom: 6 } }, 'Time Off Admin'),
          h(SegmentedPills, { value: grantAdmin ? 'admin' : 'user', onChange: v => setGrantAdmin(v === 'admin'), options: [{ id: 'user', label: 'Regular user' }, { id: 'admin', label: 'Time Off Admin' }] }),
          grantAdmin && div({ style: { marginTop: 8, display: 'flex', alignItems: 'center', gap: 8 } },
            h('input', { type: 'checkbox', id: 'wizard-super-admin', checked: superAdmin, onChange: e => setSuperAdmin(e.target.checked), style: { width: 15, height: 15, cursor: 'pointer' } }),
            h('label', { htmlFor: 'wizard-super-admin', style: { fontSize: 11, color: TEXT2, cursor: 'pointer' } }, 'Super Admin — no restrictions within Time Off')))),

      // ── Step 5: Review & Confirm ─────────────────────────────────────────────
      step === 5 && div({ style: { display: 'flex', flexDirection: 'column', gap: 14 } },
        h(Eyebrow, null, 'Step 5 of 5'),
        h(PageTitle, null, 'Review & confirm'),
        div({ style: { fontSize: 11.5, color: TEXT3 } }, 'Nothing is sent until you click Send Invite below. The role, stores and tag are staged before the link goes out, and take effect when their account is first created (an existing account is updated directly, after a confirmation).'),
        div({ style: { background: S2, border: `1px solid ${BDR}`, borderRadius: R, padding: 14, display: 'flex', flexDirection: 'column', gap: 10 } },
          div({ style: { display: 'flex', alignItems: 'center', gap: 10 } },
            h(Avatar, { name: name || email, color: roleObj?.color, size: 34 }),
            div({ style: { minWidth: 0 } },
              div({ style: { fontWeight: 700, fontSize: 13, color: TEXT, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, name || email || '—'),
              name && div({ style: { fontSize: 10.5, color: TEXT3 } }, email))),
          div({ style: { display: 'flex', gap: 6, flexWrap: 'wrap' } },
            h(StatusPill, { label: roleObj?.label || role, tone: 'muted' }),
            h(StatusPill, { label: storesSummary, tone: accessLocsPreview ? 'warn' : 'muted' }),
            positionTag.trim() && h(StatusPill, { label: positionTag.trim(), tone: 'muted' }),
            accessType === 'timeoff_only' && h(StatusPill, { label: 'Time Off only', tone: 'crit' }),
            grantAdmin && h(StatusPill, { label: superAdmin ? 'Time Off Super Admin' : 'Time Off Admin', tone: 'good' })),
          div({ style: { display: 'flex', flexDirection: 'column', gap: 5, fontSize: 11.5, color: TEXT2, borderTop: `1px solid ${BDR}`, paddingTop: 10 } },
            div(null, '✓ Role: ', h('b', null, roleObj?.label || role)),
            div(null, '✓ Store access: ', h('b', null, storesSummary)),
            div(null, '✓ Position tag: ', h('b', null, positionTag.trim() || '— none —')),
            div(null, '✓ Account access: ', h('b', null, accessType === 'timeoff_only' ? 'Time Off only' : 'Full Meridian access')),
            grantAdmin && div(null, '✓ Time Off: ', h('b', null, superAdmin ? 'Super Admin' : 'Admin')))),
        sendError && div({ style: { fontSize: 11.5, color: 'var(--crit)' } }, sendError),
        div({ style: { fontSize: 10.5, color: TEXT3, lineHeight: 1.5 } },
          'Role, store scope and position tag are applied atomically the instant their account is created — no window where they land unrestricted.')),
    ));
}

// Grouped store picker + "add a whole patch" shortcut for profiles.accessible_locs (owner
// request 2026-11-09, see UsersTab's own comment above). Stores group by state
// (INV_ORG_COORDS[loc].state) since that's the real, already-used split (CLAUDE.md: OK/FL),
// not a guessed grouping. The patch quick-add unions a supervisor's current stores (live
// supervisorGroups(), never hardcoded) into the selection -- it does not replace it, so
// stacking a patch add onto an existing single-store grant is additive, matching "not just
// access to other stores but access to a whole patch."
export function LocationsEditorModal({ user, saving, onClose, onSave }) {
  // The zero-store sentinel is never a checkbox: it seeds an EMPTY selection (and saving empty keeps the person at zero stores).
  const zeroStore = isNoStoresScope(user.accessible_locs);
  const [selected, setSelected] = useState(() => new Set(realLocs(user.accessible_locs) || []));
  const [patchPick, setPatchPick] = useState('');

  const byState = React.useMemo(() => {
    const groups = {};
    for (const loc of activeStoreLocs()) {
      const state = INV_ORG_COORDS[loc]?.state || 'Other';
      (groups[state] = groups[state] || []).push(loc);
    }
    for (const state of Object.keys(groups)) {
      groups[state].sort((a, b) => STORE_NAMES[a].localeCompare(STORE_NAMES[b]));
    }
    return groups;
  }, []);

  const toggle = (loc) => setSelected(prev => {
    const next = new Set(prev);
    next.has(loc) ? next.delete(loc) : next.add(loc);
    return next;
  });
  const addPatch = () => {
    if (!patchPick) return;
    const patchLocs = supervisorGroups()[patchPick] || [];
    setSelected(prev => new Set([...prev, ...patchLocs]));
    setPatchPick('');
  };

  return h(ModalShell, {
    title: 'Accessible Stores', subtitle: user.name || user.email,
    onClose, maxWidth: 560, scroll: true,
    footer: div({ style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', width: '100%' } },
      span({ style: { fontSize: 11, color: TEXT3 } },
        selected.size ? selected.size + ' store' + (selected.size === 1 ? '' : 's') + ' selected' : (zeroStore ? '0 stores selected — this person keeps no store access' : 'No stores selected — blank means ALL stores')),
      div({ style: { display: 'flex', gap: 8 } },
        btn({ onClick: onClose, style: { padding: '7px 14px', background: 'none', color: TEXT3, border: `1px solid ${BDR}`, borderRadius: R, fontSize: 12, cursor: 'pointer' } }, 'Cancel'),
        btn({ onClick: () => onSave([...selected]), disabled: saving,
          style: { padding: '7px 14px', background: AMBER, color: '#000', border: 'none', borderRadius: R, fontSize: 12, fontWeight: 700, cursor: saving ? 'not-allowed' : 'pointer' } },
          saving ? 'Saving…' : 'Save'))),
  },
    div({ style: { display: 'flex', gap: 8, alignItems: 'center', marginBottom: 16, padding: 12, background: S2, borderRadius: R, border: `1px solid ${BDR}` } },
      span({ style: { fontSize: 11, fontWeight: 600, color: TEXT2, flexShrink: 0 } }, 'Add a whole patch:'),
      sel({ value: patchPick, onChange: e => setPatchPick(e.target.value),
        style: { flex: 1, padding: '5px 8px', background: SURF, border: `1px solid ${BDR}`, borderRadius: R, color: TEXT, fontSize: 11 } },
        opt({ value: '' }, '— pick a supervisor\'s patch —'),
        ...Object.keys(supervisorGroups()).sort().map(name => opt({ value: name, key: name }, name)),
      ),
      btn({ onClick: addPatch, disabled: !patchPick,
        style: { padding: '5px 12px', background: patchPick ? AMBER : S2, color: patchPick ? '#000' : TEXT3,
          border: 'none', borderRadius: R, fontSize: 11, fontWeight: 700, cursor: patchPick ? 'pointer' : 'not-allowed', flexShrink: 0 } },
        'Add stores')
    ),
    ...Object.keys(byState).sort().map(state => div({ key: state, style: { marginBottom: 14 } },
      div({ style: { fontSize: 10, fontWeight: 700, color: TEXT3, textTransform: 'uppercase', letterSpacing: '.4px', marginBottom: 6 } }, state),
      div({ style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(190px, 1fr))', gap: 4 } },
        ...byState[state].map(loc => h('label', {
          key: loc, style: { display: 'flex', alignItems: 'center', gap: 6, padding: '4px 6px', borderRadius: R, cursor: 'pointer', fontSize: 11.5, color: TEXT2 } },
          h('input', { type: 'checkbox', checked: selected.has(loc), onChange: () => toggle(loc) }),
          span(null, STORE_NAMES[loc]),
        )),
      ),
    )),
  );
}

// ── Roles Tab ─────────────────────────────────────────────────────────────────
const COLOR_OPTIONS = [
  '#f59e0b','#3b82f6','#22c55e','#ef4444','#8b5cf6',
  '#06b6d4','#f97316','#ec4899','#64748b','#10b981',
];

function RolesTab({ orgRoles, setOrgRoles, userRole, fullAccess }) {
  const [expandedId,  setExpandedId]  = useState(null);
  const [editingId,   setEditingId]   = useState(null);
  const [editLabel,   setEditLabel]   = useState('');
  const [editLevel,   setEditLevel]   = useState(2);
  const [editColor,   setEditColor]   = useState('#3b82f6');
  const [showAddForm, setShowAddForm] = useState(false);
  const [newLabel,    setNewLabel]    = useState('');
  const [newLevel,    setNewLevel]    = useState(3);
  const [newColor,    setNewColor]    = useState('#22c55e');
  const [saving,      setSaving]      = useState(false);
  const [presetSnapshot, setPresetSnapshot] = useState(() => getPresetSnapshot());

  // Pick up a snapshot saved from another device/session (owner-only undo, see applyPreset below).
  useEffect(() => {
    let cancelled = false;
    syncPresetSnapshotFromSupabase(supabase).then(s => { if (!cancelled && s) setPresetSnapshot(s); });
    return () => { cancelled = true; };
  }, []);

  // Owner request 2026-11-02: "delegated sub-role management." A 'users.manage.lower' holder
  // (not full 'users.manage.all') only ever sees roles they strictly outrank (canManageRole --
  // lower level number = more authority), so e.g. a DO can manage OM/AS/GM/SM-AM-DM but never
  // another DO, a VP, or Owner/Admin. fullAccess skips the filter entirely (sees everything).
  const canManage = (role) => fullAccess || (!!userRole && canManageRole(userRole, role.id, orgRoles));
  const visibleRoles = fullAccess ? orgRoles : orgRoles.filter(canManage);
  const sorted = [...visibleRoles].sort((a,b)=>a.level-b.level);

  // Panels a role's toggle list can cover -- independently-navigable kinds only (same filter
  // panel-registry.js's own panelsForSection/testKitchenPanels apply), grouped by section with
  // Test Kitchen pulled into its own bucket, matching App.js's PanelManagerPanel categorization
  // style (that one is per-device/localStorage; this one is per-role/Supabase). Hoisted to module
  // scope (TOGGLABLE_PANELS/panelGroupIdOf/panelGroupLabelOf, above UsersTab) so the per-user
  // Panel Access preview doesn't carry a second, driftable copy of the same filter/grouping.
  const panelGroupIds = [...new Set(TOGGLABLE_PANELS.map(panelGroupIdOf))];
  const panelGroupLabel = panelGroupLabelOf;

  const persist = async (roles) => {
    setSaving(true);
    saveOrgRoles(roles);
    setOrgRoles(roles);
    await pushOrgRolesToSupabase(supabase, roles);
    setSaving(false);
  };

  const togglePermission = (roleId, permKey) => {
    const next = orgRoles.map(r =>
      r.id !== roleId ? r : {
        ...r, permissions: { ...r.permissions, [permKey]: !r.permissions?.[permKey] }
      }
    );
    persist(next);
  };

  // Owner request 2026-11-02: "role-based panel active/inactive toggles." disabledPanels is an
  // opt-OUT array of panel-registry ids on the role object -- see isPanelEnabledForRole's own
  // comment (permissions.js) for why this is finer-grained than the permission toggles above.
  const togglePanel = (roleId, panelId) => {
    const next = orgRoles.map(r => {
      if (r.id !== roleId) return r;
      const cur = r.disabledPanels || [];
      const disabledPanels = cur.includes(panelId) ? cur.filter(id => id !== panelId) : [...cur, panelId];
      return { ...r, disabledPanels };
    });
    persist(next);
  };

  // Panel bundles (card 2, 2026-12-15): a role on the bundle model has `enabledBundles`; a panel is
  // visible only if one of them holds it. Toggling writes ONLY enabledBundles -- the role's old
  // disabledPanels list is never touched, so "Back to the old per-panel list" is always one click.
  const toggleBundle = (roleId, bundleId) => {
    persist(orgRoles.map(r => {
      if (r.id !== roleId) return r;
      const cur = r.enabledBundles || [];
      return { ...r, enabledBundles: cur.includes(bundleId) ? cur.filter(b => b !== bundleId) : [...cur, bundleId] };
    }));
  };
  const switchRoleToBundles = (role) => {
    const start = ROLE_DEFAULT_BUNDLES[role.id] || [];
    if (!confirm('Switch "' + role.label + '" to panel bundles? Panels are then OFF until a bundle turns them on' +
      (ROLE_DEFAULT_BUNDLES[role.id] ? ' (starting from the approved defaults for this role).' : ' (this custom role starts with no bundles, so it will see nothing until you pick some).') +
      ' The old per-panel list is kept untouched, and you can switch back.')) return;
    persist(orgRoles.map(r => r.id !== role.id ? r : { ...r, enabledBundles: [...start] }));
  };
  const switchRoleToLegacy = (role) => {
    if (!confirm('Switch "' + role.label + '" back to the old per-panel list? Every panel not named in its old off-list becomes visible again.')) return;
    persist(orgRoles.map(r => { if (r.id !== role.id) return r; const { enabledBundles, ...rest } = r; return rest; }));
  };

  // 5-tier RBAC preset (task #88 Stage 2, owner-approved 2026-12-06). This org's persisted role
  // list wins wholesale over DEFAULT_ROLES (getOrgRoles/syncOrgRolesFromSupabase), so changing the
  // code defaults alone never reaches an org that has ever saved this tab -- production included
  // (measured 2026-12-06). This is the one explicit, owner-clicked path that brings a persisted list
  // onto the preset: same formula as the code defaults (src/engine/rbac-tier-preset.js), shown as a
  // per-role hide/unhide diff BEFORE anything is written, so every reversal of an earlier manual
  // toggle is visible, not silent. Touches disabledPanels, plus granting SAGE (analytics.sageBeta) to Patch and above -- never levels/labels, never removes a permission.
  const applyPreset = () => {
    const diff = tierPresetDiff(orgRoles);
    const name = (id) => PANEL_BY_ID[id]?.label || id;
    if (!diff.length) { alert('Every tiered role already matches the 5-tier preset -- nothing to change.'); return; }
    const lines = diff.map(d => `${d.label || d.id} (${d.tier}):` +
      (d.hide.length ? `\n  hide: ${d.hide.map(name).join(', ')}` : '') +
      (d.unhide.length ? `\n  un-hide: ${d.unhide.map(name).join(', ')}` : '') +
      (d.grant?.length ? `\n  grant: ${d.grant.join(', ')}` : ''));
    if (!confirm('Apply the 5-tier default-nav preset? Panel visibility changes per role:\n\n' + lines.join('\n\n') +
      '\n\nHidden panels stay reachable via Reports Hub / direct links. The only permission the preset sets is SAGE (analytics.sageBeta) for supervisors and up; nothing is ever taken away.\n\n' +
      'You can revert this one step afterward (Revert last preset apply).')) return;
    // One-level undo (owner request, 2026-12-09): snapshot the pre-apply state BEFORE writing,
    // so a single "Revert last preset apply" can restore it. Not a history stack -- applying the
    // preset again overwrites this same snapshot, same as any other single-undo affordance.
    const snapshot = savePresetSnapshot(orgRoles);
    pushPresetSnapshotToSupabase(supabase, snapshot);
    setPresetSnapshot(snapshot);
    persist(applyTierPreset(orgRoles));
  };

  const revertPreset = () => {
    if (!presetSnapshot) return;
    if (!confirm('Revert the panel-visibility changes from the last "Apply 5-tier preset"? This restores every tiered role’s panel visibility to what it was right before that apply (saved ' +
      new Date(presetSnapshot.savedAt).toLocaleString() + '). Nothing else changes.')) return;
    persist(presetSnapshot.roles);
    clearPresetSnapshot();
    pushPresetSnapshotToSupabase(supabase, null);
    setPresetSnapshot(null);
  };

  const startEdit = (role) => {
    setEditingId(role.id);
    setEditLabel(role.label);
    setEditLevel(role.level);
    setEditColor(role.color);
  };

  const saveEdit = () => {
    const next = orgRoles.map(r =>
      r.id !== editingId ? r :
        { ...r, label: editLabel.trim()||r.label, level: editLevel, color: editColor }
    );
    persist(next);
    setEditingId(null);
  };

  const deleteRole = (roleId) => {
    const role = orgRoles.find(r=>r.id===roleId);
    if (role?.system) return;
    if (!confirm(`Delete role "${role?.label}"? Users assigned to this role will need to be reassigned.`)) return;
    persist(orgRoles.filter(r=>r.id!==roleId));
    if (expandedId===roleId) setExpandedId(null);
  };

  const addRole = () => {
    if (!newLabel.trim()) return;
    const newRole = {
      id: makeRoleId(newLabel),
      label: newLabel.trim(),
      level: newLevel,
      color: newColor,
      system: false,
      permissions: defaultPermissionsForLevel(newLevel),
    };
    persist([...orgRoles, newRole]);
    setShowAddForm(false);
    setNewLabel(''); setNewLevel(3); setNewColor('#22c55e');
    setExpandedId(newRole.id);
  };

  const resetToDefaults = (roleId) => {
    if (!confirm('Reset this role\'s permissions to defaults?')) return;
    const role = orgRoles.find(r=>r.id===roleId);
    if (!role) return;
    const next = orgRoles.map(r=>
      r.id!==roleId ? r : {...r, permissions: defaultPermissionsForLevel(r.level)}
    );
    persist(next);
  };

  return div({style:{display:'flex',flexDirection:'column',gap:12}},

    div({style:{display:'flex',alignItems:'center',justifyContent:'space-between',marginBottom:4}},
      div({style:{fontSize:11,color:TEXT3,lineHeight:1.6}},
        fullAccess
          ? 'Roles are ordered by authority level (1 = highest). Level-1 roles bypass all permission checks.'
          : 'Showing only roles you outrank -- you can manage their permissions and panel access, but not rename, add, or delete roles.',
        h(InfoIcon,{articleKey:'roles_and_permissions',inline:true}),
        saving && span({style:{marginLeft:10,color:AMBER,fontSize:10}},'Saving…')
      ),
      fullAccess && div({style:{display:'flex',gap:6,flexShrink:0}},
      btn({onClick:applyPreset, title:'Set each role\'s panel visibility to the Store / Patch / District / Executive preset (shows the exact changes first)',
        style:{padding:'5px 12px',background:'transparent',color:TEXT3,border:`1px solid ${BDR}`,
          borderRadius:R,fontSize:11,fontWeight:700,cursor:'pointer'}},
        'Apply 5-tier preset'),
      presetSnapshot && btn({onClick:revertPreset,
        title:`Restore panel visibility to what it was right before the last "Apply 5-tier preset" (saved ${new Date(presetSnapshot.savedAt).toLocaleString()})`,
        style:{padding:'5px 12px',background:'transparent',color:'#f59e0b',border:'1px solid #f59e0b55',
          borderRadius:R,fontSize:11,fontWeight:700,cursor:'pointer'}},
        'Revert last preset apply'),
      btn({onClick:()=>setShowAddForm(v=>!v),
        style:{padding:'5px 12px',background:showAddForm?'transparent':AMBER,
          color:showAddForm?TEXT3:'#000',border:`1px solid ${showAddForm?BDR:AMBER}`,
          borderRadius:R,fontSize:11,fontWeight:700,cursor:'pointer'}},
        showAddForm ? 'Cancel' : '+ New Role'))
    ),

    // Add role form
    fullAccess && showAddForm && div({style:{background:S2,borderRadius:R,border:`1px solid ${AMBER}44`,
      padding:14,display:'flex',gap:10,alignItems:'flex-end',flexWrap:'wrap'}},
      div(null,
        div({style:{fontSize:10,color:TEXT3,marginBottom:4}},'Role name'),
        inp({value:newLabel,onChange:e=>setNewLabel(e.target.value),
          placeholder:'e.g. Senior Supervisor',autoFocus:true,
          style:{...inputStyle,width:180}})
      ),
      div(null,
        div({style:{fontSize:10,color:TEXT3,marginBottom:4}},'Level (1=highest)'),
        inp({type:'number',min:1,max:99,value:newLevel,
          onChange:e=>setNewLevel(parseInt(e.target.value)||2),
          style:{...inputStyle,width:70}})
      ),
      div(null,
        div({style:{fontSize:10,color:TEXT3,marginBottom:4}},'Color'),
        div({style:{display:'flex',gap:4,flexWrap:'wrap',width:140}},
          ...COLOR_OPTIONS.map(c=>div({key:c,onClick:()=>setNewColor(c),
            style:{width:18,height:18,borderRadius:'50%',background:c,cursor:'pointer',
              border:newColor===c?'2px solid white':'2px solid transparent',flexShrink:0}}))
        )
      ),
      div({style:{fontSize:10,color:TEXT3}},
        'Starts with defaults for level ',
        newLevel<=1?'1 (admin/owner)':newLevel<=2?'2 (VP)':newLevel<=3?'3 (DO)':
        newLevel<=4?'4 (OM)':newLevel<=5?'5 (area supervisor)':newLevel<=6?'6 (GM)':'7+ (SM/AM/DM)'),
      btn({onClick:addRole,disabled:!newLabel.trim(),
        style:{padding:'7px 14px',background:AMBER,color:'#000',border:'none',
          borderRadius:R,fontSize:12,fontWeight:700,cursor:newLabel.trim()?'pointer':'not-allowed',
          opacity:newLabel.trim()?1:.5,flexShrink:0}},
        'Create Role')
    ),

    // Roles list
    ...sorted.map(role => {
      const isExpanded = expandedId === role.id;
      const isEditing  = editingId  === role.id;

      return div({key:role.id,
        style:{background:S2,borderRadius:R,border:`1px solid ${isExpanded?role.color+'55':BDR}`,
          overflow:'hidden',transition:'border-color .15s'}},

        // Role header
        div({style:{display:'flex',alignItems:'center',gap:10,padding:'10px 14px',
          cursor:'pointer',background:isExpanded?role.color+'11':'transparent'},
          onClick:()=>setExpandedId(isExpanded?null:role.id)},
          h(RoleDot,{color:role.color,size:12}),
          isEditing
            ? h(React.Fragment,null,
                inp({value:editLabel,autoFocus:true,
                  onClick:e=>e.stopPropagation(),
                  onChange:e=>setEditLabel(e.target.value),
                  style:{...inputStyle,padding:'3px 8px',fontSize:12,width:160}}),
                inp({type:'number',min:1,max:99,value:editLevel,
                  onClick:e=>e.stopPropagation(),
                  onChange:e=>setEditLevel(parseInt(e.target.value)||role.level),
                  style:{...inputStyle,padding:'3px 6px',fontSize:11,width:60},
                  title:'Level (1=highest authority)'}),
                div({style:{display:'flex',gap:3},onClick:e=>e.stopPropagation()},
                  ...COLOR_OPTIONS.map(c=>div({key:c,onClick:()=>setEditColor(c),
                    style:{width:14,height:14,borderRadius:'50%',background:c,cursor:'pointer',
                      border:editColor===c?'2px solid white':'2px solid transparent'}}))
                ),
                btn({onClick:e=>{e.stopPropagation();saveEdit();},
                  style:{padding:'3px 10px',background:AMBER,color:'#000',border:'none',
                    borderRadius:R,fontSize:11,fontWeight:700,cursor:'pointer'}},
                  'Save'),
                btn({onClick:e=>{e.stopPropagation();setEditingId(null);},
                  style:{padding:'3px 8px',background:'none',color:TEXT3,
                    border:`1px solid ${BDR}`,borderRadius:R,fontSize:11,cursor:'pointer'}},
                  'Cancel')
              )
            : h(React.Fragment,null,
                div({style:{flex:1,minWidth:0}},
                  span({style:{display:'block',fontWeight:600,fontSize:13,color:TEXT}}, role.label),
                  // One-line role description (card 5(5), 2026-12-15). descriptionDraft = Claude's reading.
                  role.description && div({style:{fontSize:10.5,color:TEXT3,marginTop:1,whiteSpace:'nowrap',overflow:'hidden',textOverflow:'ellipsis'},
                    title:role.description},
                    role.description,
                    role.descriptionDraft && span({style:{marginLeft:6,fontStyle:'italic',color:AMBER}}, '(Claude\u2019s reading \u2014 Fletcher to confirm)'))),
                h(LevelBadge,{level:role.level}),
                role.system && span({style:{fontSize:9,color:TEXT3,padding:'1px 5px',
                  borderRadius:4,border:`1px solid ${BDR}`,marginLeft:4}},'system'),
                fullAccess&&!isEditing&&btn({onClick:e=>{e.stopPropagation();startEdit(role);},
                  style:{background:'none',border:'none',color:TEXT3,fontSize:11,
                    cursor:'pointer',padding:'2px 6px'}},
                  '✎ Edit'),
                fullAccess&&!role.system&&btn({onClick:e=>{e.stopPropagation();deleteRole(role.id);},
                  style:{background:'none',border:'none',color:'#ef4444',fontSize:11,
                    cursor:'pointer',padding:'2px 6px'}},
                  'Delete'),
                span({style:{fontSize:12,color:TEXT3,marginLeft:4}},
                  isExpanded ? '▲' : '▼')
              )
        ),

        // Permission editor (expanded)
        isExpanded && div({style:{padding:'0 14px 14px',
          borderTop:`1px solid ${BDR}`}},
          role.description && div({style:{fontSize:11,color:TEXT3,padding:'8px 0 0',
            lineHeight:1.5}}, role.description),
          div({style:{display:'flex',alignItems:'center',justifyContent:'space-between',
            padding:'8px 0 10px'}},
            div({style:{fontSize:11,color:TEXT3}},
              role.level<=1
                ? 'Level-1 roles have all permissions by default and cannot be restricted.'
                : 'Toggle permissions on/off for this role. Changes save immediately.'),
            role.level>1&&btn({onClick:()=>resetToDefaults(role.id),
              style:{background:'none',border:`1px solid ${BDR}`,color:TEXT3,
                borderRadius:R,padding:'3px 8px',fontSize:10,cursor:'pointer'}},
              'Reset to defaults')
          ),
          div({style:{display:'flex',flexDirection:'column',gap:16}},
            ...PERMISSION_GROUPS.map(group =>
              div({key:group.group},
                div({style:{fontSize:10,fontWeight:700,color:TEXT3,textTransform:'uppercase',
                  letterSpacing:'.5px',marginBottom:8}}),
                div({style:{fontSize:11,fontWeight:600,color:TEXT2,marginBottom:6}}),
                div({style:{display:'grid',gridTemplateColumns:'repeat(auto-fill,minmax(260px,1fr))',gap:6}},
                  div({style:{gridColumn:'1/-1',fontSize:10,fontWeight:700,color:TEXT3,
                    textTransform:'uppercase',letterSpacing:'.5px',marginBottom:2}}, group.group),
                  ...group.items.map(item => {
                    const enabled = role.level<=1 ? true : !!role.permissions?.[item.key];
                    return div({key:item.key,
                      style:{display:'flex',alignItems:'center',gap:8,padding:'5px 8px',
                        borderRadius:R,background:enabled?role.color+'11':'transparent',
                        border:`1px solid ${enabled?role.color+'33':BDR}`,
                        cursor:role.level<=1?'default':'pointer',
                        transition:'all .1s'},
                      onClick:()=>role.level>1&&togglePermission(role.id,item.key)},
                      div({style:{width:16,height:16,borderRadius:4,flexShrink:0,
                        background:enabled?role.color:'transparent',
                        border:`1.5px solid ${enabled?role.color:BDR}`,
                        display:'flex',alignItems:'center',justifyContent:'center',
                        color:'#000',fontSize:10,fontWeight:700}},
                        enabled?'✓':''),
                      span({style:{fontSize:11,color:enabled?TEXT:TEXT3}}, item.label)
                    );
                  })
                )
              )
            )
          ),

          // Panel access (owner request 2026-11-02: "role-based panel active/inactive
          // toggles") -- a SEPARATE, finer-grained gate than the permission groups above: most
          // panels share a perm key with several siblings, so this can turn off one specific
          // panel for a role without touching the rest of that permission group.
          role.level>1 && usesBundles(role) && div({style:{marginTop:16,paddingTop:14,borderTop:`1px solid ${BDR}`}},
            div({style:{display:'flex',alignItems:'center',justifyContent:'space-between',marginBottom:10,gap:8}},
              div({style:{fontSize:11,color:TEXT3,lineHeight:1.5}},
                '🧩 Panel access — panels are off until a bundle turns them on. This role sees a panel only if one of the bundles ticked below holds it; a panel in no bundle is admin/owner only. Per-person Allow/Deny overrides still apply on top.'),
              fullAccess && btn({onClick:()=>switchRoleToLegacy(role),
                style:{background:'none',border:`1px solid ${BDR}`,color:TEXT3,borderRadius:R,padding:'3px 8px',fontSize:10,cursor:'pointer',flexShrink:0}},
                'Back to the old per-panel list')),
            div({style:{display:'flex',flexDirection:'column',gap:6}},
              ...PANEL_BUNDLES.map(b => {
                const on = (role.enabledBundles||[]).includes(b.id);
                return div({key:b.id, onClick:()=>toggleBundle(role.id,b.id),
                  style:{display:'flex',alignItems:'flex-start',gap:8,padding:'6px 8px',borderRadius:R,cursor:'pointer',
                    background:on?withAlpha(role.color,'11'):'transparent',border:`1px solid ${on?withAlpha(role.color,'33'):BDR}`}},
                  div({style:{width:16,height:16,borderRadius:4,flexShrink:0,marginTop:1,background:on?role.color:'transparent',
                    border:`1.5px solid ${on?role.color:BDR}`,display:'flex',alignItems:'center',justifyContent:'center',color:'#000',fontSize:10,fontWeight:700}}, on?'✓':''),
                  div({style:{minWidth:0}},
                    div({style:{fontSize:11.5,color:on?TEXT:TEXT2,fontWeight:600}}, b.id+' · '+b.label+' ('+b.panels.length+')'),
                    div({style:{fontSize:10,color:TEXT3,lineHeight:1.4}}, b.panels.map(id=>PANEL_BY_ID[id]?.label||id).join(', '))));
              })),
            (ROLE_PENDING_BUNDLES[role.id]||[]).length>0 && div({style:{marginTop:10,fontSize:10.5,color:TEXT3,lineHeight:1.5}},
              'Waiting on a gate (not turned on yet): ',
              (ROLE_PENDING_BUNDLES[role.id]).map(x=>x.bundle+(x.only?' ('+x.only.join(', ')+' only)':'')+' ['+x.gate+']').join(' · '))),
          role.level>1 && !usesBundles(role) && div({style:{marginTop:16,paddingTop:14,borderTop:`1px solid ${BDR}`}},
            div({style:{display:'flex',alignItems:'center',justifyContent:'space-between',marginBottom:10,gap:8}},
              div({style:{fontSize:11,color:TEXT3,lineHeight:1.5}},
                '🧩 Panel access — this role is still on the old per-panel list (a panel is visible unless switched off here).'),
              fullAccess && btn({onClick:()=>switchRoleToBundles(role),
                style:{background:AMBER,border:'none',color:'#000',borderRadius:R,padding:'3px 8px',fontSize:10,fontWeight:700,cursor:'pointer',flexShrink:0}},
                'Switch to panel bundles')),
            div({style:{display:'flex',alignItems:'center',justifyContent:'space-between',marginBottom:10}},
              div({style:{fontSize:11,color:TEXT3}},
                'Turn specific panels off for this role.'),
              (role.disabledPanels||[]).length>0 && btn({
                onClick:()=>persist(orgRoles.map(r=>r.id!==role.id?r:{...r,disabledPanels:[]})),
                style:{background:'none',border:`1px solid ${BDR}`,color:TEXT3,
                  borderRadius:R,padding:'3px 8px',fontSize:10,cursor:'pointer'}},
                `Re-enable all (${(role.disabledPanels||[]).length} off)`)
            ),
            div({style:{display:'flex',flexDirection:'column',gap:14}},
              ...panelGroupIds.map(gid => {
                const panels = TOGGLABLE_PANELS.filter(p => (p.kind==='test-kitchen'?'__tk':(p.section||'__other'))===gid);
                if (!panels.length) return null;
                return div({key:gid},
                  div({style:{fontSize:10,fontWeight:700,color:TEXT3,textTransform:'uppercase',
                    letterSpacing:'.5px',marginBottom:6}}, panelGroupLabel(gid)),
                  div({style:{display:'grid',gridTemplateColumns:'repeat(auto-fill,minmax(220px,1fr))',gap:6}},
                    ...panels.map(p => {
                      const off = (role.disabledPanels||[]).includes(p.id);
                      return div({key:p.id, onClick:()=>togglePanel(role.id,p.id),
                        style:{display:'flex',alignItems:'center',gap:8,padding:'5px 8px',
                          borderRadius:R,background:off?'rgba(239,68,68,.08)':'transparent',
                          border:`1px solid ${off?'#ef444433':BDR}`,cursor:'pointer',transition:'all .1s'}},
                        div({style:{width:16,height:16,borderRadius:4,flexShrink:0,
                          background:off?'transparent':role.color,
                          border:`1.5px solid ${off?'#ef4444':role.color}`,
                          display:'flex',alignItems:'center',justifyContent:'center',
                          color:'#000',fontSize:10,fontWeight:700}},
                          off?'':'✓'),
                        span({style:{fontSize:11,flexShrink:0}}, p.icon),
                        span({style:{fontSize:11,color:off?TEXT3:TEXT,whiteSpace:'nowrap',
                          overflow:'hidden',textOverflow:'ellipsis'}}, p.label)
                      );
                    })
                  )
                );
              })
            )
          )
        )
      );
    })
  );
}

// ── Main Panel ─────────────────────────────────────────────────────────────────
// ── Projection/Targets Owners (owner request 2026-11-07) ───────────────────────
// Named delegation on top of the 'projections.own' role baseline (DO/VP and above by default).
// "designate someone while allowing other people to be added as well to be in charge of
// projections for an organization... option to grant access from those role levels to another
// user if the need arose based on a different organization" (owner's own words). Gates
// Projections lock/edit, Smart Targets Apply-as-Official, and Monthly/Yearly Targets saves --
// "the same zone" per the owner. Visible only to an existing owner (role baseline or an active
// grant), so a non-owner can never see or reach this tab.
// `zone` selects which panel_owner_grants zone this tab manages: 'projections' (the lock/edit
// Projections zone, default) or OFFICIAL_TARGETS_PANEL (who may change OFFICIAL targets -- Smart
// Targets Apply, monthly + yearly upload/edit; owner decision 2026-12-16, Admin/Owner assign).
function OwnersTab({ onAction, zone = 'projections' } = {}) {
  const isTargetsZone = zone === OFFICIAL_TARGETS_PANEL;
  const [users, setUsers] = useState([]);
  const [grants, setGrants] = useState([]);
  const [loading, setLoading] = useState(true);
  const [pickUserId, setPickUserId] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true); setError('');
    const g = await loadPanelOwnerGrants(zone);
    setGrants(g);
    if (supabase) {
      const { data, error: err } = await supabase.from('profiles')
        .select('id,name,email,role').order('name', { ascending: true });
      if (err) setError('Could not load users: ' + err.message);
      else setUsers(data || []);
    }
    setLoading(false);
  }, [zone]);
  useEffect(() => { load(); }, [load]);

  const grantedIds = new Set(grants.map(g => g.user_id));
  const pickable = users.filter(u => !grantedIds.has(u.id));

  const addGrant = async () => {
    if (!pickUserId) return;
    const u = users.find(x => x.id === pickUserId);
    setBusy(true);
    const res = await grantPanelOwnership(zone, pickUserId, u ? (u.name || u.email) : null);
    setBusy(false);
    if (res.error) { alert('Grant failed: ' + res.error); return; }
    onAction?.();
    setPickUserId('');
    load();
  };

  const removeGrant = async (g) => {
    const grantId = g.id;
    if (!(await confirmAction({ title: `Revoke ${g.user_label || 'this person'}'s access?`, body: 'They stop being in charge of this area right away. You can grant it again here.', confirmLabel: 'Revoke' }))) return;
    setBusy(true);
    const res = await revokePanelOwnership(grantId);
    setBusy(false);
    if (res.error) { alert('Revoke failed: ' + res.error); return; }
    onAction?.();
    load();
  };

  const nameFor = (u) => u.name || u.email || u.id;

  const grantRows = grants.map(g => div({ key: g.id, style: { display: 'flex', alignItems: 'center', gap: 10, padding: '7px 10px', background: S2, border: `1px solid ${BDR}`, borderRadius: R } },
    div({ style: { flex: 1, fontSize: 12, color: TEXT } }, g.user_label || g.user_id),
    div({ style: { fontSize: 10, color: TEXT3 } }, 'granted ' + new Date(g.granted_at).toLocaleDateString()),
    btn({ className: 'btn btn-sm', style: { color: '#ef4444' }, onClick: () => removeGrant(g), disabled: busy }, 'Revoke')));

  const grantList = !grants.length
    ? div({ style: { fontSize: 12, color: TEXT3 } }, isTargetsZone ? 'No one is in charge of targets yet — nobody can change official targets until you name someone.' : 'No named grants — only the Admin/Owner/VP/DO role baseline currently applies.')
    : div({ style: { display: 'flex', flexDirection: 'column', gap: 6 } }, ...grantRows);

  const pickerOptions = pickable.map(u => opt({ key: u.id, value: u.id }, nameFor(u) + ' (' + (u.role || 'no role yet') + ')'));

  return div({ style: { display: 'flex', flexDirection: 'column', gap: 14 } },
    div({ style: { fontSize: 12, color: TEXT2, lineHeight: 1.5 } },
      isTargetsZone
        ? 'This names the person in charge of official targets: the only one who can apply Smart Targets as ' +
          'Official and upload or edit Monthly and Yearly Targets. It is meant to be ONE person, though more ' +
          'can be listed. No role, Owner and Admin included, can change targets without being named here. ' +
          'Revoke to take it away.'
        : 'Admin/Owner/VP/DO roles can always lock/edit Projections — that baseline never needs a grant ' +
          'below. Add a specific person here only to extend that same standing to someone outside those ' +
          'roles (e.g. a trusted operator at a different organization). Changing official targets is a ' +
          'separate, narrower assignment (Targets: Person in Charge tab).'),
    error && div({ style: { color: '#ef4444', fontSize: 12 } }, error),
    div({ style: { display: 'flex', gap: 8, alignItems: 'center' } },
      sel({ value: pickUserId, onChange: e => setPickUserId(e.target.value), style: { ...inputStyle, flex: 1 }, disabled: loading || busy },
        opt({ value: '' }, loading ? 'Loading users…' : 'Select a user to grant…'),
        ...pickerOptions),
      btn({ className: 'btn btn-sm btn-a', onClick: addGrant, disabled: !pickUserId || busy }, isTargetsZone ? '+ Name person in charge' : '+ Grant Ownership')),
    div(null,
      div({ style: { fontSize: 10, fontWeight: 700, color: TEXT3, textTransform: 'uppercase', letterSpacing: '.4px', marginBottom: 6 } },
        'Named Owners (' + grants.length + ')'),
      grantList));
}

// ── Announcements Tab (owner ask 2026-12-10, prompted by a real LifeLenz outage) ───────────────
// "I will need a way to send out mass communication via a splash screen or popup for future use
// for when similar things happen and i discover them so i can let the users know it in progress
// of being updated or fixed. Kind of like a bulletin alert or form." Reference point: LifeLenz's
// own MFA notice bar (dismissible bar, pinned top, close button) -- src/app/shell.js's
// AnnouncementBanner renders exactly that, scoped/polled by src/lib/announcements.js. This tab is
// the authoring side: plain text + severity + optional role/store scope + optional expiry,
// nothing fancier, per this dispatch's own brief. Admin/owner only (fullAccess, same gate as
// Users/Roles & Assignments) -- a systemwide broadcast tool is not something a DO/lower-access
// admin-panel holder should reach, unlike Roles & Permissions which already scopes itself per
// viewer via canManageRole.
const ANNOUNCEMENT_SEVERITIES = [
  { id: 'info', label: 'Info' },
  { id: 'warn', label: 'Warning' },
  { id: 'critical', label: 'Critical' },
];
const ANNOUNCEMENT_STATUS_COLOR = { info: '#93c5fd', warn: 'var(--amber)', critical: '#ef4444' };

function emptyAnnouncementForm() {
  return { id: null, message: '', severity: 'info', roleScope: [], locScope: { level: 'all', id: null }, expiresAt: '' };
}

function AnnouncementsTab({ orgRoles } = {}) {
  const roleOptions = orgRoles?.length ? orgRoles : DEFAULT_ROLES;
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState(() => emptyAnnouncementForm());
  const [showForm, setShowForm] = useState(false);
  const customGroups = useCustomLocationGroups();

  const load = useCallback(async () => {
    setLoading(true); setError('');
    setRows(await loadAllAnnouncements());
    setLoading(false);
  }, []);
  useEffect(() => { load(); }, [load]);

  const startNew = () => { setForm(emptyAnnouncementForm()); setShowForm(true); };
  const startEdit = (a) => {
    setForm({
      id: a.id, message: a.message, severity: a.severity,
      roleScope: a.targetRoles || [],
      locScope: a.targetLocs?.length ? { level: 'multi', ids: a.targetLocs } : { level: 'all', id: null },
      expiresAt: a.expiresAt ? a.expiresAt.slice(0, 10) : '',
    });
    setShowForm(true);
  };

  const toggleRole = (roleId) => setForm(f => ({
    ...f, roleScope: f.roleScope.includes(roleId) ? f.roleScope.filter(r => r !== roleId) : [...f.roleScope, roleId],
  }));

  const save = async () => {
    if (!form.message.trim()) { setError('Message is required.'); return; }
    setBusy(true); setError('');
    const locs = form.locScope.level === 'all' ? null : locationSelectorLocs(form.locScope, ALL_LOCS_TREE);
    // Editing an existing row must NOT silently reactivate a deactivated one -- Deactivate/
    // Reactivate (toggleActive, below) is the one place `active` changes outside of creation.
    // Carry the row's current active state through unchanged on edit; default true only for a
    // brand-new announcement.
    const existing = form.id ? rows.find(r => r.id === form.id) : null;
    const res = await saveAnnouncement({
      id: form.id, message: form.message.trim(), severity: form.severity,
      targetRoles: form.roleScope.length ? form.roleScope : null,
      targetLocs: locs?.length ? locs : null,
      expiresAt: form.expiresAt ? new Date(form.expiresAt + 'T23:59:59').toISOString() : null,
      active: existing ? existing.active : true,
    });
    setBusy(false);
    if (res.error) { setError('Save failed: ' + res.error); return; }
    setShowForm(false);
    load();
  };

  const toggleActive = async (a) => {
    setBusy(true);
    const res = await setAnnouncementActive(a.id, !a.active);
    setBusy(false);
    if (res.error) { alert('Update failed: ' + res.error); return; }
    load();
  };

  const remove = async (a) => {
    if (!confirm('Permanently delete this announcement? This cannot be undone.')) return;
    setBusy(true);
    const res = await deleteAnnouncement(a.id);
    setBusy(false);
    if (res.error) { alert('Delete failed: ' + res.error); return; }
    load();
  };

  const statusOf = (a) => {
    if (!a.active) return { label: 'Inactive', color: TEXT3 };
    if (a.expiresAt && new Date(a.expiresAt).getTime() < Date.now()) return { label: 'Expired', color: TEXT3 };
    return { label: 'Live', color: '#34d399' };
  };

  const scopeLabel = (a) => {
    const parts = [];
    parts.push(a.targetRoles?.length ? a.targetRoles.join(', ') : 'all roles');
    parts.push(a.targetLocs?.length ? a.targetLocs.length + ' store(s)' : 'all stores');
    return parts.join(' · ');
  };

  const rowItems = rows.map(a => {
    const st = statusOf(a);
    return div({ key: a.id, style: { display: 'flex', flexDirection: 'column', gap: 6, padding: '10px 12px', background: S2, border: `1px solid ${BDR}`, borderRadius: R } },
      div({ style: { display: 'flex', alignItems: 'center', gap: 8 } },
        span({ style: { fontSize: 9, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '.4px', color: ANNOUNCEMENT_STATUS_COLOR[a.severity] || TEXT3, border: `1px solid ${ANNOUNCEMENT_STATUS_COLOR[a.severity] || BDR}`, borderRadius: 4, padding: '1px 6px' } }, a.severity),
        span({ style: { fontSize: 9, fontWeight: 700, color: st.color } }, '● ' + st.label),
        span({ style: { fontSize: 10, color: TEXT3, marginLeft: 'auto' } }, new Date(a.createdAt).toLocaleDateString() + (a.createdByEmail ? ' · ' + a.createdByEmail : ''))),
      div({ style: { fontSize: 12.5, color: TEXT, lineHeight: 1.5 } }, a.message),
      div({ style: { fontSize: 10.5, color: TEXT3 } },
        scopeLabel(a) + (a.expiresAt ? ' · expires ' + new Date(a.expiresAt).toLocaleDateString() : ' · no expiry')),
      div({ style: { display: 'flex', gap: 8, marginTop: 2 } },
        btn({ className: 'btn btn-sm', onClick: () => startEdit(a), disabled: busy }, 'Edit'),
        btn({ className: 'btn btn-sm', onClick: () => toggleActive(a), disabled: busy }, a.active ? 'Deactivate' : 'Reactivate'),
        btn({ className: 'btn btn-sm', style: { color: '#ef4444' }, onClick: () => remove(a), disabled: busy }, 'Delete')));
  });

  const formPanel = showForm && div({ style: { display: 'flex', flexDirection: 'column', gap: 12, padding: 14, background: S2, border: `1px solid ${BDR}`, borderRadius: R } },
    div({ style: { fontSize: 12, fontWeight: 700, color: TEXT } }, form.id ? 'Edit Announcement' : 'New Announcement'),
    div(null,
      div({ style: { fontSize: 10.5, fontWeight: 700, color: TEXT3, textTransform: 'uppercase', letterSpacing: '.03em', marginBottom: 4 } }, 'Message'),
      h('textarea', { value: form.message, onChange: e => setForm(f => ({ ...f, message: e.target.value })), rows: 3,
        placeholder: 'e.g. LifeLenz is currently down for maintenance — labor data may be delayed until it is restored.',
        style: { ...inputStyle, width: '100%', resize: 'vertical', fontFamily: 'inherit' } })),
    div(null,
      div({ style: { fontSize: 10.5, fontWeight: 700, color: TEXT3, textTransform: 'uppercase', letterSpacing: '.03em', marginBottom: 4 } }, 'Severity'),
      h(SegmentedPills, { value: form.severity, onChange: v => setForm(f => ({ ...f, severity: v })), options: ANNOUNCEMENT_SEVERITIES })),
    div(null,
      div({ style: { fontSize: 10.5, fontWeight: 700, color: TEXT3, textTransform: 'uppercase', letterSpacing: '.03em', marginBottom: 4 } }, 'Role scope (blank = everyone)'),
      div({ style: { display: 'flex', flexWrap: 'wrap', gap: 6 } },
        ...roleOptions.map(r => btn({
          key: r.id, onClick: () => toggleRole(r.id),
          style: { padding: '4px 10px', borderRadius: 999, fontSize: 10.5, cursor: 'pointer',
            border: `1px solid ${form.roleScope.includes(r.id) ? AMBER : BDR}`,
            background: form.roleScope.includes(r.id) ? 'rgba(245,188,0,.12)' : 'none',
            color: form.roleScope.includes(r.id) ? AMBER : TEXT2 },
        }, r.label)))),
    div(null,
      div({ style: { fontSize: 10.5, fontWeight: 700, color: TEXT3, textTransform: 'uppercase', letterSpacing: '.03em', marginBottom: 4 } }, 'Store scope (blank = every store)'),
      h(LocationSelector, { stores: ALL_LOCS.map(l => ({ loc: l })), invOrgCoords: INV_ORG_COORDS, storeNames: STORE_NAMES, customGroups, mode: 'full', variant: 'checklist', multi: true, value: form.locScope, onChange: v => setForm(f => ({ ...f, locScope: v })) })),
    div(null,
      div({ style: { fontSize: 10.5, fontWeight: 700, color: TEXT3, textTransform: 'uppercase', letterSpacing: '.03em', marginBottom: 4 } }, 'Expires (blank = no expiry)'),
      inp({ type: 'date', value: form.expiresAt, onChange: e => setForm(f => ({ ...f, expiresAt: e.target.value })), style: { ...inputStyle } })),
    error && div({ style: { color: '#ef4444', fontSize: 12 } }, error),
    div({ style: { display: 'flex', gap: 8 } },
      btn({ className: 'btn btn-sm btn-a', onClick: save, disabled: busy }, busy ? 'Saving…' : (form.id ? 'Save Changes' : 'Publish')),
      btn({ className: 'btn btn-sm', onClick: () => { setShowForm(false); setError(''); }, disabled: busy }, 'Cancel')));

  return div({ style: { display: 'flex', flexDirection: 'column', gap: 14 } },
    div({ style: { fontSize: 12, color: TEXT2, lineHeight: 1.5 } },
      'Push a dismissible bulletin to all or scoped users without a code deploy — same bar shown ' +
      'for data-load failures and update notices. A user who dismisses one never sees it again, ' +
      'but a NEW announcement always reaches everyone regardless of what was dismissed before.'),
    error && !showForm && div({ style: { color: '#ef4444', fontSize: 12 } }, error),
    !showForm && div({ style: { display: 'flex', justifyContent: 'flex-end' } },
      btn({ className: 'btn btn-sm btn-a', onClick: startNew }, '+ New Announcement')),
    formPanel,
    div(null,
      div({ style: { fontSize: 10, fontWeight: 700, color: TEXT3, textTransform: 'uppercase', letterSpacing: '.4px', marginBottom: 6 } },
        'All Announcements (' + rows.length + ')'),
      loading ? div({ style: { fontSize: 12, color: TEXT3 } }, 'Loading…')
        : !rows.length ? div({ style: { fontSize: 12, color: TEXT3 } }, 'No announcements yet.')
        : div({ style: { display: 'flex', flexDirection: 'column', gap: 8 } }, ...rowItems)));
}

// ── Roles & Assignments Tab (dual-role RBAC fix, 2026-11-13) ───────────────────────────────────
// Owner report: "When viewing as Ops Manager, (Ashley) it only shows her supervisor patch
// locations... Brad Denley as DO and Supervisor" has the same gap. Root cause: the live "View as
// role" scoping (src/engine/curated-home.js's viewAsAllowedLocs) used to resolve 'patch' altitude
// ONLY against the flat supervisorGroups() map keyed by person name -- one entry per person, no
// room for someone holding two roles at once. `assignment-graph.js`'s resolveScope() (dispatch
// #150, already built for Performance Review continuity) already models exactly this: a person
// can hold several `staff_assignments` rows, and their real scope is the UNION of everything they
// hold. viewAsAllowedLocs now reads through that graph first (falling back to the flat maps when
// a person has no rows yet, so nobody's current view changes unless they're given rows here).
//
// This tab is the editor for those rows -- owner's own proposed shape: "a setting where we can
// clearly list roles by user (auto populate the obvious, let user add additional and specify
// which is primary for the app views)". "Primary" drives only the DEFAULT landing
// altitude/label; a person's real resolved STORE SCOPE is always the union of every row they
// hold, never narrowed to just the primary row (owner's own words: "doesn't hurt to set it up to
// accommodate either way").
//
// Requires the schema.sql migration in this same PR (is_primary column on staff_assignments +
// the RLS policies' `owner` fix) to actually read/write -- surfaces that as a plain error from
// Supabase rather than guessing, since this tab cannot tell "migration not run yet" from any
// other RLS/column error without probing the schema itself.
export function AssignmentsTab() {
  const [rows, setRows]       = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError]     = useState('');
  const [saving, setSaving]   = useState(false);
  const [addingFor, setAddingFor] = useState(null); // person name currently showing the add-row form
  const [newPersonName, setNewPersonName]   = useState(''); // for adding someone not in knownPeople yet
  const [newRole, setNewRole]               = useState('om');
  const [newTargetType, setNewTargetType]   = useState('person');
  const [newTarget, setNewTarget]           = useState('');

  const load = useCallback(async () => {
    setLoading(true); setError('');
    const data = await loadStaffAssignments();
    setRows(data);
    setLoading(false);
  }, []);
  useEffect(() => { load(); }, [load]);

  // "Auto populate the obvious" — the union of every name already known to the org's seed maps
  // (supervisorGroups/doGroups/omGroups, same real-person data src/constants.js already carries
  // for AS/DO/OM), plus anyone who already holds a staff_assignments row (so a person added by
  // hand via "+ Add a person" below stays visible across reloads even if they're not in a seed
  // map at all).
  const knownPeople = useMemo(() => {
    const names = new Set([
      ...Object.keys(supervisorGroups()),
      ...Object.keys(DEF_SETTINGS.doGroups || {}),
      ...Object.keys(DEF_SETTINGS.omGroups || {}),
      ...rows.map(r => r.person),
    ]);
    return [...names].filter(Boolean).sort((a, b) => a.localeCompare(b));
  }, [rows]);

  const rowsByPerson = useMemo(() => {
    const map = new Map();
    for (const name of knownPeople) map.set(name, []);
    for (const r of rows) {
      if (!map.has(r.person)) map.set(r.person, []);
      map.get(r.person).push(r);
    }
    return map;
  }, [knownPeople, rows]);

  // Live resolved scope preview per person — lets the owner SEE the union actually working
  // (e.g. Ashley's AS row + OM row resolving to more stores than either row alone), not just
  // trust that it does. Fails safe to "—" on a malformed cyclic graph rather than crashing the
  // tab, same posture viewAsAllowedLocs() itself takes.
  const scopeFor = (person) => {
    try {
      const locs = resolveScope(person, new Date(), rows);
      return locs.length ? locs.length + ' store' + (locs.length === 1 ? '' : 's') : '—';
    } catch (e) {
      if (e instanceof AssignmentCycleError) return '⚠ cycle in assignment graph';
      throw e;
    }
  };

  const resetAddForm = () => {
    setAddingFor(null); setNewRole('om'); setNewTargetType('person'); setNewTarget('');
  };

  const submitAdd = async (person) => {
    const who = (person || newPersonName).trim();
    if (!who || !newTarget.trim()) return;
    setSaving(true);
    const { error: err } = await saveStaffAssignment({
      person: who, role: newRole, target_type: newTargetType, target: newTarget.trim(),
      start: new Date().toISOString().slice(0, 10),
    });
    setSaving(false);
    if (err) { alert('Could not save assignment: ' + err); return; }
    setNewPersonName('');
    resetAddForm();
    load();
  };

  const removeRow = async (row) => {
    if (!confirm(`Remove this ${row.role} assignment for ${row.person}?`)) return;
    setSaving(true);
    const { error: err } = await deleteStaffAssignment(row);
    setSaving(false);
    if (err) { alert('Could not remove assignment: ' + err); return; }
    load();
  };

  const makePrimary = async (row) => {
    setSaving(true);
    const { error: err } = await setPrimaryStaffAssignment(row);
    setSaving(false);
    if (err) { alert('Could not set primary: ' + err); return; }
    load();
  };

  const addForm = (person) => div({style:{display:'flex',gap:6,alignItems:'center',flexWrap:'wrap',
    marginTop:8,padding:8,background:'var(--surf3)',borderRadius:R}},
    sel({value:newRole,onChange:e=>setNewRole(e.target.value),
      style:{...inputStyle,padding:'5px 6px'}},
      ...['admin','owner','vp','do','om','area_supervisor','gm','sm_am_dm','manager']
        .map(r=>opt({value:r,key:r},r))),
    sel({value:newTargetType,onChange:e=>setNewTargetType(e.target.value),
      style:{...inputStyle,padding:'5px 6px'}},
      opt({value:'person'},'oversees person'),
      opt({value:'store'},'oversees store')),
    newTargetType === 'store'
      ? sel({value:newTarget,onChange:e=>setNewTarget(e.target.value),
          style:{...inputStyle,padding:'5px 6px',minWidth:160}},
          opt({value:''},'Select a store…'),
          ...activeStoreLocs().sort((a,b)=>STORE_NAMES[a].localeCompare(STORE_NAMES[b]))
            .map(loc=>opt({value:loc,key:loc},STORE_NAMES[loc])))
      // A dropdown of knownPeople, not free text (owner report 2026-11-15: typed "supervisor
      // zukaar" into the old free-text box, following this field's own placeholder literally —
      // resolveScope() does an EXACT string match against real identities, so that typo silently
      // resolved to nobody and Ashley's "Resolved scope" stayed "—" with no error anywhere to
      // say why. A typo here used to be undetectable until someone noticed a scope wasn't
      // working; a dropdown of real names makes that typo impossible, mirroring exactly how
      // "oversees store" already can't be mistyped either.
      : sel({value:newTarget,onChange:e=>setNewTarget(e.target.value),
          style:{...inputStyle,padding:'5px 6px',minWidth:200}},
          opt({value:''},'Select who they oversee…'),
          ...knownPeople.filter(p=>p!==person).map(p=>opt({value:p,key:p},p))),
    btn({onClick:()=>submitAdd(person),disabled:saving||!newTarget.trim(),
      style:{padding:'5px 10px',background:AMBER,color:'#000',border:'none',borderRadius:R,
        fontSize:11,fontWeight:700,cursor:saving?'not-allowed':'pointer'}},
      saving?'…':'Add'),
    btn({onClick:resetAddForm,
      style:{padding:'5px 10px',background:'none',color:TEXT3,border:`1px solid ${BDR}`,
        borderRadius:R,fontSize:11,cursor:'pointer'}},
      'Cancel'));

  return div({style:{display:'flex',flexDirection:'column',gap:16}},
    div({style:{background:S2,borderRadius:R,border:`1px solid ${BDR}`,padding:'10px 14px',
      fontSize:11,color:TEXT3,lineHeight:1.6}},
      'Give a person more than one role (e.g. an Area Supervisor who is ALSO an Ops Manager, or '+
      'a District Operator who is ALSO a Supervisor over part of their own district). Their real '+
      'scope everywhere in the app — "View as role" previews included — is always the UNION of '+
      'every role below, never just one of them. "★ Primary" only decides their default landing '+
      'view; it never narrows what they can see.'),

    error && div({style:{padding:10,color:'var(--crit)',fontSize:12,background:S2,
      borderRadius:R,border:`1px solid ${BDR}`}}, error),
    loading && div({style:{padding:28,textAlign:'center',color:TEXT3,fontSize:12}},'Loading assignments…'),

    !loading && div({style:{display:'flex',flexDirection:'column',gap:10}},
      ...knownPeople.map(person => {
        const personRows = rowsByPerson.get(person) || [];
        return div({key:person,style:{background:S2,borderRadius:R,border:`1px solid ${BDR}`,padding:12}},
          div({style:{display:'flex',alignItems:'center',justifyContent:'space-between',gap:10,flexWrap:'wrap'}},
            div({style:{fontWeight:700,fontSize:13,color:TEXT}}, person),
            div({style:{display:'flex',alignItems:'center',gap:10}},
              div({style:{fontSize:10,color:TEXT3}}, 'Resolved scope: '+scopeFor(person)),
              btn({onClick:()=>setAddingFor(addingFor===person?null:person),
                style:{padding:'4px 9px',background:'none',color:AMBER,
                  border:`1px solid ${AMBER}`,borderRadius:R,fontSize:10,fontWeight:700,cursor:'pointer'}},
                '+ Add role'))),
          personRows.length
            ? div({style:{marginTop:8,display:'flex',flexDirection:'column',gap:4}},
                ...personRows.map((r,i) => div({key:i,style:{display:'flex',alignItems:'center',gap:8,
                  fontSize:11,color:TEXT2,padding:'4px 0',
                  borderTop:i>0?`1px solid ${BDR}`:'none'}},
                  r.isPrimary && span({title:'Primary — drives default landing view',style:{color:AMBER}},'★'),
                  span({style:{fontWeight:600,minWidth:110}}, r.role),
                  span({style:{flex:1,color:TEXT3}},
                    (r.target_type==='store' ? (STORE_NAMES[r.target]||r.target) : 'oversees '+r.target)
                    +' · since '+r.start),
                  !r.isPrimary && btn({onClick:()=>makePrimary(r),disabled:saving,
                    style:{padding:'2px 7px',background:'none',color:TEXT3,border:`1px solid ${BDR}`,
                      borderRadius:R,fontSize:9,cursor:'pointer'}},'Make primary'),
                  btn({onClick:()=>removeRow(r),disabled:saving,
                    style:{padding:'2px 7px',background:'none',color:'var(--crit)',
                      border:'1px solid rgba(244,63,94,.35)',borderRadius:R,fontSize:9,cursor:'pointer'}},'Remove')))
              )
            : div({style:{marginTop:6,fontSize:11,color:TEXT3,fontStyle:'italic'}},
                'No assignments yet — add one above.'),
          addingFor===person && addForm(person));
      }),
      // Add a brand-new person not already in knownPeople (e.g. before they're in any seed map).
      div({style:{background:S2,borderRadius:R,border:`1px dashed ${BDR}`,padding:12}},
        div({style:{display:'flex',gap:6,alignItems:'center',flexWrap:'wrap'}},
          inp({value:newPersonName,placeholder:'New person’s name',
            onChange:e=>setNewPersonName(e.target.value),style:{...inputStyle,minWidth:160}}),
          btn({onClick:()=>setAddingFor(newPersonName.trim()?'__new__':null),
            disabled:!newPersonName.trim(),
            style:{padding:'5px 10px',background:'none',color:AMBER,border:`1px solid ${AMBER}`,
              borderRadius:R,fontSize:11,fontWeight:700,
              cursor:newPersonName.trim()?'pointer':'not-allowed'}},
            '+ Add a person')),
        addingFor==='__new__' && addForm(newPersonName))
    ));
}

export function AdminPanel({ onClose, orgRoles: initRoles, setOrgRoles: setAppRoles, userRole, isDeveloper }) {
  const [orgRoles, setOrgRoles] = useState(() => initRoles || getOrgRoles());
  // Owner request 2026-11-02: "delegated sub-role management." App.js's own onOpenAdmin gate now
  // also admits a 'users.manage.lower' holder (e.g. a DO), not just 'users.manage.all' -- this
  // panel is what actually scopes what they can see/do once inside, via fullAccess below.
  // Fails OPEN (fullAccess=true) when userRole is omitted, matching this panel's pre-existing
  // behavior for any caller that hasn't been updated to pass it yet; every real caller does.
  const fullAccess = !userRole || hasPermission(userRole, 'users.manage.all', orgRoles);
  // Projection/Targets Owners tab (owner request 2026-11-07) -- visible only to an existing
  // owner (the 'projections.own' role baseline; a named grant-holder with no other admin access
  // manages their own zone through App.js's own UI, not here, so this tab doesn't need to check
  // grants too -- it only needs to exist for someone who already has some admin-panel access).
  const canOwnProjections = !userRole || hasPermission(userRole, 'projections.own', orgRoles);
  const [tab, setTab] = useState(fullAccess ? 'users' : 'roles');

  // Owner request 2026-10-17 (app_access_log) -- this panel only ever mounts once App.js's own
  // perm('users.manage.all')||perm('users.manage.lower') gate has already passed, so logging on
  // mount needs no internal permState dance like Security's.
  useEffect(() => { logAppAccess('panel_view', 'admin-panel').catch(() => {}); }, []);
  // Panel-view duration (owner request, live 2026-12-10) -- admin-panel is NOT route:true, so it
  // gets the same explicit hook call as Settings/Panel Manager. `markAdminAction` is also one of
  // the small, deliberately-scoped set of panels wired for action_taken (CLAUDE.md "measure it"
  // standing rule -- this is a real primary CTA, not a stand-in): a grant/revoke of Projection/
  // Targets ownership on the Owners tab (OwnersTab, below), threaded in as `onAction`.
  const markAdminAction = usePanelViewSession('admin-panel');

  const handleSetRoles = (roles) => {
    setOrgRoles(roles);
    if (setAppRoles) setAppRoles(roles);
  };

  const tabs = [
    ...(fullAccess ? [{ key:'users', label:'Users' }] : []),
    { key:'roles', label:'Roles & Permissions' },
    // Dual-role RBAC fix (2026-11-13) — admin/owner only, same tier as Users above (fullAccess
    // already means userRole is admin/owner or this panel wasn't opened at all per App.js's own
    // onOpenAdmin gate), not a separate, narrower permission key — this edits the SAME
    // staff_assignments graph Performance Review routing already depends on, so it belongs next
    // to Users, not behind a bespoke new permission.
    ...(fullAccess ? [{ key:'assignments', label:'Roles & Assignments' }] : []),
    ...(canOwnProjections ? [{ key:'owners', label:'Projections & Targets Owners' }] : []),
    // Who is in charge of OFFICIAL targets (owner decision 2026-12-16) -- role admin ONLY designates
    // (not owner; RLS on panel_owner_grants enforces the same for this zone).
    ...(userRole && OFFICIAL_TARGETS_ASSIGNER_ROLES.includes(userRole) ? [{ key:'targetowners', label:'Targets: Person in Charge' }] : []),
    // Admin-authored bulletin announcements (owner ask 2026-12-10) -- fullAccess-gated, same tier
    // as Users above: a systemwide broadcast tool is not something a lower-access admin-panel
    // holder (e.g. a 'users.manage.lower' DO) should reach.
    ...(fullAccess ? [{ key:'announcements', label:'Announcements' }] : []),
  ];

  return h(ModalShell,{
    title:'User Management', icon:'👤', onClose, maxWidth:960, zIndex:Z.modal,
    subtitle: fullAccess ? 'Manage users, roles, permissions, and store assignments'
      : 'Manage permissions and panel access for roles below your own',
    bodyStyle:{padding:20},
    subHeader: div({style:{display:'flex',gap:0,borderBottom:`1px solid ${BDR}`,flexShrink:0}},
      ...tabs.map(t => btn({key:t.key,onClick:()=>setTab(t.key),
        style:{padding:'9px 18px',background:'none',border:'none',
          borderBottom:tab===t.key?`2px solid ${AMBER}`:'2px solid transparent',
          color:tab===t.key?AMBER:TEXT2,fontSize:12,fontWeight:tab===t.key?700:400,
          cursor:'pointer',transition:'all .15s',marginBottom:-1}},
        t.label))
    ),
  },
    tab==='users' && fullAccess && h(UsersTab,{orgRoles,userRole,isDeveloper}),
    tab==='roles' && h(RolesTab,{orgRoles,setOrgRoles:handleSetRoles,userRole,fullAccess}),
    tab==='assignments' && fullAccess && h(AssignmentsTab),
    tab==='owners' && canOwnProjections && h(OwnersTab, { onAction: markAdminAction }),
    tab==='targetowners' && userRole && OFFICIAL_TARGETS_ASSIGNER_ROLES.includes(userRole) && h(OwnersTab, { onAction: markAdminAction, zone: OFFICIAL_TARGETS_PANEL }),
    tab==='announcements' && fullAccess && h(AnnouncementsTab, { orgRoles }),
  );
}
