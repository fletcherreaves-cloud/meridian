-- supabase/schema-timeoff-backups-bucket.sql — private Storage bucket for the Time Off nightly
-- backup (scripts/timeoff-backup-export.mjs, .github/workflows/timeoff-nightly-backup.yml).
-- Plan: memory/plan-timeoff-nightly-backup-2026-12-19.md.
--
-- NOT run by the PR that adds it. Run once, after review.
--
-- What it does: creates the bucket `timeoff-backups` as private (public = false), limited to
-- 50 MB per file and to application/octet-stream (the encrypted bundle). It adds NO policies on
-- storage.objects: with row level security on storage.objects (measured on, 2026-12-19) and no
-- policy naming this bucket, anon and authenticated users can neither list, read, write nor
-- delete anything in it. Only the service role (which bypasses RLS) can, and that is the only
-- key the backup job and the restore drill use.
--
-- Measured 2026-12-19 before writing this: the four existing storage.objects policies are all
-- scoped to other buckets (`qsr-reports`, `reports`), except `storage objects: timeoff_only no
-- read`, which is RESTRICTIVE (it can only take access away, never grant it). So nothing already
-- in place opens this bucket. If a policy is ever added to storage.objects WITHOUT a bucket_id
-- condition, re-run the check at the bottom of this file.
--
-- Idempotent: safe to re-run; a re-run forces the bucket back to private.

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('timeoff-backups', 'timeoff-backups', false, 52428800, array['application/octet-stream'])
on conflict (id) do update
  set public = false,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

-- Verify (read-only). Expect: one row, public = false.
-- select id, public, file_size_limit, allowed_mime_types from storage.buckets where id = 'timeoff-backups';
--
-- Expect: no PERMISSIVE policy on storage.objects that could match this bucket, i.e. every
-- permissive policy's qual / with_check names a different bucket_id.
-- select policyname, permissive, cmd, roles, qual, with_check
--   from pg_policies where schemaname = 'storage' and tablename = 'objects';
