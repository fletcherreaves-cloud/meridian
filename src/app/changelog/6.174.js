// @ts-nocheck
export default {version:'6.174', date:'2026-12-16', headline:'Invites now create the new account on the server, so open sign-up can be switched off.', changes:[
  'Owner ask: "Build server-side invites so open sign-up can be switched off." Until now the admin\'s browser created each invitee\'s account itself, which only works while '
  + 'anyone on the internet can also create an account for themselves. A new Edge Function, invite-ensure-user, now creates the account on the server and only for an '
  + 'email that already has a staged role and store scope; the browser then sends the sign-in link for an account that already exists.',
  'Who may use it: an admin, an owner or a Time Off admin, signed in. A staged invite must exist for that exact email and not be used yet, otherwise nothing is created. '
  + 'The function never sends email; the link is still sent by the same sign-in call as before. The staged role, stores and position tag are still applied in the same step.',
  'All four invite buttons use it: Admin > Users invite, Bulk Import send, the Time Off roster invite and Add User Manually. If the function is not deployed yet they fall '
  + 'back to the old single call, so nothing breaks while it rolls out; any other failure sends nothing and shows the reason.',
  'Switching sign-up off itself is a separate, reversible setting in Supabase Auth and is not part of this change. New tests: the gate, the helper and every call site.',
]};
