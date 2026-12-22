-- Weekly coverage email settings (owner, 2026-12-22: low balance "make it configurable in settings"; the two admins who
-- get the 8am summary but no weekly email: "give it as an option in settings"). Adds two columns to the existing
-- time_off_comm_settings row, so the table's policies already cover them: any Time Off admin reads, only a Time Off
-- super admin writes. Defaults keep today's behaviour exactly. Safe to run twice.
--   low_balance_days              days left (PTO or vacation) under which the weekly email lists someone. 0 = never list.
--   coverage_extra_recipient_ids  people who get the weekly email although their role does not (admins / Time Off admins).
-- ROLLBACK: alter table public.time_off_comm_settings drop column if exists low_balance_days,
--             drop column if exists coverage_extra_recipient_ids;
alter table public.time_off_comm_settings
  add column if not exists low_balance_days numeric(4,1) not null default 1
    check (low_balance_days >= 0 and low_balance_days <= 30),
  add column if not exists coverage_extra_recipient_ids uuid[] not null default '{}';
