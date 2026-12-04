alter table public.vineyard_suggestions
  add column preferred_month smallint
  constraint vineyard_suggestions_preferred_month_range check (preferred_month between 1 and 12);

grant insert (preferred_month) on public.vineyard_suggestions to anon, authenticated;
