-- Work-domain email directory (owner ask, 2026-12-06): "for all employees who have a mcdok or
-- emerald arches domain email, use that as preferred email... these emails come from org
-- structure file. others have them as well and we can add them as we get them."
--
-- Name-keyed (not person_id-keyed) on purpose: the Organization_Structure.xlsx workbook's
-- Operator/Supervisor/GM email columns (src/parsers/index.js's parseOrgStructureEmails) carry
-- only names, no LifeLenz geid or Supabase profile id -- there is no stable id to join on at
-- import time, only the name a LifeLenz roster/profile row ALSO carries
-- (src/engine/time-off.js's buildEligibleRoster() already matches roster rows by normalized
-- name for the exact same reason -- rosterByName). One row per distinct normalized name;
-- re-uploading the workbook or re-saving from the invite-prompt flow upserts in place (last
-- write wins -- see src/lib/supabase.js's saveOrgEmailDirectory/saveOrgEmailDirectoryEntry).
--
-- Broad read/write, same posture as store_tax_rates (schema-store-tax-rates.sql) and
-- lifelenz_employee_contact (work email is not sensitive the way ssn/dob/address are -- see
-- CLAUDE.md's PII standing rules) -- every caller here is already an authenticated app session.

create table if not exists public.org_email_directory (
  id               uuid primary key default gen_random_uuid(),
  person_name_norm text not null unique,  -- lowercase, trimmed, single-spaced -- the join key
  person_name      text not null,          -- display name, as last written
  email            text not null,
  role_hint        text,                   -- 'operator' | 'supervisor' | 'gm' | 'manual_invite' | null
  source           text not null default 'org_structure_file',
  updated_at       timestamptz default now()
);
alter table public.org_email_directory enable row level security;
drop policy if exists "org_email_directory: public read" on public.org_email_directory;
create policy "org_email_directory: public read" on public.org_email_directory for select using (true);
drop policy if exists "org_email_directory: public write" on public.org_email_directory;
create policy "org_email_directory: public write" on public.org_email_directory for all using (true);
