# Server-side invites -- so open sign-up can be switched off (2026-12-16, v6.174)

Owner ask: "Build server-side invites so open sign-up can be switched off." Owner also said, mid-build: "do not send though" -- read as: send no invite emails / magic links while building or testing. Nothing was sent; the only live probes (none yet at time of writing) create and delete throwaway `@example.invalid` auth users through the admin API, which sends no mail.

## The problem measured
Open sign-up (`disable_signup=false`) lets any email create its own account. Turning it off breaks invites, because all four invite buttons called `supabase.auth.signInWithOtp({email})` from the admin's browser, and that call is what CREATED the invitee's auth user (and fired `handle_new_user()`, which consumes the staged `pending_invites` row). With sign-up off that call fails ("Signups not allowed for otp"). `AuthGate.js` sign-in already passes `shouldCreateUser:false`, so existing users are unaffected either way.

## What changed
- `supabase/functions/invite-ensure-user/` (Edge Function; pure gate logic in `gate.js` so the tests import the same code): verifies the caller's JWT, requires admin/owner or a Time Off admin, requires an UN-CONSUMED `pending_invites` row for that exact email (or an already-existing account), then `auth.admin.createUser({email, email_confirm:true, user_metadata:{name}})`. It sends no email. Fails closed everywhere.
- `src/lib/invite-send.js` `sendInviteLink(supabase, email, {redirectTo, name})`: calls the function, then `signInWithOtp({shouldCreateUser:false})`. 404 (function not deployed) -> the old single call, so deploy order cannot break invites while sign-up is open. Any other refusal sends nothing.
- Call sites switched: `admin.js` (invite wizard), `bulk-import.js` (Send Selected), `time-off.js` (`inviteFromRoster`, `AddUserManuallyModal`). Seven existing invite tests got a passthrough test double (`src/__tests__/helpers/invite-send-passthrough.js`).
- Tests: `dispatch-server-side-invites-2026-12-16.test.js` (gate, helper incl. refusal paths, call-site source check, function never mails).

## NOT done (needs the owner's go)
1. Deploy: `supabase functions deploy invite-ensure-user --no-verify-jwt --project-ref "$SUPABASE_PROJECT_REF" --yes` (after this is merged).
2. Flip `disable_signup` to `true` in Supabase Auth (Management API `config/auth`) -- reversible instantly, but it changes who can get in, so verify first: after the function is deployed and the client is on production, stage one invite for a throwaway address and confirm the account appears with the right role BEFORE switching sign-up off. Do not test with a real person's email (no mail should go out).
3. Magic-link login for ALREADY-invited users is unaffected by switching sign-up off.
