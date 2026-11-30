create table public.vineyard_holidays (
  id uuid primary key default gen_random_uuid(),
  holiday_date date not null,
  end_date date,
  name text not null check (char_length(btrim(name)) between 1 and 120),
  countries text not null default 'WW' check (
    countries = 'WW' or countries ~ '^([A-Z]{2}|GB-(ENG|SCT|WLS))( ([A-Z]{2}|GB-(ENG|SCT|WLS))){0,4}$'
  ),
  kind text not null check (kind in ('faith', 'national', 'cultural')),
  note text not null default '' check (char_length(note) <= 500),
  idea text not null default '' check (char_length(idea) <= 500),
  check (holiday_date between date '2025-01-01' and date '2027-12-31'),
  check (end_date is null or (end_date >= holiday_date and date_trunc('month', end_date::timestamp) = date_trunc('month', holiday_date::timestamp)))
);

create unique index vineyard_holidays_date_name on public.vineyard_holidays (holiday_date, lower(name));

alter table public.vineyard_holidays enable row level security;

revoke all on public.vineyard_holidays from public, anon, authenticated;
grant select on public.vineyard_holidays to anon, authenticated;
grant insert, delete on public.vineyard_holidays to authenticated;

create policy read_vineyard_holidays on public.vineyard_holidays
  for select to anon, authenticated using (true);
create policy add_vineyard_holidays on public.vineyard_holidays
  for insert to authenticated with check (
    (select public.is_vineyard_admin()) and extract(month from holiday_date) not in (7, 8)
  );
create policy remove_vineyard_holidays on public.vineyard_holidays
  for delete to authenticated using ((select public.is_vineyard_admin()));

insert into public.vineyard_holidays (holiday_date, end_date, name, countries, kind, note, idea) values
  ('2027-01-01', null, 'New Year’s Day', 'WW', 'cultural', '', 'Make a class wishes wall for the year ahead.'),
  ('2027-01-07', null, 'Orthodox Christmas', 'WW', 'faith', 'Observed on 7 January by some Orthodox Christian communities.', 'Invite families to share a festive story, song or tradition.'),
  ('2027-01-15', '2027-01-18', 'Pongal', 'IN', 'cultural', 'Tamil harvest festival, 15–18 January.', 'Try kolam pattern-making and invite families to share harvest stories.'),
  ('2027-01-26', null, 'India Republic Day', 'IN', 'national', '', ''),
  ('2027-02-06', null, 'Lunar New Year', 'CN VN KR', 'cultural', 'Celebrated across East and Southeast Asia and in diaspora communities.', 'Share stories and crafts from different Lunar New Year traditions.'),
  ('2027-02-09', null, 'Carnival / Pancake Day', 'WW', 'cultural', '', 'Hold playground pancake races or make carnival masks.'),
  ('2027-02-14', null, 'Valentine’s Day', 'WW', 'cultural', '', ''),
  ('2027-02-20', null, 'Lantern Festival', 'CN', 'cultural', '', ''),
  ('2027-03-10', null, 'Eid al-Fitr', 'WW', 'faith', 'Celebrates the end of Ramadan. The date depends on moon sighting.', 'Make Eid cards and invite families to explain how they celebrate.'),
  ('2027-03-17', null, 'St Patrick’s Day', 'IE', 'national', '', 'Explore Irish music, dancing or storytelling.'),
  ('2027-03-21', null, 'Nowruz', 'WW', 'cultural', '', ''),
  ('2027-03-22', '2027-03-23', 'Holi', 'IN NP', 'cultural', 'Hindu festival of colours, observed on 22–23 March.', 'Make a collaborative chalk mural in the playground.'),
  ('2027-03-26', null, 'Good Friday', 'WW', 'faith', '', ''),
  ('2027-03-28', null, 'Easter Sunday', 'WW', 'faith', '', 'Organise a family Easter trail before the school break.'),
  ('2027-03-29', null, 'Easter Monday', 'WW', 'faith', '', ''),
  ('2027-04-05', null, 'Qingming Festival', 'CN', 'cultural', '', ''),
  ('2027-04-14', null, 'Vaisakhi', 'WW', 'faith', 'A Sikh festival that also marks the spring harvest in Punjab.', 'Invite Sikh families to introduce the tradition of langar, a free communal meal.'),
  ('2027-04-21', '2027-04-29', 'Passover begins', 'WW', 'faith', 'Passover begins at sundown on 21 April and ends on 29 April in many communities.', 'Invite families to share a story about the festival and its traditions.'),
  ('2027-04-23', null, 'St George’s Day', 'GB-ENG', 'national', '', ''),
  ('2027-05-01', null, 'International Workers’ Day', 'WW', 'cultural', '', ''),
  ('2027-05-02', null, 'Orthodox Easter', 'WW', 'faith', '', ''),
  ('2027-05-17', null, 'Eid al-Adha', 'WW', 'faith', 'Expected around 16–17 May, depending on moon sighting.', 'Link a school donation drive to the festival’s tradition of giving.'),
  ('2027-05-20', null, 'Vesak', 'WW', 'faith', 'Also called Buddha Day. Dates vary by Buddhist tradition.', 'Share a story and run a class kindness activity.'),
  ('2027-06-09', null, 'Dragon Boat Festival', 'CN', 'cultural', '', ''),
  ('2027-06-19', null, 'Juneteenth', 'US', 'national', '', ''),
  ('2027-06-21', null, 'Summer solstice', 'WW', 'cultural', 'The longest day of the year in the Northern Hemisphere.', 'Track the length of shadows in an outdoor science activity.'),
  ('2027-06-25', null, 'Midsummer Eve', 'SE FI', 'cultural', '', ''),
  ('2027-07-01', null, 'Canada Day', 'CA', 'national', '', ''),
  ('2027-07-04', null, 'US Independence Day', 'US', 'national', '', ''),
  ('2027-07-14', null, 'French National Day', 'FR', 'national', '', ''),
  ('2027-08-09', null, 'Singapore National Day', 'SG', 'national', '', ''),
  ('2027-08-15', null, 'India Independence Day', 'IN', 'national', '', ''),
  ('2027-08-17', null, 'Raksha Bandhan', 'WW', 'faith', '', ''),
  ('2027-09-06', null, 'Labour Day', 'CA US', 'national', '', ''),
  ('2027-09-15', null, 'Mid-Autumn Festival', 'WW', 'cultural', '', ''),
  ('2027-09-30', null, 'Truth and Reconciliation Day', 'CA', 'national', '', ''),
  ('2027-10-02', null, 'Rosh Hashanah', 'WW', 'faith', '', ''),
  ('2027-10-11', null, 'Yom Kippur', 'WW', 'faith', '', ''),
  ('2027-10-29', null, 'Diwali', 'WW', 'faith', '', ''),
  ('2027-10-31', null, 'Halloween', 'WW', 'cultural', '', ''),
  ('2027-11-01', null, 'All Saints’ Day', 'WW', 'faith', '', ''),
  ('2027-11-02', null, 'Day of the Dead', 'MX', 'cultural', '', ''),
  ('2027-11-25', null, 'US Thanksgiving', 'US', 'national', '', ''),
  ('2027-11-30', null, 'St Andrew’s Day', 'GB-SCT', 'national', '', ''),
  ('2027-12-06', null, 'Finland Independence Day', 'FI', 'national', '', ''),
  ('2027-12-24', '2027-12-31', 'Hanukkah begins', 'WW', 'faith', 'Hanukkah begins at sundown on 24 December and ends on 1 January 2028.', ''),
  ('2027-12-25', null, 'Christmas Day', 'WW', 'faith', '', ''),
  ('2027-12-26', null, 'Boxing Day', 'GB CA', 'national', '', '');
