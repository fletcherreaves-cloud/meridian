-- Force-relogin: deny immediately when the caller's role can't be resolved (owner ask,
-- 2026-12-12, follow-up to the profile-merge dispatch's own flagged task).
--
-- That dispatch (schema-profile-merge-2026-12-12.sql) found and fixed a NULL-role bypass in its
-- own new merge_profiles()/undo_profile_merge() (a `caller_role not in (...)` guard inside a
-- `raise exception` -- NULL makes that whole IF falsy in plpgsql, so the exception was silently
-- skipped) and flagged admin_force_relogin() as having "the identical gap," deliberately left
-- untouched. Re-read live, admin_force_relogin()'s actual shape is NOT that pattern: it does
-- `if caller_role in ('admin','owner') then allowed:=true; else <oversight fallback> end if` --
-- NULL in that IN-check is falsy too, but that correctly sends it to the ELSE branch, not past a
-- raise. So the exact bug the dispatch described does not reproduce here as described.
--
-- There is a real, related bug, though -- measured live (throwaway profiles + auth.uid() GUC
-- simulation, rolled back, no data retained): get_my_role() returns NULL for a disabled OR
-- merged profile (schema-profile-merge-2026-12-12.sql's own CASE), but the profile ROW --
-- including its `person` and `accessible_locs` -- still exists. admin_force_relogin()'s ELSE
-- branch re-reads that same row's `person` straight from `profiles` and walks the oversight
-- graph with it, with no disabled_at/merged_into check anywhere in this function. So a disabled
-- or merged account's still-unexpired JWT, replayed directly against this RPC, can still force-
-- relogin anyone that account used to oversee via staff_assignments -- exactly the access the
-- disable/merge was supposed to remove. Reproduced live 2026-12-12: a throwaway
-- area_supervisor profile with disabled_at set (get_my_role() confirmed NULL) successfully
-- force-relogged a throwaway target in its old store, via this exact path.
--
-- Fix: deny outright the moment caller_role is NULL, before the admin/owner check or the
-- oversight fallback even run. No legitimate caller is ever affected -- every real, enabled,
-- unmerged profile has get_my_role() return a real role string; only a disabled profile, a
-- merged profile, or a caller with no profile row at all (auth.uid() resolving to nothing) ever
-- sees NULL here, and all three should be denied outright, never deferred to the oversight
-- fallback.
create or replace function public.admin_force_relogin(target_user_id uuid)
returns void language plpgsql security definer as $$
declare
  caller_role   text := public.get_my_role();
  caller_person text;
  target_person text;
  target_locs   text[];
  allowed       boolean := false;
begin
  if caller_role is null then
    raise exception 'not authorized';
  end if;

  if caller_role in ('admin', 'owner') then
    allowed := true;
  else
    select person into caller_person from public.profiles where id = auth.uid();
    if caller_person is not null and trim(caller_person) <> '' then
      select person, accessible_locs into target_person, target_locs
        from public.profiles where id = target_user_id;

      if target_locs is not null and array_length(target_locs, 1) = 1 then
        allowed := public.person_oversees_target(caller_person, 'store', target_locs[1]);
      end if;

      if not allowed and target_person is not null and trim(target_person) <> '' then
        allowed := public.person_oversees_target(caller_person, 'person', target_person);
      end if;
    end if;
  end if;

  if not allowed then
    raise exception 'not authorized';
  end if;

  update public.profiles set force_relogin_at = now() where id = target_user_id;
end;
$$;

-- grant execute on admin_force_relogin(uuid) to authenticated already exists from
-- schema-force-relogin-2026-12-08.sql (create or replace preserves it) -- not re-granted here.
