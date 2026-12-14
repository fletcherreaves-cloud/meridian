-- ── qsr_geid_link — the Time-Off-profile <-> QSRSoft-geid identity bridge (owner ask, 2026-12-14)
-- ─────────────────────────────────────────────────────────────────────────────────────────────
-- See memory/plan-payroll-hours-trailing-average-2026-12-14.md for the full ask and the
-- measurement this exists to fix: qsr_employee_pay_period_history (the Payroll Entry List's
-- 4-pay-period trailing-hours source) is keyed by QSRSoft's `geid`; Time Off's `profiles` have no
-- stored geid, and geid/LifeLenz's person_key are confirmed two SEPARATE id systems (short
-- numeric vs. UUID) -- there is no shared id to expose, only a matching connector to build.
--
-- One row says "Meridian profile `profile_id` is QSRSoft person `geid` (first matched while they
-- were at store `loc`)". Written ONLY by scripts/qsrsoft-employee-roster-pull.mjs's service-role
-- key (scripts/lib/geid-match.mjs's resolveGeidMatches(), same two-pass name/job-code-fallback
-- pattern scripts/lifelenz-pull.mjs's resolveRosterPersonKeys() already uses for the identical
-- shape of problem) -- never a client write, never an admin-editable UI (unlike
-- time_off_identity_links, which IS admin-confirmed; this table is purely automated, same
-- service-role-write posture as qsr_employee_tenure itself).
--
-- `matched_by`: 'name' for a clean exact (loc, normalized full name) match, 'job_code' when
-- resolveGeidMatches() placed this row by job title + store instead (a married/maiden name
-- change, most commonly) -- flagged, never presented as equally certain as a name match, same
-- discipline lifelenz_employee_roster.matched_by already applies to the LifeLenz side of this
-- same kind of fallback.
--
-- PII / wage-adjacency: this table stores NO name, no pay data, nothing beyond an id<->id
-- mapping -- but it is the bridge that makes qsr_employee_pay_period_history's wage-adjacent
-- hours-worked data joinable to a Time Off profile at all, so its own read RLS is held to the
-- SAME role gate as that table (admin/owner/do only) PLUS an accessible_locs scope, per this
-- dispatch's own guardrail: "never let this leak a geid-to-name mapping to a broader audience
-- than already has wage visibility." (It leaks no name directly, but a geid is exactly the key
-- that makes one joinable from qsr_employee_tenure, which is itself already gated the same way --
-- this keeps the two tables' effective audiences identical rather than accidentally widening one
-- of them.)
--
-- Idempotent -- safe to re-run.
create table if not exists public.qsr_geid_link (
  tenant_id   uuid        not null default '00000000-0000-0000-0000-000000000001',
  profile_id  uuid        not null references public.profiles(id) on delete cascade,
  loc         text        not null,                                   -- padded, e.g. '0003708' -- the store this match was made at
  geid        text        not null,
  matched_by  text        not null check (matched_by in ('name', 'job_code')),
  updated_at  timestamptz not null default now(),
  primary key (tenant_id, profile_id)
);

create index if not exists qsr_geid_link_geid_idx on public.qsr_geid_link (geid);

alter table public.qsr_geid_link enable row level security;

drop policy if exists "qsr_geid_link: tenant" on public.qsr_geid_link;
create policy "qsr_geid_link: tenant" on public.qsr_geid_link
  for all to authenticated
  using (tenant_id = '00000000-0000-0000-0000-000000000001'::uuid)
  with check (tenant_id = '00000000-0000-0000-0000-000000000001'::uuid);

-- Role gate (RESTRICTIVE, ANDed with the tenant policy above) -- same role set as
-- qsr_employee_pay_period_history's own role policy (schema-qsr-employee-pay-history.sql), since
-- this table exists only to make that one joinable.
drop policy if exists "qsr_geid_link: role" on public.qsr_geid_link;
create policy "qsr_geid_link: role" on public.qsr_geid_link
  as restrictive for select to authenticated
  using (get_my_role() in ('admin', 'owner', 'do'));

drop policy if exists "qsr_geid_link: loc" on public.qsr_geid_link;
create policy "qsr_geid_link: loc" on public.qsr_geid_link
  as restrictive for select to authenticated
  using ( (select public.my_locs()) is null
          or ltrim(loc, '0') in (select unnest((select public.my_locs()))) );

-- Write: service role only -- entirely computed/automated, never user-entered (same posture as
-- qsr_employee_tenure's own write policy).
drop policy if exists "qsr_geid_link: write service role" on public.qsr_geid_link;
create policy "qsr_geid_link: write service role" on public.qsr_geid_link
  for all using (auth.role() = 'service_role') with check (auth.role() = 'service_role');

comment on table public.qsr_geid_link is
  'Time-Off-profile <-> QSRSoft-geid identity bridge (owner ask, 2026-12-14) -- written only by scripts/qsrsoft-employee-roster-pull.mjs''s service-role key via scripts/lib/geid-match.mjs''s resolveGeidMatches(). Makes qsr_employee_pay_period_history (geid-keyed) joinable to a Time Off profile for the Payroll Entry List''s 4-pay-period trailing-average-hours feature. No name/pay data stored here; read RLS mirrors qsr_employee_pay_period_history''s own role gate (admin/owner/do) plus accessible_locs.';

-- ── VERIFY (expect real rows once scripts/qsrsoft-employee-roster-pull.mjs has run at least once
-- after this migration) ──────────────────────────────────────────────────────────────────────
--   select count(*) from public.qsr_geid_link;
--   select loc, matched_by, count(*) from public.qsr_geid_link group by 1, 2 order by 1;

-- ── ROLLBACK ─────────────────────────────────────────────────────────────────────────────────
-- drop table if exists public.qsr_geid_link;
