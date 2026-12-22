# Invite Status: "accepted" must mean signed in (2026-12-22, v6.302)

Measured live: all 258 pending_invites rows had invited_at and consumed_at null before the Dec 23
test invite. Reading the code path: sendStagedInvite -> sendInviteLink -> invite-ensure-user calls
auth.admin.createUser BEFORE the magic link goes out, and handle_new_user stamps
pending_invites.consumed_at on that insert. So consumed_at = "account created at send", not
"person clicked the link". The old inviteAcceptanceReport used consumedAt for "accepted", which
would have shown every invite as Accepted the moment the first wave went out.

Fix: accepted = a real last login (time-off-last-logins). consumed_at is kept as
accountCreatedAt. Other code that uses consumedAt as "sent / account exists" (bulk-import ready vs
already-sent, staged-invite matchers) is correct as is.

Also shipped: inviteStatusByGroup (store / patch via supervisorOf), and Re-invite per person and
per group through sendStagedInvites (fresh 7-day link, invited_at reset). Admin-only (scopeLock null).
Caveat: if time-off-last-logins fails, lastLogins is {} and everyone reads as not signed in.
