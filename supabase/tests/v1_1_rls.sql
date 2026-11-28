-- Run in a disposable Supabase project after both migrations.
begin;
set constraints all immediate;
insert into auth.users(id) values ('00000000-0000-4000-8000-000000000101'), ('00000000-0000-4000-8000-000000000102');
set local role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000101',true);
do $$
begin
  if (select count(*) from public.categories) < 10 or not exists(select 1 from public.categories where key='other') then
    raise exception 'Default category seed failed';
  end if;
end $$;
insert into public.categories(key,name,kind) values ('synthetic-only','Synthetic category','expense');
insert into public.bills(title,amount_ore,due_date,category) values ('Synthetic bill',100,'2026-11-30','synthetic-only');
insert into public.transactions(description,amount_ore,direction,transaction_date,category) values ('Synthetic expense',100,'expense','2026-11-30','synthetic-only');
insert into public.subscriptions(name,amount_ore,billing_cycle,next_renewal,category)
values ('Synthetic subscription',100,'yearly','2026-12-01','synthetic-only');
insert into public.debts(creditor,original_amount_ore,remaining_balance_ore,instalment_amount_ore,due_day)
values ('Synthetic creditor',1000,900,100,31);
update public.categories set name='Renamed' where key='synthetic-only';
update public.subscriptions set status='cancelled' where name='Synthetic subscription';
update public.debts set remaining_balance_ore=0 where creditor='Synthetic creditor';
do $$
begin
  if not exists(select 1 from public.bills where category='synthetic-only') or
     not exists(select 1 from public.transactions where category='synthetic-only') or
     not exists(select 1 from public.categories where key='synthetic-only' and name='Renamed') then
    raise exception 'Category rename did not preserve assignments';
  end if;
  begin
    update public.categories set key='forbidden' where key='synthetic-only';
    raise exception 'Category key changed';
  exception when insufficient_privilege then null;
  end;
  begin
    update public.debts set remaining_balance_ore=1001;
    raise exception 'Invalid debt balance accepted';
  exception when check_violation then null;
  end;
end $$;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000102',true);
do $$
declare affected integer;
begin
  if exists(select 1 from public.categories where key='synthetic-only') or
    exists(select 1 from public.subscriptions) or exists(select 1 from public.debts) then
    raise exception 'Cross-user read exposed catalog data';
  end if;
  update public.categories set name='Forbidden' where key='synthetic-only';
  get diagnostics affected = row_count;
  if affected <> 0 then raise exception 'Cross-user category update succeeded'; end if;
  update public.subscriptions set status='active';
  get diagnostics affected = row_count;
  if affected <> 0 then raise exception 'Cross-user subscription update succeeded'; end if;
  delete from public.debts;
  get diagnostics affected = row_count;
  if affected <> 0 then raise exception 'Cross-user debt delete succeeded'; end if;
  begin
    insert into public.categories(user_id,key,name) values ('00000000-0000-4000-8000-000000000101','forged','Forbidden');
    raise exception 'Cross-user category insert succeeded';
  exception when insufficient_privilege then null;
  end;
  begin
    insert into public.subscriptions(name,amount_ore,billing_cycle,next_renewal,category)
      values ('Forbidden',100,'monthly','2026-12-01','synthetic-only');
    raise exception 'Cross-user category link succeeded';
  exception when foreign_key_violation then null;
  end;
  begin
    insert into public.debts(user_id,creditor,original_amount_ore,remaining_balance_ore,instalment_amount_ore,due_day)
      values ('00000000-0000-4000-8000-000000000101','Forbidden',100,100,10,1);
    raise exception 'Cross-user debt insert succeeded';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;
set local role anon;
select set_config('request.jwt.claim.sub','',true);
do $$
begin
  begin
    perform 1 from public.categories;
    raise exception 'Anonymous categories access succeeded';
  exception when insufficient_privilege then null;
  end;
  begin
    perform 1 from public.subscriptions;
    raise exception 'Anonymous subscriptions access succeeded';
  exception when insufficient_privilege then null;
  end;
  begin
    perform 1 from public.debts;
    raise exception 'Anonymous debts access succeeded';
  exception when insufficient_privilege then null;
  end;
end $$;
rollback;
