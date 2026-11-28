-- Run after all migrations in a disposable Supabase database.
begin;
set constraints all immediate;
insert into auth.users(id) values ('00000000-0000-4000-8000-000000000201'), ('00000000-0000-4000-8000-000000000202');
set local role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000201',true);
insert into public.categories(key,name,kind) values ('synthetic-income','Synthetic income category','income');
insert into public.income_sources(id,name,amount_ore,pay_day,category)
values ('00000000-0000-4000-8000-000000000211','Synthetic income',100,31,'synthetic-income');
update public.income_sources set amount_ore=200,active=false;
do $$
begin
  if not exists(select 1 from public.income_sources where amount_ore=200 and not active and user_id=auth.uid()) then
    raise exception 'Owner read/update failed';
  end if;
  begin
    update public.income_sources set pay_day=32;
    raise exception 'Invalid pay day accepted';
  exception when check_violation then null;
  end;
  begin
    update public.income_sources set amount_ore=0;
    raise exception 'Invalid income accepted';
  exception when check_violation then null;
  end;
end $$;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000202',true);
do $$
declare affected integer;
begin
  if exists(select 1 from public.income_sources) then raise exception 'Cross-user read'; end if;
  update public.income_sources set active=true;
  get diagnostics affected = row_count;
  if affected <> 0 then raise exception 'Cross-user update'; end if;
  delete from public.income_sources;
  get diagnostics affected = row_count;
  if affected <> 0 then raise exception 'Cross-user delete'; end if;
  begin
    insert into public.income_sources(user_id,name,amount_ore,pay_day)
    values ('00000000-0000-4000-8000-000000000201','Forbidden',100,25);
    raise exception 'Cross-user insert';
  exception when insufficient_privilege then null;
  end;
  begin
    insert into public.income_sources(name,amount_ore,pay_day,category) values ('Forbidden',100,25,'synthetic-income');
    raise exception 'Cross-user category accepted';
  exception when foreign_key_violation then null;
  end;
end $$;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000201',true);
delete from public.income_sources where id='00000000-0000-4000-8000-000000000211';
do $$ begin
  if exists(select 1 from public.income_sources) then raise exception 'Owner delete failed'; end if;
end $$;
reset role;
set local role anon;
select set_config('request.jwt.claim.sub','',true);
do $$ begin
  begin
    perform 1 from public.income_sources;
    raise exception 'Anonymous income access succeeded';
  exception when insufficient_privilege then null;
  end;
end $$;
rollback;
