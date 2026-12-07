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
export function buildEmailContent(row, appUrl) {
  const url = buildPushUrl(row, appUrl);
  const title = escapeHtml(row?.title || 'Meridian');
  const detail = escapeHtml(row?.detail || '');
  const html = `<div style="font-family:-apple-system,Segoe UI,Arial,sans-serif;font-size:14px;color:#222;max-width:480px">
<p style="margin:0 0 10px;font-weight:700;font-size:16px">${title}</p>
${detail ? `<p style="margin:0 0 14px;color:#555">${detail}</p>` : ''}
<p style="margin:0"><a href="${url}" style="color:#0a66c2">Open in Meridian</a></p>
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
