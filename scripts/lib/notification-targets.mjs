// scripts/lib/notification-targets.mjs — pure target-resolution logic for app_notifications push
// delivery (2026-12-07, Time Off per-user push dispatch). Pulled out of
// scripts/lib/app-notification-delivery.mjs's own subscriptionsFor() so the SAME precedence rule
// can also be used by supabase/functions/send-push/push-targets.js (the new client-callable Edge
// Function) without duplicating it a second time and risking the two drifting apart.
//
// Zero imports, zero Node/npm-specific APIs -- deliberately, so this resolves identically as a
// plain relative import under BOTH runtimes (Node, via this file's own .mjs extension; Deno, via
// supabase/functions/send-push/push-targets.js's relative import of it). Deno CAN resolve a
// relative import reaching outside supabase/functions/ as long as the target has no bare/Node-only
// specifiers of its own -- confirmed working precedent: supabase/functions/sage-chat/index.ts's own
// header comment on importing src/engine/eom-ledger-baseline.js. app-notification-delivery.mjs
// itself is NOT safe to import from Deno (its top-of-file imports pull in webpush-notify.mjs's bare
// `'web-push'` specifier and resend-notify.mjs's Node-only secret reads) -- this file exists
// specifically so the shared piece is the part with none of that baggage.
//
// Precedence when a row carries BOTH target_user_ids and target_roles: target_user_ids wins
// outright, target_roles is only consulted when target_user_ids is absent/empty, and neither
// present means broadcast (every pre-2026-11-07 producer's unchanged behavior). This mirrors
// src/engine/app-notifications.js's isNotificationForUser() -- the in-app bell's own reconciliation
// of the two fields for a personal (Time Off) row -- rather than inventing a second rule (e.g.
// "union") for the push channel. A personal event must reach ONLY the people it's personally
// targeted at, never widened by an incidentally-also-set target_roles.

/**
 * Given a notification row and the tenant's profiles, returns the Set of eligible user ids, or
 * `null` to mean "broadcast -- every subscription qualifies, don't filter by user at all" (the
 * original, pre-targeting behavior every non-targeted producer still relies on).
 * `profiles` is only read for the target_roles branch (role + accessible_locs join) -- pass `null`
 * safely when the caller already knows target_user_ids is set and never fetched profiles.
 */
export function resolveTargetUserIds(row, profiles) {
  if (row?.target_user_ids?.length) return new Set(row.target_user_ids);
  if (!row?.target_roles?.length) return null;
  return new Set(
    (profiles || [])
      .filter(p => row.target_roles.includes(p.role) && (p.accessible_locs == null || (row.loc != null && p.accessible_locs.includes(row.loc))))
      .map(p => p.id)
  );
}

/**
 * Filters a list of push_subscriptions-shaped rows ({user_id, ...}) down to the given eligible
 * user id Set. `eligibleUserIds === null` means broadcast -- every subscription passes through
 * unchanged, matching resolveTargetUserIds()'s own null convention above.
 */
export function filterSubscriptionsByUserIds(subs, eligibleUserIds) {
  if (eligibleUserIds === null) return subs || [];
  return (subs || []).filter(s => eligibleUserIds.has(s.user_id));
}
