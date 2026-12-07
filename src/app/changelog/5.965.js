// @ts-nocheck
export default {version:'5.965', date:'2026-12-07', changes:[
  'Time Off: real per-user EMAIL delivery, following the same-day push dispatch. The domain ' +
  'blocker that left email stubbed is resolved -- the owner verified a dedicated ' +
  'notify.meridianbi.app sending subdomain in Resend, and scripts/lib/resend-notify.mjs\'s ' +
  'RESEND_FROM now uses it (swapped off Resend\'s shared onboarding@resend.dev sender) for every ' +
  'Resend-backed send in the app, not just Time Off.' +
  '\n\n' +
  'supabase/functions/send-push (the same client-callable Edge Function the push dispatch added) ' +
  'now also sends email in the same invocation: supabase/functions/send-push/push-targets.js ' +
  'gained usesPersonalEmailPrefs()/filterByPersonalEmailPrefs() (mirroring the push-side helpers ' +
  'exactly, for the "Email reminders" toggle instead of "Push notifications on this device") and ' +
  'buildEmailContent() (a plain title/detail/deep-link body, reusing the same buildPushUrl() the ' +
  'push payload already builds). index.ts resolves both channels\' per-recipient preferences off ' +
  'one user_settings read and sends email via a plain fetch to the Resend API (that file is ' +
  'Node-only and can\'t be imported into Deno, so the request shape is hand-mirrored, same ' +
  'precedent supabase/functions/equipment-survey/index.ts already set).' +
  '\n\n' +
  '⚠️ Owner-directed safety gate, added mid-dispatch: no one but the owner is actually using the ' +
  'app yet, so every Time Off email currently lands in the OWNER\'S OWN inbox ' +
  '(fletcher.reaves@mcreaves.com), regardless of which employee the notification is actually ' +
  'about -- never a real employee address. The real per-recipient preference check still runs ' +
  'end to end (an employee who turned email off still gets nothing sent on their behalf); only ' +
  'the final send address is temporarily hardcoded (send-push/index.ts\'s ' +
  'TIMEOFF_EMAIL_TO_OWNER_ONLY), a one-line change to lift once other users are onboarded.' +
  '\n\n' +
  'Not independently deploy-verified this session (no supabase CLI access in this sandbox, same ' +
  'limitation as the push half of this feature) -- send-push deploy + RESEND_API_KEY as an Edge ' +
  'Function secret (a separate store from the GitHub Actions secret of the same name) are both ' +
  'still owner follow-ups. Full writeup: memory/finding-timeoff-email-delivery-2026-12-07.md.',
]}
