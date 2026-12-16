-- ── org_contact_directory — admin-only home for the real GM/supervisor/operator/leadership emails ──
-- Owner-approved 2026-12-15 (this repo is PUBLIC): src/engine/contact-directory.js used to hold 43
-- real work addresses as string literals. They now live HERE, readable by admin/owner roles only on
-- the client path; Node scripts (EOM digest etc.) read it with the service role, which bypasses RLS.
--
-- Shape: one row per (kind, key), emails as a text[] (a co-owner pair like "Rick/Kathy Thorley" is
-- ONE row with two addresses, exactly how CONTACTS.operators already models it).
--   kind 'above_store' | 'operator' | 'supervisor'  -> key = the person's name (CONTACTS' own key)
--   kind 'gm'                                       -> key = the store's UNPADDED loc (STORE_STAFF's key),
--                                                      name = the GM
-- Names stay in code (they are the join keys supervisorGroups/operators/GM assignments already use);
-- only the addresses moved.
--
-- Access:
--   * authenticated + role in ('admin','owner')  -> SELECT, own tenant only
--   * anon                                        -> nothing (no policy, and EXECUTE/table grants revoked)
--   * every other authenticated role              -> nothing (RLS returns 0 rows; the app never even asks)
--   * client WRITES                               -> none by design (no INSERT/UPDATE/DELETE policy). Rows are
--                                                    maintained with the service role via
--                                                    scripts/seed-org-contact-directory.mjs.
--
-- Deploy order (see the PR body): run this file, THEN seed, THEN merge the code that reads it.
-- Idempotent -- safe to re-run.
-- Rollback: `drop table if exists public.org_contact_directory;` (then the digest scripts report the
-- directory as UNAVAILABLE and exit non-zero -- loud, never silent -- until it is restored).

create table if not exists public.org_contact_directory (
  tenant_id  uuid        not null default '00000000-0000-0000-0000-000000000001',
  kind       text        not null check (kind in ('above_store', 'operator', 'supervisor', 'gm')),
  key        text        not null,
  name       text,
  org        text,
  role       text,
  emails     text[]      not null default '{}',
  updated_at timestamptz not null default now(),
  primary key (tenant_id, kind, key)
);

alter table public.org_contact_directory enable row level security;

-- Belt and braces on top of RLS: PostgREST's anon role must never touch this table at all.
revoke all on public.org_contact_directory from anon;

drop policy if exists "org_contact_directory: admin read" on public.org_contact_directory;
create policy "org_contact_directory: admin read" on public.org_contact_directory
  for select to authenticated
  using (
    tenant_id = '00000000-0000-0000-0000-000000000001'::uuid
    and get_my_role() in ('admin', 'owner')
  );

comment on table public.org_contact_directory is
  'Real GM/supervisor/operator/above-store work emails (moved out of the public repo 2026-12-15). Admin/owner SELECT only; written by scripts/seed-org-contact-directory.mjs with the service role.';
