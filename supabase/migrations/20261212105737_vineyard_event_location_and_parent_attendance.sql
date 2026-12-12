alter table public.vineyard_events
  add column location text check (char_length(location) <= 160),
  add column parents_can_attend boolean;

grant select (location, parents_can_attend) on public.vineyard_events to anon, authenticated;
grant insert (location, parents_can_attend), update (location, parents_can_attend)
  on public.vineyard_events to authenticated;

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
           location = case when details ? 'location' then details->>'location' else location end,
           parents_can_attend = case when details ? 'parents_can_attend' then (details->>'parents_can_attend')::boolean else parents_can_attend end,
           year_groups = groups, status = details->>'status',
           event_type = coalesce(details->>'event_type', event_type),
           event_category = case when details ? 'event_category' then details->>'event_category' else event_category end,
           linked_event_id = case when details ? 'event_type' then (details->>'linked_event_id')::uuid else linked_event_id end,
           activity_ideas = case when details ? 'activity_ideas' then array(select jsonb_array_elements_text(details->'activity_ideas')) else activity_ideas end
     where id = existing_id returning id into saved_id;
    if saved_id is null then return null; end if;
  else
    if source_suggestion_id is not null then
      delete from public.vineyard_suggestions where id = source_suggestion_id;
      if not found then return null; end if;
    end if;
    insert into public.vineyard_events (event_date, name, event_time, description, event_description, year_groups, status, activity_ideas, volunteers_required, event_type, linked_event_id, event_category, location, parents_can_attend)
    values ((details->>'event_date')::date, details->>'name', details->>'event_time',
      coalesce(details->>'description', ''), coalesce(details->>'event_description', ''), groups, details->>'status',
      array(select jsonb_array_elements_text(details->'activity_ideas')), coalesce((details->>'volunteers_required')::integer, 0),
      coalesce(details->>'event_type', 'event'), (details->>'linked_event_id')::uuid, details->>'event_category', details->>'location', (details->>'parents_can_attend')::boolean)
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
