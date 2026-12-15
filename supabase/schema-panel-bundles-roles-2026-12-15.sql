-- Claude role and panel plan (2026-12-15), cards 2-5 -- the SQL half. REVIEW BEFORE RUNNING.
--
-- Only ONE statement here is schema: role_level() (card 5(1)). The two org_config writes
-- (org_roles, globally_disabled_panels) are DATA, not DDL, and are NOT written as hand-typed SQL
-- because org_roles must be rewritten from the live value (it is a per-org JSON blob, last saved by
-- the owner in the Roles tab) -- they go through scripts/migrate-org-roles-bundles.mjs, which backs
-- up the live value first, runs the SAME pure function the app and tests use
-- (permissions.js buildBundleMigration), and prints a diff before --apply writes anything.
--
-- Safe to re-run (create or replace). Nothing here deletes data.

-- ── 5(1) role_level(): the five department/support roles get level 7; manager 3 -> 7 (2026-12-15 follow-up) ──
-- (NOT yet run live -- the DB was down. Running this one statement applies both changes; it is idempotent.)
create or replace function public.role_level(role_id text)
returns integer language sql immutable as $$
  select case role_id
    when 'owner'           then 1
    when 'admin'           then 1
    when 'vp'              then 2
    when 'do'              then 3
    when 'manager'         then 7  -- was 3 (owner decision 2026-12-15): the default sign-up role is the bottom rung, not DO's peer
    when 'om'              then 4
    when 'area_supervisor' then 5
    when 'gm'              then 6
    when 'sm_am_dm'        then 7
    when 'office_staff'    then 7
    when 'maintenance'     then 7
    when 'it_tech'         then 7
    when 'people_training' then 7
    when 'store_support'   then 7
    else null
  end;
$$;

-- Verify (expect 14 rows, every level non-null):
--   select r, public.role_level(r) from unnest(array['admin','owner','vp','do','om','area_supervisor',
--     'gm','sm_am_dm','manager','office_staff','maintenance','it_tech','people_training','store_support']) r;

-- ── ROLLBACK ─────────────────────────────────────────────────────────────────────────────────────
-- role_level(): re-run the pre-change definition: the 9 `when` lines owner..sm_am_dm exactly as above BUT with
--   `when 'manager' then 3` (manager goes BACK to level 3, not 7), no lines for office_staff / maintenance /
--   it_tech / people_training / store_support, and `else null`. That is the version in git history for
--   supabase/schema.sql before the 2026-12-15 commits. Rolling manager back to 3 also restores its old reach
--   (review-override RLS passes for it again) -- only do that on purpose, and revert the DEFAULT_ROLES level
--   (permissions.js) and the KNOWN_STALE_VALUES 3 -> 7 reconcile in the same change, or the app will re-save 7.
-- org_roles: the migration script writes the pre-change JSON to
--   memory/backup-org-roles-before-bundles-<timestamp>.json before touching it. To roll back, either
--   `node scripts/migrate-org-roles-bundles.mjs --restore <that file>` (restores the whole value),
--   or, per role, delete the `enabledBundles` field (the role falls straight back to its untouched
--   `disabledPanels` list), or use Settings -> Roles & Permissions -> "Back to the old per-panel list".
-- globally_disabled_panels: same script, same backup/--restore pair; an empty array `[]` is "none off".
