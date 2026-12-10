// @ts-nocheck
// ── Admin-authored bulletin announcements — client half ─────────────────────────────────────────
// Owner ask, prompted by a real LifeLenz outage (queued 2026-11-01, built 2026-12-10): a
// dismissible top bar any admin/owner can push to all or scoped users without a code deploy, same
// reference point he gave as LifeLenz's own MFA notice bar. The I/O lives in src/lib/supabase.js
// (loadActiveAnnouncements/saveAnnouncement/setAnnouncementActive/deleteAnnouncement); this file
// is the pure scope/dismissal logic (unit-testable with no React, no network) plus the one hook
// that polls it, following the exact same shape src/lib/update-check.js's useUpdateAvailable()
// already established for the other dismissible topbar banners (poll on an interval + on
// visibility-regain, never auto-reload/auto-anything beyond rendering).
import { useEffect, useRef, useState } from 'react';
import { loadActiveAnnouncements, supabase } from './supabase.js';
import { unpadLoc } from '../constants.js';

const POLL_MS = 10 * 60 * 1000; // ~10 min -- an outage notice should reach an already-open tab promptly, but this is not a chat channel
const DISMISSED_KEY = 'mf_announcements_dismissed_v1';

// Per-device dismissal, keyed by announcement id (task's own spec) -- a flat JSON array of ids in
// ONE localStorage key, not one key per id: simpler to prune and still satisfies "a dismissed
// banner doesn't reappear for that person until a NEW banner is created," since a brand-new
// announcement gets a brand-new id that was never in this array. Never throws -- a private
// window, cleared site data, or a blocked accessor must never crash the banner, just show
// everything (unread) instead of remembering a dismissal.
export function _loadDismissedIds() {
  try {
    const raw = localStorage.getItem(DISMISSED_KEY);
    const arr = raw ? JSON.parse(raw) : [];
    return Array.isArray(arr) ? arr : [];
  } catch { return []; }
}

export function _saveDismissedIds(ids) {
  try { localStorage.setItem(DISMISSED_KEY, JSON.stringify(ids)); } catch { /* non-fatal */ }
}

export function dismissAnnouncementLocal(id) {
  if (!id) return;
  const ids = _loadDismissedIds();
  if (!ids.includes(id)) { ids.push(id); _saveDismissedIds(ids); }
}

// Pure — the one place "is this announcement in scope and still live for this viewer, right now"
// is decided, so the admin preview and the real banner can never compute it two different ways.
//   - active/expiry: starts_at<=now<=expires_at (either bound may be absent)
//   - role scope: targetRoles null = everyone; else role must be in the list
//   - loc scope: targetLocs null = every store; else the viewer's own accessibleLocs (null =
//     unrestricted, same RLS convention as public.my_locs()) must intersect it, unpadLoc-matched
//     (the DB's "0003708" vs. the UI's "3708" trap -- CLAUDE.md's own standing loc-normalization
//     warning)
//   - dismissed: filtered last, by id, against the caller's own dismissed-id list
export function filterVisibleAnnouncements(announcements, { role, accessibleLocs, dismissedIds, now } = {}) {
  const nowMs = now instanceof Date ? now.getTime() : (now || Date.now());
  const dismissed = new Set(dismissedIds || []);
  const myLocs = Array.isArray(accessibleLocs) && accessibleLocs.length
    ? new Set(accessibleLocs.map(unpadLoc)) : null; // null = unrestricted, matches every loc
  return (announcements || []).filter(a => {
    if (!a || !a.active || dismissed.has(a.id)) return false;
    const starts = a.startsAt ? new Date(a.startsAt).getTime() : null;
    const expires = a.expiresAt ? new Date(a.expiresAt).getTime() : null;
    if (starts != null && !isNaN(starts) && nowMs < starts) return false;
    if (expires != null && !isNaN(expires) && nowMs > expires) return false;
    if (a.targetRoles?.length && role && !a.targetRoles.includes(role)) return false;
    if (a.targetLocs?.length && myLocs) {
      const scoped = new Set(a.targetLocs.map(unpadLoc));
      let hit = false;
      for (const l of myLocs) if (scoped.has(l)) { hit = true; break; }
      if (!hit) return false;
    }
    return true;
  });
}

// Loads active announcements on mount, re-polls on an interval and on tab-focus-regain (same
// cadence/shape as useUpdateAvailable()), and exposes the already-scoped, already-dismissal-
// filtered list for AnnouncementBanner to render — the component itself does no filtering.
export function useActiveAnnouncements({ role, accessibleLocs } = {}) {
  const [raw, setRaw] = useState([]);
  const [dismissedIds, setDismissedIds] = useState(() => _loadDismissedIds());
  const stopped = useRef(false);

  useEffect(() => {
    if (!supabase) return; // local-only mode -- never shows a server-driven banner, same guard every other loader in this file uses
    stopped.current = false;
    const load = async () => {
      const rows = await loadActiveAnnouncements();
      if (!stopped.current) setRaw(rows);
    };
    load();
    const interval = setInterval(load, POLL_MS);
    const onVisible = () => { if (document.visibilityState === 'visible') load(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => { stopped.current = true; clearInterval(interval); document.removeEventListener('visibilitychange', onVisible); };
  }, []);

  const dismiss = (id) => {
    dismissAnnouncementLocal(id);
    setDismissedIds(_loadDismissedIds());
  };

  const visible = filterVisibleAnnouncements(raw, { role, accessibleLocs, dismissedIds, now: Date.now() });
  return { announcements: visible, dismiss };
}
