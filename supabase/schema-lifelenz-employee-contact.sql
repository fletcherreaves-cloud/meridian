-- ── LifeLenz employee contact info — email + cell phone (owner decision, 2026-12-05) ───────────
-- ⚠️ Live since 2026-12-06 -- found NOT actually run against production despite being merged with
-- the rest of the Time Off schema weeks earlier (#2177): every read/write against this table had
-- been silently failing (PostgREST 42P01/PGRST205, "relation does not exist") the whole time,
-- surfacing in-app as the Data Manager "DATA INCOMPLETE: lifelenz_employee_contact" banner that
-- persisted across reloads. Confirmed live via the Management API the same way every other
-- migration in this file is verified: table exists with rowsecurity true, exactly the 2 expected
-- policies (tenant/loc read), all 6 columns match. Row count was 0 at that moment -- expected, the
-- daily LifeLenz pull populates it going forward.
--
-- Built for the Time Off system: invites need a real email to send to, and the owner asked for a
-- phone field "auto populated if we have the data from lifelenz". Both fields are already
-- carried by the SAME employee_roster_report CSV scripts/lifelenz-pull.mjs already fetches daily
-- for crew pay-rate ground truth (schema-lifelenz-employee-roster.sql) -- this is a widening of
-- that pull's explicit allow-list by two fields, confirmed real and non-blank in a live owner-
-- provided export (Durant, 2026-12-05), not a new API integration or a new credential.
--
-- Deliberately a SEPARATE table from lifelenz_employee_roster, not two new columns on it:
-- that table's RLS restricts every row to Owner/Admin/DO only, because it holds pay rate. Email
-- and phone need to be visible to Time Off Admins and a store's own approvers -- a much larger
-- audience than wage data -- so folding them into the wage-gated table would force a choice
-- between blocking legitimate Time Off access or loosening a wage-data gate that was only just
-- tightened (see schema-fix-payroll-role-restrictive-2026-12-05.sql). Same "separate table,
-- separate RLS" precedent lifelenz_shift_pay already set next to lifelenz_shift_assignments.
--
-- PII scope stays explicit, not blanket: the roster report also carries SSN, DOB, full address,
-- and emergency-contact fields. Those are STILL never parsed into a row at all -- this migration
-- only adds email + cellphone to the allow-list scripts/lifelenz-pull.mjs's
-- parseEmployeeRosterCSV() reads from, nothing else. person_key/upsert pattern mirrors
-- lifelenz_employee_roster exactly (same resolution run, same table write ordering).

create table if not exists public.lifelenz_employee_contact (
  tenant_id   uuid        not null default '00000000-0000-0000-0000-000000000001',
  loc         text        not null,
  person_key  text        not null,
  email       text,
  cell_phone  text,
  updated_at  timestamptz not null default now(),
  primary key (tenant_id, loc, person_key)
);

create index if not exists lifelenz_employee_contact_loc_idx on public.lifelenz_employee_contact (loc);

alter table public.lifelenz_employee_contact enable row level security;

-- Tenant isolation, matching every other operational table.
drop policy if exists "lifelenz_employee_contact: tenant" on public.lifelenz_employee_contact;
create policy "lifelenz_employee_contact: tenant" on public.lifelenz_employee_contact
  for all to authenticated
  using (tenant_id = '00000000-0000-0000-0000-000000000001'::uuid)
  with check (tenant_id = '00000000-0000-0000-0000-000000000001'::uuid);

-- Loc-scoped read, same my_locs() convention as the rest of this schema -- NOT role-gated to
-- Owner/Admin/DO the way the wage table is. Anyone whose accessible_locs covers this store (a
-- GM, an approver, a Time Off Admin) can read contact info for people at that store; 'admin'/
-- 'owner' read my_locs() as NULL (unrestricted), same as everywhere else.
drop policy if exists "lifelenz_employee_contact: loc read" on public.lifelenz_employee_contact;
create policy "lifelenz_employee_contact: loc read" on public.lifelenz_employee_contact
  as restrictive for select to authenticated
  using ( (select public.my_locs()) is null
          or ltrim(loc, '0') in (select unnest((select public.my_locs()))) );

-- Written only by the pull script's service-role key (bypasses RLS, same as every other
-- lifelenz_* mirror table) -- no authenticated-write policy needed or intended.

comment on table public.lifelenz_employee_contact is
  'Current-state email/cell phone per employee, sourced from the same employee_roster_report CSV as lifelenz_employee_roster, PII-stripped to exactly these two fields at parse time -- owner decision 2026-12-05, built for Time Off invite/contact pre-fill. Deliberately NOT merged into lifelenz_employee_roster, which is wage-data-gated to Owner/Admin/DO only.';
