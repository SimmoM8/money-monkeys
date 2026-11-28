-- One manually maintained available-balance snapshot per owner.
begin;
create table public.current_balances (
  user_id uuid primary key default auth.uid() references auth.users(id) on delete cascade,
  amount_ore bigint not null check (amount_ore between -9007199254740991 and 9007199254740991),
  as_of timestamptz not null default now() check (isfinite(as_of))
);
alter table public.current_balances enable row level security;
revoke all on public.current_balances from public, anon, authenticated;
grant select, insert, update on public.current_balances to authenticated;
create policy current_balances_select_own on public.current_balances for select to authenticated using ((select auth.uid()) = user_id);
create policy current_balances_insert_own on public.current_balances for insert to authenticated with check ((select auth.uid()) = user_id);
create policy current_balances_update_own on public.current_balances for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
-- Server timestamp on each write, including direct authenticated API calls.
create function private.stamp_current_balance()
returns trigger language plpgsql set search_path = '' as $$
begin
  new.as_of := now();
  return new;
end;
$$;
revoke all on function private.stamp_current_balance() from public, anon, authenticated;
create trigger stamp_current_balance before insert or update on public.current_balances
for each row execute function private.stamp_current_balance();
commit;
