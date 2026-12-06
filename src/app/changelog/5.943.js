// @ts-nocheck
export default {version:'5.943', date:'2026-12-06', changes:[
  'Time Off Profile screen: the two deliberately-stubbed controls from tonight\'s build are now ' +
  'built out. Change sign-in email is REAL -- calls the actual supabase.auth.updateUser({email}) ' +
  '(the same real Supabase auth call AuthGate.js\'s password screens already use), handles the ' +
  'real error cases (invalid format, already-in-use, rate limiting) via a shared friendlyAuthError ' +
  'mapping (extracted to src/lib/auth-errors.js so this didn\'t have to statically import ' +
  'AuthGate.js\'s whole dependency tree), and shows a "check your inbox" state once Supabase sends ' +
  'its own confirmation email -- no parallel confirmation mechanism built.',
  'Notification preferences are persisted for real now -- a user_settings row ' +
  '(\'timeoff_notif_prefs\'), via the same pushBlob/hydrateBlob cross-device cloud mirror SAGE\'s ' +
  'thread state and Model Assignment already use, not localStorage-only.',
  'In-app bell delivery for Time Off events is REAL and wired: submitting a request notifies the ' +
  'first approver, approving/denying notifies the requester, and an hourly escalation notifies the ' +
  'new approver -- each a personal, ONE-recipient app_notifications row (target_user_ids), not a ' +
  'tenant-wide broadcast. This required fixing a real, pre-existing gap: the bell used to render ' +
  'every app_notifications row to every signed-in user regardless of targeting, which is fine for ' +
  'a broadcast alert (Movers, panel-ownership) but would have shown one employee\'s leave decision ' +
  'to everyone -- NotificationBell and loadAppNotifications/countUnreadAppNotifications now filter ' +
  'by isNotificationForUser() (src/engine/app-notifications.js), narrowing only, never widening, ' +
  'so every existing broadcast producer is unaffected.',
  'Deliberately NOT wired tonight, flagged for an explicit owner decision rather than improvised: ' +
  'real device push and real per-employee email for these events. Both toggles are saved and ' +
  'ready, but this app\'s existing push (web-push/VAPID) and email (Resend) integrations are ' +
  'server-side-only (no client-callable entry point exists) and built for ONE-recipient broadcast ' +
  '(push targeting only reads target_roles, not target_user_ids yet; email always sends to one ' +
  'hardcoded owner address on Resend\'s unverified shared sender domain, which cannot reach an ' +
  'arbitrary employee\'s inbox at all until a real sending domain is verified). Reaching a named ' +
  'employee on either channel needs a provider/architecture decision, not an execution detail.',
]};
