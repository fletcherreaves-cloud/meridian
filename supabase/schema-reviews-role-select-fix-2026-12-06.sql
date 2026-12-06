-- ═══════════════════════════════════════════════════════════════════════════════
-- Meridian — `reviews` RLS: add missing SELECT policies for 6 of 9 role ids
-- (task #88, Priya/RBAC-lockdown Stage 1, owner-approved 2026-12-06; finding §4.3 of
-- memory/master-rbac-release-recommendation-2026-12-05.md)
-- ═══════════════════════════════════════════════════════════════════════════════
--
-- `reviews` RLS (supabase/schema.sql) has exactly 3 real SELECT policies before this fix:
-- "reviews: admin all" (role='admin' ONLY -- hardcoded, confirmed by reading its actual qual,
-- not a bypass function -- so it does NOT cover 'owner'), "reviews: supervisor read"
-- (area_supervisor, accessible_locs-scoped), "reviews: manager read own locs" (manager,
-- accessible_locs-scoped), plus "reviews: hierarchy scope read" (fires only once
-- profiles.person is populated and person_oversees_loc() resolves true). There is NO select
-- policy naming vp/do/om/gm/sm_am_dm/owner. A profile at one of those 6 role ids with no
-- `person` mapping gets zero rows from `reviews` via the role path -- the panel looks broken,
-- not forbidden.
--
-- ⚠️ MEASURED LIVE 2026-12-06, before writing this fix (CLAUDE.md "measure it, don't reason
-- about it"): `reviews` ALSO carries a later, table-wide "tenant_select" PERMISSIVE policy
-- (schema-multitenant-phase2-rls.sql), qual `tenant_id = current_tenant_id()`. Multiple
-- PERMISSIVE policies on one table OR together in Postgres, and today there is exactly ONE
-- tenant_id across all 3 live profiles (admin, manager, manager) and the 1 live review row --
-- so right now, EVERY authenticated role already reads every `reviews` row via tenant_select
-- alone, independent of the role-based policies entirely. This fix is therefore a NO-OP on
-- today's observable behavior (confirmed: zero profiles exist at vp/do/om/gm/sm_am_dm/owner
-- today, per the coordinator's own live check) -- but it closes a real forward-looking gap:
-- once a second tenant is onboarded, or tenant_select is ever tightened/removed, an account at
-- one of these 6 role ids with no `person` mapping would silently lose all `reviews` access.
-- Closing it now, while it's free and zero-risk, is cheaper than re-discovering it during a
-- beta onboarding.
--
-- Idempotent (drop-if-exists + create, matching every other policy block in schema.sql).

drop policy if exists "reviews: vp read"      on public.reviews;
drop policy if exists "reviews: do read"      on public.reviews;
drop policy if exists "reviews: om read"       on public.reviews;
drop policy if exists "reviews: gm read"       on public.reviews;
drop policy if exists "reviews: sm_am_dm read" on public.reviews;
drop policy if exists "reviews: owner all"     on public.reviews;

-- vp / do / om / gm / sm_am_dm: accessible_locs-scoped read, using the codebase-wide
-- `accessible_locs is null or loc = any(accessible_locs)` idiom (schema-rls-my-locs.sql,
-- schema-org-events.sql, schema-event-impact.sql, and schema.sql's own eom_* policies all use
-- this same construction) -- i.e. "reviews: supervisor read"'s pattern, not "reviews: manager
-- read own locs"'s stricter no-null-fallback form. These 5 roles sit at Patch altitude or
-- above (area_supervisor already uses the null-is-unrestricted form; vp/do/om are District/
-- Executive; gm/sm_am_dm are Store-tier like manager, but there is no existing "stricter for
-- store-tier" distinction in any OTHER table's RLS in this schema to justify treating them
-- differently from their peers here) -- a District/Executive account with no accessible_locs
-- row set reading as "sees nothing" would be a worse failure mode than "sees everything in its
-- tenant," matching how every other generic accessible_locs-gated table in this schema already
-- treats null.
create policy "reviews: vp read" on public.reviews
  for select using (
    get_my_role() = 'vp' and (
      (select accessible_locs from public.profiles where id = auth.uid()) is null
      or reviewee_loc = any((select accessible_locs from public.profiles where id = auth.uid())::text[])
    )
  );

create policy "reviews: do read" on public.reviews
  for select using (
    get_my_role() = 'do' and (
      (select accessible_locs from public.profiles where id = auth.uid()) is null
      or reviewee_loc = any((select accessible_locs from public.profiles where id = auth.uid())::text[])
    )
  );

create policy "reviews: om read" on public.reviews
  for select using (
    get_my_role() = 'om' and (
      (select accessible_locs from public.profiles where id = auth.uid()) is null
      or reviewee_loc = any((select accessible_locs from public.profiles where id = auth.uid())::text[])
    )
  );

create policy "reviews: gm read" on public.reviews
  for select using (
    get_my_role() = 'gm' and (
      (select accessible_locs from public.profiles where id = auth.uid()) is null
      or reviewee_loc = any((select accessible_locs from public.profiles where id = auth.uid())::text[])
    )
  );

create policy "reviews: sm_am_dm read" on public.reviews
  for select using (
    get_my_role() = 'sm_am_dm' and (
      (select accessible_locs from public.profiles where id = auth.uid()) is null
      or reviewee_loc = any((select accessible_locs from public.profiles where id = auth.uid())::text[])
    )
  );

-- owner: "reviews: admin all" hardcodes `get_my_role() = 'admin'` literally -- confirmed by
-- reading its actual qual, not assumed -- there is no shared bypass function that also covers
-- 'owner'. Per CLAUDE.md's RBAC Roles table, owner is "Level 1, same top tier as admin, not a
-- separate role" -- so it gets the same unconditional FOR ALL policy admin has (this also
-- closes the matching delete-policy gap: "reviews: admin delete" is likewise 'admin'-only),
-- not a narrower SELECT-only carve-out.
create policy "reviews: owner all" on public.reviews
  for all using (get_my_role() = 'owner');
