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
