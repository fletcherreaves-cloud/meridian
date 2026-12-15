// @ts-nocheck
export default {version:'6.162', date:'2026-12-16', changes:[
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
]};
