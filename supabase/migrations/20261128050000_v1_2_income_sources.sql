-- Add expected monthly income; actual transactions remain untouched.
begin;
create table public.income_sources (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  name text not null check (length(btrim(name)) between 1 and 500),
  amount_ore bigint not null check (amount_ore between 1 and 9007199254740991),
  pay_day integer not null check (pay_day between 1 and 31),
  category text not null default 'other-income',
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (user_id, category) references public.categories(user_id, key) deferrable initially deferred
);
create index income_sources_user_category_idx on public.income_sources(user_id, category);
create trigger income_sources_touch_updated_at before update on public.income_sources
for each row execute function private.touch_updated_at();
alter table public.income_sources enable row level security;
revoke all on public.income_sources from public, anon, authenticated;
grant select, insert, update, delete on public.income_sources to authenticated;
create policy income_sources_select_own on public.income_sources for select to authenticated using ((select auth.uid()) = user_id);
create policy income_sources_insert_own on public.income_sources for insert to authenticated with check ((select auth.uid()) = user_id);
create policy income_sources_update_own on public.income_sources for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy income_sources_delete_own on public.income_sources for delete to authenticated using ((select auth.uid()) = user_id);
commit;
