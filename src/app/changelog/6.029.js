// @ts-nocheck
export default {version:'6.029', date:'2026-12-10', changes:[
  'Fixed a live bug blocking real user onboarding: supabase/functions/auth-send-email/index.ts ' +
  '(the custom GoTrue "Send Email" hook, live since 2026-12-09) hardcoded Resend\'s own sandbox ' +
  'test sender (onboarding@resend.dev) instead of the real verified domain ' +
  '(notifications@notify.meridianbi.app) scripts/lib/resend-notify.mjs already migrated to on ' +
  '2026-12-07. Resend\'s sandbox sender can ONLY deliver to the Resend account owner\'s own ' +
  'verified email -- every other recipient gets a silent/explicit 403, which is exactly why a ' +
  'real invite (ZuKarr Eaves, zukarreaves@zoho.com) never arrived no matter how many times it was ' +
  're-sent from the in-app wizard. Also fixed the function\'s error-response shape: it returned ' +
  '`{error: "<string>"}` on failure, but Supabase\'s Auth Hook error contract expects `{error: ' +
  '{http_code, message}}` -- with the string shape, GoTrue could not extract any real message from ' +
  'a hook failure, which is why the actual Resend rejection surfaced to the signed-in client as the ' +
  'opaque, contentless "Could not send invite: {}" instead of a real reason. Deployed to ' +
  'production (owner go-ahead) and verified by resending the real invite directly against the Auth ' +
  'API -- HTTP 200 (previously 500), and pending_invites.consumed_at now set, confirming the ' +
  'account was created and role/stores/position tag locked in atomically as designed. ' +
  'The identical sandbox-sender bug also exists in equipment-survey/index.ts (same hardcoded ' +
  'sender, same copy-paste origin) -- NOT fixed here, deliberately: owner wants every other email ' +
  'send restricted until ready to release more broadly, so that fix is written but not deployed, ' +
  'pending a separate go-ahead. ' +
  'Separately, corrected the spelling of ZuKarr Eaves\' name (was "Zükarr", with a diaeresis -- the ' +
  'real spelling, confirmed directly against the owner\'s own invite-wizard entry while sending ' +
  'this exact invite, is "ZuKarr" with a capital K, no diaeresis) across every live-data/test-' +
  'fixture occurrence: src/constants.js\'s supervisorGroups key (district Oklahoma org chart), ' +
  'src/engine/contact-directory.js\'s comments, and 14 test files whose assertions depend on that ' +
  'exact string matching constants.js. Also corrected the live profiles.name value for his new ' +
  'account (had defaulted to "zukarreaves", the email local-part, since no name metadata was sent ' +
  'on the successful resend) to "ZuKarr Eaves" directly via the Supabase REST API. Historical ' +
  'changelog entries (src/app/changelog/5.501.js) were deliberately left with the old spelling -- ' +
  'they describe what was believed true at the time, not a live fact to correct, same standing ' +
  'practice as never rewriting commit history. ' +
  'Full vitest suite green (1091 files / 10348 tests), npm run build clean, eager-payload budget ' +
  'unchanged at 786.55 KB of 850 KB.',
]}
