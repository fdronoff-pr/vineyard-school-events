alter table public.vineyard_events add column volunteers_required integer not null default 0
  check (volunteers_required between 0 and 1000);
grant update (volunteers_required) on public.vineyard_events to authenticated;

CREATE OR REPLACE FUNCTION public.save_vineyard_calendar_event(details jsonb, existing_id uuid, source_suggestion_id uuid, added_photos jsonb, removed_photo_ids uuid[])
 RETURNS uuid
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  saved_id uuid;
  groups text[] := array(select jsonb_array_elements_text(details->'year_groups'));
begin
  if not public.is_vineyard_admin() then
    raise insufficient_privilege using message = 'Administrator access required';
  end if;
  if existing_id is not null then
    update public.vineyard_events
       set event_date = (details->>'event_date')::date,
           name = details->>'name', event_time = details->>'event_time',
           description = details->>'description', volunteers_required = coalesce((details->>'volunteers_required')::integer, volunteers_required), year_groups = groups, status = details->>'status',
           event_description = coalesce(details->>'event_description', event_description),
           activity_ideas = case when details ? 'activity_ideas' then array(select jsonb_array_elements_text(details->'activity_ideas')) else activity_ideas end
     where id = existing_id returning id into saved_id;
    if saved_id is null then return null; end if;
  else
    if source_suggestion_id is not null then
      delete from public.vineyard_suggestions where id = source_suggestion_id;
      if not found then return null; end if;
    end if;
    insert into public.vineyard_events (event_date, name, event_time, description, event_description, year_groups, status, activity_ideas, volunteers_required)
    values ((details->>'event_date')::date, details->>'name', details->>'event_time',
      details->>'description', coalesce(details->>'event_description', ''), groups, details->>'status',
      array(select jsonb_array_elements_text(details->'activity_ideas')), coalesce((details->>'volunteers_required')::integer, 0))
    returning id into saved_id;
  end if;

  if cardinality(removed_photo_ids) > 0 then
    delete from public.vineyard_event_photos
    where event_id = saved_id and id = any(removed_photo_ids);
  end if;
  insert into public.vineyard_event_photos (event_id, content_base64)
  select saved_id, content from jsonb_array_elements_text(added_photos) as photo(content);
  return saved_id;
end;
$function$;

create table vineyard_private.event_volunteers (
  event_id uuid not null references public.vineyard_events(id) on delete cascade,
  email text not null,
  volunteer_name text not null,
  year_group text not null,
  class_name text not null,
  phone text,
  withdrawal_token uuid not null unique default gen_random_uuid(),
  delivery_token uuid not null unique default gen_random_uuid(),
  created_at timestamptz not null default now(),
  next_email_attempt timestamptz not null default now(),
  email_sent_at timestamptz,
  primary key (event_id, email)
);
alter table vineyard_private.event_volunteers enable row level security;
revoke all on vineyard_private.event_volunteers from public, anon, authenticated;

create function public.vineyard_volunteer_availability(target_event uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('required', e.volunteers_required,
    'remaining', greatest(0, e.volunteers_required - (
      select count(*) from vineyard_private.event_volunteers v where v.event_id = e.id)),
    'open', (now() at time zone 'Europe/London')::date <= e.event_date)
  from public.vineyard_events e where e.id = target_event;
$$;

create function public.apply_vineyard_volunteer(
  target_event uuid, name_input text, year_input text, class_input text, phone_input text, email_input text
)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  address text := lower(btrim(coalesce(email_input, '')));
  availability jsonb;
begin
  if char_length(btrim(coalesce(name_input, ''))) not between 1 and 120
     or char_length(btrim(coalesce(class_input, ''))) not between 1 and 80
     or year_input is null or year_input not in ('YR', 'Y1', 'Y2', 'Y3', 'Y4', 'Y5', 'Y6')
     or char_length(coalesce(phone_input, '')) > 40
     or char_length(address) > 254 or address !~ '^[^[:space:]@<>(),;:]+@[^[:space:]@<>(),;:]+\.[^[:space:]@<>(),;:]+$'
  then return jsonb_build_object('result', 'invalid');
  end if;
  -- Serialize capacity edits, applications and withdrawals for each event.
  perform 1 from public.vineyard_events where id = target_event for update;
  if not found then return jsonb_build_object('result', 'missing'); end if;
  availability := public.vineyard_volunteer_availability(target_event);
  if not (availability->>'open')::boolean then
    return jsonb_build_object('result', 'closed', 'availability', availability);
  end if;
  if exists (select 1 from vineyard_private.event_volunteers where event_id = target_event and email = address) then
    return jsonb_build_object('result', 'duplicate', 'availability', availability);
  end if;
  if (availability->>'remaining')::integer = 0 then
    return jsonb_build_object('result', 'full', 'availability', availability);
  end if;
  insert into vineyard_private.event_volunteers (event_id, email, volunteer_name, year_group, class_name, phone)
  values (target_event, address, btrim(name_input), year_input, btrim(class_input), nullif(btrim(phone_input), ''));
  return jsonb_build_object('result', 'applied', 'availability', public.vineyard_volunteer_availability(target_event));
end;
$$;

create function public.withdraw_vineyard_volunteer(target_event uuid, token_input uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  event_day date;
begin
  select event_date into event_day from public.vineyard_events where id = target_event for update;
  if not found then return jsonb_build_object('result', 'missing'); end if;
  if now() >= ((event_day + time '00:01') at time zone 'Europe/London') then
    return jsonb_build_object('result', 'expired');
  end if;
  delete from vineyard_private.event_volunteers where event_id = target_event and withdrawal_token = token_input;
  if not found then return jsonb_build_object('result', 'missing'); end if;
  return jsonb_build_object('result', 'withdrawn', 'availability', public.vineyard_volunteer_availability(target_event));
end;
$$;

create function public.list_vineyard_volunteers(target_event uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_vineyard_admin() then
    raise insufficient_privilege using message = 'Administrator access required';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('name', volunteer_name, 'year_group', year_group,
      'class_name', class_name, 'email', email) order by created_at, email)
    from vineyard_private.event_volunteers where event_id = target_event
  ), '[]'::jsonb);
end;
$$;

create function public.get_vineyard_volunteer_email(token_input uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('email', v.email, 'withdrawal_token', v.withdrawal_token,
    'event_id', e.id, 'event_name', e.name, 'event_date', e.event_date)
  from vineyard_private.event_volunteers v join public.vineyard_events e on e.id = v.event_id
  where v.delivery_token = token_input and v.email_sent_at is null;
$$;

create function public.mark_vineyard_volunteer_email_sent(token_input uuid)
returns void language sql security definer set search_path = '' as $$
  update vineyard_private.event_volunteers set email_sent_at = now() where delivery_token = token_input;
$$;

revoke all on function public.vineyard_volunteer_availability(uuid),
  public.apply_vineyard_volunteer(uuid, text, text, text, text, text),
  public.withdraw_vineyard_volunteer(uuid, uuid), public.list_vineyard_volunteers(uuid),
  public.get_vineyard_volunteer_email(uuid), public.mark_vineyard_volunteer_email_sent(uuid)
from public, anon, authenticated, service_role;
grant execute on function public.vineyard_volunteer_availability(uuid),
  public.apply_vineyard_volunteer(uuid, text, text, text, text, text),
  public.withdraw_vineyard_volunteer(uuid, uuid) to anon, authenticated;
grant execute on function public.list_vineyard_volunteers(uuid) to authenticated;
grant execute on function public.get_vineyard_volunteer_email(uuid),
  public.mark_vineyard_volunteer_email_sent(uuid) to service_role;

create function vineyard_private.dispatch_volunteer_emails()
returns void language plpgsql set search_path = '' as $$
declare
  queued_token uuid;
begin
  for queued_token in
    with pending as (
      select delivery_token from vineyard_private.event_volunteers
      where email_sent_at is null and next_email_attempt <= now() and created_at > now() - interval '23 hours'
      order by next_email_attempt limit 25 for update skip locked
    )
    update vineyard_private.event_volunteers v set
      next_email_attempt = now() + case when v.next_email_attempt = v.created_at
        then interval '2 minutes' else interval '10 minutes' end
    from pending where v.delivery_token = pending.delivery_token returning v.delivery_token
  loop
    perform net.http_post(
      url := 'https://gnxdeoqxtbvoirlmltjf.supabase.co/functions/v1/send-vineyard-volunteer-email',
      body := jsonb_build_object('token', queued_token), timeout_milliseconds := 20000);
  end loop;
end;
$$;
revoke all on function vineyard_private.dispatch_volunteer_emails() from public, anon, authenticated;
select cron.schedule('vineyard-volunteer-confirmations', '* * * * *', 'select vineyard_private.dispatch_volunteer_emails()');
