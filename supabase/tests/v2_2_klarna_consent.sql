-- Synthetic, rollback-only; run in a disposable database after all migrations.
begin;
insert into auth.users(id) values ('00000000-0000-4000-8000-000000000701');
set local role service_role;
select set_config('request.jwt.claim.role','service_role',true);
do $$
declare u uuid:='00000000-0000-4000-8000-000000000701'; c uuid; account_uuid uuid;
begin
 c:=public.bank_finish_consent(u,'Synthetic Klarna','add',null,0,'synthetic-session1',now()+interval '60 days',
 '[{"uid":"synthetic-uid1","account_hash":"synthetic-stable","name":"Synthetic credit","currency":"SEK","include_balance":false}]'::jsonb,1);
 if not exists(select 1 from public.bank_connections where id=c and user_id=u and metadata->>'skipped_accounts_without_uid'='1') then
   raise exception 'Partial consent metadata missing';
 end if;
 select id into account_uuid from public.bank_accounts where connection_id=c and user_id=u;
 if account_uuid is null or (select count(*) from public.bank_accounts where connection_id=c and user_id=u)<>1 then
   raise exception 'Expected one syncable account';
 end if;
 -- Renewal clears the old count when the provider supplies complete accounts.
 perform public.bank_finish_consent(u,'Synthetic Klarna','renew',c,1,'synthetic-session2',now()+interval '60 days',
 '[{"uid":"synthetic-uid2","account_hash":"synthetic-stable","name":"Synthetic credit","currency":"SEK","include_balance":false}]'::jsonb,0);
 if not exists(select 1 from public.bank_connections where id=c and user_id=u and metadata->>'skipped_accounts_without_uid'='0' and consent_revision=2)
 or not exists(select 1 from public.bank_accounts where id=account_uuid and external_uid='synthetic-uid2') then
   raise exception 'Renewal failed to preserve account or refresh metadata';
 end if;
 begin
   perform public.bank_finish_consent(u,'Synthetic Klarna','renew',c,2,'synthetic-invalid',now()+interval '60 days','[]'::jsonb,-1);
   raise exception 'Expected invalid count rejection';
 exception when raise_exception then
   if sqlerrm='Expected invalid count rejection' then raise; end if;
 end;
 if not exists(select 1 from public.bank_connections where id=c and user_id=u and session_id='synthetic-session2' and metadata->>'skipped_accounts_without_uid'='0') then
   raise exception 'Invalid consent changed saved connection';
 end if;
end $$;
reset role;
set local role authenticated;
select set_config('request.jwt.claim.role','authenticated',true);
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000701',true);
do $$ begin
 begin
   perform public.bank_finish_consent(auth.uid(),'Synthetic Klarna','add',null,0,'synthetic',now()+interval '1 day','[]'::jsonb,0);
   raise exception 'Authenticated caller reached server-only consent';
 exception when insufficient_privilege then null; end;
end $$;
rollback;
