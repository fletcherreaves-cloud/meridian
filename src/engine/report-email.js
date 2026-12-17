// @ts-nocheck
// ── Report email schedule: pure rules (card req-1797366000009, v6.207) ─────────────────────────
// "Email me weekly" on a My Reports entry. Everything here is pure (no I/O, no mail): the setting's
// shape, whether a run is due, which stores a subscriber may be sent, and whether their role may open
// the report AT SEND TIME. The sender (scripts/lib/report-email.mjs) and the My Reports screen
// (src/views/report-subscriptions.js) both read it, so the two can never disagree on the rules.
//
// Ships with sending OFF: the kill switch is public.report_email_settings.sending_enabled, default
// false (supabase/schema-report-email-2026-12-17.sql). While it is off the sender writes a dry-run
// record instead of calling any mail provider.
import { REPORTS_17 } from '../app/reports-catalog.js';
import { PANEL_BY_ID } from '../app/panel-registry.js';

export const REPORT_EMAIL_FORMATS = ['pdf', 'csv', 'xlsx'];
export const REPORT_EMAIL_FORMAT_LABELS = { pdf: 'PDF', csv: 'CSV', xlsx: 'Excel' };
export const REPORT_EMAIL_DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']; // index = 0..6, Sun = 0
export const REPORT_EMAIL_DEFAULT = { enabled: false, dow: 1, hourCt: 7, format: 'pdf' };
export const SENDING_OFF_LINE = 'Email sending is off, nothing will be sent yet.';

/** Clamp any stored value into a valid setting. Unknown / missing -> disabled defaults. */
export function normalizeEmailSetting(x) {
  const s = x && typeof x === 'object' ? x : {};
  const dow = Number.isInteger(s.dow) && s.dow >= 0 && s.dow <= 6 ? s.dow : REPORT_EMAIL_DEFAULT.dow;
  const hourCt = Number.isInteger(s.hourCt) && s.hourCt >= 0 && s.hourCt <= 23 ? s.hourCt : REPORT_EMAIL_DEFAULT.hourCt;
  const format = REPORT_EMAIL_FORMATS.includes(s.format) ? s.format : REPORT_EMAIL_DEFAULT.format;
  return { enabled: s.enabled === true, dow, hourCt, format };
}

/** Central-time calendar date (YYYY-MM-DD), weekday (0=Sun) and hour (0-23) for an instant, DST-safe.
 *  hourCycle 'h23' explicitly (not just hour12:false): see scripts/lib/count-window.mjs on why. */
export function ctParts(now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/Chicago', year: 'numeric', month: '2-digit', day: '2-digit', hour: 'numeric', hourCycle: 'h23', weekday: 'short',
  }).formatToParts(now);
  const g = (t) => parts.find(p => p.type === t).value;
  const dow = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(g('weekday'));
  return { date: `${g('year')}-${g('month')}-${g('day')}`, dow, hour: Number(g('hour')) };
}

/** True when `now` falls in the setting's day-of-week and hour (CT). Disabled settings are never due. */
export function isDueNow(setting, now = new Date()) {
  const s = normalizeEmailSetting(setting);
  if (!s.enabled) return false;
  const c = ctParts(now);
  return c.dow === s.dow && c.hour === s.hourCt;
}

/** One run per subscription per CT calendar day -- the sender's fire-once key. */
export const runKeyFor = (subId, now = new Date()) => `${subId}:${ctParts(now).date}`;

/** The panel ids whose access decides a subscription's report. A hub report id opens if ANY of its
 *  screens opens (the same rule reportsCatalog uses); a legacy My Reports key maps to its one panel. */
const LEGACY_SCREENS = {
  'above-store': ['above-store'], calendar: ['events'], 'visit-readiness': ['visit-readiness'],
  'smg-voice': ['smg-voice'], 'weekly-count-status': ['weekly-count-status'],
};
export function reportScreens(key) {
  const hub = REPORTS_17.find(r => r.id === key);
  if (hub) return hub.screens;
  return LEGACY_SCREENS[key] || [];
}
/** SEND-time role gate. `sees(panel)` is the same predicate the sidebar uses (canSeePanel bound to the
 *  recipient's own role/overrides). An unknown report, or one with no openable screen, is a no. */
export function recipientMayHaveReport(key, sees) {
  const panels = reportScreens(key).map(id => PANEL_BY_ID[id]).filter(Boolean);
  return panels.length > 0 && panels.some(p => sees(p));
}

const unpad = (l) => String(l).replace(/^0+/, '') || '0';
/** Stores a subscription's scope names ('all'|'ok'|'fl'|'grp:X'|<store id>), given the live lists. */
export function scopeToLocs(scope, { activeLocs = [], stateOf = () => null, groups = {} } = {}) {
  const act = activeLocs.map(unpad);
  const s = String(scope || 'all');
  if (s === 'all') return act;
  if (s === 'ok') return act.filter(l => stateOf(l) === 'OK');
  if (s === 'fl') return act.filter(l => stateOf(l) === 'FL');
  if (s.startsWith('grp:')) return (groups[s.slice(4)] || []).map(unpad).filter(l => act.includes(l));
  return act.includes(unpad(s)) ? [unpad(s)] : [];
}
/** Clamp requested stores to the recipient's own accessible_locs, mirroring public.my_locs():
 *  NULL/empty means every store for admin/owner ONLY; any other role with none gets nothing. */
export function clampToAccessible(requested, { role, accessibleLocs }) {
  const req = (requested || []).map(unpad);
  const mine = Array.isArray(accessibleLocs) ? accessibleLocs.map(unpad) : [];
  if (!mine.length) return role === 'admin' || role === 'owner' ? req : [];
  return req.filter(l => mine.includes(l));
}

/** The attachment file name: report + CT date + extension. No names, no store ids. */
export function attachmentName(reportKey, ctDate, format) {
  const slug = String(reportKey).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'report';
  return `${slug}-${ctDate}.${format}`;
}

/** The dry-run record: user id (never an email or name), report, period, attachment name and size. */
export function buildRunRecord({ tenantId, userId, sub, now, mode, status, attachment = null, detail = null }) {
  const c = ctParts(now);
  const e = normalizeEmailSetting(sub.email);
  return {
    tenant_id: tenantId || null, user_id: userId, sub_id: String(sub.id), report_key: String(sub.report),
    period: c.date, run_key: runKeyFor(sub.id, now), mode, status, format: e.format,
    attachment_name: attachment ? attachment.name : null, attachment_bytes: attachment ? attachment.bytes : null,
    detail,
  };
}
