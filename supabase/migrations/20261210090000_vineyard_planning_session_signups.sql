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
      and (now() at time zone 'Europe/London')::date <= e.event_date)
  from public.vineyard_events e where e.id = target_event;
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
  if not (availability->>'unlimited')::boolean and (availability->>'remaining')::integer = 0 then
    return jsonb_build_object('result', 'full', 'availability', availability);
  end if;
  insert into vineyard_private.event_volunteers (event_id, email, volunteer_name, year_group, class_name, phone)
  values (target_event, address, btrim(name_input), year_input, btrim(class_input), nullif(btrim(phone_input), ''))
  on conflict (event_id, email) do nothing;
  return jsonb_build_object('result', 'applied', 'availability', public.vineyard_volunteer_availability(target_event));
end;
$function$;
