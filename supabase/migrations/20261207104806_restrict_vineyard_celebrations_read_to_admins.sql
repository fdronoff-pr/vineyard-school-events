alter policy read_vineyard_holidays on public.vineyard_holidays
  to authenticated
  using ((select public.is_vineyard_admin()));

revoke select on table public.vineyard_holidays from anon;
