alter table vineyard_private.calendar_subscriptions
  add column year_group text check (year_group in ('YR', 'Y1', 'Y2', 'Y3', 'Y4', 'Y5', 'Y6')),
  add column pending_year_group text check (pending_year_group in ('YR', 'Y1', 'Y2', 'Y3', 'Y4', 'Y5', 'Y6')),
  add column preferences_pending boolean not null default false;

create or replace function public.request_vineyard_subscription(email_input text, year_group_input text)
returns void
language plpgsql
security definer
set search_path to ''
as $function$
declare
  recipient text := lower(btrim(email_input));
  subscription_id uuid;
begin
  if recipient is null or length(recipient) > 254 or recipient !~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$' then
    raise exception 'Invalid email address' using errcode = '22023';
  end if;
  if year_group_input is not null and year_group_input not in ('YR', 'Y1', 'Y2', 'Y3', 'Y4', 'Y5', 'Y6') then
    raise exception 'Invalid year group' using errcode = '22023';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('vineyard-calendar-subscription-confirmation', 0));
  if (select count(*) from vineyard_private.calendar_email_jobs
      where kind = 'confirm' and created_at > now() - interval '1 hour') >= 40 then
    raise exception 'Too many confirmation requests' using errcode = 'PT429';
  end if;

  insert into vineyard_private.calendar_subscriptions as s(email, year_group)
  values (recipient, year_group_input)
  on conflict (email) do update
  set requested_at = now(), confirmation_token = gen_random_uuid(),
      year_group = case when s.confirmed_at is null then excluded.year_group else s.year_group end,
      pending_year_group = case when s.confirmed_at is not null then excluded.year_group end,
      preferences_pending = s.confirmed_at is not null
  where (s.confirmed_at is null and s.requested_at < now() - interval '2 days')
     or (s.confirmed_at is not null and s.year_group is distinct from excluded.year_group
       and (not s.preferences_pending or s.requested_at < now() - interval '2 days'))
  returning id into subscription_id;

  if subscription_id is not null then
    insert into vineyard_private.calendar_email_jobs(subscription_id, delivery_key, kind)
    values (subscription_id, 'confirm/' || gen_random_uuid(), 'confirm');
  end if;
end;
$function$;

revoke all on function public.request_vineyard_subscription(text, text) from public;
grant execute on function public.request_vineyard_subscription(text, text) to anon, authenticated;

create or replace function public.request_vineyard_subscription(email_input text)
returns void
language sql
set search_path to ''
as $function$
  select public.request_vineyard_subscription(email_input, null);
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
        year_group = case when preferences_pending then pending_year_group else year_group end,
        pending_year_group = null, preferences_pending = false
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
    and (s.year_group is null or s.year_group = any(e.year_groups))
  on conflict do nothing;

  if uk_now::time >= time '08:00' then
    insert into vineyard_private.calendar_email_jobs
      (subscription_id, delivery_key, kind, event_id, event_date, event_name, event_time)
    select s.id, 'reminder/' || e.id || '/' || e.event_date, 'reminder', e.id, e.event_date, e.name, e.event_time
    from public.vineyard_events e cross join vineyard_private.calendar_subscriptions s
    where e.status = 'confirmed' and e.event_date = uk_now::date + 2 and s.confirmed_at is not null
      and (s.year_group is null or s.year_group = any(e.year_groups))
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
        and (s.year_group is null or s.year_group = any(e.year_groups))
        and e.event_date = j.event_date and e.event_date >= timezone('Europe/London', now())::date));
$function$;

alter table vineyard_private.event_volunteers
  drop constraint event_volunteers_pkey,
  drop constraint event_volunteers_delivery_token_key,
  alter column email drop not null,
  add constraint event_volunteers_pkey primary key (delivery_token),
  add constraint event_volunteers_event_email_key unique (event_id, email);

CREATE OR REPLACE FUNCTION public.vineyard_volunteer_availability(target_event uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select jsonb_build_object('required', e.volunteers_required,
    'unlimited', e.event_type = 'planning_session',
    'remaining', case when e.event_type = 'event' then greatest(0, e.volunteers_required - (
      select count(*) from vineyard_private.event_volunteers v where v.event_id = e.id)) end,
    'open', e.status = 'confirmed'
      and now() < ((e.event_date + time '23:00') at time zone 'Europe/London'))
  from public.vineyard_events e where e.id = target_event;
$function$;

CREATE OR REPLACE FUNCTION public.get_vineyard_volunteer_email(token_input uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select jsonb_build_object('email', v.email, 'withdrawal_token', v.withdrawal_token,
    'event_id', e.id, 'event_name', e.name, 'event_date', e.event_date)
  from vineyard_private.event_volunteers v join public.vineyard_events e on e.id = v.event_id
  where v.delivery_token = token_input and v.email_sent_at is null and v.email is not null
    and now() < ((e.event_date + time '23:00') at time zone 'Europe/London');
$function$;

CREATE OR REPLACE FUNCTION vineyard_private.dispatch_volunteer_emails()
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  queued_token uuid;
begin
  for queued_token in
    with pending as (
      select delivery_token from vineyard_private.event_volunteers
      where email_sent_at is null and email is not null and next_email_attempt <= now() and created_at > now() - interval '23 hours'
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
$function$;

create or replace function vineyard_private.purge_volunteer_emails()
returns void
language sql
set search_path to ''
as $function$
  update vineyard_private.event_volunteers as volunteer
  set email = null
  from public.vineyard_events as event
  where volunteer.event_id = event.id
    and volunteer.email is not null
    and now() >= ((event.event_date + time '23:00') at time zone 'Europe/London');
$function$;

revoke all on function vineyard_private.purge_volunteer_emails() from public, anon, authenticated;

select cron.schedule('vineyard-volunteer-email-retention', '* * * * *',
  'select vineyard_private.purge_volunteer_emails()');
