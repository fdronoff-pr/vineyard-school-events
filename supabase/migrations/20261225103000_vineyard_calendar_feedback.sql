create table public.vineyard_calendar_feedback (
 id uuid primary key default gen_random_uuid(),
 created_at timestamptz not null default now(),
 name text check (length(name)<=80),
 device text not null check (device in ('iPhone','Android','Computer','Tablet','Other')),
 tasks text[] not null check (array_ndims(tasks)=1 and cardinality(tasks)=16 and tasks <@ array['easy','hard','failed','skip'] and tasks && array['easy','hard','failed']),
 answers jsonb not null check (jsonb_typeof(answers)='object' and octet_length(answers::text)<=16000)
);
alter table public.vineyard_calendar_feedback enable row level security;
revoke all on public.vineyard_calendar_feedback from public,anon,authenticated;
grant insert(name,device,tasks,answers) on public.vineyard_calendar_feedback to anon;
grant select on public.vineyard_calendar_feedback to authenticated;
create policy "Submit calendar tests" on public.vineyard_calendar_feedback for insert to anon with check (true);
create policy "Review calendar tests" on public.vineyard_calendar_feedback for select to authenticated using ((select public.is_vineyard_admin()));