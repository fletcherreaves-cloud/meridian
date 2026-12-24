-- Custom message on invite emails (owner, 2026-12-24: "add a custom message for that email before sending in the settings or
-- when a batch is setup"). Two nullable text columns on tables whose policies already cover them:
--   time_off_comm_settings.invite_message  the standing message (Communications > Settings; super admins write).
--   pending_invites.invite_message         the message for one invite, saved when a batch is sent. null = use the standing
--                                          message; '' = no message on this one.
-- auth-send-email reads both and puts the text on invites and invite reminders only. Safe to run twice.
-- ROLLBACK: alter table public.time_off_comm_settings drop column if exists invite_message;
--           alter table public.pending_invites drop column if exists invite_message;
alter table public.time_off_comm_settings add column if not exists invite_message text
  check (invite_message is null or char_length(invite_message) <= 1500);
alter table public.pending_invites add column if not exists invite_message text
  check (invite_message is null or char_length(invite_message) <= 1500);
comment on column public.time_off_comm_settings.invite_message is 'Standing message added to every Time Off invite and invite reminder email. Plain text. 2026-12-24.';
comment on column public.pending_invites.invite_message is 'Message for this invite. null = use time_off_comm_settings.invite_message; empty = none. 2026-12-24.';
notify pgrst, 'reload schema';
