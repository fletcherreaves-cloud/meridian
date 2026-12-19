-- Fix (2026-12-19): Clear list / Show cleared failed for dismissals made by someone else. The audit row's
-- actor was coalesce(undone_by, dismissed_by, auth.uid()), so hiding a dismissal another admin made logged
-- that admin as the actor and time_off_audit_log_guard() refused it. Hide/unhide is now logged under the
-- person who clicked (auth.uid()), falling back to the old value only when there is no signed-in user.
create or replace function public.log_time_off_exception_dismissal()
 returns trigger
 language plpgsql
 set search_path to 'public', 'pg_temp'
as $function$
declare
  is_hide boolean := TG_OP = 'UPDATE'
    and OLD.hidden_from_recent_at is distinct from NEW.hidden_from_recent_at
    and OLD.undone_at is not distinct from NEW.undone_at
    and OLD.dismissed_at is not distinct from NEW.dismissed_at;
begin
  insert into public.time_off_audit_log (actor_id, action, target_type, target_id, before_data, after_data)
  values (
    case when is_hide then coalesce(auth.uid(), NEW.undone_by, NEW.dismissed_by)
         else coalesce(NEW.undone_by, NEW.dismissed_by, auth.uid()) end,
    case
      when is_hide then case when NEW.hidden_from_recent_at is null then 'exception.recent_unhide' else 'exception.recent_hide' end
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
