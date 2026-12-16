-- ── app_changelog — the full TECHNICAL changelog, readable by admin / owner / developer only ─────
-- Owner-requested security fix, 2026-12-15: "About changelog: the full technical changelog is
-- visible to every role and includes district sales totals and internal debugging notes. Restrict
-- it to admin, owner and developer roles, at the database and API level as well as in the UI."
--
-- WHY A TABLE: the changelog used to ship as src/app/changelog/<version>.js files that Vite bundled
-- into a lazy client chunk (changelog-panel). Any signed-in role -- and anyone who fetched that
-- chunk URL, signed in or not -- could read every entry. A UI role check cannot fix that, because
-- the text itself was in the JavaScript. The only real boundary is row-level security on a table the
-- client has to ASK for. The client no longer contains any entry text (src/app/changelog-panel.js
-- loads rows from here via src/lib/app-changelog.js).
--
-- Shape: one row per (tenant_id, version). `entries` is the version's change list (jsonb array of
-- strings), `released` its date. `audience` leaves room for a future non-technical tier without a
-- schema change; every row written today is 'technical'.
--
-- Access:
--   * authenticated + role in ('admin','owner')                    -> SELECT, own tenant only
--   * authenticated + profiles.is_developer = true (login not
--     disabled/merged -- get_my_role() is null for those)          -> SELECT, own tenant only
--   * every other authenticated role (vp, do, om, area_supervisor,
--     gm, sm_am_dm, manager, office_staff, ...)                    -> nothing (RLS returns 0 rows)
--   * anon                                                          -> nothing (all privileges revoked)
--   * client WRITES                                                 -> none, by design: no INSERT/UPDATE/
--                                                                     DELETE policy AND the privileges are
--                                                                     revoked. Rows are written only by
--                                                                     scripts/publish-changelog.mjs with the
--                                                                     service role, which bypasses RLS.
--
-- Deploy order (see the PR body): (1) run this file, (2) `node scripts/publish-changelog.mjs` (dry
-- run), then `--apply`, (3) merge the code. Until step 2 has run, an admin opening About sees an
-- explicit "not published yet" message rather than a blank panel.
-- Idempotent -- safe to re-run.
-- Rollback: `drop table if exists public.app_changelog; drop function if exists public.is_my_active_developer();`
-- (the About panel then shows the same "not published yet" message to admins; nothing else depends on it).

create table if not exists public.app_changelog (
  tenant_id  uuid        not null default '00000000-0000-0000-0000-000000000001',
  version    text        not null,
  released   date,
  entries    jsonb       not null default '[]'::jsonb,
  audience   text        not null default 'technical',
  updated_at timestamptz not null default now(),
  primary key (tenant_id, version),
  constraint app_changelog_entries_is_array_chk check (jsonb_typeof(entries) = 'array')
);

-- Newest-first paging in the loader orders by (released desc, version desc).
create index if not exists app_changelog_released_idx on public.app_changelog (tenant_id, audience, released desc, version desc);

-- Developer half of the read gate. SECURITY DEFINER so the policy can read the caller's own
-- profiles row without depending on (or recursing through) profiles' own RLS -- the same reason
-- get_my_role()/is_my_developer() are definer functions. `get_my_role() is not null` keeps the
-- disabled/merged-login denial that get_my_role() already encodes, so a disabled developer account
-- does not keep reading. search_path is pinned (definer-function hygiene).
create or replace function public.is_my_active_developer()
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(
    (select coalesce(p.is_developer, false) from public.profiles p where p.id = auth.uid())
    and public.get_my_role() is not null,
    false
  );
$$;

revoke all on function public.is_my_active_developer() from public;
revoke all on function public.is_my_active_developer() from anon;
grant execute on function public.is_my_active_developer() to authenticated;

alter table public.app_changelog enable row level security;

-- Belt and braces on top of RLS: the anon role must never touch this table at all, and no
-- signed-in role may write or truncate it (the service role keeps full access; it bypasses RLS).
revoke all on public.app_changelog from anon;
revoke insert, update, delete, truncate, references, trigger on public.app_changelog from authenticated;
grant select on public.app_changelog to authenticated;
grant select, insert, update, delete on public.app_changelog to service_role;

drop policy if exists "app_changelog: admin owner developer read" on public.app_changelog;
create policy "app_changelog: admin owner developer read" on public.app_changelog
  for select to authenticated
  using (
    tenant_id = '00000000-0000-0000-0000-000000000001'::uuid
    and (
      get_my_role() in ('admin', 'owner')
      or public.is_my_active_developer()
    )
  );

comment on table public.app_changelog is
  'Full technical changelog (one row per version), moved out of the client bundle 2026-12-15 because it carries district figures and internal debugging notes. SELECT only for admin/owner roles and profiles.is_developer; written solely by scripts/publish-changelog.mjs with the service role. Read by src/lib/app-changelog.js for the About panel.';
comment on function public.is_my_active_developer() is
  'True when the caller''s profile has is_developer = true and the login is not disabled/merged. Developer half of the app_changelog read policy.';

notify pgrst, 'reload schema';
