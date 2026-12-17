-- ── meridian_release_notes — the plain-English "What's new" / "Past updates" shown in About ─────
-- Card req-1797373938004 (Claude integrations plan, Dec 15, 4 of 5): admin and developers keep the
-- full technical About; every other role gets a short About that says what changed for them.
-- This table feeds that short About. It holds NO engineering notes: the technical changelog stays in
-- app_changelog (schema-app-changelog-2026-12-15.sql), admin/owner/developer only.
--
-- Rows:
--   kind 'release' -> one per production deploy. id = the version ('6.149'), version set, 1 to 4 items.
--   kind 'month'   -> one per calendar month from June 2026 on. id = 'month-2026-08', month = first day of
--                     the month, version_range e.g. '4.710 to 5.297', released_at = last release date in it,
--                     3 to 6 items (the biggest changes a manager would notice).
-- Rows are written by Claude through the Supabase connector (service level). Nothing in the app writes.
--
-- Access (RLS on):
--   anon                              -> nothing (all privileges revoked, so a select with no sign-in fails)
--   authenticated, audience 'all'      -> every signed-in user
--   authenticated, audience 'managers' -> gm and up: admin, owner, vp, do, om, area_supervisor, gm
--   authenticated, audience 'admin'    -> admin and owner
--   INSERT / UPDATE / DELETE / TRUNCATE -> no policy and the privileges are revoked for anon and
--                                         authenticated; only the service role (bypasses RLS) writes.
--
-- Idempotent -- safe to re-run. DDL only: it creates an EMPTY table (About shows "No updates yet").
-- Rollback: drop table if exists public.meridian_release_notes;
--           drop function if exists public.meridian_release_items_ok(text[]);

-- CHECK constraints cannot hold a subquery, so the per-item length rule lives in an immutable helper.
create or replace function public.meridian_release_items_ok(items text[])
returns boolean language sql immutable set search_path = pg_catalog as $$
  select coalesce(array_length(items, 1) between 1 and 6, false)
     and not exists (select 1 from unnest(items) as i where i is null or char_length(i) > 160);
$$;

create table if not exists public.meridian_release_notes (
  id            text        primary key,
  kind          text        not null,
  version       text,
  month         date,
  version_range text,
  released_at   timestamptz not null,
  headline      text        not null,
  items         text[]      not null,
  audience      text        not null default 'all',
  created_at    timestamptz not null default now(),
  constraint meridian_release_notes_kind_chk      check (kind in ('release', 'month')),
  constraint meridian_release_notes_audience_chk  check (audience in ('all', 'managers', 'admin')),
  constraint meridian_release_notes_headline_chk  check (char_length(headline) <= 100),
  constraint meridian_release_notes_items_chk     check (public.meridian_release_items_ok(items)),
  constraint meridian_release_notes_release_shape check (kind <> 'release' or version is not null),
  constraint meridian_release_notes_month_shape   check (kind <> 'month' or month is not null)
);

-- The About panel reads newest-first by kind.
create index if not exists meridian_release_notes_kind_released_idx
  on public.meridian_release_notes (kind, released_at desc);

alter table public.meridian_release_notes enable row level security;

revoke all on public.meridian_release_notes from anon;
revoke insert, update, delete, truncate, references, trigger on public.meridian_release_notes from authenticated;
grant select on public.meridian_release_notes to authenticated;
grant select, insert, update, delete on public.meridian_release_notes to service_role;

drop policy if exists "meridian_release_notes: read by audience" on public.meridian_release_notes;
create policy "meridian_release_notes: read by audience" on public.meridian_release_notes
  for select to authenticated
  using (
    audience = 'all'
    or (audience = 'managers' and get_my_role() in ('admin', 'owner', 'vp', 'do', 'om', 'area_supervisor', 'gm'))
    or (audience = 'admin'    and get_my_role() in ('admin', 'owner'))
  );

comment on table public.meridian_release_notes is
  'Plain-English release notes for the short About panel (What''s new = kind release, Past updates = kind month). Read by src/lib/release-notes.js. SELECT by audience via RLS; written only at service level. The technical changelog is app_changelog, not this table.';

notify pgrst, 'reload schema';
