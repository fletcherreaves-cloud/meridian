// @ts-nocheck
export default {version:'6.172', date:'2026-12-16', headline:'Profile reads no longer touch the Time Off PIN columns, and a sign-up with no role yet is handled everywhere.', changes:[
  'Owner ask (2026-12-16): the "profiles: tenant read" policy lets any signed-in user read every profile, authenticated still has SELECT on timeoff_pin_hash, and an uninvited '
  + 'account still gets the manager role. The database half (supabase/schema-rls-hardening-d-2026-12-16.sql, NOT yet applied) is run by the coordinator after this code is '
  + 'deployed; this change is the code that is safe both before and after it. Nothing a signed-in person sees changes today.',
  'Column privileges: once the migration runs, authenticated can read every profiles column except the three PIN columns, so a browser select of everything fails with 42501. The one '
  + 'browser read that did that, Admin > Users (select *), now names its columns (ADMIN_USER_PROFILE_COLUMNS in src/lib/profile-columns.js); every other profiles read in the app '
  + 'already named its columns and none names a PIN column. A static test over every src file fails the suite if one is added. Service-role edge functions and scripts are unaffected.',
  'No role yet: a profile with role NULL is treated as the sign-up role on the client (roleAfterProfileRead), so it gets the Account Setup splash with no panels and no data, exactly '
  + 'like a manager today; permissions and panel checks fail closed on a null role. Admin > Users shows such a person as "No role yet - assign one" instead of as Manager (which also '
  + 'meant picking Manager could never fire), and any role, Manager included, can be assigned and adopts the tenant. The Time Off roster keeps listing them (it listed them as manager).',
  'Time Off: with profiles scoped to your own row and your stores, an approver you cannot read (for example someone with no store list) used to show as "Unassigned" in the request '
  + 'form\'s approval preview. It now reads "Assigned approver"; "Unassigned" is kept for a step with genuinely nobody wired up.',
  'SAGE (supabase/functions/sage-chat/scope.js, NOT deployed here): a profile whose store list is NULL or empty is now zero stores for every role except admin and owner, matching '
  + 'public.my_locs() after the change. It used to be "all stores" for any known role. A restricted admin/owner (a real store list) is unchanged.',
  'Known follow-ups, for the owner: Admin > Users still labels a blank store list "blank = all", which is no longer true for a non-admin/owner once my_locs() changes; the '
  + 'Projection Owners picker (a non-admin owner granting access) will list only people at their own stores; Time Off\'s approver snapshot role falls back to manager for an unreadable approver.',
]};
