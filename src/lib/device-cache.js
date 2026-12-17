// @ts-nocheck
// Device data cache: what Meridian saves on a browser and must not hand to the NEXT person who signs in (shared store computers).
// The OPFS snapshot (db/index.js, one file per browser) and the localStorage data caches/watermarks are NOT keyed to a user, and nothing
// cleared them on sign-out.  Two rules (card 2026-12-17):
//   1. clearDeviceDataCache() on a real sign-out;
//   2. claimSnapshotOwner(userId) at sign-in/boot: the snapshot carries its owner's user id (OWNER_KEY); a different (or unknown) owner means
//      the sign-out never ran (expired session, killed tab), so the old data is discarded and the device does a full load.
// Everything is cleared TOGETHER -- snapshot AND every data watermark -- because a surviving watermark over a cleared snapshot makes the next
// login's delta query return nothing (the desync v6.235/#2572 fixed).
import { opfsClear, idbClearAll, opfsSaveCancel } from '../db/index.js';

export const SNAPSHOT_OWNER_KEY = 'mf_snapshot_owner_v1';
// Device PREFERENCES that survive: theme/colour/layout (mf_settings, mf_kpi_secs), remembered tabs/views, usage logging, tour/announcement
// state.  Every other mf_* key is treated as cached tenant or per-user data (default-clear: a new cache key is covered without being listed).
// Supabase auth storage (sb-*) is never touched here -- signOut() does that.
export const KEEP_DEVICE_KEYS = new Set([
  'mf_settings', 'mf_kpi_secs', 'mf_beta_mode', 'mf_dev_strip_v1', 'mf_tutorial_v1', 'mf_whats_new_seen', 'mf_announcements_dismissed_v1',
  'mf_voted_reqs', 'mf_app_open_v1', 'mf_usage_device_v1', 'mf_fresh_login_v1', 'mf_new_signin_tour_pending', 'mf_fob_view_style',
  'mf_smart_labor_basis', 'mf_fc_table_source', 'mf_comment_mode', 'mf_signals_debug', 'mf_curated_home_format', 'mf_curated_home_data_view',
  'mf_curated_home_scoreboard_metrics', 'mf_reports_hub_pins_v1', 'mf_reports_hub_recents_v1', 'mf_timeoff_notif_prefs_v1', 'mf_org_name',
  'mf_supabase', 'mf_load_trace', 'mf_click_trace', 'mf_dev_links_v1',
]);
export const isDeviceDataKey = k => typeof k === 'string' && k.startsWith('mf_') && !KEEP_DEVICE_KEYS.has(k) && !k.startsWith('mf_logo_');

function _sweep(store) {
  try { for (const k of Object.keys(store)) if (isDeviceDataKey(k)) store.removeItem(k); } catch {}
}

export async function clearDeviceDataCache() {
  opfsSaveCancel();                 // a pending coalesced save would re-create the snapshot file after we delete it
  _sweep(localStorage); _sweep(sessionStorage);
  await Promise.all([opfsClear(), idbClearAll()].map(p => p.catch(() => {})));
  opfsSaveCancel();
}

// Resolves true when the old data was discarded (the caller's in-memory state, if any, is stale).
export async function claimSnapshotOwner(userId) {
  if (!userId) return false;
  let owner = null;
  try { owner = localStorage.getItem(SNAPSHOT_OWNER_KEY); } catch {}
  if (owner === userId) return false;
  await clearDeviceDataCache();
  try { localStorage.setItem(SNAPSHOT_OWNER_KEY, userId); } catch {}
  return true;
}
