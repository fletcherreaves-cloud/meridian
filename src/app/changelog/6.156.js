// @ts-nocheck
export default {version:'6.156', date:'2026-12-15', changes:[
  'Security: the real GM / supervisor / operator / leadership work email addresses are out of the public '
  + 'repo. contact-directory.js keeps the roster of NAMES and the routing logic; every address now lives in '
  + 'a new admin-only table, org_contact_directory (tenant_id + RLS: SELECT for admin/owner only, no client '
  + 'writes, anon revoked). Scripts read it with the service role; the browser reads it with the signed-in '
  + 'admin/owner session (App.js, after the profile role resolves). Other roles never request it.',
  'Nothing fails silently when the table is empty or unreachable. getReportRecipients() / '
  + 'resolveDigestRecipients() drop blank entries (never return [""]); contactDirectoryHealth() says exactly '
  + 'why (unloaded / no-client / restricted / empty / error / loaded, plus which roster entries lack an '
  + 'address). The EOM digest and Spot-Check Ruler digest log a GitHub ::error:: and exit non-zero (so '
  + 'sync-failure-watch alerts) when nothing resolved; the owner-only-gated copy still sends but carries a red '
  + '"Recipient directory problem" block; with the gate lifted, zero recipients now returns FAILED instead of '
  + 'the old silent success; the EOM digest modal shows a banner instead of an empty list.',
  'Deploy order matters: run supabase/schema-org-contact-directory-2026-12-15.sql, then '
  + 'scripts/seed-org-contact-directory.mjs with the local seed file, THEN merge. Merged first, the digests '
  + 'report the directory UNAVAILABLE and exit red (the owner copy still sends); no panel breaks.',
  'Tests now use reserved .test addresses (src/__tests__/fixtures/fake-contact-directory.js). New guards: a '
  + 'tree scan that fails on any real work-domain address in src/, scripts/, supabase/, memory/ or .github/, '
  + 'and empty-vs-populated digest tests that fail if the loader, the loud report or the exit code is reverted. '
  + 'Memory notes carry placeholders. No live DB calls were made preparing this.',
]};
