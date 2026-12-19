-- Sync Exceptions "Recently actioned" can be cleared without undoing anything (owner ask 2026-12-19:
-- "clear them from the recently actioned for this pass to get us in a clean stage").
-- hidden_from_recent_at only hides a dismissal from that list; the dismissal itself still applies,
-- and "Show cleared" brings it back so it can still be undone.
alter table public.time_off_exception_dismissals add column if not exists hidden_from_recent_at timestamptz;

-- The audit trigger labelled every update as a dismiss or an undo. Hiding from the list is neither.
create or replace function public.log_time_off_exception_dismissal()
 returns trigger
 language plpgsql
 set search_path to 'public', 'pg_temp'
as $function$
begin
  insert into public.time_off_audit_log (actor_id, action, target_type, target_id, before_data, after_data)
  values (
    coalesce(NEW.undone_by, NEW.dismissed_by, auth.uid()),
    case
      when NEW.undone_at is not null and (TG_OP = 'INSERT' or OLD.undone_at is null) then 'exception.dismiss_undo'
      when TG_OP = 'UPDATE' and OLD.hidden_from_recent_at is distinct from NEW.hidden_from_recent_at
        and OLD.undone_at is not distinct from NEW.undone_at and OLD.dismissed_at is not distinct from NEW.dismissed_at
        then case when NEW.hidden_from_recent_at is null then 'exception.recent_unhide' else 'exception.recent_hide' end
      when NEW.undone_at is not null then 'exception.dismiss_undo'
      else 'exception.dismiss'
    end,
    'time_off_exception_dismissals',
    NEW.id::text,
    case when TG_OP = 'UPDATE' then to_jsonb(OLD) else null end,
    to_jsonb(NEW)
  );
  return NEW;
end;
$function$;
