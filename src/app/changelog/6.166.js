// @ts-nocheck
export default {version:'6.166', date:'2026-12-16', headline:'New sign-ups now see a short account setup page until an administrator assigns their role.', changes:[
  'New sign-ups (role "manager", the default) now see only an Account Setup page: "Your account is being set up. An administrator is '
  + 'assigning your role and stores. You will get access to your panels as soon as that is done." with their name, email and current role, '
  + 'who to ask (their supervisor or the app owner) and a Sign out button. No Time Off until it is granted, no Help, no data tile, no store list. '
  + 'Owner decision 2026-12-15; no live profile has this role today, so nobody is affected yet.',
  'How: a new lazy panel (account-setup, bundle B24, which is the only bundle manager holds) and a shell branch that renders it INSTEAD of the '
  + 'sidebar, topbar and Home when it is the viewer\'s whole visible surface (same mechanism as the Time-Off-only shell). A per-person Time Off '
  + 'ALLOW still works exactly as before: that person gets the Time Off shell, and an older Time-Off-only lockdown with no row for the new page '
  + 'still resolves to Time Off only.',
  'The role explainer and the manager role description now say the same thing. The zero-gain rule needs no exception: the page is visible to '
  + 'every role in the legacy model, so it is a gain for nobody (counts are +1 across the board).',
  'Security: an admin assigning a person a role or stores now also gives a tenant-less sign-up the admin\'s own tenant (never overwriting an existing '
  + 'one), in Admin > Users (role, stores), Bulk Import and Time Off > Role & Stores. This lets the database stop giving uninvited sign-ups a tenant at '
  + 'all. A profile whose stores are the zero-store marker now reads "No stores assigned yet" in Settings and What You Can Do.',
  'Review rework: the new-sign-up role now fails closed even when the database cannot be read (a tenant-less sign-up cannot read org_config, so '
  + 'it runs on the built-in roles): manager is the Account Setup page only, and a saved manager list with no bundles, or still on the old '
  + '"Time Off + Help" bundles, is brought to it on load. Time Off grants, access overrides and invites for an email that already has an account '
  + 'now also give a tenant-less person the admin\'s tenant (or apply the role/stores to the existing account instead of staging an invite nobody '
  + 'will read). The zero-store marker never shows raw anywhere (Users list, person card, store picker, role editor, Time Off) and an empty save '
  + 'can no longer widen a zero-store person to all stores. An admin using "View as Manager" gets the normal shell with its exit, not the splash.',
]};
