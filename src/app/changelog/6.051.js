// @ts-nocheck
export default {version:'6.051', date:'2026-12-10', changes:[
  'Admin-authored bulletin announcements (owner ask, prompted by a real LifeLenz outage: "I will ' +
  'need a way to send out mass communication via a splash screen or popup... like a bulletin ' +
  'alert", reference point LifeLenz\'s own MFA notice bar). New table `app_announcements` ' +
  '(supabase/schema-app-announcements-2026-12-10.sql, run live via the Supabase Management API ' +
  'this session and read back/verified: 6 columns beyond id/tenant_id, 2 RLS policies -- ' +
  'tenant-scoped read for everyone, admin/owner-only write, same shape equipment_catalog_settings ' +
  'already uses). New Admin Panel tab (src/views/admin.js AnnouncementsTab, admin/owner-only): ' +
  'plain-text message, severity (info/warn/critical), optional role scope and optional store ' +
  'scope (LocationSelector, blank = everyone/every store), optional expiry date, ' +
  'Edit/Deactivate-Reactivate/Delete per row. New src/lib/announcements.js: a pure ' +
  'filterVisibleAnnouncements() (active + starts/expires window + role scope + unpadLoc-matched ' +
  'loc scope + per-device dismissal, the one place "in scope and still live" is decided so the ' +
  'admin preview and the real banner can never disagree) plus useActiveAnnouncements(), a React ' +
  'hook polling every ~10 min and on tab-focus-regain, same shape useUpdateAvailable() already ' +
  'established. New AnnouncementBanner in src/app/shell.js, visually matching the existing ' +
  'DataErrorBanner/ViewAsBanner/UpdateAvailableBanner family exactly (same full-width thin row, ' +
  'mono font, rgba(color,.14) background) with tone picked from the admin\'s own severity choice; ' +
  'several announcements can stack at once. Dismissal is per-device localStorage keyed by ' +
  'announcement id, so dismissing one never hides a later, different announcement. ' +
  'Eager payload: 790.64 KB -> 793.34 KB gzip (budget 850 KB, +2.70 KB, well within headroom). ' +
  'Full design writeup: memory/plan-app-announcements-2026-12-10.md.',
]}
