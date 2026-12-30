-- Approval emails go to a person's work address (owner, 2026-12-30: "make the approval emails go to everyones work email").
-- Optional. Empty = the address they sign in with, as before. It never changes how anyone signs in, and it is not readable
-- from the app (SELECT on profiles is granted column by column); only the server-side senders read it.
-- ROLLBACK: alter table public.profiles drop column work_email;
begin;
alter table public.profiles add column if not exists work_email text;
alter table public.profiles drop constraint if exists profiles_work_email_shape;
alter table public.profiles add constraint profiles_work_email_shape
  check (work_email is null or work_email ~ '^[^[:space:]@<>",;]+@[^[:space:]@<>",;]+\.[^[:space:]@<>",;]+$');
comment on column public.profiles.work_email is 'Where Time Off approval emails and the weekly coverage email go. Null = profiles.email. Not a sign-in address.';
commit;
