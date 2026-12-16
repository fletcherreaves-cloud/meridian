-- Official targets provenance (owner ask, Dec 16, card req-1797474900010 database side, item 2).
-- monthly_targets gains `source` ('upload' | 'smart_targets'); yearly_targets already has one (all 27 rows 'upload').
-- A trigger stamps updated_at/updated_by on every insert/update so "who and when" cannot depend on the client
-- remembering to send it. auth.uid() is NULL for service-role writes (scripts), in which case a supplied
-- updated_by is kept.
alter table public.monthly_targets add column if not exists source text not null default 'upload';
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'monthly_targets_source_check') then
    alter table public.monthly_targets add constraint monthly_targets_source_check check (source in ('upload','smart_targets'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'yearly_targets_source_check') then
    alter table public.yearly_targets add constraint yearly_targets_source_check check (source in ('upload','smart_targets'));
  end if;
end $$;

create or replace function public.stamp_target_write() returns trigger
language plpgsql security invoker set search_path = public as $$
begin
  new.updated_at := now();
  if auth.uid() is not null then new.updated_by := auth.uid(); end if;
  return new;
end $$;

drop trigger if exists stamp_target_write_trg on public.monthly_targets;
create trigger stamp_target_write_trg before insert or update on public.monthly_targets
  for each row execute function public.stamp_target_write();
drop trigger if exists stamp_target_write_trg on public.yearly_targets;
create trigger stamp_target_write_trg before insert or update on public.yearly_targets
  for each row execute function public.stamp_target_write();
