-- ── Force-relogin: widen from super-admin-only to "any approver whose hierarchy reaches the
-- target" (owner ask, live, 2026-12-08/09) ─────────────────────────────────────────────────────
--
-- schema-force-relogin-2026-12-08.sql shipped admin_force_relogin(target_user_id), gated
-- server-side to `get_my_role() not in ('admin','owner')` -> raise. Owner's follow-up ask,
-- verbatim: "add a button on users for approvers to be able to reset user logins/or passwords...
-- They will need to be able to manage that for their teams whether they are primary approver or
-- not. If the team is under their hierarchy, then they should be able to reset."
--
-- "Whether they are primary approver or not" rules out reusing this app's routing-table
-- primary/secondary distinction (AdminRoutingTab's step_order -- who gets notified FIRST in an
-- escalation chain, a completely different concept) as the gate. The real ask is the SAME
-- staff_assignments reports-to graph `person_oversees_loc()` already walks for `reviews` RLS
-- (schema.sql, dispatch #151) and src/engine/assignment-graph.js's whoOversees()/personOversees()
-- already walk client-side (src/views/time-off.js's PersonDrilldownModal "Reports to:" line) --
-- "does the CALLER's own position in that graph reach the TARGET's position."
--
-- Two directions, not one, because a target row can be EITHER kind (src/views/time-off.js's
-- roster rows, buildEligibleRoster()):
--   (a) a store-scoped target (GM/SM/AM/DM/manager/office_staff -- resolves to exactly one
--       profiles.accessible_locs entry) -- checked via the EXISTING person_oversees_loc(),
--       unchanged, same function the reviews RLS policies already depend on.
--   (b) a district/patch-scoped target (AS/OM/DO/VP -- profiles.accessible_locs is null or spans
--       more than one store, so there is no single store to start a store-walk from at all) --
--       checked via the NEW person_oversees_target() below, which starts the identical walk-up
--       loop from a 'person' target instead of a 'store' one. This mirrors
--       src/engine/assignment-graph.js's own generalization in this same dispatch
--       (whoOversees()/whoOverseesPerson() now share one internal _walkUp() helper parameterized
--       by starting (targetType, target) -- see that file's header comment) -- NOT a separate,
--       hand-invented hierarchy definition, the same walk, just started from a different place.
--
-- person_oversees_loc() itself is left completely untouched -- it is already a live security
-- boundary for `reviews` RLS, and this dispatch adds a sibling function rather than touching it,
-- for the smallest possible blast radius on code that table's policies already depend on.
--
-- ⚠️ UNATTENDED DISPATCH, NOT A LIVE SESSION WITH THE OWNER WATCHING -- per CLAUDE.md's Dev
-- Rules, schema/DDL is Tier C (never applied unattended) UNLESS it's a live, attended session
-- with the owner ("Schema/DDL in a live, attended session -- standing authorization"), which this
-- is not. This file is included in the PR for the owner (or a later live session) to run against
-- the real Supabase project -- it has NOT been applied via the Management API from this session.
-- Read schema-force-relogin-2026-12-08.sql's own header + src/components/AuthGate.js's
-- resolveSessionSecurityGate comment before touching anything here, per that file's own
-- instruction.

-- ── person_oversees_target() — generalized sibling of person_oversees_loc() (schema.sql) ───────
-- Identical loop/cycle-safety/SECURITY DEFINER shape as person_oversees_loc(caller_person, loc,
-- asof), generalized to start from EITHER target_type ('store', behaviorally identical to calling
-- person_oversees_loc with the same loc, or 'person', for a target with no single store -- see
-- this file's header). person_oversees_loc() is NOT rewritten to call this or vice versa --
-- two small, independently-readable functions rather than one adding an indirection layer to an
-- already-live RLS dependency.
create or replace function public.person_oversees_target(
  caller_person text, start_target_type text, start_target text, asof date default current_date
)
returns boolean
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  cur_type   text := start_target_type;
  cur_target text := start_target;
  holder     text;
  depth      int  := 0;
begin
  if caller_person is null or trim(caller_person) = ''
     or start_target_type is null or start_target is null or trim(start_target) = '' then
    return false;
  end if;

  loop
    depth := depth + 1;
    if depth > 10 then
      return false;  -- cycle-safety cap -- see person_oversees_loc()'s own comment (schema.sql)
    end if;

    select sa.person into holder
    from public.staff_assignments sa
    where sa.target_type = cur_type
      and sa.target = cur_target
      and sa.start_date <= asof
    order by sa.start_date desc
    limit 1;

    if holder is null then
      return false;  -- nobody currently assigned at this rung
    end if;

    if trim(holder) = trim(caller_person) then
      return true;
    end if;

    cur_type   := 'person';
    cur_target := holder;
  end loop;
end;
$$;

-- ── admin_force_relogin() — widened authorization check ────────────────────────────────────────
-- Was: get_my_role() not in ('admin','owner') -> raise (super-admin only). Now: admin/owner
-- unconditionally (unchanged), OR the caller's own profiles.person oversees the TARGET's
-- position in the staff_assignments graph, checked both ways per this file's header:
--   - target has exactly one accessible_locs entry (store-scoped) -> person_oversees_target via
--     'store', same resolution person_oversees_loc() would give for that same loc.
--   - else, target has a `person` identity of their own (district/patch-scoped, or a store-scoped
--     target this check didn't already approve) -> person_oversees_target via 'person', starting
--     the walk from the TARGET's own identity rather than their store.
-- A caller with no `person` mapping at all (every profile that predates dispatch #150/#151, or an
-- admin hasn't gotten to yet) gets NEITHER hierarchy path and falls back to admin/owner-only --
-- same "no person mapping = no regression, but also no NEW access either" posture
-- reviews_write_allowed() already established, chosen here for the same reason: there's no
-- accessible_locs-based fallback that makes sense for "can you force-relogin this SPECIFIC other
-- account" the way there is for "can you read/write a review row," so this fails closed rather
-- than inventing one.
create or replace function public.admin_force_relogin(target_user_id uuid)
returns void language plpgsql security definer as $$
declare
  caller_role   text := public.get_my_role();
  caller_person text;
  target_person text;
  target_locs   text[];
  allowed       boolean := false;
begin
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
