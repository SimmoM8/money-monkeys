-- v1.1: managed categories and planned commitments. Existing cash flow remains actual.
begin;

create table public.categories (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  key text not null check (length(btrim(key)) > 0),
  name text not null check (length(btrim(name)) > 0),
  kind text not null default 'both' check (kind in ('income','expense','both')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, key)
);

-- Seed once per account, not on every refresh. Keys are immutable assignment references.
-- Auth provisioning runs as a privileged trigger; no caller can invoke this helper.
create function private.seed_finance_categories()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into public.categories(user_id, key, name, kind)
  values (new.id, 'other', 'Other', 'both'),
         (new.id, 'rent', 'Rent', 'expense'),
         (new.id, 'utilities', 'Utilities', 'expense'),
         (new.id, 'groceries', 'Groceries', 'expense'),
         (new.id, 'transport', 'Transport', 'expense'),
         (new.id, 'phone', 'Phone & internet', 'expense'),
         (new.id, 'subscriptions', 'Subscriptions', 'expense'),
         (new.id, 'debt', 'Debt payments', 'expense'),
         (new.id, 'health', 'Health', 'expense'),
         (new.id, 'entertainment', 'Entertainment', 'expense'),
         (new.id, 'shopping', 'Shopping', 'expense'),
         (new.id, 'salary', 'Salary', 'income'),
         (new.id, 'student-finance', 'Student finance', 'income'),
         (new.id, 'other-income', 'Other income', 'income')
  on conflict (user_id, key) do nothing;
  return new;
end;
$$;
revoke all on function private.seed_finance_categories() from public, anon, authenticated;
create trigger seed_finance_categories after insert on auth.users
for each row execute function private.seed_finance_categories();

insert into public.categories(user_id, key, name, kind)
select u.id, d.key, d.name, d.kind from auth.users u cross join
  (values ('other', 'Other', 'both'),
          ('rent', 'Rent', 'expense'),
          ('utilities', 'Utilities', 'expense'),
          ('groceries', 'Groceries', 'expense'),
          ('transport', 'Transport', 'expense'),
          ('phone', 'Phone & internet', 'expense'),
          ('subscriptions', 'Subscriptions', 'expense'),
          ('debt', 'Debt payments', 'expense'),
          ('health', 'Health', 'expense'),
          ('entertainment', 'Entertainment', 'expense'),
          ('shopping', 'Shopping', 'expense'),
          ('salary', 'Salary', 'income'),
          ('student-finance', 'Student finance', 'income'),
          ('other-income', 'Other income', 'income')) d(key,name,kind)
on conflict (user_id, key) do nothing;

-- Preserve every existing category string exactly, including custom labels.
insert into public.categories(user_id, key, name, kind)
select user_id, category, category, 'both' from (
  select user_id, category from public.bills
  union select user_id, category from public.transactions
) legacy on conflict (user_id, key) do nothing;

alter table public.bills add constraint bills_category_fkey
  foreign key (user_id, category) references public.categories(user_id, key) deferrable initially deferred;
alter table public.transactions add constraint transactions_category_fkey
  foreign key (user_id, category) references public.categories(user_id, key) deferrable initially deferred;

create table public.subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  name text not null check (length(btrim(name)) between 1 and 500),
  amount_ore bigint not null check (amount_ore between 1 and 9007199254740991),
  billing_cycle text not null check (billing_cycle in ('monthly','yearly')),
  next_renewal date not null check (isfinite(next_renewal) and next_renewal between date '0001-01-01' and date '9999-12-31'),
  category text not null default 'subscriptions',
  status text not null default 'active' check (status in ('active','cancelled')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (user_id, category) references public.categories(user_id, key) deferrable initially deferred
);

create table public.debts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  creditor text not null check (length(btrim(creditor)) between 1 and 500),
  original_amount_ore bigint not null check (original_amount_ore between 1 and 9007199254740991),
  remaining_balance_ore bigint not null check (remaining_balance_ore between 0 and original_amount_ore),
  instalment_amount_ore bigint not null check (instalment_amount_ore between 1 and 9007199254740991),
  due_day integer not null check (due_day between 1 and 31),
  notes text check (length(notes) <= 2000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index subscriptions_user_renewal_idx on public.subscriptions(user_id, next_renewal);
create index debts_user_idx on public.debts(user_id);
create index bills_user_category_idx on public.bills(user_id, category);
create index transactions_user_category_idx on public.transactions(user_id, category);
create index subscriptions_user_category_idx on public.subscriptions(user_id, category);

create trigger categories_touch_updated_at before update on public.categories
for each row execute function private.touch_updated_at();
alter table public.categories enable row level security;
revoke all on public.categories from public, anon, authenticated;
grant select, insert on public.categories to authenticated;
grant update (name, kind) on public.categories to authenticated;
create policy categories_select_own on public.categories for select to authenticated using ((select auth.uid()) = user_id);
create policy categories_insert_own on public.categories for insert to authenticated with check ((select auth.uid()) = user_id);
create policy categories_update_own on public.categories for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
-- Category deletion is intentionally not granted; stable references remain usable.

create trigger subscriptions_touch_updated_at before update on public.subscriptions
for each row execute function private.touch_updated_at();
alter table public.subscriptions enable row level security;
revoke all on public.subscriptions from public, anon, authenticated;
grant select, insert, update, delete on public.subscriptions to authenticated;
create policy subscriptions_select_own on public.subscriptions for select to authenticated using ((select auth.uid()) = user_id);
create policy subscriptions_insert_own on public.subscriptions for insert to authenticated with check ((select auth.uid()) = user_id);
create policy subscriptions_update_own on public.subscriptions for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy subscriptions_delete_own on public.subscriptions for delete to authenticated using ((select auth.uid()) = user_id);

create trigger debts_touch_updated_at before update on public.debts
for each row execute function private.touch_updated_at();
alter table public.debts enable row level security;
revoke all on public.debts from public, anon, authenticated;
grant select, insert, update, delete on public.debts to authenticated;
create policy debts_select_own on public.debts for select to authenticated using ((select auth.uid()) = user_id);
create policy debts_insert_own on public.debts for insert to authenticated with check ((select auth.uid()) = user_id);
create policy debts_update_own on public.debts for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy debts_delete_own on public.debts for delete to authenticated using ((select auth.uid()) = user_id);

commit;
