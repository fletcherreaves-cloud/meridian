-- ============================================================================================
-- Time Off Communication Console (owner ask, 2026-12-21; design: memory/plan-timeoff-comm-console-2026-12-22.md)
--
-- "let's wire into settings a place to pre-select how many reminders to send and on what days ... Can we create a log
--  that confirms emails sent by person and date time? How about any emails that may get rejected and returned to
--  sender ... a summary notification to admins ... Need a communication console"
--
-- Four pieces, all idempotent (safe to re-run), none of which changes an existing row's meaning:
--   1. email_log               -- one row per email the app sends (invite, reminder, sign-in link, Time Off notice,
--                                 announcement, admin summary), with Resend's message id so the resend-webhook function
--                                 can move it to delivered / bounced / complained / delayed / failed.
--   2. email_suppressions      -- addresses that hard-bounced or complained. Automated reminders skip them; an admin clears
--                                 the flag (or fixes the email) from the console.
--   3. time_off_comm_settings  -- one row per tenant: reminder days (default {4,2,0} = 4 days before the 7-day link expires,
--                                 2 days before, last day), whether reminders run at all, daily summary recipients.
--   4. pending_invites reminder bookkeeping -- reminder_anchor / reminder_offsets_sent / last_reminder_at / reminder_count.
--
-- WHO WRITES WHAT
--   email_log / email_suppressions inserts come only from the service role (edge functions auth-send-email, send-push,
--   resend-webhook, and the two scheduled scripts). No insert/update/delete policy exists for signed-in users on email_log,
--   so a browser cannot forge or edit a log row. Time Off super admins read all of email_log; a store-scoped Time Off
--   admin reads only rows for their own stores (email_log.loc). Super admins read email_suppressions and may UPDATE it
--   only to clear a flag (cleared_at / cleared_by), enforced by a column-level grant.
--   time_off_comm_settings: any Time Off admin reads; only a Time Off SUPER admin writes (admin/owner role or
--   time_off_admins.super_admin) -- same tier that grants Time Off admin itself.
--
-- REMINDER BOOKKEEPING (why these columns, and why no client change is needed for a manual re-invite to reset them)
--   The reminder cycle is anchored on pending_invites.invited_at, which every manual send already rewrites
--   (markPendingInviteSent in src/lib/supabase.js). The reminder job writes reminder_anchor = the invited_at it worked
--   from. If invited_at later moves (an admin re-invited by hand), reminder_anchor no longer matches, so the job treats
--   reminder_offsets_sent as empty: a manual re-invite starts a fresh cycle automatically. The job never touches
--   invited_at, so its own sends can never extend the cycle and reminders can never loop. reminder_count is lifetime
--   (never reset) for reporting.
--
-- ROLLBACK (destroys the log; run only if abandoning the feature):
--   drop table if exists public.email_log;
--   drop table if exists public.email_suppressions;
--   drop table if exists public.time_off_comm_settings;
--   alter table public.pending_invites drop column if exists reminder_anchor, drop column if exists reminder_offsets_sent,
--     drop column if exists last_reminder_at, drop column if exists reminder_count;
--   (also: schema-timeoff-comm-console-2026-12-22.rollback.sql holds exactly these statements)
--
-- NOT APPLIED BY THIS FILE BEING COMMITTED -- the coordinator runs it via the Management API and reads it back.
-- ============================================================================================

-- ── 1. email_log ─────────────────────────────────────────────────────────────────────────────
create table if not exists public.email_log (
  id                   uuid primary key default gen_random_uuid(),
  tenant_id            uuid not null default '00000000-0000-0000-0000-000000000001',
  created_at           timestamptz not null default now(),
  kind                 text not null check (kind in (
                          'invite', 'invite_reminder', 'sign_in', 'auth_other',
                          'time_off_notice', 'announcement', 'notice', 'admin_summary', 'digest', 'other')),
  recipient_email      text not null,
  profile_id           uuid references public.profiles(id) on delete set null,
  loc                  text,          -- the person's store when the sender knows it (unpadded); drives the store-scoped read below
  subject              text,
  provider             text not null default 'resend',
  provider_message_id  text,
  status               text not null default 'sent' check (status in (
                          'queued', 'sent', 'delivered', 'delayed', 'failed', 'bounced', 'complained')),
  status_at            timestamptz not null default now(),
  error                text,
  source               text,          -- which sender wrote it: auth-send-email / send-push / invite-reminders / comm-summary / resend-webhook
  meta                 jsonb          -- small, non-PII context: reminder offset, notification id, send mode
);
create unique index if not exists email_log_provider_message_id_key on public.email_log (provider_message_id) where provider_message_id is not null;
create index if not exists email_log_created_idx   on public.email_log (created_at desc);
create index if not exists email_log_loc_idx       on public.email_log (loc, created_at desc) where loc is not null;
create index if not exists email_log_recipient_idx on public.email_log (lower(recipient_email), created_at desc);
create index if not exists email_log_profile_idx   on public.email_log (profile_id, created_at desc) where profile_id is not null;
create index if not exists email_log_problem_idx   on public.email_log (status_at desc) where status in ('failed', 'bounced', 'complained');
-- The reminder job inserts a 'queued' invite_reminder row, then asks Auth for a link; auth-send-email claims that row.
create index if not exists email_log_queued_idx    on public.email_log (lower(recipient_email), created_at desc) where status = 'queued';

alter table public.email_log enable row level security;
drop policy if exists "email_log: time off admin read" on public.email_log;
-- Super admins (admin/owner, time_off_admins.super_admin) read everything. A store-scoped Time Off admin reads only rows
-- for their own stores -- the same posture pending_invites' "time off admins" policy (2026-12-19) already takes, so the
-- log cannot become a side door to other stores' employee emails. A row with no store is super-admin only.
create policy "email_log: time off admin read" on public.email_log for select to authenticated
  using ( tenant_id = (select public.current_tenant_id()) and (
    (select public.is_time_off_super_admin())
    or ((select public.is_time_off_admin()) and loc is not null
        and ltrim(loc, '0') = any(coalesce((select public.my_locs()), '{}'::text[])))
  ) );
-- No insert / update / delete policy: service role only (it bypasses RLS).

comment on table public.email_log is
  'One row per email the app sends (Time Off communication console, 2026-12-22). Written only by the service role: auth-send-email (invite / invite_reminder / sign_in / auth_other), send-push (time_off_notice / announcement / notice), scripts/timeoff-invite-reminders.mjs (queues invite_reminder rows that auth-send-email claims), scripts/timeoff-comm-summary.mjs (admin_summary). resend-webhook moves status by provider_message_id; status only moves forward (src/engine/time-off-comms.js nextEmailStatus). Read: Time Off super admins all rows; a store-scoped Time Off admin their own stores (loc).';

-- ── 2. email_suppressions ────────────────────────────────────────────────────────────────────
create table if not exists public.email_suppressions (
  tenant_id            uuid not null default '00000000-0000-0000-0000-000000000001',
  email                text not null,        -- always stored lower-cased
  reason               text not null check (reason in ('bounced', 'complained')),
  detail               text,
  provider_message_id  text,
  first_seen_at        timestamptz not null default now(),
  last_event_at        timestamptz not null default now(),
  cleared_at           timestamptz,          -- set when an admin clears the flag or fixes the email; null = active
  cleared_by           uuid references public.profiles(id) on delete set null,
  primary key (tenant_id, email)
);
alter table public.email_suppressions enable row level security;
-- Addresses carry no store, so only Time Off SUPER admins read or clear them.
drop policy if exists "email_suppressions: time off admin read" on public.email_suppressions;
drop policy if exists "email_suppressions: super admin read" on public.email_suppressions;
create policy "email_suppressions: super admin read" on public.email_suppressions for select to authenticated
  using ( tenant_id = (select public.current_tenant_id()) and (select public.is_time_off_super_admin()) );
drop policy if exists "email_suppressions: time off admin clear" on public.email_suppressions;
drop policy if exists "email_suppressions: super admin clear" on public.email_suppressions;
create policy "email_suppressions: super admin clear" on public.email_suppressions for update to authenticated
  using ( tenant_id = (select public.current_tenant_id()) and (select public.is_time_off_super_admin()) )
  with check ( tenant_id = (select public.current_tenant_id()) and (select public.is_time_off_super_admin()) );
-- Column-level: a signed-in admin can only set the two "cleared" columns, never rewrite reason/email/detail.
revoke update on public.email_suppressions from authenticated;
grant update (cleared_at, cleared_by) on public.email_suppressions to authenticated;

comment on table public.email_suppressions is
  'Addresses that hard-bounced or complained (written by resend-webhook, service role). Automated invite reminders and the daily admin summary skip an address while cleared_at is null. Time Off super admins read it and may only clear the flag (cleared_at/cleared_by column grant). 2026-12-22.';

-- ── 3. time_off_comm_settings ────────────────────────────────────────────────────────────────
create table if not exists public.time_off_comm_settings (
  tenant_id              uuid primary key default '00000000-0000-0000-0000-000000000001',
  reminders_enabled      boolean not null default true,
  -- Days before the 7-day sign-in link expires; 0 = the last day. Owner default 2026-12-21: 4 days, 2 days, last day.
  reminder_days          int[] not null default '{4,2,0}'
                           check (array_length(reminder_days, 1) is null
                                  or (array_length(reminder_days, 1) <= 7 and 0 <= all(reminder_days) and 6 >= all(reminder_days))),
  summary_enabled        boolean not null default true,
  summary_recipient_ids  uuid[] not null default '{}',
  updated_by             uuid references public.profiles(id) on delete set null,
  updated_at             timestamptz not null default now()
);
alter table public.time_off_comm_settings enable row level security;
drop policy if exists "time_off_comm_settings: admin read" on public.time_off_comm_settings;
create policy "time_off_comm_settings: admin read" on public.time_off_comm_settings for select to authenticated
  using ( tenant_id = (select public.current_tenant_id()) and (select public.is_time_off_admin()) );
drop policy if exists "time_off_comm_settings: super admin insert" on public.time_off_comm_settings;
create policy "time_off_comm_settings: super admin insert" on public.time_off_comm_settings for insert to authenticated
  with check ( tenant_id = (select public.current_tenant_id()) and (select public.is_time_off_super_admin()) );
drop policy if exists "time_off_comm_settings: super admin update" on public.time_off_comm_settings;
create policy "time_off_comm_settings: super admin update" on public.time_off_comm_settings for update to authenticated
  using ( tenant_id = (select public.current_tenant_id()) and (select public.is_time_off_super_admin()) )
  with check ( tenant_id = (select public.current_tenant_id()) and (select public.is_time_off_super_admin()) );

-- Seed the one tenant's row with the owner's defaults (no recipients: the coordinator picks the two people in the
-- console's Settings, or runs the commented update below with their profile ids -- ids are not written into a public repo).
insert into public.time_off_comm_settings (tenant_id) values ('00000000-0000-0000-0000-000000000001')
  on conflict (tenant_id) do nothing;
-- update public.time_off_comm_settings set summary_recipient_ids = array['<owner profile id>','<super admin profile id>']::uuid[]
--   where tenant_id = '00000000-0000-0000-0000-000000000001';

comment on table public.time_off_comm_settings is
  'Time Off communication settings, one row per tenant (2026-12-22): automated invite reminder days (days before the 7-day sign-in link expires; 0 = last day; default {4,2,0}), whether reminders / the daily admin summary run, and who receives the summary. Read: Time Off admins. Write: Time Off super admins.';

-- ── 4. pending_invites reminder bookkeeping ──────────────────────────────────────────────────
alter table public.pending_invites add column if not exists reminder_anchor       timestamptz;
alter table public.pending_invites add column if not exists reminder_offsets_sent int[] not null default '{}';
alter table public.pending_invites add column if not exists last_reminder_at      timestamptz;
alter table public.pending_invites add column if not exists reminder_count        int not null default 0;
comment on column public.pending_invites.reminder_anchor is
  'The invited_at value the automated reminder job last worked from. When invited_at moves (a manual re-invite), this no longer matches and reminder_offsets_sent is treated as empty, so a manual re-invite starts a fresh reminder cycle with no client change. 2026-12-22.';
comment on column public.pending_invites.reminder_offsets_sent is
  'Reminder offsets (days before link expiry) already sent in the cycle anchored at reminder_anchor. 2026-12-22.';
comment on column public.pending_invites.last_reminder_at is 'When the reminder job last sent this person a fresh link. 2026-12-22.';
comment on column public.pending_invites.reminder_count is 'Lifetime count of automated reminders sent (never reset). 2026-12-22.';
