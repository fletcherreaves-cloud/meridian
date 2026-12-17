-- ═══════════════════════════════════════════════════════════════════════════════
-- REPORT EMAIL (card req-1797366000009): "Email me weekly" from My Reports.
-- Owner, 2026-12-17: "build it, but don't send any emails yet".
--
-- NOT APPLIED by the change that adds this file. Mise applies DDL. Idempotent; safe to run twice.
-- The subscription setting itself (day, hour CT, format) lives inside the existing
-- public.report_subscriptions.subs JSON (sub.email), so it needs NO schema change.
--
-- Two new tables:
--   report_email_settings  the KILL SWITCH. One row per tenant. sending_enabled defaults FALSE and a
--                          missing row also means OFF. Only admin/owner can write it.
--   report_email_runs      the DRY-RUN LOG (and, later, the live send log). One row per due
--                          subscription per day: user id, report, period, attachment name and size.
--                          No email address, no name, no report contents. Written by the sender
--                          (service role). Readable by the person it is about and by admin/owner.
-- ═══════════════════════════════════════════════════════════════════════════════

create table if not exists public.report_email_settings (
  id              uuid primary key default gen_random_uuid(),
  tenant_id       uuid unique,
  sending_enabled boolean not null default false,
  updated_by      uuid references public.profiles(id),
  updated_at      timestamptz not null default now()
);
alter table public.report_email_settings enable row level security;

drop trigger if exists set_tenant_id_trg on public.report_email_settings;
create trigger set_tenant_id_trg before insert on public.report_email_settings
  for each row execute function public.set_tenant_id();

drop policy if exists "report_email_settings: tenant select" on public.report_email_settings;
drop policy if exists "report_email_settings: admin owner write" on public.report_email_settings;
create policy "report_email_settings: tenant select" on public.report_email_settings
  for select using (tenant_id = public.current_tenant_id());
create policy "report_email_settings: admin owner write" on public.report_email_settings
  for all using (tenant_id = public.current_tenant_id() and public.get_my_role() in ('admin','owner'))
  with check (tenant_id = public.current_tenant_id() and public.get_my_role() in ('admin','owner'));

create table if not exists public.report_email_runs (
  id               uuid primary key default gen_random_uuid(),
  tenant_id        uuid,
  user_id          uuid not null references public.profiles(id) on delete cascade,
  sub_id           text not null,          -- the My Reports entry id
  report_key       text not null,          -- hub report id or legacy My Reports key
  period           text not null,          -- CT calendar date the run was for
  run_key          text not null,          -- '<sub_id>:<CT date>' fire-once key
  mode             text not null check (mode in ('dry_run','live')),
  status           text not null check (status in ('would_send','sent','send_failed','blocked_role','no_scope','no_renderer','no_recipient','render_failed')),
  format           text,
  attachment_name  text,
  attachment_bytes integer,
  detail           text,                   -- short reason; never a name, email or data value
  created_at       timestamptz not null default now(),
  unique (user_id, run_key)
);
create index if not exists report_email_runs_created_idx on public.report_email_runs (tenant_id, created_at desc);
alter table public.report_email_runs enable row level security;

drop policy if exists "report_email_runs: own or admin select" on public.report_email_runs;
create policy "report_email_runs: own or admin select" on public.report_email_runs
  for select using (
    tenant_id = public.current_tenant_id()
    and (user_id = auth.uid() or public.get_my_role() in ('admin','owner'))
  );
-- No insert/update/delete policy on purpose: only the sender (service role, bypasses RLS) writes here.

comment on table public.report_email_settings is
  'Kill switch for scheduled report email. sending_enabled defaults false; a missing row is also OFF. Writable only by admin/owner.';
comment on table public.report_email_runs is
  'Dry-run (and later live) log for scheduled report email: user id, report, period, attachment name and size. No emails, names or data values.';
