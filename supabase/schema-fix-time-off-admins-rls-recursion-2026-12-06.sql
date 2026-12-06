-- Fix: infinite recursion in time_off_admins' own RLS policy (found 2026-12-06 via a new E2E
-- test driving the real Time Off panel against a live dev server -- console showed
-- "[time_off_admins] load error: infinite recursion detected in policy for relation
-- 'time_off_admins'" on a plain, unauthenticated SELECT).
--
-- Root cause: "time_off_admins: super admin writes" is a `for all` policy (applies to SELECT
-- too), and its USING/WITH CHECK clause queries time_off_admins itself:
--   exists (select 1 from public.time_off_admins ta where ta.person_id = auth.uid() and ta.super_admin)
-- Evaluating that inner SELECT against time_off_admins must itself apply time_off_admins' own
-- RLS policies -- including this same "super admin writes" policy -- which requires evaluating
-- the same subquery again, forever. The sibling "public read" policy (using(true)) being
-- trivially permissive does NOT prevent this: Postgres still evaluates every applicable
-- policy's qual to OR them together, and it's that per-policy evaluation that recurses, not the
-- final boolean result.
--
-- Fix: move the self-check into a SECURITY DEFINER function. A definer function runs with the
-- function owner's privileges for the queries inside its own body, so its internal SELECT
-- against time_off_admins bypasses row-level security entirely -- breaking the recursion. This
-- is the standard, documented fix for this exact Postgres RLS pattern (a policy referencing its
-- own table), not a workaround specific to this app.
--
-- is_time_off_admin() (schema-time-off.sql) had the identical latent bug -- it also inlines a
-- plain (non-definer) select against time_off_admins, and is called from write policies on
-- time_off_policies/approval-routing/blackout tables. Those callers were not yet observed to hit
-- recursion (their own policies don't also apply to time_off_admins), but the function still
-- triggers time_off_admins' own RLS when it runs -- same bug, just not yet triggered through this
-- path. Fixed here too, for the same reason, not speculatively.

create or replace function public.is_time_off_admin(uid uuid default auth.uid())
returns boolean
language sql stable security definer set search_path = public
as $$
  select exists (select 1 from public.profiles p where p.id = uid and p.role in ('admin','owner'))
      or exists (select 1 from public.time_off_admins ta where ta.person_id = uid);
$$;

create or replace function public.is_time_off_super_admin(uid uuid default auth.uid())
returns boolean
language sql stable security definer set search_path = public
as $$
  select exists (select 1 from public.profiles p where p.id = uid and p.role in ('admin','owner'))
      or exists (select 1 from public.time_off_admins ta where ta.person_id = uid and ta.super_admin);
$$;

drop policy if exists "time_off_admins: super admin writes" on public.time_off_admins;
create policy "time_off_admins: super admin writes" on public.time_off_admins for all
  using ( public.is_time_off_super_admin() )
  with check ( public.is_time_off_super_admin() );
