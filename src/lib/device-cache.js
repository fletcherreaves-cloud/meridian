// @ts-nocheck
// Device data cache: what Meridian saves on a browser and must not hand to the NEXT person who signs in (shared store computers).
// The OPFS snapshot (db/index.js, one file per browser) and the localStorage data caches/watermarks are NOT keyed to a user, and nothing
// cleared them on sign-out.  Two rules (card 2026-12-17):
//   1. clearDeviceDataCache() on a real sign-out;
//   2. claimSnapshotOwner(userId) at sign-in/boot: the snapshot carries its owner's user id (OWNER_KEY); a different (or unknown) owner means
//      the sign-out never ran (expired session, killed tab), so the old data is discarded and the device does a full load.
// Everything is cleared TOGETHER -- snapshot AND every data watermark -- because a surviving watermark over a cleared snapshot makes the next
// login's delta query return nothing (the desync v6.235/#2572 fixed).
import { opfsClear, idbClearAll, opfsSaveCancel, opfsLockSaves } from '../db/index.js';
import { mfIDBClear } from '../features/session.js';
import { runDeviceCacheResets } from './device-cache-registry.js';

export const SNAPSHOT_OWNER_KEY = 'mf_snapshot_owner_v1';
// Device PREFERENCES that survive: theme/colour/layout (mf_settings, mf_kpi_secs), remembered tabs/views, usage logging, tour/announcement
// state.  Every other mf_* key is treated as cached tenant or per-user data (default-clear: a new cache key is covered without being listed).
// Supabase auth storage (sb-*) is never touched here -- signOut() does that.
export const KEEP_DEVICE_KEYS = new Set([
  'mf_settings', 'mf_kpi_secs', 'mf_beta_mode', 'mf_dev_strip_v1', 'mf_tutorial_v1', 'mf_whats_new_seen', 'mf_announcements_dismissed_v1',
  'mf_app_open_v1', 'mf_usage_device_v1', 'mf_fresh_login_v1', 'mf_new_signin_tour_pending', 'mf_fob_view_style',
  'mf_smart_labor_basis', 'mf_fc_table_source', 'mf_comment_mode', 'mf_signals_debug', 'mf_curated_home_format', 'mf_curated_home_data_view',
  'mf_curated_home_scoreboard_metrics', 'mf_org_name', 'mf_sign_in_app',
  'mf_supabase', 'mf_load_trace', 'mf_click_trace', 'mf_dev_links_v1',
]);
export const isDeviceDataKey = k => typeof k === 'string' && k.startsWith('mf_') && !KEEP_DEVICE_KEYS.has(k) && !k.startsWith('mf_logo_');

function _sweep(store) {
  try { for (const k of Object.keys(store)) if (isDeviceDataKey(k)) store.removeItem(k); } catch {}
}

// The service worker (public/sw.js) caches only the Web Share Target upload (a report file the previous person shared in); it never caches API
// responses.  That cache is read-and-deleted on the next app open, so a file shared just before sign-out would otherwise open for the NEXT user.
async function _clearShareCache() {
  try { if (typeof caches !== 'undefined') await caches.delete('mf-share-target'); } catch {}
}

// Wipes are serialized: the SIGNED_OUT handler starts one without awaiting it, and the next user's claimSnapshotOwner must wait for it
// instead of racing it (a late delete landing after the new user's first save would erase their snapshot).
let _wipe = Promise.resolve();
export function whenDeviceCacheCleared() { return _wipe; }

// Everything user-scoped on this device, in an order that cannot resurrect anything:
//   1. refuse new snapshot saves, drop the coalescing timer AND the queued write, abort the in-flight write and await it (db/index.js opfsSaveCancel);
//   2. reset in-memory caches that outlive the signed-in App within a page load (lazy-fill state, TTL caches, parsed localStorage copies);
//   3. sweep localStorage/sessionStorage data keys, delete the OPFS snapshot, Dexie stores, the session auto-save IDB and the share-target cache;
//   4. sweep storage once more -- unmounting effects may have written a key while we awaited.
// Saves stay refused afterwards; claimSnapshotOwner() re-opens them for the next signed-in user.  `opts.signOut` also drops the per-tab
// fresh-login proof (a security artefact of THAT sign-in; the owner-change path on sign-in must not remove the proof it is about to rely on).
export function clearDeviceDataCache(opts = {}) {
  const run = async () => {
    opfsLockSaves(true);
    await opfsSaveCancel().catch(() => {});
    runDeviceCacheResets();
    try { if (typeof window !== 'undefined') window.__MF_SAGE_SEED__ = null; } catch {}
    if (opts.signOut) { try { sessionStorage.removeItem('mf_fresh_login_v1'); } catch {} }
    _sweep(localStorage); _sweep(sessionStorage);
    await Promise.all([opfsClear(), idbClearAll(), mfIDBClear(), _clearShareCache()].map(p => Promise.resolve(p).catch(() => {})));
    _sweep(localStorage); _sweep(sessionStorage);
    runDeviceCacheResets();         // caches re-populated by anything that ran during the awaits
  };
  _wipe = _wipe.then(run, run);
  return _wipe;
}

// Resolves true when the old data was discarded (the caller's in-memory state, if any, is stale).
export async function claimSnapshotOwner(userId) {
  if (!userId) return false;
  await _wipe.catch(() => {});       // a sign-out wipe still running must finish BEFORE we read the owner or save anything
  let owner = null;
  try { owner = localStorage.getItem(SNAPSHOT_OWNER_KEY); } catch {}
  if (owner === userId) { opfsLockSaves(false); return false; }
  await clearDeviceDataCache();
  try { localStorage.setItem(SNAPSHOT_OWNER_KEY, userId); } catch {}
  opfsLockSaves(false);
  return true;
}
