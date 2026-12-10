alter table public.vineyard_events
  add column event_type text not null default 'event'
    check (event_type in ('event', 'planning_session')),
  add column linked_event_id uuid,
  add column linked_event_type text not null default 'event' check (linked_event_type = 'event'),
  add constraint vineyard_events_id_event_type_key unique (id, event_type),
  add constraint vineyard_events_planning_link_check check (
    linked_event_id is null or (event_type = 'planning_session' and linked_event_id <> id)
  ),
  add constraint vineyard_events_planning_link_fkey
    foreign key (linked_event_id, linked_event_type) references public.vineyard_events (id, event_type)
    on delete set null (linked_event_id);

create index vineyard_events_linked_event_idx
  on public.vineyard_events (linked_event_id) where linked_event_id is not null;

grant select (event_type, linked_event_id) on public.vineyard_events to anon, authenticated;
grant insert (event_type, linked_event_id), update (event_type, linked_event_id)
  on public.vineyard_events to authenticated;

update public.vineyard_events set status = 'planned' where status = 'suggested';

alter table public.vineyard_events
  drop constraint vineyard_events_status_check,
  add constraint vineyard_events_status_check check (status in ('planned', 'confirmed'));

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
           description = case when details ? 'event_type' and details ? 'activity_ideas' then ''
                              else coalesce(details->>'description', description) end,
           event_description = case when details ? 'event_type' and details ? 'activity_ideas' then ''
                                    else coalesce(details->>'event_description', event_description) end,
           volunteers_required = coalesce((details->>'volunteers_required')::integer, volunteers_required),
           year_groups = groups, status = details->>'status',
           event_type = coalesce(details->>'event_type', event_type),
           linked_event_id = case when details ? 'event_type' then (details->>'linked_event_id')::uuid else linked_event_id end,
           activity_ideas = case when details ? 'activity_ideas' then array(select jsonb_array_elements_text(details->'activity_ideas')) else activity_ideas end
     where id = existing_id returning id into saved_id;
    if saved_id is null then return null; end if;
  else
    if source_suggestion_id is not null then
      delete from public.vineyard_suggestions where id = source_suggestion_id;
      if not found then return null; end if;
    end if;
    insert into public.vineyard_events (event_date, name, event_time, description, event_description, year_groups, status, activity_ideas, volunteers_required, event_type, linked_event_id)
    values ((details->>'event_date')::date, details->>'name', details->>'event_time',
      coalesce(details->>'description', ''), coalesce(details->>'event_description', ''), groups, details->>'status',
      array(select jsonb_array_elements_text(details->'activity_ideas')), coalesce((details->>'volunteers_required')::integer, 0),
      coalesce(details->>'event_type', 'event'), (details->>'linked_event_id')::uuid)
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

CREATE OR REPLACE FUNCTION public.vineyard_volunteer_availability(target_event uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select jsonb_build_object('required', e.volunteers_required,
    'remaining', greatest(0, e.volunteers_required - (
      select count(*) from vineyard_private.event_volunteers v where v.event_id = e.id)),
    'open', e.status = 'confirmed' and e.event_type = 'event'
      and (now() at time zone 'Europe/London')::date <= e.event_date)
  from public.vineyard_events e where e.id = target_event;
$function$;
