-- Run after all migrations in a disposable Supabase database.
begin;
insert into auth.users(id) values ('00000000-0000-4000-8000-000000000301'), ('00000000-0000-4000-8000-000000000302');
set local role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000301',true);
insert into public.current_balances(amount_ore,as_of) values (100,'2000-01-01');
insert into public.current_balances(user_id,amount_ore) values (auth.uid(),-100)
on conflict (user_id) do update set amount_ore=excluded.amount_ore;
do $$ begin
  if (select count(*) from public.current_balances) <> 1 or not exists(select 1 from public.current_balances where amount_ore=-100 and as_of=now()) then
    raise exception 'Owner snapshot/upsert/server timestamp failed';
  end if;
  begin
    update public.current_balances set amount_ore=9007199254740992;
    raise exception 'Unsafe amount accepted';
  exception when check_violation then null;
  end;
end $$;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000302',true);
do $$ declare affected integer;
begin
  if exists(select 1 from public.current_balances) then raise exception 'Cross-user read'; end if;
  update public.current_balances set amount_ore=0;
  get diagnostics affected = row_count;
  if affected <> 0 then raise exception 'Cross-user update'; end if;
  begin
    insert into public.current_balances(user_id,amount_ore) values ('00000000-0000-4000-8000-000000000301',0)
    on conflict (user_id) do update set amount_ore=excluded.amount_ore;
    raise exception 'Cross-user upsert';
  exception when insufficient_privilege then null;
  end;
end $$;
insert into public.current_balances(amount_ore) values (0);
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000301',true);
do $$ begin
  if not exists(select 1 from public.current_balances where amount_ore=-100) then raise exception 'Other account overwrote snapshot'; end if;
  begin
    delete from public.current_balances;
    raise exception 'Unexpected delete grant';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;
set local role anon;
select set_config('request.jwt.claim.sub','',true);
do $$ begin
  begin
    perform 1 from public.current_balances;
    raise exception 'Anonymous balance read';
  exception when insufficient_privilege then null;
  end;
  begin
    insert into public.current_balances(amount_ore) values (0);
    raise exception 'Anonymous balance write';
  exception when insufficient_privilege then null;
  end;
end $$;
rollback;
