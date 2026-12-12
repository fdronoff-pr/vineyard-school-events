create table vineyard_private.calendar_subscriptions (
  id uuid primary key default gen_random_uuid(),
  email text not null unique,
  confirmation_token uuid not null unique default gen_random_uuid(),
  unsubscribe_token uuid not null unique default gen_random_uuid(),
  requested_at timestamptz not null default now(),
  confirmed_at timestamptz
);

create table vineyard_private.calendar_publications (
  event_id uuid primary key references public.vineyard_events(id) on delete cascade,
  published_at timestamptz not null default now()
);

create table vineyard_private.calendar_email_jobs (
  id uuid primary key default gen_random_uuid(),
  subscription_id uuid not null references vineyard_private.calendar_subscriptions(id) on delete cascade,
  delivery_key text not null,
  kind text not null check (kind in ('confirm', 'added', 'reminder')),
  event_id uuid references public.vineyard_events(id) on delete cascade,
  event_date date,
  event_name text,
  event_time text,
  created_at timestamptz not null default now(),
  next_attempt timestamptz not null default now(),
  sent_at timestamptz,
  unique (subscription_id, delivery_key)
);

alter table vineyard_private.calendar_subscriptions enable row level security;
alter table vineyard_private.calendar_publications enable row level security;
alter table vineyard_private.calendar_email_jobs enable row level security;
revoke all on vineyard_private.calendar_subscriptions, vineyard_private.calendar_publications,
  vineyard_private.calendar_email_jobs from public, anon, authenticated;
create index vineyard_calendar_email_pending on vineyard_private.calendar_email_jobs(next_attempt) where sent_at is null;
create index vineyard_calendar_email_event on vineyard_private.calendar_email_jobs(event_id) where event_id is not null;

create function vineyard_private.record_calendar_publication()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.status = 'confirmed' then
    if tg_op = 'INSERT' or old.status is distinct from new.status then
      insert into vineyard_private.calendar_publications(event_id)
      values (new.id) on conflict do nothing;
    end if;
  end if;
  return new;
end;
$$;

create trigger vineyard_record_calendar_publication after insert or update of status on public.vineyard_events
for each row execute function vineyard_private.record_calendar_publication();

create function public.request_vineyard_subscription(email_input text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  recipient text := lower(btrim(email_input));
  subscription_id uuid;
begin
  if recipient is null or length(recipient) > 254 or recipient !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$' then
    raise exception 'Invalid email address' using errcode = '22023';
  end if;

  -- Limit confirmation mail even if a caller uses the public RPC directly.
  perform pg_advisory_xact_lock(hashtextextended('vineyard-calendar-subscription-confirmation', 0));
  if (select count(*) from vineyard_private.calendar_email_jobs
      where kind = 'confirm' and created_at > now() - interval '1 hour') >= 40 then
    raise exception 'Too many confirmation requests' using errcode = 'PT429';
  end if;
  insert into vineyard_private.calendar_subscriptions as s(email) values (recipient)
  on conflict(email) do update set requested_at = now(), confirmation_token = gen_random_uuid()
  where s.confirmed_at is null and s.requested_at < now() - interval '2 days'
  returning id into subscription_id;

  if subscription_id is not null then
    insert into vineyard_private.calendar_email_jobs(subscription_id, delivery_key, kind)
    values (subscription_id, 'confirm/' || gen_random_uuid(), 'confirm');
  end if;
end;
$$;

create function public.manage_vineyard_subscription(token_input uuid, action_input text)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  if action_input = 'confirm' then
    update vineyard_private.calendar_subscriptions
    set confirmed_at = coalesce(confirmed_at, now())
    where confirmation_token = token_input and (confirmed_at is not null or requested_at > now() - interval '2 days');
    return found;
  elsif action_input = 'unsubscribe' then
    delete from vineyard_private.calendar_subscriptions where unsubscribe_token = token_input;
    return found;
  end if;
  return false;
end;
$$;

create function public.get_vineyard_calendar_email(token_input uuid)
returns jsonb language sql security definer set search_path = '' as $$
  select jsonb_build_object(
    'email', s.email, 'kind', j.kind, 'confirmation_token', s.confirmation_token,
    'unsubscribe_token', s.unsubscribe_token, 'event_id', j.event_id, 'event_date', j.event_date,
    'event_name', j.event_name, 'event_time', j.event_time
  )
  from vineyard_private.calendar_email_jobs j
  join vineyard_private.calendar_subscriptions s on s.id = j.subscription_id
  left join public.vineyard_events e on e.id = j.event_id
  where j.id = token_input and j.sent_at is null and j.created_at > now() - interval '23 hours'
    and ((j.kind = 'confirm' and s.confirmed_at is null and j.created_at >= s.requested_at)
      or (j.kind <> 'confirm' and s.confirmed_at is not null and e.status = 'confirmed'
        and e.event_date = j.event_date and e.event_date >= timezone('Europe/London', now())::date));
$$;

create function public.mark_vineyard_calendar_email_sent(token_input uuid)
returns void language sql security definer set search_path = '' as $$
  update vineyard_private.calendar_email_jobs set sent_at = now() where id = token_input and sent_at is null;
$$;

create function vineyard_private.dispatch_calendar_emails()
returns void language plpgsql set search_path = '' as $$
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
  on conflict do nothing;

  if uk_now::time >= time '08:00' then
    insert into vineyard_private.calendar_email_jobs
      (subscription_id, delivery_key, kind, event_id, event_date, event_name, event_time)
    select s.id, 'reminder/' || e.id || '/' || e.event_date, 'reminder', e.id, e.event_date, e.name, e.event_time
    from public.vineyard_events e cross join vineyard_private.calendar_subscriptions s
    where e.status = 'confirmed' and e.event_date = uk_now::date + 2 and s.confirmed_at is not null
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
$$;

revoke all on function vineyard_private.record_calendar_publication(), vineyard_private.dispatch_calendar_emails()
from public, anon, authenticated;
revoke all on function public.request_vineyard_subscription(text), public.manage_vineyard_subscription(uuid, text),
  public.get_vineyard_calendar_email(uuid), public.mark_vineyard_calendar_email_sent(uuid)
from public, anon, authenticated, service_role;
grant execute on function public.request_vineyard_subscription(text), public.manage_vineyard_subscription(uuid, text)
to anon, authenticated;
grant execute on function public.get_vineyard_calendar_email(uuid), public.mark_vineyard_calendar_email_sent(uuid)
to service_role;

select cron.schedule('vineyard-calendar-email', '* * * * *', 'select vineyard_private.dispatch_calendar_emails()');
