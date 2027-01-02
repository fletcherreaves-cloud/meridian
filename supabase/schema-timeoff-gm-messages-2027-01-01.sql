-- GM Messages: a GM can message the managers at their own store, inside Time Off (owner, 2026-12-21: GMs only send to
-- their own managers in the benefit program; managers do not send invites or reminders. Go-ahead 2027-01-01).
-- Settings > Teams > "GMs can message their managers". Off until an admin turns it on.
-- A GM's message is an ordinary Time Off announcement (login splash + bell, and/or email). The GM never writes the
-- announcement tables directly: these functions decide who is reachable, so the screen cannot widen it.
--   time_off_my_managers()               who the caller may message: active managers whose only store is the caller's store
--   time_off_send_manager_message(...)   sends, records who it is from, writes the audit log. Every id must be on that list
--   time_off_my_manager_messages()       what the caller sent, who has read it and who has not
--   time_off_stop_manager_message(id)    stops showing the caller's own message to anyone who has not read it
-- No row policy changes. Additive, safe to run twice. ROLLBACK: turn the setting off, or drop the four functions and the column.
begin;
alter table public.time_off_policies add column if not exists gm_messages boolean not null default false;

create or replace function public.time_off_my_managers()
returns table (id uuid, name text, title text)
language sql stable security definer set search_path = public, pg_temp as $$
  with me as (
    select p.id, p.tenant_id, coalesce(p.is_test, false) as is_test, ltrim(p.accessible_locs[1], '0') as loc
    from public.profiles p
    where p.id = auth.uid() and p.role = 'gm' and p.disabled_at is null and p.merged_into is null
      and cardinality(p.accessible_locs) = 1
      and coalesce((select t.gm_messages from public.time_off_policies t where t.id = 1), false))
  select p.id, coalesce(nullif(trim(p.name), ''), 'Manager'), p.position_tag
  from public.profiles p join me on p.tenant_id = me.tenant_id and p.id <> me.id
  where me.loc ~ '^[0-9]+$'
    and p.role in ('sm_am_dm', 'manager')
    and p.disabled_at is null and p.merged_into is null
    and cardinality(p.accessible_locs) = 1 and ltrim(p.accessible_locs[1], '0') = me.loc
    and coalesce(p.is_test, false) = me.is_test
  order by 2;
$$;

create or replace function public.time_off_send_manager_message(p_title text, p_body text, p_channels text[], p_person_ids uuid[])
returns table (announcement_id uuid, person_id uuid, loc text, from_name text)
language plpgsql security definer set search_path = public, pg_temp as $$
#variable_conflict use_column
declare
  v_title text := trim(coalesce(p_title, ''));
  v_body  text := trim(coalesce(p_body, ''));
  v_ids   uuid[];
  v_id    uuid;
  v_loc   text;
  v_name  text;
begin
  select ltrim(p.accessible_locs[1], '0'), coalesce(nullif(trim(p.name), ''), 'Your GM') into v_loc, v_name
  from public.profiles p where p.id = auth.uid() and p.role = 'gm';
  if v_loc is null or not exists (select 1 from public.time_off_my_managers()) then
    raise exception 'You can''t send messages from this account.' using errcode = '42501';
  end if;
  if v_title = '' or v_body = '' then raise exception 'Add a subject and a message.' using errcode = '22023'; end if;
  if length(v_title) > 120 or length(v_body) > 2000 then
    raise exception 'That message is too long.' using errcode = '22023';
  end if;
  if coalesce(cardinality(p_channels), 0) = 0 or not p_channels <@ array['alert', 'email']::text[] then
    raise exception 'Pick at least one way to send it.' using errcode = '22023';
  end if;
  select array_agg(distinct x) into v_ids from unnest(p_person_ids) x where x is not null;
  if v_ids is null then raise exception 'Pick at least one person.' using errcode = '22023'; end if;
  if exists (select 1 from unnest(v_ids) x where x not in (select m.id from public.time_off_my_managers() m)) then
    raise exception 'You can only message managers at your own store.' using errcode = '42501';
  end if;
  -- One sender at a time, so two quick taps cannot both pass the daily limit.
  perform pg_advisory_xact_lock(hashtextextended('gm_message:' || auth.uid()::text, 0));
  if (select count(*) from public.time_off_announcements a
      where a.created_by = auth.uid() and a.created_at > now() - interval '24 hours') >= 10 then
    raise exception 'That''s 10 messages in a day. Try again tomorrow.' using errcode = '54000';
  end if;

  insert into public.time_off_announcements (title, body, audience_type, audience_value, created_by, channels)
  values (v_title, v_body, 'individual',
          jsonb_build_object('personIds', to_jsonb(v_ids), 'sentBy', 'gm', 'loc', v_loc, 'fromName', v_name),
          auth.uid(), (select array_agg(distinct c) from unnest(p_channels) c))
  returning id into v_id;
  -- Written for email-only messages too: it is how the GM's list knows who it went to. An email-only row is already
  -- acknowledged, so it never shows as a splash.
  insert into public.time_off_announcement_reads (announcement_id, person_id, acknowledged_at)
  select v_id, x, case when 'alert' = any (p_channels) then null else now() end from unnest(v_ids) x;
  perform public.time_off_audit_write('announcement.gm_send', 'time_off_announcements', v_id::text, null,
    jsonb_build_object('title', v_title, 'loc', v_loc, 'channels', to_jsonb(p_channels), 'targetCount', cardinality(v_ids)));
  return query select v_id, x, v_loc, v_name from unnest(v_ids) x;
end;
$$;

create or replace function public.time_off_my_manager_messages()
returns table (id uuid, title text, body text, channels text[], created_at timestamptz, active boolean, sent_to integer, seen integer, waiting_on text[])
language sql stable security definer set search_path = public, pg_temp as $$
  select a.id, a.title, a.body, a.channels, a.created_at, a.active,
         count(r.id)::int, count(r.acknowledged_at)::int,
         coalesce(array_agg(coalesce(nullif(trim(p.name), ''), 'Manager') order by p.name) filter (where r.id is not null and r.acknowledged_at is null), '{}')
  from public.time_off_announcements a
  left join public.time_off_announcement_reads r on r.announcement_id = a.id
  left join public.profiles p on p.id = r.person_id
  where a.created_by = auth.uid() and a.audience_value ->> 'sentBy' = 'gm'
    and public.get_my_role() = 'gm'
  group by a.id order by a.created_at desc limit 50;
$$;

create or replace function public.time_off_stop_manager_message(p_id uuid)
returns boolean language plpgsql security definer set search_path = public, pg_temp as $$
declare v_n integer;
begin
  update public.time_off_announcements set active = false
  where id = p_id and created_by = auth.uid() and audience_value ->> 'sentBy' = 'gm' and active
    and public.get_my_role() = 'gm';
  get diagnostics v_n = row_count;
  if v_n > 0 then
    perform public.time_off_audit_write('announcement.gm_stop', 'time_off_announcements', p_id::text, null, null);
  end if;
  return v_n > 0;
end;
$$;

revoke all on function public.time_off_my_managers(), public.time_off_send_manager_message(text, text, text[], uuid[]),
  public.time_off_my_manager_messages(), public.time_off_stop_manager_message(uuid) from public, anon;
grant execute on function public.time_off_my_managers(), public.time_off_send_manager_message(text, text, text[], uuid[]),
  public.time_off_my_manager_messages(), public.time_off_stop_manager_message(uuid) to authenticated;
notify pgrst, 'reload schema';
commit;
