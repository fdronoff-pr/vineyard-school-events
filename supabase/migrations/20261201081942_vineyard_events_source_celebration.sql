alter table public.vineyard_events
  add column source_holiday_id uuid unique references public.vineyard_holidays(id) on delete set null;

-- Link the previously published Term 1 suggestions to their source celebrations.
with sources(event_date, event_name, holiday_date, holiday_name) as (
  values
    (date '2027-01-15', 'Pongal Harvest Art', date '2027-01-15', 'Pongal'),
    (date '2027-01-22', 'A School Day Around the World', date '2027-01-24', 'International Day of Education'),
    (date '2027-02-05', 'Lunar New Year Stories and Lanterns', date '2027-02-06', 'Lunar New Year'),
    (date '2027-02-09', 'Pancake Day Playground Races', date '2027-02-09', 'Carnival / Pancake Day'),
    (date '2027-03-11', 'Eid Stories and Greeting Cards', date '2027-03-10', 'Eid al-Fitr'),
    (date '2027-03-22', 'Holi Playground Colour Mural', date '2027-03-22', 'Holi'),
    (date '2027-03-24', 'Family Easter Trail', date '2027-03-28', 'Easter Sunday'),
    (date '2027-04-14', 'Vaisakhi Harvest and Sharing', date '2027-04-14', 'Vaisakhi'),
    (date '2027-05-20', 'Vesak Kindness Lanterns', date '2027-05-20', 'Vesak'),
    (date '2027-05-24', 'Biodiversity Playground Safari', date '2027-05-22', 'International Day for Biological Diversity'),
    (date '2027-06-08', 'World Oceans Day Creature Trail', date '2027-06-08', 'World Oceans Day'),
    (date '2027-06-21', 'Summer Solstice Shadow Lab', date '2027-06-21', 'Summer solstice')
)
update public.vineyard_events event
set source_holiday_id = holiday.id
from sources source
join public.vineyard_holidays holiday
  on holiday.holiday_date = source.holiday_date and holiday.name = source.holiday_name
where event.event_date = source.event_date and event.name = source.event_name;
