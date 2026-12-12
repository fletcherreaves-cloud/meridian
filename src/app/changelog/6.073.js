// @ts-nocheck
export default {version:'6.073', date:'2026-12-12', changes:[
  'Security fix: admin_force_relogin() denied a disabled or merged account\'s still-unexpired '
  + 'JWT only sometimes. get_my_role() correctly returns NULL for a disabled/merged profile, but '
  + 'the function\'s non-admin fallback branch re-read that same profile row\'s person/'
  + 'accessible_locs and walked the staff_assignments oversight graph with it anyway, with no '
  + 'disabled_at/merged_into check of its own -- so a disabled or merged account that used to '
  + 'oversee a store or a person could still force-relogin them. Reproduced live with throwaway '
  + 'rows (rolled back, no data retained) before and after the fix. Follow-up to the profile-merge '
  + 'dispatch\'s own flagged "same gap" note -- the exact mechanism turned out to differ from that '
  + 'dispatch\'s merge_profiles()/undo_profile_merge() bug (there, a NOT-IN check inside a raise '
  + 'skipped the raise on NULL; here, an IN-check correctly took the else branch, which was itself '
  + 'too permissive), but the practical fix is the same shape: deny outright the moment caller_role '
  + 'is NULL, before any fallback runs. No change for any enabled, unmerged caller.',
  'supabase/schema-force-relogin-null-role-fix-2026-12-12.sql, run live. New PGlite probe script '
  + '(scripts/force-relogin-null-role-probe.mjs, no live credentials) reproduces both the bypass '
  + 'and the fix, and confirms legitimate oversight access and the admin/owner path are unaffected.',
]};
