-- 艾琳諾整合管理系統：在 Supabase「SQL Editor」貼上整段後按 Run
create table if not exists public.records (
  collection text not null,
  id         text not null,
  pos        double precision not null default 0,
  data       jsonb not null,
  updated_by text,
  updated_at timestamptz not null default now(),
  primary key (collection, id)
);

grant select, insert, update, delete on public.records to anon;

alter table public.records enable row level security;

drop policy if exists "app full access" on public.records;
create policy "app full access" on public.records
  for all to anon using (true) with check (true);

-- 開啟即時同步
alter publication supabase_realtime add table public.records;
