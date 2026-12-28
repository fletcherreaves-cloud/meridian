// @ts-nocheck
// ── General in-app notification framework (engine layer) ────────────────────────────────────────
// Owner request (2026-09-05, scoped 2026-10-12): customization + delete + auto-fall-off, as a
// framework other features can plug into later, not another EOM-count-specific table. This file
// is the PURE half (shape building/validation, shared UI color map, visibility predicate) --
// src/lib/supabase.js owns the IO (insert/load/count/dismiss/mark-read/auto-clear against the
// `app_notifications` table, supabase/schema-app-notifications.sql), and src/app/shell.js's
// NotificationBell is the one real consumer today, merging this generic source alongside the
// pre-existing, untouched eom_count_notifications rich rendering.
//
// Scoped deliberately small for this pass: no live second producer is wired in yet (EOM count
// notifications keep their own table/rendering exactly as before -- this is additive, not a
// migration). This is the general substrate the NEXT notification-producing feature (a Signals
// anomaly, a stale-stream alert, a forecast-accuracy drop, etc.) plugs into, demonstrated here and
// in src/__tests__/app-notifications.test.js with a synthetic type so "general" isn't just a claim.

import { dedupeNotifications } from './alert-quality.js';

export const SEVERITIES = ['crit', 'warn', 'info'];

// Same hex values at-a-glance.js's own sevColor() already uses for crit/warn, so a notification's
// color means the same thing everywhere in the app rather than a second, independently-tuned
// palette for this one surface.
export const SEVERITY_COLOR = { crit: '#ef4444', warn: '#f59e0b', info: 'var(--text3)' };

// Delivery defaults by severity (2026-10-12, owner: push/email "where appropriate and valuable",
// not everything) — crit gets both (something is actually wrong, worth reaching a phone even
// with the app closed), warn gets a push nudge but not an email (worth noticing soon, not inbox-
// worthy), info stays in-app only (no interruption for a plain FYI). A producer can always pass
// notifyPush/notifyEmail explicitly to override either default for a specific notification.
const DELIVERY_DEFAULTS = {
  crit: { push: true, email: true },
  warn: { push: true, email: false },
  info: { push: false, email: false },
};

/**
 * Build one app_notifications row, ready for insertAppNotifications(). Pure -- no network, no
 * DB-assigned fields (id/created_at/read_at/dismissed_at/cleared_at/tenant_id all come from the
 * database itself). Throws on a missing `type` or `title` rather than silently writing a
 * half-formed row a future reader can't make sense of -- this is a producer-facing API, not user
 * input, so a loud failure at build time is correct.
 */
export function buildAppNotification({
  type, loc = null, period = null, severity = 'info', title, detail = null,
  link = null, resolveKey = null, payload = null, notifyPush, notifyEmail,
} = {}) {
  const t = String(type || '').trim();
  const ti = String(title || '').trim();
  if (!t) throw new Error('buildAppNotification: `type` is required');
  if (!ti) throw new Error('buildAppNotification: `title` is required');
  const sev = SEVERITIES.includes(severity) ? severity : 'info';
  const defaults = DELIVERY_DEFAULTS[sev];
  return {
    type: t,
    loc: loc != null ? String(loc) : null,
    period: period != null ? String(period) : null,
    severity: sev,
    title: ti,
    detail: detail != null ? String(detail) : null,
    link: link != null ? String(link) : null,
    resolve_key: resolveKey != null ? String(resolveKey) : null,
    payload: payload != null ? payload : null,
    notify_push: notifyPush != null ? !!notifyPush : defaults.push,
    notify_email: notifyEmail != null ? !!notifyEmail : defaults.email,
  };
}

/** A row is visible in the bell exactly while neither dismissed (manual "delete") nor cleared
 *  (auto fell off because a producer re-checked and the condition resolved). Shared by the
 *  Supabase loaders' own filter AND the UI's client-side state updates, so the two can't drift. */
export function isNotificationVisible(row) {
  return !!row && !row.dismissed_at && !row.cleared_at;
}

/**
 * Whether a row should be shown to a GIVEN viewer, by `target_user_ids` (added
 * schema-panel-ownership-2026-11-07.sql — "also deliver to these specific profile ids"). Until
 * the Time Off dispatch (2026-12-06) this column only steered PUSH delivery
 * (scripts/lib/app-notification-delivery.mjs); the in-app bell itself (loadAppNotifications)
 * showed every tenant-wide row to every signed-in user regardless of targeting, which is fine for
 * a broadcast producer (Movers alerts, panel-ownership "someone else touched this") but wrong for
 * a genuinely personal event (a Time Off request's own approve/deny) -- every other employee's
 * bell would show it too. NULL/empty `target_user_ids` (every pre-existing broadcast producer)
 * is unaffected: this only ever NARROWS who sees a row, never widens it, so it is safe to apply
 * uniformly to every row the bell loads rather than needing a per-producer opt-in.
 */
export function isNotificationForUser(row, userId) {
  if (!row) return false;
  const targets = row.target_user_ids;
  if (!targets || !targets.length) return true; // broadcast row -- unchanged behavior
  return !!userId && targets.includes(userId);
}

/**
 * Given a producer's full current set of still-open resolve_keys for one `type` (freshly
 * recomputed, e.g. "these are the streams still stale right now"), return the resolve_keys from
 * `priorRows` (this type's own currently-open, unresolved rows) that are NO LONGER in that set --
 * i.e. should be auto-cleared. Pure set-difference; src/lib/supabase.js's autoClearAppNotifications
 * does the actual UPDATE, this is what decides WHICH rows that update should target, independent
 * of any database round-trip so it can be unit-tested with synthetic data.
 */
export function resolvedKeys(priorRows, stillOpenResolveKeys) {
  const open = new Set((stillOpenResolveKeys || []).map(String));
  const seen = new Set();
  const out = [];
  for (const r of (priorRows || [])) {
    if (!r || !r.resolve_key || r.dismissed_at || r.cleared_at) continue;
    const k = String(r.resolve_key);
    if (open.has(k) || seen.has(k)) continue;
    seen.add(k);
    out.push(k);
  }
  return out;
}

/**
 * Pure counterpart to resolvedKeys() above, for the opposite direction: given this pass's full
 * currently-true resolve_keys and `priorRows` (this type's own currently-open, unresolved rows,
 * same shape resolvedKeys() consumes), returns the keys that need a NEW notification inserted --
 * i.e. currently true but not already represented by an open row. Lets a producer call
 * insertAppNotifications() only for genuinely new conditions instead of re-inserting a duplicate
 * row every time it recomputes and the same condition is still true (insertAppNotifications is a
 * plain insert, not upsert -- dedup is the producer's job, same as autoClearAppNotifications's own
 * header already says).
 */
export function newlyOpenedKeys(stillOpenResolveKeys, priorRows) {
  const already = new Set();
  for (const r of (priorRows || [])) {
    if (!r || !r.resolve_key || r.dismissed_at || r.cleared_at) continue;
    already.add(String(r.resolve_key));
  }
  const seen = new Set();
  const out = [];
  for (const k of (stillOpenResolveKeys || [])) {
    const key = String(k);
    if (already.has(key) || seen.has(key)) continue;
    seen.add(key);
    out.push(key);
  }
  return out;
}

/**
 * The number the bell's badge shows for the generic (`app_notifications`) source: unread rows
 * that THIS viewer would actually be shown in the open dropdown, not every unread row in the
 * tenant. Card 10, 2026-12-15 "third check": the badge read "99+" while the dropdown held a
 * handful of rows, because the count query was a blind head-count of every unread row (including
 * rows targeted at other people and rows deep-linking into panels this role cannot open) while
 * the list applied both filters. One predicate set, used for BOTH the list and the count, so the
 * two cannot disagree again.
 *   - `forUserId`: apply isNotificationForUser() (a row targeted at specific people counts only
 *     for them). Omitted = no per-user narrowing, same as loadAppNotifications' own behaviour.
 *   - `isVisible(row)`: the bell's panel-visibility predicate (seesPanel via the row's link/type).
 * Rows already read, dismissed or cleared never count.
 */
export function countVisibleUnread(rows, { forUserId = null, isVisible = null } = {}) {
  const shown = [];
  for (const r of rows || []) {
    if (!r || r.read_at || !isNotificationVisible(r)) continue;
    if (forUserId && !isNotificationForUser(r, forUserId)) continue;
    if (isVisible && !isVisible(r)) continue;
    shown.push(r);
  }
  // Card req-1797365100007: rows a producer re-fired for the same condition (same type, store and
  // resolve_key) are one alert in the list, so they are one in the badge -- the SAME dedupe call the
  // dropdown makes (alert-quality.js), not a second implementation.
  return dedupeNotifications(shown).length;
}

// ── Wording for the person a notice is about (owner phone test, 2026-12-28) ─────────────────────
// "3708 — Ardmore-Broadway — Time off request approved" confused an ordinary user: it is their own time off, so it says
// so and leaves the store out. Shared by decideTimeOffRequest() (new notices) and noticeHeading() (older saved ones).
export const TIME_OFF_DECISION_TITLES = {
  approved: 'Your time off was approved!',
  denied: 'Your time off request was denied',
  reopened: 'Your time off request is being reviewed again',
};
const OLD_TIME_OFF_TITLES = {
  'Time off request approved': TIME_OFF_DECISION_TITLES.approved,
  'Time off request denied': TIME_OFF_DECISION_TITLES.denied,
  'Time off request reopened for review': TIME_OFF_DECISION_TITLES.reopened,
};

/** A Time Off notice about the reader (a decision, a reminder, an announcement), not a request for them to act on. */
export function isOwnTimeOffNotice(row) {
  return String(row?.type || '').startsWith('time_off') && !row?.payload?.requestId;
}

/** The bold line in the bell. Approvers and operations alerts keep the store, since those can cover several. */
export function noticeHeading(row, storeName = String) {
  if (isOwnTimeOffNotice(row)) return OLD_TIME_OFF_TITLES[row.title] || row.title;
  return row.loc ? `${storeName(row.loc)} — ${row.title}` : row.title;
}
