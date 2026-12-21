-- Time Off announcements: delivery channels (owner ask, 2026-12-21: "should we add options to
-- select send as Alert, Email ... or a combination of the options").
--   channels: how the announcement was sent. 'alert' = forced login splash + bell;
--             'email' = email through send-push. Existing rows were sent both ways.
-- The app works before this runs: createTimeOffAnnouncement retries the insert without the column
-- and the list shows older rows as "Alert + Email".
-- Additive, idempotent. Rollback: alter table public.time_off_announcements drop column channels;
alter table public.time_off_announcements
  add column if not exists channels text[] not null default array['alert','email']::text[];
alter table public.time_off_announcements
  drop constraint if exists time_off_announcements_channels_check;
alter table public.time_off_announcements
  add constraint time_off_announcements_channels_check
  check (cardinality(channels) >= 1 and channels <@ array['alert','email']::text[]);
