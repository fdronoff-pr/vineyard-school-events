alter table vineyard_private.calendar_subscriptions
  drop constraint calendar_subscriptions_year_group_check,
  drop constraint calendar_subscriptions_pending_year_group_check,
  alter column year_group type text[] using case when year_group is null then '{}'::text[] else array[year_group] end,
  alter column pending_year_group type text[] using
    case when pending_year_group is not null then array[pending_year_group]
         when preferences_pending then '{}'::text[] end;
alter table vineyard_private.calendar_subscriptions rename column year_group to year_groups;
alter table vineyard_private.calendar_subscriptions rename column pending_year_group to pending_year_groups;
alter table vineyard_private.calendar_subscriptions
  alter column year_groups set default '{}'::text[],
  alter column year_groups set not null,
  add constraint calendar_subscriptions_year_groups_check
    check (year_groups <@ array['YR', 'Y1', 'Y2', 'Y3', 'Y4', 'Y5', 'Y6'] and array_position(year_groups, null) is null),
  add constraint calendar_subscriptions_pending_year_groups_check
    check (pending_year_groups <@ array['YR', 'Y1', 'Y2', 'Y3', 'Y4', 'Y5', 'Y6'] and array_position(pending_year_groups, null) is null);

CREATE OR REPLACE FUNCTION public.request_vineyard_subscription(email_input text, year_groups_input text[])
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  recipient text := lower(btrim(email_input));
  subscription_id uuid;
  selected_groups text[] := coalesce(year_groups_input, '{}'::text[]);
begin
  if recipient is null or length(recipient) > 254 or recipient !~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$' then
    raise exception 'Invalid email address' using errcode = '22023';
  end if;
  if cardinality(selected_groups) > 7 or array_position(selected_groups, null) is not null
     or not (selected_groups <@ array['YR', 'Y1', 'Y2', 'Y3', 'Y4', 'Y5', 'Y6']) then
    raise exception 'Invalid year groups' using errcode = '22023';
  end if;
  selected_groups := array(select distinct group_code from unnest(selected_groups) as group_code order by group_code);
  if cardinality(selected_groups) = 7 then selected_groups := '{}'::text[]; end if;

  perform pg_advisory_xact_lock(hashtextextended('vineyard-calendar-subscription-confirmation', 0));
  if (select count(*) from vineyard_private.calendar_email_jobs
      where kind = 'confirm' and created_at > now() - interval '1 hour') >= 40 then
    raise exception 'Too many confirmation requests' using errcode = 'PT429';
  end if;

  insert into vineyard_private.calendar_subscriptions as s(email, year_groups)
  values (recipient, selected_groups)
  on conflict (email) do update
  set requested_at = now(), confirmation_token = gen_random_uuid(),
      year_groups = case when s.confirmed_at is null then excluded.year_groups else s.year_groups end,
      pending_year_groups = case when s.confirmed_at is not null then excluded.year_groups end,
      preferences_pending = s.confirmed_at is not null
  where (s.confirmed_at is null and s.requested_at < now() - interval '2 days')
     or (s.confirmed_at is not null and s.year_groups is distinct from excluded.year_groups
       and (not s.preferences_pending or s.requested_at < now() - interval '2 days'))
  returning id into subscription_id;

  if subscription_id is not null then
    insert into vineyard_private.calendar_email_jobs(subscription_id, delivery_key, kind)
    values (subscription_id, 'confirm/' || gen_random_uuid(), 'confirm');
  end if;
end;
$function$;

revoke all on function public.request_vineyard_subscription(text, text[]) from public;
grant execute on function public.request_vineyard_subscription(text, text[]) to anon, authenticated;

create or replace function public.request_vineyard_subscription(email_input text, year_group_input text)
returns void
language sql
set search_path to ''
as $function$
  select public.request_vineyard_subscription(email_input, case when year_group_input is null then '{}'::text[] else array[year_group_input] end);
$function$;

create or replace function public.request_vineyard_subscription(email_input text)
returns void
language sql
set search_path to ''
as $function$
  select public.request_vineyard_subscription(email_input, '{}'::text[]);
$function$;

CREATE OR REPLACE FUNCTION public.manage_vineyard_subscription(token_input uuid, action_input text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if action_input = 'confirm' then
    update vineyard_private.calendar_subscriptions
    set confirmed_at = coalesce(confirmed_at, now()),
        year_groups = case when preferences_pending then pending_year_groups else year_groups end,
        pending_year_groups = null, preferences_pending = false
    where confirmation_token = token_input
      and ((confirmed_at is not null and not preferences_pending) or requested_at > now() - interval '2 days');
    return found;
  elsif action_input = 'unsubscribe' then
    delete from vineyard_private.calendar_subscriptions where unsubscribe_token = token_input;
    return found;
  end if;
  return false;
end;
$function$;

CREATE OR REPLACE FUNCTION vineyard_private.dispatch_calendar_emails()
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  uk_now timestamp := timezone('Europe/London', now());
  queued_token uuid;
begin
  insert into vineyard_private.calendar_email_jobs
    (subscription_id, delivery_key, kind, event_id, event_date, event_name, event_time)
  select s.id, 'added/' || e.id, 'added', e.id, e.event_date, e.name, e.event_time
  from vineyard_private.calendar_publications p
  join public.vineyard_events e on e.id = p.event_id
  join vineyard_private.calendar_subscriptions s on s.confirmed_at <= p.published_at
  where p.published_at > now() - interval '23 hours' and e.status = 'confirmed' and e.event_date >= uk_now::date
    and (cardinality(s.year_groups) = 0 or s.year_groups && e.year_groups)
  on conflict do nothing;

  if uk_now::time >= time '08:00' then
    insert into vineyard_private.calendar_email_jobs
      (subscription_id, delivery_key, kind, event_id, event_date, event_name, event_time)
    select s.id, 'reminder/' || e.id || '/' || e.event_date, 'reminder', e.id, e.event_date, e.name, e.event_time
    from public.vineyard_events e cross join vineyard_private.calendar_subscriptions s
    where e.status = 'confirmed' and e.event_date = uk_now::date + 2 and s.confirmed_at is not null
      and (cardinality(s.year_groups) = 0 or s.year_groups && e.year_groups)
    on conflict do nothing;
  end if;

  delete from vineyard_private.calendar_subscriptions where confirmed_at is null and requested_at < now() - interval '7 days';
  delete from vineyard_private.calendar_email_jobs
  where (kind = 'confirm' and created_at < now() - interval '7 days') or event_date < uk_now::date - 7;

  for queued_token in
    with pending as (
      select j.id from vineyard_private.calendar_email_jobs j
      where j.sent_at is null and j.next_attempt <= now() and j.created_at > now() - interval '23 hours'
      order by j.next_attempt, j.id limit 4 for update skip locked
    )
    update vineyard_private.calendar_email_jobs j
    set next_attempt = now() + interval '10 minutes'
    from pending where j.id = pending.id returning j.id
  loop
    perform net.http_post(
      url := 'https://gnxdeoqxtbvoirlmltjf.supabase.co/functions/v1/send-vineyard-calendar-email',
      body := jsonb_build_object('token', queued_token), timeout_milliseconds := 20000);
  end loop;
end;
$function$;

CREATE OR REPLACE FUNCTION public.get_vineyard_calendar_email(token_input uuid)
 RETURNS jsonb
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select jsonb_build_object(
    'email', s.email, 'kind', j.kind, 'confirmation_token', s.confirmation_token,
    'unsubscribe_token', s.unsubscribe_token, 'event_id', j.event_id, 'event_date', j.event_date,
    'event_name', j.event_name, 'event_time', j.event_time
  )
  from vineyard_private.calendar_email_jobs j
  join vineyard_private.calendar_subscriptions s on s.id = j.subscription_id
  left join public.vineyard_events e on e.id = j.event_id
  where j.id = token_input and j.sent_at is null and j.created_at > now() - interval '23 hours'
    and ((j.kind = 'confirm' and (s.confirmed_at is null or s.preferences_pending)
        and j.created_at >= s.requested_at)
      or (j.kind <> 'confirm' and s.confirmed_at is not null and e.status = 'confirmed'
        and (cardinality(s.year_groups) = 0 or s.year_groups && e.year_groups)
        and e.event_date = j.event_date and e.event_date >= timezone('Europe/London', now())::date));
$function$;

CREATE OR REPLACE FUNCTION public.apply_vineyard_volunteer(target_event uuid, name_input text, year_input text, class_input text, phone_input text, email_input text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  address text := lower(btrim(coalesce(email_input, '')));
  availability jsonb;
begin
  if char_length(btrim(coalesce(name_input, ''))) not between 1 and 120
     or char_length(btrim(coalesce(class_input, ''))) not between 1 and 80
     or year_input is null or year_input not in ('YR', 'Y1', 'Y2', 'Y3', 'Y4', 'Y5', 'Y6')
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
  if not (availability->>'unlimited')::boolean and (availability->>'remaining')::integer = 0 then
    return jsonb_build_object('result', 'full', 'availability', availability);
  end if;
  insert into vineyard_private.event_volunteers (event_id, email, volunteer_name, year_group, class_name)
  values (target_event, address, btrim(name_input), year_input, btrim(class_input))
  on conflict (event_id, email) do nothing;
  return jsonb_build_object('result', 'applied', 'availability', public.vineyard_volunteer_availability(target_event));
end;
$function$;
