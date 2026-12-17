// @ts-nocheck
// ── Role front doors (card 6) -- which screen each role lands on, as pure logic ──────────────────────────────
// Reuses curated-home.js's altitudeForRole (store / patch / district) rather than a parallel taxonomy:
//   store    (gm, sm_am_dm)               -> 'my-store-today'   one-screen store view, phone first
//   patch    (area_supervisor, om, do)    -> 'patch-front-door' Patch Heatmap + their own exceptions
//   district (vp, owner, admin)           -> null: keep the current Home, untouched
// The target must be a panel the role can actually open (`canSee`, App.js's canSeePanel closure). When it is not
// visible (a role not yet on the bundle, a panel on hold) the old behaviour is kept exactly: Curated Home if the
// role can see it, else the Home it always had. An explicit landing choice (routePanel / view already claimed)
// is never overridden, same rule as shouldDefaultToCuratedHome.
import { altitudeForRole, shouldDefaultToCuratedHome } from './curated-home.js';
import { unpadLoc } from '../constants.js';

export const STORE_FRONT_DOOR = 'my-store-today';
export const PATCH_FRONT_DOOR = 'patch-front-door';

const DOOR_BY_ALTITUDE = { store: STORE_FRONT_DOOR, patch: PATCH_FRONT_DOOR };
// Roles that have a front door at all. altitudeForRole() fails unknown ids toward 'store', which is right for voice
// but wrong here: an unrecognized role must not be sent to a store screen.
const DOOR_ROLES = new Set(['gm', 'sm_am_dm', 'area_supervisor', 'om', 'do']);

export function frontDoorFor(roleId) {
  if (!DOOR_ROLES.has(roleId)) return null;
  return DOOR_BY_ALTITUDE[altitudeForRole(roleId)] || null;
}

// Returns the panel id to route to on first load, or null to stay on Home.
export function landingPanelFor({ routePanel, view, roleId, canSee }) {
  if (routePanel !== null || view !== 'command') return null;
  const door = frontDoorFor(roleId);
  if (door && canSee(door)) return door;
  return shouldDefaultToCuratedHome({ routePanel, view, roleId, hasBriefPerm: canSee('curated-home') }) ? 'curated-home' : null;
}

// The stores this signed-in user may see: the app's already-scoped list, narrowed again by the profile's own
// accessible_locs (null / empty = unrestricted for admin/owner, same convention as App.js). Never widens.
export function storesInScope(stores, accessibleLocs) {
  const list = (stores || []).filter(s => /^\d+$/.test(String(s.loc)));
  if (!Array.isArray(accessibleLocs) || !accessibleLocs.length) return list;
  const ok = new Set(accessibleLocs.map(l => String(unpadLoc(l))));
  return list.filter(s => ok.has(String(unpadLoc(s.loc))));
}

// Store view picker: shown only for a user with more than one store. The saved choice wins if it is still in scope.
export function pickStore(scoped, savedLoc) {
  const locs = scoped.map(s => String(unpadLoc(s.loc)));
  const showPicker = locs.length > 1;
  const saved = savedLoc != null ? String(unpadLoc(savedLoc)) : null;
  return { loc: saved && locs.includes(saved) ? saved : (locs[0] || null), showPicker, locs };
}
