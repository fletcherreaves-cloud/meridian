// @ts-nocheck
// ── Plain-English release notes for the short About (card req-1797373938004) ───────────────────
// Reads public.meridian_release_notes (supabase/schema-meridian-release-notes-2026-12-17.sql).
// 'release' rows = What's new, 'month' rows = Past updates. RLS is the real audience boundary
// (select by audience: all / managers = gm and up / admin = admin+owner); the role filter here only
// makes View-As preview what the viewed role would see, because RLS answers for the REAL login.
// Nothing here touches app_changelog or src/app/changelog -- that stays the admin-only technical log.
import { supabase } from './supabase.js';

export const WHATS_NEW_SEEN_KEY = 'mf_whats_new_seen';

// Audiences each role may read. Mirrors the policy in the DDL; unknown roles fail closed to 'all'.
const ADMIN_ROLES = ['admin', 'owner'];
const MANAGER_ROLES = ['admin', 'owner', 'vp', 'do', 'om', 'area_supervisor', 'gm'];
export function audiencesForRole(role) {
  const out = ['all'];
  if (MANAGER_ROLES.includes(role)) out.push('managers');
  if (ADMIN_ROLES.includes(role)) out.push('admin');
  return out;
}

// Dotted-version compare, numeric per segment (6.10 > 6.9). Positive when a is newer than b.
export function versionCmp(a, b) {
  const av = String(a || '').split('.').map(Number);
  const bv = String(b || '').split('.').map(Number);
  for (let i = 0; i < Math.max(av.length, bv.length); i++) {
    const d = (av[i] || 0) - (bv[i] || 0);
    if (d) return d;
  }
  return 0;
}

function isMissingTable(error) {
  const code = error?.code || '';
  const msg = String(error?.message || '');
  return code === '42P01' || code === 'PGRST205' || /does not exist|schema cache/i.test(msg);
}

const cleanItems = (v) => (Array.isArray(v) ? v.filter(x => typeof x === 'string' && x.trim()) : []);

export function mapReleaseRow(r) {
  return {
    id: String(r.id), kind: r.kind, version: r.version ? String(r.version) : '',
    month: r.month || '', versionRange: r.version_range || '', releasedAt: r.released_at || '',
    headline: String(r.headline || ''), items: cleanItems(r.items), audience: r.audience || 'all',
  };
}

// Newest first: release date, then version number for releases from the same deploy day.
export function sortReleases(rows) {
  return rows.slice().sort((a, b) =>
    String(b.releasedAt).localeCompare(String(a.releasedAt)) || versionCmp(b.version, a.version));
}
export function sortMonths(rows) {
  return rows.slice().sort((a, b) => String(b.month).localeCompare(String(a.month)));
}

// Resolves { status, releases, months }.
//   'ok'          -> at least one row came back
//   'empty'       -> the query worked and the table has nothing this viewer may see ("No updates yet")
//   'unavailable' -> no Supabase client, or the table is not created yet: same graceful empty state
//   'error'       -> any other failure; the panel shows the same short note, never a stack trace
export async function loadReleaseNotes({ role, releasesLimit = 3, withMonths = true } = {}) {
  if (!supabase) return { status: 'unavailable', releases: [], months: [] };
  const aud = audiencesForRole(role);
  try {
    // Over-fetch releases a little: the audience filter below may drop rows for a View-As preview.
    const rel = await supabase.from('meridian_release_notes')
      .select('id,kind,version,released_at,headline,items,audience')
      .eq('kind', 'release').in('audience', aud)
      .order('released_at', { ascending: false }).limit(Math.max(releasesLimit * 4, 12));
    if (rel.error) return { status: isMissingTable(rel.error) ? 'unavailable' : 'error', releases: [], months: [], message: String(rel.error.message || '') };
    let monthRows = [];
    if (withMonths) {
      const mon = await supabase.from('meridian_release_notes')
        .select('id,kind,month,version_range,released_at,headline,items,audience')
        .eq('kind', 'month').in('audience', aud)
        .order('month', { ascending: false }).limit(60);
      if (mon.error) return { status: isMissingTable(mon.error) ? 'unavailable' : 'error', releases: [], months: [], message: String(mon.error.message || '') };
      monthRows = mon.data || [];
    }
    const releases = sortReleases((rel.data || []).map(mapReleaseRow).filter(r => aud.includes(r.audience))).slice(0, releasesLimit);
    const months = sortMonths(monthRows.map(mapReleaseRow).filter(r => aud.includes(r.audience)));
    return { status: releases.length || months.length ? 'ok' : 'empty', releases, months };
  } catch (e) {
    return { status: 'error', releases: [], months: [], message: String(e && e.message || e) };
  }
}

// localStorage is per-viewer convenience only; every access is guarded (private windows throw).
export function getWhatsNewSeen() {
  try { return window.localStorage.getItem(WHATS_NEW_SEEN_KEY) || ''; } catch { return ''; }
}
export function setWhatsNewSeen(version) {
  try { if (version) window.localStorage.setItem(WHATS_NEW_SEEN_KEY, String(version)); } catch { /* ignore */ }
}

// True when the newest 'release' row is newer than the version the viewer last saw.
export function hasUnseenRelease(releases, seen = getWhatsNewSeen()) {
  const newest = sortReleases(releases || [])[0];
  if (!newest || !newest.version) return false;
  return !seen || versionCmp(newest.version, seen) > 0;
}

// "2026-08-01" -> "August 2026" (the stored date is a plain calendar date, so no timezone shift).
export function monthLabel(month) {
  const m = /^(\d{4})-(\d{2})/.exec(String(month || ''));
  if (!m) return String(month || '');
  const names = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  return (names[Number(m[2]) - 1] || m[2]) + ' ' + m[1];
}
export function dayLabel(ts) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(ts || ''));
  if (!m) return '';
  const names = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  return (names[Number(m[2]) - 1] || m[2]) + ' ' + Number(m[3]);
}
