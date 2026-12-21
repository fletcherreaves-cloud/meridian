-- Announcement pictures (owner ask, 2026-12-21: allow a picture or graphic on an announcement email).
-- One public bucket so email clients can load the image without signing in. Pictures only, 5 MB.
-- Only Time Off admins can upload or delete; anyone with the exact link can view (so never put
-- private information in these images). Idempotent. Rollback:
--   drop policy if exists "announcement-images: admin insert" on storage.objects;
--   drop policy if exists "announcement-images: admin delete" on storage.objects;
--   delete from storage.buckets where id = 'announcement-images';  -- only once it is empty
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('announcement-images', 'announcement-images', true, 5242880, array['image/jpeg','image/png','image/webp'])
on conflict (id) do update set public = excluded.public, file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "announcement-images: admin insert" on storage.objects;
create policy "announcement-images: admin insert" on storage.objects for insert to authenticated
  with check ( bucket_id = 'announcement-images' and public.is_time_off_admin() );

drop policy if exists "announcement-images: admin delete" on storage.objects;
create policy "announcement-images: admin delete" on storage.objects for delete to authenticated
  using ( bucket_id = 'announcement-images' and public.is_time_off_admin() );
