-- Rollback-only security checks. Run against a disposable migrated database.
begin;
insert into auth.users(id) values ('00000000-0000-4000-8000-000000000401'),('00000000-0000-4000-8000-000000000402');
insert into public.bank_connections(id,user_id,aspsp_name,aspsp_country,session_id,status,valid_until)
values ('00000000-0000-4000-8000-000000000411','00000000-0000-4000-8000-000000000401','Synthetic Bank','SE','synthetic-session','active',now()+interval '1 day');
insert into public.bank_accounts(id,user_id,connection_id,external_uid,account_hash,name,currency)
values ('00000000-0000-4000-8000-000000000412','00000000-0000-4000-8000-000000000401','00000000-0000-4000-8000-000000000411','synthetic-uid','synthetic-hash','Synthetic account','SEK');
set local role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000401',true);
insert into public.transactions(id,description,amount_ore,direction,transaction_date,bank_account_id,external_id,booking_status)
values ('00000000-0000-4000-8000-000000000413','Synthetic transaction',100,'expense','2026-01-01','00000000-0000-4000-8000-000000000412','synthetic-entry','BOOK');
insert into public.tags(id,name) values ('00000000-0000-4000-8000-000000000414','Synthetic tag');
insert into public.entity_tags(tag_id,entity_type,entity_id) values ('00000000-0000-4000-8000-000000000414','transactions','00000000-0000-4000-8000-000000000413');
insert into public.notes(body,author,entity_type,entity_id) values ('Synthetic note','grok','transactions','00000000-0000-4000-8000-000000000413');
insert into public.budgets(tag_id,period,amount_ore) values ('00000000-0000-4000-8000-000000000414','month',1000);
insert into public.goals(name,target_ore,progress_source) values ('Synthetic goal',1000,'balance');
insert into public.plans(title,period,body,payload,author) values ('Synthetic plan','2026-01','Synthetic','{}','grok');
update public.plans set body='Revised';
insert into public.categorisation_rules(match_pattern,category_id,priority,created_by)
select 'synthetic',id,1,'grok' from public.categories where key='other';
do $$ begin
  if (select count(id) from public.bank_connections)<>1 or (select count(*) from public.bank_accounts)<>1 then raise exception 'Owner bank status unavailable'; end if;
  if (select version from public.plans)<>2 then raise exception 'Version did not increment'; end if;
  begin perform session_id from public.bank_connections; raise exception 'Session exposed'; exception when insufficient_privilege then null; end;
  begin perform * from public.bank_auth_states; raise exception 'Consent state exposed'; exception when insufficient_privilege then null; end;
  begin update public.bank_connections set status='expired'; raise exception 'Client connection mutation allowed'; exception when insufficient_privilege then null; end;
  begin
    insert into public.transactions(description,amount_ore,direction,transaction_date,bank_account_id,external_id,booking_status)
    values ('Duplicate',100,'expense','2026-01-01','00000000-0000-4000-8000-000000000412','synthetic-entry','BOOK');
    raise exception 'Duplicate entry accepted';
  exception when unique_violation then null; end;
end $$;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000402',true);
set constraints all immediate;
do $$ declare n integer; t text; begin
  if exists(select id from public.bank_connections) or exists(select id from public.bank_accounts) then raise exception 'Cross-owner bank read'; end if;
  foreach t in array array['tags','entity_tags','notes','budgets','goals','plans','categorisation_rules'] loop
    execute format('select count(*) from public.%I',t) into n;
    if n<>0 then raise exception 'Cross-owner read: %',t; end if;
  end loop;
  update public.plans set title='Forbidden'; get diagnostics n=row_count;
  if n<>0 then raise exception 'Cross-owner plan write'; end if;
  begin insert into public.notes(body,entity_type,entity_id) values ('Forbidden','transactions','00000000-0000-4000-8000-000000000413'); raise exception 'Foreign entity accepted'; exception when foreign_key_violation then null; end;
  begin insert into public.entity_tags(tag_id,entity_type,entity_id) values ('00000000-0000-4000-8000-000000000414','transactions','00000000-0000-4000-8000-000000000413'); raise exception 'Foreign tag accepted'; exception when foreign_key_violation then null; end;
  begin insert into public.tags(user_id,name) values ('00000000-0000-4000-8000-000000000401','Forbidden'); raise exception 'Forged owner accepted'; exception when insufficient_privilege then null; end;
  begin
    insert into public.transactions(description,amount_ore,direction,transaction_date,bank_account_id,external_id) values ('Forbidden',100,'expense','2026-01-01','00000000-0000-4000-8000-000000000412','different');
    raise exception 'Foreign bank account accepted';
  exception when foreign_key_violation then null; end;
end $$;
reset role;
set local role anon;
select set_config('request.jwt.claim.sub','',true);
do $$ declare t text; begin
  foreach t in array array['bank_connections','bank_accounts','bank_auth_states','tags','entity_tags','notes','budgets','goals','plans','categorisation_rules'] loop
    begin execute format('select 1 from public.%I',t); raise exception 'Anonymous read: %',t;
    exception when insufficient_privilege then null; end;
  end loop;
end $$;
rollback;
