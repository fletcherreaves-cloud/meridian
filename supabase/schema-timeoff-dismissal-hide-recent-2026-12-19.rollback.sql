create or replace function public.log_time_off_exception_dismissal()
 returns trigger
 language plpgsql
 set search_path to 'public', 'pg_temp'
as $function$
begin
  insert into public.time_off_audit_log (actor_id, action, target_type, target_id, before_data, after_data)
  values (
    coalesce(NEW.undone_by, NEW.dismissed_by, auth.uid()),
    case when NEW.undone_at is not null then 'exception.dismiss_undo' else 'exception.dismiss' end,
    'time_off_exception_dismissals',
    NEW.id::text,
    case when TG_OP = 'UPDATE' then to_jsonb(OLD) else null end,
    to_jsonb(NEW)
  );
  return NEW;
end;
$function$;
alter table public.time_off_exception_dismissals drop column if exists hidden_from_recent_at;
