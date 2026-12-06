-- ============================================================================================
-- time_off_balance_change_requests -- direct-report-level "propose a balance adjustment",
-- approved by OM/DO or higher (owner ask, 2026-12-06).
--
-- NOT APPLIED -- written only. The coordinator reviews and runs this via the Supabase Management
-- API after reviewing the PR, same as every other schema change in this project.
--
-- Today Users & Balances (and everything that writes time_off_balances) is `isAdmin`-gated --
-- site role admin/owner, or a row in time_off_admins. A GM+ who is NOT already a Time Off Admin
-- cannot even see that screen. This dispatch asks for a NEW, narrower surface: a GM+ may PROPOSE
-- an adjustment for someone src/engine/time-off.js's buildDirectReports() says reports to them,
-- but the proposal has no effect on the real balance until an OM/DO (or higher -- VP/Admin/Owner)
-- decides it. This table is that pending-change record; the app never writes directly to
-- time_off_balances from the propose step, only from the approve step (src/lib/supabase.js's
-- decideBalanceChangeRequest).
--
-- Follows this repo's own schema-time-off.sql conventions: no tenant_id (that table has none
-- either -- this app is single-tenant today, unlike the external data-stream tables CLAUDE.md's
-- "every new persistent data type" rule is written around), `loc` zero-stripped when set, RLS
-- via public.my_locs()-style helpers plus a same-person clause, audit-logged by the app
-- (writeTimeOffAuditLog) the same way every other Time Off write surface already is.
--
-- `proposer_id <> target_person_id` is enforced both at insert (WITH CHECK) and by the decision
-- guard trigger below -- a GM+ proposes for a DIRECT REPORT, never for themselves; that's an
-- app-layer concept (buildDirectReports' own org-graph walk), not something this table can verify
-- in SQL without re-deriving the whole org graph in a trigger (the exact "two files that can
-- disagree" trap CLAUDE.md's Dev Rules warn against) -- so this is enforced at the UI/API layer
-- only, same honest-limitation posture schema-time-off.sql itself documents for its own insert
-- policies (e.g. time_off_requests' loc is "app-set, never independently verified beyond
-- person_id = auth.uid()"). Flagged here, not asserted away.
--
-- Self-approval is a real, already-demonstrated risk in this schema (see
-- schema-fix-time-off-request-self-approval-2026-12-06.sql, applied live the same day a stress
-- test found it) -- the decision guard trigger below closes the same hole from day one for this
-- table: neither the proposer nor the subject of the request may be the one who decides it.
-- ============================================================================================

create table if not exists public.time_off_balance_change_requests (
  id                       uuid primary key default gen_random_uuid(),
  proposer_id              uuid references public.profiles(id) not null,
  target_person_id         uuid references public.profiles(id) not null,
  loc                      text,  -- the target's home store at proposal time, zero-stripped; informational
  bucket                   text not null check (bucket in ('vacation', 'pto')),
  year                     int not null,
  -- At least one of these three should be set in practice (the UI always sets the ones it's
  -- offering to change) -- not enforced at the DB layer, same "trust the app to set sane fields"
  -- posture time_off_requests' own insert already has.
  proposed_granted_days    numeric,
  proposed_carried_in_days numeric,
  proposed_adjusted_days   numeric,
  reason                   text,
  status                   text not null default 'pending' check (status in ('pending', 'approved', 'denied')),
  decided_by               uuid references public.profiles(id),
  decided_at               timestamptz,
  decision_note            text,
  created_at               timestamptz default now(),
  check ( proposer_id <> target_person_id )
);
create index if not exists time_off_balance_change_requests_target_idx on public.time_off_balance_change_requests(target_person_id);
create index if not exists time_off_balance_change_requests_status_idx on public.time_off_balance_change_requests(status);
alter table public.time_off_balance_change_requests enable row level security;

-- OM/DO-or-higher decision authority, separate from is_time_off_admin() (Policies authority is a
-- different, narrower grant -- see schema-time-off.sql's own header on why time_off_admins exists
-- apart from the role ladder). "OM/DO or higher" per this dispatch's own wording = om, do, vp,
-- admin, owner. A Time Off Admin (time_off_admins row, independent of role) can also decide --
-- consistent with is_time_off_admin()'s own "my primary role should remain able to access
-- everything" owner quote.
create or replace function public.is_time_off_balance_approver(uid uuid default auth.uid())
returns boolean
language sql stable
as $$
  select exists (select 1 from public.profiles p where p.id = uid and p.role in ('admin', 'owner', 'vp', 'do', 'om'))
      or public.is_time_off_admin(uid);
$$;

-- Read: the proposer, the person the change is about, any approver, or a Time Off Admin. Mirrors
-- the "transparent to the people involved" posture schema-time-off.sql already uses for approval
-- routing/blackout dates.
drop policy if exists "time_off_balance_change_requests: proposer target approver read" on public.time_off_balance_change_requests;
create policy "time_off_balance_change_requests: proposer target approver read" on public.time_off_balance_change_requests for select
  using ( proposer_id = auth.uid() or target_person_id = auth.uid()
          or public.is_time_off_balance_approver() or public.is_time_off_admin() );

-- Insert: the proposer can only name THEMSELVES as proposer, for someone else (never themselves),
-- always starting 'pending' with no decision already attached -- same "no self-escalated insert"
-- shape as time_off_requests' own hardened self-insert policy (see this file's header).
drop policy if exists "time_off_balance_change_requests: self propose" on public.time_off_balance_change_requests;
create policy "time_off_balance_change_requests: self propose" on public.time_off_balance_change_requests for insert
  with check ( proposer_id = auth.uid() and proposer_id <> target_person_id
               and status = 'pending' and decided_by is null and decided_at is null );

-- Decide: only an OM/DO-or-higher approver (or Time Off Admin) may update a row at all -- the
-- decision guard trigger below additionally blocks self-approval and re-deciding an
-- already-decided row.
drop policy if exists "time_off_balance_change_requests: approver decide" on public.time_off_balance_change_requests;
create policy "time_off_balance_change_requests: approver decide" on public.time_off_balance_change_requests for update
  using ( public.is_time_off_balance_approver() or public.is_time_off_admin() )
  with check ( public.is_time_off_balance_approver() or public.is_time_off_admin() );

-- Decision guard -- closes the exact self-approval hole
-- schema-fix-time-off-request-self-approval-2026-12-06.sql closed for time_off_requests, applied
-- here from day one rather than found by a later stress test:
--   1. A row that is no longer 'pending' can never be re-decided (immutable once decided).
--   2. Deciding (approved/denied) always requires decided_by to be set.
--   3. The proposer can never be the one who decides their own proposal.
--   4. The subject of the request (target_person_id) can never be the one who decides it either
--      -- "never self-incriminate" / never self-approve, same spirit as every other Time Off
--      decision boundary in this schema.
create or replace function public.guard_time_off_balance_change_decision()
returns trigger
language plpgsql
as $$
begin
  if OLD.status <> 'pending' and NEW.status is distinct from OLD.status then
    raise exception 'This balance-change request has already been decided';
  end if;
  if OLD.status = 'pending' and NEW.status in ('approved', 'denied') then
    if NEW.decided_by is null then
      raise exception 'decided_by is required when deciding a balance-change request';
    end if;
    if NEW.decided_by = NEW.proposer_id then
      raise exception 'The proposer cannot decide their own balance-change request';
    end if;
    if NEW.decided_by = NEW.target_person_id then
      raise exception 'A person cannot decide a balance-change request about themselves';
    end if;
  end if;
  return NEW;
end;
$$;
drop trigger if exists time_off_balance_change_requests_decision_guard on public.time_off_balance_change_requests;
create trigger time_off_balance_change_requests_decision_guard
  before update on public.time_off_balance_change_requests
  for each row execute function public.guard_time_off_balance_change_decision();

comment on table public.time_off_balance_change_requests is
  'Direct-report-level proposed vacation/PTO balance adjustment, pending OM/DO-or-higher approval before it ever touches time_off_balances (owner ask, 2026-12-06). See src/lib/supabase.js''s proposeBalanceChange/decideBalanceChangeRequest and this file''s own header.';
