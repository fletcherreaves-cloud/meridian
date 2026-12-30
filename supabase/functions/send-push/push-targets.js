// supabase/functions/send-push/push-targets.js — pure logic for send-push (the client-callable
// per-user Web Push delivery Edge Function, 2026-12-07 Time Off push dispatch). Kept as its own
// small, dependency-light file (not inlined in index.ts) so it's directly unit-testable from
// Vitest, the same split supabase/functions/sage-chat/data-health.js/index.ts already use — no
// Deno test runner exists in this repo, so this is the closest thing to exercising the real logic
// (see src/__tests__/sage-data-health.test.js's own header for that precedent).
//
// Re-exports the SAME target-resolution module scripts/lib/app-notification-delivery.mjs's
// subscriptionsFor() now uses (scripts/lib/notification-targets.mjs), via a plain relative
// import — a dependency-free module (no bare npm/Node-only specifiers) resolves fine as a Deno
// relative import reaching outside supabase/functions/, the same precedent
// supabase/functions/sage-chat/index.ts's own src/engine/ imports already established (see that
// file's header comment). This is deliberately NOT a second copy of the precedence rule.
import { resolveTargetUserIds, filterSubscriptionsByUserIds } from '../../../scripts/lib/notification-targets.mjs';
import { formatToHtml } from '../../../src/engine/simple-format.js';

export { resolveTargetUserIds, filterSubscriptionsByUserIds };

// Only Time Off's own personal events (target_user_ids + type 'time_off') have a per-user
// delivery preference to check at all — user_settings key 'timeoff_notif_prefs'
// (TimeOffProfileScreen's "Push notifications on this device" toggle, src/views/time-off.js).
// No other producer has defined a per-user prefs key yet (Movers alerts' target_roles broadcast
// has no concept of an individual opt-out) — scoped narrowly to the one real case rather than
// inventing a generic preferences framework nobody has asked for yet.
export function usesPersonalPushPrefs(row) {
  return row?.type === 'time_off' && !!row?.target_user_ids?.length;
}

// prefsByUserId: Map<userId, prefsBlob|undefined>, prefsBlob being whatever TimeOffProfileScreen's
// pushBlob() last saved ({push,email,digest,savedAt}) — undefined means no saved row yet.
// TimeOffProfileScreen's own React state defaults to {push:true,...} (its useState initializer),
// so a user who's never opened the Profile screen / never saved a preference gets push, matching
// what the toggle would show them by default rather than silently going dark compared to it.
// Only an EXPLICIT push:false is a real opt-out.
export function filterByPersonalPushPrefs(userIds, prefsByUserId) {
  return new Set([...userIds].filter(id => prefsByUserId.get(id)?.push !== false));
}

// Mirrors usesPersonalPushPrefs()/filterByPersonalPushPrefs() above, for the 'email' toggle
// (2026-12-07, Time Off email dispatch) — same scope rationale: Time Off's own personally-
// targeted (target_user_ids) rows are the only place a per-user EMAIL preference exists today.
// `send-push/index.ts` still checks this even though the actual SEND is currently hardcoded to
// the owner's own address (a separate, temporary safety gate — see that file's own
// TIMEOFF_EMAIL_TO_OWNER_ONLY comment) — exercising the real preference-resolution path end to
// end now means nothing has to change here when the owner-only gate is lifted, only the
// recipient address does.
export function usesPersonalEmailPrefs(row) {
  return row?.type === 'time_off' && !!row?.target_user_ids?.length;
}

// prefsByUserId: same Map shape as filterByPersonalPushPrefs(). TimeOffProfileScreen's own
// useState default is {push:true,email:true,digest:false}, so only an EXPLICIT email:false is a
// real opt-out — a user with no saved prefs row yet still counts as eligible.
export function filterByPersonalEmailPrefs(userIds, prefsByUserId) {
  return new Set([...userIds].filter(id => prefsByUserId.get(id)?.email !== false));
}

// ── Time Off email recipient gate (readiness audit B5, 2026-12-19) ──────────────────────────────
// Until now every Time Off email went to ONE hardcoded owner address (index.ts's old
// TIMEOFF_EMAIL_TO_OWNER_ONLY constant): approvers and requesters got nothing, and the owner got
// one email per event. This resolves the recipient from a SETTING instead -- Edge Function secrets,
// read per request (Deno.env.get, not a module-level constant) so the owner can switch modes with
// `supabase secrets set` and no code change:
//   TIMEOFF_EMAIL_MODE        'owner_only' (default, today's behaviour) | 'recipient'
//                             Anything else -- unset, a typo -- falls back to owner_only (fail safe).
//   TIMEOFF_EMAIL_OWNER       owner address used in owner_only mode (default: the old constant).
//   TIMEOFF_EMAIL_ALLOWLIST   optional, comma-separated. In recipient mode ONLY these addresses are
//                             ever sent to; anyone else is skipped. This is what makes a
//                             one-throwaway-recipient test possible while real employees exist.
//   TIMEOFF_EMAIL_APPROVER    'on' (default) | 'off'. 'off' = the "New time off request to review"
//                             event stays in-app (bell + push) and is not emailed; requesters'
//                             approved/denied emails are unaffected.
// Nothing here sends anything: it only decides WHO, as a pure function the Vitest suite can run.
export const DEFAULT_TIMEOFF_EMAIL_OWNER = 'fletcher.reaves@mcreaves.com';

const _emailOk = e => typeof e === 'string' && /^[^\s@<>",;]+@[^\s@<>",;]+\.[^\s@<>",;]+$/.test(e.trim());
const _norm = e => String(e || '').trim().toLowerCase();

export function readTimeOffEmailConfig(env = {}) {
  const get = k => (typeof env.get === 'function' ? env.get(k) : env[k]);
  const mode = _norm(get('TIMEOFF_EMAIL_MODE')) === 'recipient' ? 'recipient' : 'owner_only';
  const owner = _emailOk(get('TIMEOFF_EMAIL_OWNER')) ? _norm(get('TIMEOFF_EMAIL_OWNER')) : DEFAULT_TIMEOFF_EMAIL_OWNER;
  const raw = String(get('TIMEOFF_EMAIL_ALLOWLIST') || '').split(',').map(_norm).filter(Boolean);
  const allowlist = raw.length ? new Set(raw.filter(_emailOk)) : null; // null = no restriction
  const approverEmail = _norm(get('TIMEOFF_EMAIL_APPROVER')) !== 'off';
  return { mode, owner, allowlist, approverEmail };
}

// 'approver' = the "New time off request to review" event (the only one carrying payload.requestId,
// see notifyTimeOffEvent's own header); everything else (approved/denied/reopened, announcements)
// is addressed to the person it is about.
export function timeOffEmailAudience(row) {
  return row?.payload?.requestId ? 'approver' : 'person';
}

// Which address each person's email goes to. Approver emails go to the work address when one is saved (owner, 2026-12-30:
// "make the approval emails go to everyones work email"); everything about someone's OWN time off stays with the address
// they sign in with, and so does an approver with no work address. people: profiles rows (id, email, work_email).
export function timeOffAddressFor(person, audience) {
  return audience === 'approver' && _emailOk(person?.work_email) ? _norm(person.work_email) : (person?.email || '');
}
export function timeOffAddressBook(row, people) {
  const audience = timeOffEmailAudience(row);
  return new Map((people || []).map(p => [p.id, timeOffAddressFor(p, audience)]).filter(([, addr]) => addr));
}

// recipientIds: user ids that already passed the per-user email opt-out (filterByPersonalEmailPrefs).
// emailByUserId: Map<userId, address>, from timeOffAddressBook. Returns { to: string[], skipped: {...counts only} }.
//   owner_only: [owner] once per event when anyone is eligible -- byte-for-byte today's behaviour.
//   recipient : each eligible recipient's own address, de-duplicated, one message each (never a
//               shared To line), minus anyone not on the allowlist (when one is set) or with no
//               valid address on file.
export function planTimeOffEmails({ row, recipientIds, emailByUserId, config }) {
  const skipped = { noAddress: 0, notAllowlisted: 0, approverEmailOff: 0 };
  const ids = [...(recipientIds || [])];
  if (!ids.length) return { to: [], skipped, mode: config.mode };
  if (timeOffEmailAudience(row) === 'approver' && !config.approverEmail) {
    skipped.approverEmailOff = ids.length;
    return { to: [], skipped, mode: config.mode };
  }
  if (config.mode === 'owner_only') return { to: [config.owner], skipped, mode: config.mode };
  const to = [], seen = new Set();
  for (const id of ids) {
    const addr = _norm(emailByUserId?.get(id));
    if (!_emailOk(addr)) { skipped.noAddress++; continue; }
    if (config.allowlist && !config.allowlist.has(addr)) { skipped.notAllowlisted++; continue; }
    if (seen.has(addr)) continue;
    seen.add(addr); to.push(addr);
  }
  return { to, skipped, mode: config.mode };
}

// row.detail can carry real free-text user input (e.g. decideTimeOffRequest()'s own denial-reason
// `comment`, src/lib/supabase.js) — never splice it into HTML unescaped, same discipline
// supabase/functions/equipment-survey/index.ts's own escapeHtml() already established for this
// repo's other hand-built Resend HTML (that file's precedent this module's own header comment
// already cites for the request-shape mirroring).
function escapeHtml(s) {
  return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

// Plain {subject, html} email body for a Time Off lifecycle notification. Deliberately NOT
// resend-notify.mjs's richly-templated EOM-digest HTML — a Time Off event has no class-status
// table or FOB breakdown to render, just a title/detail and a link back into the app. Reuses
// buildPushUrl() rather than re-deriving the same link-building logic a third time.
// Time Off emails carry the Time Off name, not Meridian (owner, 2026-12-21: Time Off only people should see "Time
// Off" instead of "Meridian"). The detail's lines ("\n"-separated, built by engine/time-off.js's
// timeOffNoticeDetail) each get their own line.
export const TIME_OFF_FROM_NAME = 'Time Off';
export function emailFromName(row) { return row?.type === 'time_off' ? TIME_OFF_FROM_NAME : 'Meridian'; }
// Approve and Deny buttons on an approver's email (owner, 2026-12-29). Only approver notices carry payload.requestId. A
// button opens that request in the app with a confirm popup and decides nothing by itself: mail scanners open links on
// their own, and the app's sign-in and approval rules still apply. Table cells, because Outlook ignores padding on links.
export const TIME_OFF_EMAIL_ACTIONS = ['approve', 'deny'];
function decisionButtonsHtml(url) {
  const cell = (act, label, color) => `<td style="background:${color};border-radius:8px"><a href="${escapeHtml(`${url}&act=${act}`)}" style="display:inline-block;padding:12px 26px;color:#ffffff;font-weight:700;font-size:15px;text-decoration:none">${label}</a></td>`;
  return `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:4px 0 10px"><tr>${cell('approve', 'Approve', '#1a7f37')}<td style="width:12px"></td>${cell('deny', 'Deny', '#b3261e')}</tr></table>
<p style="margin:0 0 14px;color:#777;font-size:12.5px;line-height:1.5">You confirm on the next screen. A denial asks for a reason, which the employee sees.</p>
`;
}
export function buildEmailContent(row, appUrl) {
  const url = buildPushUrl(row, appUrl);
  const timeOff = row?.type === 'time_off';
  const title = escapeHtml(row?.title || (timeOff ? 'Time Off' : 'Meridian'));
  // A formatted announcement (payload.formattedBody, set by createTimeOffAnnouncement when the
  // message uses **bold**/bullets/links) renders through the shared formatter; everything else
  // keeps the plain, escaped detail. row.detail always holds the plain-text version, so the bell
  // and device notifications never show markup.
  const formatted = typeof row?.payload?.formattedBody === 'string' && row.payload.formattedBody.trim()
    ? formatToHtml(row.payload.formattedBody, { pStyle: 'margin:0 0 14px;color:#555;line-height:1.5' }) : '';
  const detail = escapeHtml(row?.detail || '').replace(/\r?\n/g, '<br>');
  const body = formatted || (detail ? `<p style="margin:0 0 14px;color:#555;line-height:1.5">${detail}</p>` : '');
  const html = `<div style="font-family:-apple-system,Segoe UI,Arial,sans-serif;font-size:14px;color:#222;max-width:480px">
<p style="margin:0 0 10px;font-weight:700;font-size:16px">${title}</p>
${body}
${timeOff && row?.payload?.requestId ? decisionButtonsHtml(url) : ''}<p style="margin:0"><a href="${url}" style="color:#0a66c2">${timeOff ? 'Open Time Off' : 'Open in Meridian'}</a></p>
</div>`;
  // subject stays the raw (unescaped) title -- a mail header/JSON string field, not HTML, so
  // HTML-escaping it would literally show "&amp;" etc. in the subject line.
  return { subject: row?.title || 'Meridian', html };
}

// The push payload's deep-link URL. Same {title,body,url} shape
// scripts/lib/app-notification-delivery.mjs's own buildPushPayload()/appNotificationUrl() build
// (not imported directly — this file avoids that one's own top-of-file imports of
// webpush-notify.mjs/resend-notify.mjs, which pull in the Node-only `web-push` package and
// Node-only secret reads that don't resolve the same way under Deno), plus one addition: Task 3's
// "new pending request" deep link — appends a `req=<requestId>` param (from the row's own
// `payload.requestId`, set by notifyTimeOffEvent() only for the "New time off request to review"
// event) so the push opens straight on the request the approver needs to act on. Picked up by
// src/app/App.js's `timeOffReqId` raw-query-param reader and threaded down to
// ApprovalsTab's `highlightRequestId` prop — see both of those for the read side.
export function buildPushUrl(row, appUrl) {
  const base = row?.link ? `${appUrl}/?panel=${encodeURIComponent(row.link)}` : appUrl;
  const reqId = row?.payload?.requestId;
  return reqId ? `${base}&req=${encodeURIComponent(reqId)}` : base;
}

export function buildPushPayload(row, appUrl) {
  return { title: row?.title, body: row?.detail || '', url: buildPushUrl(row, appUrl) };
}

// email_log.kind for an app_notifications row (Time Off communication console, 2026-12-22): an announcement email
// (createTimeOffAnnouncement sets payload.announcementId), any other Time Off event, or a non-Time Off notice.
export function emailLogKindFor(row) {
  if (row?.payload && row.payload.announcementId) return 'announcement';
  return row?.type === 'time_off' ? 'time_off_notice' : 'notice';
}
