// @ts-nocheck
// Browser-side `profiles` reads must name their columns. Owner ask 2026-12-16 (RLS hardening D): `authenticated` loses table-level
// SELECT on public.profiles and keeps column-level SELECT on every column EXCEPT the three Time Off PIN columns, so a browser
// `select('*')` -- or any select that names one of them -- fails outright with 42501 (permission denied), for admin/owner too.
// The PIN is only ever read/written through the SECURITY DEFINER has_timeoff_pin / set_timeoff_pin / verify_timeoff_pin functions.
// supabase/schema-rls-hardening-d-2026-12-16.sql is the migration; service-role edge functions and scripts are unaffected.

// Never selectable by a browser client. Keep in sync with the migration's exclusion list.
export const PROFILE_PIN_COLUMNS = ['timeoff_pin_hash', 'timeoff_pin_fail_count', 'timeoff_pin_locked_until'];

// What the Admin > Users tab (and the things it hands rows to: the profile report, Possible Duplicates, Bulk Import) reads off a
// profile. Replaces the old `select('*')`. Every name here is already selected somewhere else in the app, so each exists live.
export const ADMIN_USER_PROFILE_COLUMNS = 'id, name, email, role, accessible_locs, person, position_tag, created_at, merged_into, disabled_at';
