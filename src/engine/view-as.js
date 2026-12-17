// @ts-nocheck
// "View as" whole-app preview -- the ONE place that decides who may preview whom, and what the
// preview is allowed to show. Pure (no React, no Supabase) so the picker (shell.js ProfileMenu) and
// the place the preview is APPLIED (App.js) run the exact same rules; a crafted/stale state that
// the picker would never produce is re-validated here on every render, so it cannot escalate.
//
// Rules (owner card req-1797516000001):
//   - Who may open it: area_supervisor and up (ladder level <= 5) -- admin, owner, vp, do, om, area_supervisor.
//   - What they may preview: roles STRICTLY BELOW their own level (an equal or higher role is refused),
//     and only inside their OWN stores. Admin/owner (level 1) are unrestricted at RLS, so they may pick any store.
//   - Store/patch roles need a scope. A missing scope is never "all stores": it resolves to an empty
//     store set (the preview shows nothing until one is picked).
//   - Failure direction is CLOSED everywhere: an unknown role, an unreadable scope or a person outside
//     the viewer's stores makes the preview inactive/empty, never wider.
import { getRoleById } from './permissions.js';
import { altitudeForRole, viewAsAllowedLocs } from './curated-home.js';
import { unpadLoc } from '../constants.js';

// area_supervisor is level 5 in DEFAULT_ROLES; gm (6) and below do not get the switch.
export const VIEW_AS_MAX_VIEWER_LEVEL = 5;

const isRealLoc = (l) => /^\d{1,7}$/.test(String(l == null ? '' : l).trim());
const normLoc = (l) => unpadLoc(String(l).trim());

export function canOpenViewAs(realRole, roles) {
  const r = getRoleById(realRole, roles);
  return !!r && typeof r.level === 'number' && r.level <= VIEW_AS_MAX_VIEWER_LEVEL;
}

// Strictly below: the target's level number must be GREATER than the viewer's. An unknown role on
// either side fails closed.
export function canPreviewRole(realRole, targetRole, roles) {
  if (!canOpenViewAs(realRole, roles)) return false;
  const mine = getRoleById(realRole, roles);
  const target = getRoleById(targetRole, roles);
  if (!target || typeof target.level !== 'number') return false;
  return target.level > mine.level;
}

export function previewableRoles(realRole, roles) {
  return (roles || []).filter(r => r && canPreviewRole(realRole, r.id, roles));
}

// The stores a profile can see through RLS: null = every store (admin/owner only, mirroring
// public.my_locs()); anything else is a Set -- an empty/NULL accessible_locs on a non-admin sees none.
export function locsForProfile(roleId, accessibleLocs, roles) {
  const role = getRoleById(roleId, roles);
  const arr = Array.isArray(accessibleLocs) ? accessibleLocs.filter(isRealLoc).map(normLoc) : null;
  if (role && role.level <= 1) return null;
  return new Set(arr || []);
}

function intersect(a, b) {
  if (a == null) return b == null ? null : new Set(b);
  if (b == null) return new Set(a);
  return new Set([...a].filter(x => b.has(x)));
}
const sameSet = (a, b) => a != null && b != null && a.size === b.size && [...a].every(x => b.has(x));

// The stores a previewer may pick from for a given altitude (store picker). `allLocs` = every active
// store loc (unpadded) for an unrestricted viewer.
export function pickableStoreLocs({ realRole, accessibleLocs, roles, allLocs }) {
  const mine = locsForProfile(realRole, accessibleLocs, roles);
  const all = (allLocs || []).map(normLoc);
  return mine == null ? all : all.filter(l => mine.has(l));
}

// Validate and resolve a requested preview.
//   state = { roleId, scope, person }   (scope: store loc | patch name | array of locs | null;
//                                         person: { id, role, accessible_locs, person?, name? } | null)
// Returns { active:false, refused } or
//   { active:true, roleId, altitude, scope, locs (Set|null), locsArray, person, needsScope }
// `locs` is what every data surface must be narrowed to; null means "no narrowing" and is only ever
// returned to a viewer who is themselves unrestricted AND previewing a district-altitude role.
export function resolveViewAs({ realRole, roles, accessibleLocs, assignmentRows, state } = {}) {
  const none = (refused) => ({ active: false, refused, roleId: null, locs: null, scope: null, person: null });
  if (!state || !state.roleId) return none(null);
  if (!canOpenViewAs(realRole, roles)) return none('viewer');
  const person = state.person || null;
  const roleId = person ? person.role : state.roleId;
  if (person && state.roleId && state.roleId !== person.role) return none('person');
  if (!canPreviewRole(realRole, roleId, roles)) return none('role');

  const viewerLocs = locsForProfile(realRole, accessibleLocs, roles);
  const altitude = altitudeForRole(roleId);

  // A previewed person must be someone the viewer could see: at least one of their stores is the
  // viewer's own (an unrestricted viewer sees everyone).
  let personLocs = null;
  if (person) {
    personLocs = locsForProfile(person.role, person.accessible_locs, roles);
    if (viewerLocs != null && personLocs != null && intersect(viewerLocs, personLocs).size === 0) return none('person');
    if (viewerLocs != null && personLocs == null) return none('person');
  }

  let scope = state.scope == null || state.scope === '' ? null : state.scope;
  let rawLocs;
  if (Array.isArray(scope)) rawLocs = new Set(scope.filter(isRealLoc).map(normLoc));
  else rawLocs = viewAsAllowedLocs(altitude, scope, assignmentRows);

  // Person preview: the person's own stores are the authority (that is what their real login gets);
  // a picked store/patch can only narrow it further.
  let base = personLocs != null ? personLocs : (rawLocs == null ? null : rawLocs);
  if (personLocs != null && rawLocs != null) base = intersect(personLocs, rawLocs);

  let needsScope = false;
  if ((altitude === 'store' || altitude === 'patch') && base == null) {
    // Store/patch role with nothing to scope it: an unrestricted viewer must pick one. Fail to NO stores.
    needsScope = true;
    base = new Set();
  }

  const locs = intersect(base, viewerLocs);   // never wider than the viewer's own stores
  // Hand consumers the original string scope when the viewer's stores did not trim it, otherwise the
  // explicit array (viewAsAllowedLocs understands both).
  let outScope;
  if (needsScope) outScope = [];
  else if (locs == null) outScope = scope;
  else if (!person && typeof scope === 'string' && sameSet(rawLocs, locs)) outScope = scope;
  else outScope = [...locs];
  return {
    active: true, refused: null, roleId, altitude, scope: outScope,
    locs, locsArray: locs ? [...locs] : null, person, needsScope,
  };
}

// Role + store picker options, limited to the viewer's own stores. Patch names come from the caller
// (App already builds the union); each is kept only when it resolves to at least one of the viewer's stores.
export function scopeOptionsFor({ altitude, realRole, accessibleLocs, roles, assignmentRows, allLocs, patchNames, labelOf }) {
  if (altitude === 'store') {
    return pickableStoreLocs({ realRole, accessibleLocs, roles, allLocs }).map(loc => ({ id: loc, label: labelOf ? labelOf(loc) : loc }));
  }
  if (altitude === 'patch') {
    const mine = locsForProfile(realRole, accessibleLocs, roles);
    return (patchNames || []).filter(name => {
      const set = viewAsAllowedLocs('patch', name, assignmentRows);
      if (!set || set.size === 0) return false;
      return mine == null || [...set].some(l => mine.has(l));
    }).map(name => ({ id: name, label: name }));
  }
  return [];
}

// Who the person picker lists: strictly below the viewer, visible within the viewer's stores.
export function previewablePeople({ realRole, accessibleLocs, roles, profiles, selfId }) {
  const viewerLocs = locsForProfile(realRole, accessibleLocs, roles);
  return (profiles || []).filter(p => {
    if (!p || !p.id || p.id === selfId || p.disabled_at || p.merged_into) return false;
    if (!canPreviewRole(realRole, p.role, roles)) return false;
    if (viewerLocs == null) return true;
    const theirs = locsForProfile(p.role, p.accessible_locs, roles);
    return theirs != null && intersect(viewerLocs, theirs).size > 0;
  });
}

// ── Whole-app data scope ───────────────────────────────────────────────────────────────────────
// A preview from an unrestricted login (admin/owner) has a `ds` holding every store. This returns a COPY of `ds` narrowed to the
// previewed stores so every screen that reads it shows only those stores: arrays of rows that carry a store loc are filtered
// (rows with no store at all are district-wide and kept), objects keyed by loc (`laborByLoc`, ...) or by "loc_date" /
// "loc|date" (`laborIdx`, ...) are filtered by key, and `storeIds` is filtered. `locs` null = no narrowing (returns `ds`
// itself). Pure and shallow: untouched keys share their original references.
const LOC_FIELDS = ['loc', 'storeLoc', 'store_loc', 'storeId', 'store_id', 'nsn'];
const KEY_LOC = /^(\d{1,7})(?:[_|:].*)?$/;
export function scopeDsToLocs(ds, locs) {
  if (!ds || !locs) return ds;
  const keep = (v) => v != null && locs.has(normLoc(v));
  const out = { ...ds };
  for (const k of Object.keys(ds)) {
    const v = ds[k];
    if (k === 'storeIds' && Array.isArray(v)) { out[k] = v.filter(l => !isRealLoc(l) || keep(l)); continue; }
    if (Array.isArray(v)) {
      const sample = v.slice(0, 5).find(r => r && typeof r === 'object');
      const field = sample ? LOC_FIELDS.find(f => f in sample) : null;
      if (field) out[k] = v.filter(r => r == null || r[field] == null || r[field] === '' || keep(r[field]));
      continue;
    }
    if (v && typeof v === 'object' && !(v instanceof Date)) {
      const keys = Object.keys(v);
      if (keys.length && keys.slice(0, 5).every(x => KEY_LOC.test(x))) {
        const next = {};
        for (const x of keys) { const m = KEY_LOC.exec(x); if (!m || keep(m[1])) next[x] = v[x]; }
        out[k] = next;
      }
    }
  }
  return out;
}

// Which user id and override rows panel visibility resolves against. Not previewing: the real user and their own rows. Previewing a
// ROLE: no user id (the previewer's own per-user rows must not apply to the role they are looking at). Previewing a PERSON: that
// person's id plus their own user-scoped rows on top of the role-scoped rows already loaded. App.js's seesPanel calls this.
export function overrideContextFor(viewAsState, realUserId, loadedOverrides, personOverrides) {
  if (!viewAsState || !viewAsState.active) return { userId: realUserId, overrides: loadedOverrides };
  if (!viewAsState.person) return { userId: null, overrides: loadedOverrides };
  return { userId: viewAsState.person.id, overrides: [...(loadedOverrides || []), ...(personOverrides || [])] };
}
