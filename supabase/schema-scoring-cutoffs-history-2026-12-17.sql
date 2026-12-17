-- Scoring cutoffs: change history (card req-1797474900005, item 6, the in-app Colors editor, 2026-12-17).
-- NOT APPLIED. The coordinator applies DDL. Safe to run before or after the app deploy: until it runs, the editor still
-- saves, and its history panel says the log table is not there yet.
--
-- What this adds: ONE new table, public.scoring_cutoffs_history, plus ONE trigger on public.scoring_cutoffs that fills it.
-- Nothing existing is altered. A trigger (not client code) so that NO write path can skip the log: the in-app editor, a
-- monthly upload, and a service-role script are all recorded the same way. Each row says who, when, which metric and
-- month, the old value, the new value, and the source before and after ('upload' | 'app'). A NULL value is a blank cell
-- (no yellow); old_value is NULL on an insert only because there was no row, which `op` says.
--
-- Upload vs app edit: a monthly upload upserts its metrics with source 'upload', so it replaces an in-app edit of the same
-- metric and month, and this trigger logs that overwrite (op 'update', old_source 'app', new_source 'upload'). A metric the
-- workbook does not list is not touched. A re-upload that changes nothing (same value, same source) logs nothing.
--
-- RLS mirrors scoring_cutoffs: tenant-scoped read for authenticated users, and NO insert/update/delete policy at all for
-- anyone, so the log is append-only and cannot be edited or forged from the client. Only the SECURITY DEFINER trigger
-- function writes it. (Service-role bypasses RLS as everywhere; it is not used by the app.)

create table if not exists public.scoring_cutoffs_history (
  id          uuid primary key default gen_random_uuid(),
  tenant_id   uuid not null default '00000000-0000-0000-0000-000000000001',
  metric      text not null,
  year        integer not null,
  month       integer not null,
  op          text not null check (op in ('insert', 'update', 'delete')),
  old_value   double precision,             -- NULL = blank, or no row before (op = 'insert')
  new_value   double precision,             -- NULL = blank, or row removed (op = 'delete')
  old_source  text,
  new_source  text,
  changed_by  uuid references public.profiles(id),
  changed_at  timestamptz not null default now()
);

create index if not exists scoring_cutoffs_history_period_idx on public.scoring_cutoffs_history (year, month, changed_at desc);

alter table public.scoring_cutoffs_history enable row level security;

drop policy if exists scoring_cutoffs_history_read on public.scoring_cutoffs_history;
create policy scoring_cutoffs_history_read on public.scoring_cutoffs_history
  for select to authenticated
  using (tenant_id = '00000000-0000-0000-0000-000000000001'::uuid);

-- Belt and braces: no direct writes from the API roles, whatever policies exist.
revoke insert, update, delete on public.scoring_cutoffs_history from anon, authenticated;

create or replace function public.scoring_cutoffs_log_change()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op = 'INSERT' then
    insert into public.scoring_cutoffs_history (tenant_id, metric, year, month, op, old_value, new_value, old_source, new_source, changed_by)
    values (new.tenant_id, new.metric, new.year, new.month, 'insert', null, new.yellow_up_to, null, new.source, coalesce(new.updated_by, auth.uid()));
    return new;
  elsif tg_op = 'UPDATE' then
    if new.yellow_up_to is distinct from old.yellow_up_to or new.source is distinct from old.source then
      insert into public.scoring_cutoffs_history (tenant_id, metric, year, month, op, old_value, new_value, old_source, new_source, changed_by)
      values (new.tenant_id, new.metric, new.year, new.month, 'update', old.yellow_up_to, new.yellow_up_to, old.source, new.source, coalesce(new.updated_by, auth.uid()));
    end if;
    return new;
  else
    insert into public.scoring_cutoffs_history (tenant_id, metric, year, month, op, old_value, new_value, old_source, new_source, changed_by)
    values (old.tenant_id, old.metric, old.year, old.month, 'delete', old.yellow_up_to, null, old.source, null, auth.uid());
    return old;
  end if;
end;
$$;
revoke all on function public.scoring_cutoffs_log_change() from public;

drop trigger if exists scoring_cutoffs_log on public.scoring_cutoffs;
create trigger scoring_cutoffs_log
  after insert or update or delete on public.scoring_cutoffs
  for each row execute function public.scoring_cutoffs_log_change();

comment on table public.scoring_cutoffs_history is
  'Append-only log of every change to scoring_cutoffs (upload or in-app edit): who, when, metric, month, old and new value. Filled by trigger scoring_cutoffs_log. Card req-1797474900005.';
