// @ts-nocheck
// Cached-first Home (card req-1797517740001 items 1-3, 2026-12-17).
//
// performFullIDBRestore seeds `ds` from the OPFS snapshot of the last session within a second or two, long before the
// network-settled gates (computeAagGates) open.  Home used to hold every tile behind those gates; it now paints the
// four tiles whose whole input is in that snapshot (AAG_CACHE_TILE_IDS in at-a-glance.js) from the restored ds, each
// stamped "As of <time>, updating", and swaps to live when the tile's own gate opens.
//
// The OPFS snapshot carries no timestamp of its own, so THIS module keeps one: written when a Home load fully settles
// (the same moment the loader has just committed everything the snapshot is rebuilt from), per device AND per user,
// with the viewer's scope signature.  A stamp is only honoured for the SAME user, the SAME role + store scope, and
// not older than MAX_AGE_MS -- otherwise Home shows the outline, never a stale or another user's figure.
// ONE key per DEVICE, not per user: the OPFS snapshot this stamp describes is a single file per device ('meridian-data.json',
// db/index.js) that is not cleared on sign-out, so the stamp must say whose snapshot that file holds.  Only the last user who
// fully settled Home on this device is honoured; everyone else gets the outline.  (Pre-existing, NOT fixed here: the shared OPFS
// file itself is never cleared on sign-out.)
export const HOME_CACHE_KEY = 'mf_home_cache_v2';
export const HOME_CACHE_MAX_AGE_MS = 36 * 3600 * 1000;

export function homeCacheScopeSig(role, accessibleLocs) {
  const locs = Array.isArray(accessibleLocs) && accessibleLocs.length
    ? [...accessibleLocs].map(l => String(l).replace(/^0+/, '')).sort().join(',') : '*';
  return String(role || '') + '|' + locs;
}

// `identity` (all optional, recorded only so a SECOND open may paint the role's Home before the server round trips return -- see
// provisionalIdentityFromStamp below): role, accessibleLocs (also the scope signature), isDeveloper, timeOffOnly (restricted to the
// Time Off shell), overrides (the panel_access_overrides this user's confirmed session resolved).
export function writeHomeCacheStamp(userId, { role, accessibleLocs, isDeveloper = false, timeOffOnly = false, overrides = null, now = Date.now() } = {}) {
  if (!userId) return false;
  try {
    localStorage.setItem(HOME_CACHE_KEY, JSON.stringify({ userId, asOf: now, scope: homeCacheScopeSig(role, accessibleLocs),
      role: role || null, accessibleLocs: Array.isArray(accessibleLocs) && accessibleLocs.length ? accessibleLocs : null,
      isDeveloper: !!isDeveloper, timeOffOnly: !!timeOffOnly, overrides: overrides == null ? null : overrides }));
    return true;
  } catch { return false; }
}
export function clearHomeCache() { try { localStorage.removeItem(HOME_CACHE_KEY); } catch {} }

// Called as soon as identity is known.  opfsSave runs from the startup stages of WHOEVER is signed in, long before that user
// reaches "settled" -- so the snapshot can change owner with no stamp write.  Clearing another user's stamp the moment a
// different user is identified closes that: the stamp can never outlive the snapshot it described.  (Chosen over writing the
// user id into the OPFS payload: that touches the worker file format and every restore path; this is one localStorage key.)
export function claimHomeCache(userId) {
  if (!userId) return;
  try {
    const raw = localStorage.getItem(HOME_CACHE_KEY);
    if (!raw) return;
    const v = JSON.parse(raw);
    if (!v || v.userId !== userId) localStorage.removeItem(HOME_CACHE_KEY);
  } catch { try { localStorage.removeItem(HOME_CACHE_KEY); } catch {} }
}

// Returns { asOf:Date } or null.  Never throws (private windows / blocked storage read as "no cache").
export function readHomeCacheStamp(userId, { role, accessibleLocs, now = Date.now(), maxAgeMs = HOME_CACHE_MAX_AGE_MS } = {}) {
  if (!userId) return null;
  try {
    const raw = localStorage.getItem(HOME_CACHE_KEY);
    if (!raw) return null;
    const v = JSON.parse(raw);
    if (!v || v.userId !== userId || typeof v.asOf !== 'number') return null;
    if (v.scope !== homeCacheScopeSig(role, accessibleLocs)) return null;
    const age = now - v.asOf;
    if (age < 0 || age > maxAgeMs) return null;
    return { asOf: new Date(v.asOf) };
  } catch { return null; }
}

// "9:41 AM" for today, "Dec 16, 9:41 AM" otherwise.  hour12 + hourCycle pinned (Intl is runtime-variant: CLAUDE.md).
export function formatAsOf(date, now = new Date()) {
  const d = date instanceof Date ? date : new Date(date);
  const time = d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', hour12: true, hourCycle: 'h12' });
  const same = d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth() && d.getDate() === now.getDate();
  if (same) return time;
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) + ', ' + time;
}

// ── Provisional identity (card follow-up, 2026-12-17) ─────────────────────────────────────────────────────────────────────
// The stored Supabase session (localStorage, read LOCALLY -- no network) names the signed-in user; the device stamp names the role,
// scope, developer flag and overrides that user's last CONFIRMED session had.  When both agree and the stamp is fresh, Home may paint
// the role-specific view from the restored cached ds while the server round trips (profile + overrides) are still in flight.
// Everything below is a pure decision; the write guard (lib/provisional-guard.js) and the reconcile step enforce the rest.
export function readStoredSessionUserId() {
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (!k || !/^sb-.+-auth-token$/.test(k)) continue;
      const v = JSON.parse(localStorage.getItem(k) || 'null');
      const id = v && (v.user && v.user.id || v.currentSession && v.currentSession.user && v.currentSession.user.id);
      if (id) return String(id);
    }
  } catch {}
  return null;
}

// Returns { userId, role, accessibleLocs, isDeveloper, overrides, asOf:Date } or null.  Never for: no stored session, a stamp for a
// different user, a stamp over 36 h old, a stamp without a role, or a Time-Off-only restricted user (they get the outline).
export function provisionalIdentityFromStamp({ storedUserId = readStoredSessionUserId(), now = Date.now(), maxAgeMs = HOME_CACHE_MAX_AGE_MS } = {}) {
  if (!storedUserId) return null;
  try {
    const raw = localStorage.getItem(HOME_CACHE_KEY);
    if (!raw) return null;
    const v = JSON.parse(raw);
    if (!v || v.userId !== storedUserId || typeof v.asOf !== 'number' || !v.role) return null;
    const age = now - v.asOf;
    if (age < 0 || age > maxAgeMs) return null;
    if (v.timeOffOnly) return null;
    if (v.scope !== homeCacheScopeSig(v.role, v.accessibleLocs)) return null;
    return { userId: v.userId, role: v.role, accessibleLocs: v.accessibleLocs || null, isDeveloper: !!v.isDeveloper,
      overrides: v.overrides == null ? [] : v.overrides, asOf: new Date(v.asOf) };
  } catch { return null; }
}

// Compare what the stamp assumed with what the server just confirmed.  Returns the list of mismatch kinds ([] = confirmed).
// `real`: { role, accessibleLocs, isDeveloper, timeOffOnly, disabledOrMerged, forceRelogin }.
export function reconcileIdentity(prov, real) {
  const out = [];
  if (!prov || !real) return ['no-identity'];
  if (real.disabledOrMerged) out.push('disabled-or-merged');
  if (real.forceRelogin) out.push('force-relogin');
  if (real.timeOffOnly) out.push('restriction');
  if ((real.role || null) !== (prov.role || null)) out.push('role');
  if (homeCacheScopeSig(real.role, real.accessibleLocs) !== homeCacheScopeSig(prov.role, prov.accessibleLocs)) { if (!out.includes('role')) out.push('scope'); else out.push('scope'); }
  if (!!real.isDeveloper !== !!prov.isDeveloper) out.push('developer');
  return out;
}
