-- Money Monkeys v1: obligations and actual money movement.
-- Apply once to a fresh Supabase database.
begin;

create table public.bills (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid()
    references auth.users(id) on delete cascade,
  title text not null check (length(btrim(title)) > 0),
  amount_ore bigint not null check (amount_ore between 1 and 9007199254740991),
  due_date date not null check (isfinite(due_date)),
  recurrence text not null default 'none' check (recurrence in ('none', 'monthly')),
  category text not null default 'other' check (length(btrim(category)) > 0),
  status text not null default 'pending' check (status in ('pending', 'paid', 'cancelled')),
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, user_id),
  check (recurrence = 'none' or status <> 'paid')
);

create table public.transactions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid()
    references auth.users(id) on delete cascade,
  description text not null check (length(btrim(description)) > 0),
  amount_ore bigint not null check (amount_ore between 1 and 9007199254740991),
  direction text not null check (direction in ('income', 'expense')),
  category text not null default 'other' check (length(btrim(category)) > 0),
  transaction_date date not null check (isfinite(transaction_date)),
  bill_id uuid,
  occurrence_date date check (isfinite(occurrence_date)),
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (bill_id, user_id) references public.bills(id, user_id),
  check ((bill_id is null and occurrence_date is null)
      or (bill_id is not null and occurrence_date is not null and direction = 'expense'))
);

create index bills_user_due_idx on public.bills (user_id, due_date);
create index transactions_user_date_idx on public.transactions (user_id, transaction_date);
create index transactions_bill_occurrence_idx on public.transactions (bill_id, user_id, occurrence_date)
  where bill_id is not null;

-- Use a non-exposed schema for trigger helpers.
create schema if not exists private;
revoke all on schema private from public, anon, authenticated;

create function private.touch_updated_at()
returns trigger language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

create trigger bills_touch_updated_at before update on public.bills
for each row execute function private.touch_updated_at();
create trigger transactions_touch_updated_at before update on public.transactions
for each row execute function private.touch_updated_at();

-- A linked payment identifies an actual scheduled occurrence, not its payment date.
create function private.validate_bill_occurrence()
returns trigger language plpgsql set search_path = '' as $$
declare
  anchor date;
  repeat_rule text;
  month_start date;
  month_end date;
  expected date;
begin
  if new.bill_id is null then return new; end if;
  select b.due_date, b.recurrence into anchor, repeat_rule
    from public.bills b
    where b.id = new.bill_id and b.user_id = new.user_id
    for share;
  if not found then
    raise exception 'Linked bill does not exist for this user' using errcode = '23503';
  end if;
  if new.occurrence_date is null or not isfinite(new.occurrence_date) then
    raise exception 'Linked payment requires a finite occurrence date' using errcode = '23514';
  end if;
  if repeat_rule = 'none' then
    expected := anchor;
  else
    month_start := date_trunc('month', new.occurrence_date::timestamp)::date;
    month_end := (month_start + interval '1 month - 1 day')::date;
    expected := month_start + (least(extract(day from anchor)::integer,
                                     extract(day from month_end)::integer) - 1);
  end if;
  if new.occurrence_date < anchor or new.occurrence_date <> expected then
    raise exception 'Invalid bill occurrence date' using errcode = '23514';
  end if;
  return new;
end;
$$;

create trigger transactions_validate_occurrence
before insert or update of bill_id, user_id, occurrence_date on public.transactions
for each row execute function private.validate_bill_occurrence();

-- Preserve existing payment attribution. Changes to a paid schedule require a new bill.
create function private.protect_bill_schedule()
returns trigger language plpgsql set search_path = '' as $$
begin
  if (new.due_date, new.recurrence) is distinct from (old.due_date, old.recurrence)
    and exists (select 1 from public.transactions t
      where t.bill_id = old.id and t.user_id = old.user_id) then
    raise exception 'Cannot change a bill schedule with linked payments' using errcode = '23514';
  end if;
  return new;
end;
$$;

create trigger bills_protect_schedule before update of due_date, recurrence on public.bills
for each row execute function private.protect_bill_schedule();

alter table public.bills enable row level security;
alter table public.transactions enable row level security;

revoke all on public.bills, public.transactions from public, anon, authenticated;
grant select, insert, update, delete on public.bills, public.transactions to authenticated;

create policy bills_select_own on public.bills for select to authenticated
  using ((select auth.uid()) = user_id);
create policy bills_insert_own on public.bills for insert to authenticated
  with check ((select auth.uid()) = user_id);
create policy bills_update_own on public.bills for update to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy bills_delete_own on public.bills for delete to authenticated
  using ((select auth.uid()) = user_id);

create policy transactions_select_own on public.transactions for select to authenticated
  using ((select auth.uid()) = user_id);
create policy transactions_insert_own on public.transactions for insert to authenticated
  with check ((select auth.uid()) = user_id);
create policy transactions_update_own on public.transactions for update to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy transactions_delete_own on public.transactions for delete to authenticated
  using ((select auth.uid()) = user_id);

commit;
