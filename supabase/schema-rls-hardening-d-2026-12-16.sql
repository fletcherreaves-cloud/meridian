-- ============================================================================================================
-- RLS hardening D -- profiles read scope, PIN column privileges, unassigned sign-up role   (2026-12-16)
--
--   *** NOT YET APPLIED when this PR opened (dry-run verified, rolled back, 2026-12-16; applied live only after this code deployed). *** Written for the coordinator to run AFTER the matching code (this PR) is merged and
--   deployed. Do not run it before: the old admin Users tab does `select('*')` on profiles, which step 2 below
--   turns into a 42501 for every browser session. The code in this PR is safe both before and after.
--
-- Owner ask (verbatim, 2026-12-16):
--   "profiles: the 'profiles: tenant read' policy still lets any signed-in user read every profile, and authenticated
--    still has SELECT on timeoff_pin_hash. Change the read rule to the user's own profile plus profiles at stores they
--    oversee, and revoke column access to timeoff_pin_hash from authenticated."
--   "Sign-up: An uninvited account still gets the manager role, so please give it no role until I assign one."
--
-- Three independent pieces, each idempotent (safe to re-run), in this order:
--   1. profiles read policy       2. column-level SELECT (no PIN columns)       3. handle_new_user() + role nullable
--
-- Measure after applying (real RLS: anon key + a signed-in JWT, never service-role):
--   * a GM reads own row + profiles whose accessible_locs overlap theirs, and nothing else;
--   * `select=timeoff_pin_hash` and `select=*` from `authenticated` both return 42501;
--   * a fresh uninvited sign-up row has role NULL, tenant_id NULL, accessible_locs {__none__}.
--
-- Depends on: public.current_tenant_id(), public.get_my_role(), public.my_locs() (the zero-stripped caller store list;
-- NULL for an unrestricted caller). `my_locs()` returning NO stores for a non-admin/owner whose accessible_locs is NULL/[]
-- is the coordinator's separate change -- this file does not redefine it, and the overlap test below is written so the policy
-- gives the same answer either way (NULL && anything is NULL = no rows).
-- ============================================================================================================

-- ── 1. profiles SELECT: own row, or a profile at a store the caller oversees; admin/owner tenant-wide ───────
-- Replaces "profiles: tenant read" (tenant_id = current_tenant_id() -- every signed-in tenant member read every profile).
-- Left alone on purpose: "profiles_select_own" (own row OR get_my_role()='admin', so an admin can still read a tenant-less
-- new sign-up to assign it) and "admin_write_profiles" (writes). Policies are OR'd, so this one only has to grant the
-- scoped read; it cannot widen anything those two already allow.
--
-- "Overlap": the profile's accessible_locs, zero-stripped, shares at least one store with the caller's my_locs().
-- The '__none__' marker (an unassigned sign-up) is removed first so two zero-store sign-ups never "share" a store.
-- A profile with NULL / empty accessible_locs (an all-stores VP/DO/owner/admin) overlaps nobody, so a GM does not see them;
-- an admin/owner still does through the tenant-wide branch.
drop policy if exists "profiles: tenant read" on public.profiles;
drop policy if exists "profiles: scoped read" on public.profiles;
create policy "profiles: scoped read" on public.profiles
  for select to authenticated
  using (
    id = auth.uid()
    or (
      tenant_id = public.current_tenant_id()
      and (
        public.get_my_role() in ('admin', 'owner')
        or (
          -- wrapped in (select ...) so the caller's store list is an InitPlan evaluated once per statement, not per row
          (select public.my_locs()) is not null
          and (
            select coalesce(array_agg(ltrim(x, '0')), '{}'::text[])
            from unnest(coalesce(accessible_locs, '{}'::text[])) as t(x)
            where x <> '__none__'
          ) && (select public.my_locs())
        )
      )
    )
  );

-- ── 2. Column-level SELECT: authenticated can read every profiles column EXCEPT the three Time Off PIN columns ──
-- timeoff_pin_hash / timeoff_pin_fail_count / timeoff_pin_locked_until are written and compared only inside the
-- SECURITY DEFINER functions has_timeoff_pin / set_timeoff_pin / verify_timeoff_pin, which run as their owner and are
-- unaffected by this. After this step a browser `select('*')` -- or any select naming one of those three -- fails with
-- 42501 (permission denied), for admin/owner too. src/lib/profile-columns.js and the explicit column lists in the app
-- are the code half of this.
--
-- The column list is read from information_schema AT APPLY TIME rather than typed here, so it cannot go stale against
-- the live table. NOTE FOR FUTURE MIGRATIONS: a future column added to public.profiles is NOT readable by `authenticated`
-- until it is granted explicitly (`grant select (new_col) on public.profiles to authenticated;`) -- with table-level
-- SELECT gone there is no default. Table-level INSERT/UPDATE/DELETE are untouched (those are governed by RLS as before);
-- `anon` and service_role are not touched here.
revoke select on public.profiles from authenticated;
do $$
declare
  cols text;
begin
  select string_agg(format('%I', column_name), ', ' order by ordinal_position)
    into cols
    from information_schema.columns
   where table_schema = 'public'
     and table_name = 'profiles'
     and column_name not in ('timeoff_pin_hash', 'timeoff_pin_fail_count', 'timeoff_pin_locked_until');
  if cols is null then
    raise exception 'public.profiles has no readable columns -- refusing to leave authenticated with no SELECT at all';
  end if;
  execute format('grant select (%s) on public.profiles to authenticated', cols);
end
$$;

-- ── 3. Uninvited sign-up: no role until an admin assigns one ────────────────────────────────────────────────
-- profiles.role loses NOT NULL and its default 'manager'. The CHECK constraint (profiles_role_check) already passes NULL
-- (a CHECK is satisfied by an unknown result), and every policy that tests the role -- get_my_role() = 'admin',
-- role in (...) -- is NULL-safe: NULL matches nothing, i.e. fails closed. The client treats a NULL role as the sign-up
-- role (Account Setup splash, no panels, no data); an admin sees "No role yet" in Admin > Users and assigns one, which
-- also adopts the tenant (src/lib/profile-tenant.js).
alter table public.profiles alter column role drop not null;
alter table public.profiles alter column role drop default;

-- handle_new_user(): based on the repo's last definition (schema-pending-invites-staged-grants-2026-12-08.sql) plus the
-- ['__none__'] change the coordinator applied live on 2026-12-15. DIFF THIS AGAINST THE LIVE FUNCTION before running
-- (select pg_get_functiondef('public.handle_new_user()'::regprocedure);) -- anything live that is not here was added since.
--   * INVITED (a matching un-consumed pending_invites row): unchanged. Role = the invite's role (still coalesced to
--     'manager' when the invite carries none, exactly as before -- an invite is the admin's approval), accessible_locs and
--     position_tag from the invite, tenant_id left to the column default (the one tenant), staged grants and consume as before.
--   * UNINVITED: role NULL, tenant_id NULL (every `tenant_id = current_tenant_id()` policy then fails closed), accessible_locs
--     ['__none__'] (my_locs() matches no real store). The tenant is set when an admin assigns the person a role or stores.
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path to 'public', 'pg_temp'
as $body$
declare
  pending public.pending_invites%rowtype;
begin
  select * into pending from public.pending_invites
    where lower(email) = lower(new.email) and consumed_at is null
    order by created_at desc limit 1;

  insert into public.profiles (id, email, name, role, accessible_locs, position_tag, tenant_id)
  values (
    new.id,
    new.email,
    coalesce(new.raw_user_meta_data->>'name', split_part(new.email, '@', 1)),
    case when pending.email is not null then coalesce(pending.role, 'manager') else null end,
    case when pending.email is not null then pending.accessible_locs else array['__none__']::text[] end,
    pending.position_tag,
    case when pending.email is not null then '00000000-0000-0000-0000-000000000001'::uuid else null end
  )
  on conflict (id) do nothing;

  if pending.email is not null and pending.staged_grant_year is not null and pending.staged_loc is not null then
    if pending.staged_vacation_days is not null then
      insert into public.time_off_balances (person_id, loc, bucket, year, granted_days, grant_source)
      values (new.id, pending.staged_loc, 'vacation', pending.staged_grant_year, pending.staged_vacation_days, 'auto')
      on conflict (person_id, bucket, year) do nothing;
    end if;
    if pending.staged_pto_days is not null then
      insert into public.time_off_balances (person_id, loc, bucket, year, granted_days, grant_source)
      values (new.id, pending.staged_loc, 'pto', pending.staged_grant_year, pending.staged_pto_days, 'auto')
      on conflict (person_id, bucket, year) do nothing;
    end if;
    if pending.staged_holiday_days is not null then
      insert into public.time_off_balances (person_id, loc, bucket, year, granted_days, grant_source)
      values (new.id, pending.staged_loc, 'holiday', pending.staged_grant_year, pending.staged_holiday_days, 'auto')
      on conflict (person_id, bucket, year) do nothing;
    end if;
  end if;

  if pending.email is not null then
    update public.pending_invites set consumed_at = now() where email = pending.email;
  end if;

  return new;
end;
$body$;

-- The trigger itself already exists (on_auth_user_created, after insert on auth.users) and keeps pointing at this function.
