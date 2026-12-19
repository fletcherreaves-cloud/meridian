# Time Off admins who aren't admin/owner couldn't see the people they manage (2026-12-19)

Owner reports, same staging session: "why can't [the Time Off super admin] see [the bulk uploads]",
"fix that role permission as she is who is managing this", "Brad and Hugh on sync exceptions will not
let us dismiss".

## Measured (Management API, JWT-claim simulation inside a rolled-back transaction)

Before, the Time Off super admin (role office_staff, 27 stores) read:
- pending_invites 0 of 62 (policy allowed admin/owner only)
- lifelenz_employee_roster 0 of 2105 (restrictive role policy: admin/owner/vp/do, because of pay_rate)
- org_email_directory 0 of 79 (read policy lists admin/owner/vp/do/om/area_supervisor, not office_staff)
- lifelenz_employee_contact 1967, lifelenz_roster_status_changes 512 (the gaps are closed store 18213; fine)

The Users list is built from profiles + the LifeLenz roster (buildEligibleRoster), never from staged
invites, so an empty roster read means an almost empty Users list.

## Fixed (all four parts LIVE 2026-12-19)

1. pending_invites "time off admins" policy -- LIVE 2026-12-19. Verified: super admin 62, store-scoped
   Time Off admin (3 stores) 5, admin 62. Probe inserts (rolled back): super admin staging sm_am_dm allowed,
   staging owner refused (42501), store-scoped admin staging gm at an own store allowed. 0 probe rows left.
2. org_email_directory read for Time Off admins; 3. time_off_roster_directory() pay-free function
   (no pay_rate, termination_reason, termination_date); 4. dismissal store-scope rule allows loc '' for
   super admins. Parts 2-4 are in supabase/schema-timeoff-admin-roster-access-2026-12-19.sql; the app
   change (loader fallback) is harmless before they run (the function call fails soft to []).

## Brad/Hugh dismissal bug (two causes)

District-level people held by name in staff_assignments (target_type 'person') have loc null.
- Match side compared `${row.loc}:${key}` = 'null:Name'; save side stored loc ''. A saved dismissal
  never cleared the row. Fixed with exceptionDismissKey/exceptionDismissLoc in src/engine/time-off.js,
  used on both sides. (unpadLoc is parseInt-based and returns 'NaN' for '', so it is not used here.)
- The restrictive store-scope policy refused loc '' for anyone with a store list (the super admin), and
  the dismiss button ignored the error. Measured: rolled-back insert of loc '' as the super admin -> 42501;
  as admin -> saved. The button now alerts on a refused save.

Test: src/__tests__/timeoff-admin-roster-dismiss-2026-12-19.test.js (fails on the old match code).

## Parts 2-4 live (2026-12-19, owner-approved run)

time_off_roster_directory(): super admin 2090 (2105 minus 15 closed-store rows), store-scoped Time Off admin
272 (3 stores), admin 2105 (direct read unchanged), GM without Time Off admin 0, anon "permission denied".
org_email_directory: super admin 79, store-scoped admin 79, GM 0. No-store dismissal (rolled back): super
admin saved; store-scoped Time Off admin refused (42501), by design. 0 probe rows left.
