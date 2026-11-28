-- Run only against a disposable/local Supabase database after the migration.
-- All synthetic rows and role changes are rolled back.
begin;
insert into auth.users (id) values
  ('00000000-0000-4000-8000-000000000001'),
  ('00000000-0000-4000-8000-000000000002');

set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000000001', true);

insert into public.bills (id, title, amount_ore, due_date, recurrence)
values ('00000000-0000-4000-8000-000000000011', 'Synthetic recurring bill', 1000, '2026-01-31', 'monthly');
insert into public.transactions (id, description, amount_ore, direction, transaction_date, bill_id, occurrence_date)
values ('00000000-0000-4000-8000-000000000021', 'Synthetic payment', 500, 'expense', '2026-03-02',
        '00000000-0000-4000-8000-000000000011', '2026-02-28');

do $$
begin
  if (select count(*) from public.bills) <> 1
     or (select count(*) from public.transactions) <> 1 then
    raise exception 'Owner cannot see their rows';
  end if;
  if (select user_id from public.bills limit 1) <> auth.uid() then
    raise exception 'Owner default failed';
  end if;
  begin
    insert into public.transactions (description, amount_ore, direction, transaction_date, bill_id, occurrence_date)
    values ('Invalid occurrence', 100, 'expense', '2026-03-02',
            '00000000-0000-4000-8000-000000000011', '2026-02-27');
    raise exception 'Invalid occurrence accepted';
  exception when check_violation then null;
  end;
  begin
    update public.bills set status = 'paid';
    raise exception 'Recurring schedule incorrectly marked paid';
  exception when check_violation then null;
  end;
  begin
    update public.bills set due_date = '2026-01-30';
    raise exception 'Paid schedule anchor changed';
  exception when check_violation then null;
  end;
end;
$$;

select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000000002', true);
do $$
declare affected integer;
begin
  if exists (select 1 from public.bills) or exists (select 1 from public.transactions) then
    raise exception 'Cross-user read exposed records';
  end if;
  update public.bills set title = 'Forbidden';
  get diagnostics affected = row_count;
  if affected <> 0 then raise exception 'Cross-user update succeeded'; end if;
  delete from public.transactions;
  get diagnostics affected = row_count;
  if affected <> 0 then raise exception 'Cross-user delete succeeded'; end if;
  begin
    insert into public.bills (user_id, title, amount_ore, due_date)
    values ('00000000-0000-4000-8000-000000000001', 'Forbidden', 100, '2026-01-01');
    raise exception 'Cross-user insert succeeded';
  exception when insufficient_privilege then null;
  end;
  begin
    insert into public.transactions (description, amount_ore, direction, transaction_date, bill_id, occurrence_date)
    values ('Forbidden linked payment', 100, 'expense', '2026-03-02',
            '00000000-0000-4000-8000-000000000011', '2026-02-28');
    raise exception 'Cross-user bill link succeeded';
  exception when foreign_key_violation then null;
  end;
end;
$$;

reset role;
set local role anon;
select set_config('request.jwt.claim.sub', '', true);
do $$
begin
  begin
    perform 1 from public.bills;
    raise exception 'Anonymous bills access succeeded';
  exception when insufficient_privilege then null;
  end;
  begin
    perform 1 from public.transactions;
    raise exception 'Anonymous transactions access succeeded';
  exception when insufficient_privilege then null;
  end;
end;
$$;
rollback;
