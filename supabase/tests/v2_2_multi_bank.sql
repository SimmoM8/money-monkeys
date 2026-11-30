-- Synthetic, rollback-only; run in disposable database after all migrations.
begin;
insert into auth.users(id) values ('00000000-0000-4000-8000-000000000601'),('00000000-0000-4000-8000-000000000602');
set local role service_role;
select set_config('request.jwt.claim.role','service_role',true);
do $$
declare u uuid:='00000000-0000-4000-8000-000000000601'; h uuid;k uuid;a uuid;b uuid;alias_id uuid; token uuid:='00000000-0000-4000-8000-000000000699'; rev integer;
begin
 h:=public.bank_finish_consent(u,'Synthetic Handelsbanken','add',null,0,'synthetic-h1',now()+interval '60 days',
 '[{"uid":"h-uid1","account_hash":"h-stable","identity_hashes":["h-stable"],"name":"Synthetic cash","currency":"SEK","include_balance":true},{"uid":"h-savings1","account_hash":"h-savings","name":"Synthetic savings","currency":"SEK","include_balance":false}]'::jsonb);
 select id into a from public.bank_accounts where user_id=u and connection_id=h and account_hash='h-stable';
 insert into public.transactions(user_id,bank_account_id,external_id,description,amount_ore,direction,transaction_date) values(u,a,'stable-entry','Synthetic purchase',1000,'expense','2026-02-01');
 k:=public.bank_finish_consent(u,'Synthetic Klarna','add',null,0,'synthetic-k1',now()+interval '60 days',
 '[{"uid":"k-uid1","account_hash":"k-stable","name":"Synthetic credit","currency":"SEK","include_balance":false}]'::jsonb);
 if h=k or (select count(*) from public.bank_connections where user_id=u)<>2 or not exists(select 1 from public.bank_connections where id=h and session_id='synthetic-h1' and consent_revision=1) then raise exception 'Add replaced existing connection';end if;
 if (select count(*) from public.bank_accounts where user_id=u and connection_id=h and active)<>2 then raise exception 'Other account state changed';end if;
 -- Renewal uses the same canonical ID even if the primary hash changes.
 if public.bank_finish_consent(u,'Synthetic Handelsbanken','renew',h,1,'synthetic-h2',now()+interval '60 days',
 '[{"uid":"h-uid2","account_hash":"h-new","identity_hashes":["h-new","h-stable"],"name":"Synthetic cash","currency":"SEK","include_balance":false},{"uid":"h-savings2","account_hash":"h-savings","name":"Synthetic savings","currency":"SEK","include_balance":true}]'::jsonb)<>h then raise exception 'Renewal changed connection ID';end if;
 if not exists(select 1 from public.bank_accounts where id=a and external_uid='h-uid2' and include_balance) or (select count(*) from public.bank_accounts where user_id=u and connection_id=h)<>2 or not exists(select 1 from public.transactions where bank_account_id=a and external_id='stable-entry') then raise exception 'Renewal lost account selection or history';end if;
 if not exists(select 1 from public.bank_connections where id=k and session_id='synthetic-k1' and consent_revision=1) then raise exception 'Renewal touched other bank';end if;
 -- An invalid account must roll back the entire session replacement.
 begin
 perform public.bank_finish_consent(u,'Synthetic Handelsbanken','renew',h,2,'synthetic-broken',now()+interval '60 days',
 '[{"uid":"would-change","account_hash":"h-stable","name":"Synthetic cash","currency":"SEK"},{"uid":"","account_hash":"broken","name":"Broken","currency":"SEK"}]'::jsonb);
 raise exception 'Expected failed renewal';
 exception when raise_exception then if sqlerrm='Expected failed renewal' then raise;end if;end;
 if not exists(select 1 from public.bank_connections where id=h and session_id='synthetic-h2' and consent_revision=2) or not exists(select 1 from public.bank_accounts where id=a and external_uid='h-uid2') then raise exception 'Failed renewal changed working connection';end if;
 -- Historical duplicate created by pre-2.2 primary-hash changes; no real records.
 insert into public.bank_accounts(user_id,connection_id,external_uid,account_hash,name,currency,active,include_balance)
 values(u,h,'legacy-uid','legacy-stable','Synthetic legacy','SEK',false,true) returning id into alias_id;
 insert into public.transactions(user_id,bank_account_id,external_id,description,amount_ore,direction,transaction_date) values(u,alias_id,'stable-entry','Synthetic duplicate',1000,'expense','2026-02-01');
 update public.bank_connections set sync_token=token,sync_until=now()+interval '10 minutes' where id=h and user_id=u;
 if public.bank_enrich_account_identity(u,h,token,'h-uid2',array['h-new','h-stable','legacy-stable'])<>1 then raise exception 'Alias not repaired';end if;
 if public.bank_enrich_account_identity(u,h,token,'h-uid2',array['h-new','h-stable','legacy-stable'])<>0 then raise exception 'Alias repair not idempotent';end if;
 if public.bank_reconcile_aliases(u)<>1 then raise exception 'Historical duplicate not repaired';end if;
 if public.bank_reconcile_aliases(u)<>0 then raise exception 'Historical duplicate repair not idempotent';end if;
 if (select count(*) from public.transactions where user_id=u)<>2 or (select count(*) from public.transactions where user_id=u and accounting_role='ignored_duplicate')<>1 or not exists(select 1 from public.bank_accounts where id=alias_id and merged_into_account_id=a and not active and not include_balance) then raise exception 'Duplicate evidence lost or alias_id counted as cash';end if;
 update public.bank_connections set sync_token=null,sync_until=null where id=h and user_id=u;
 if public.bank_stop_connection(u,h,token)<>'synthetic-h2' then raise exception 'Wrong session stopped';end if;
 if not exists(select 1 from public.bank_connections where id=h and disconnected_at is not null and consent_revision=3) or exists(select 1 from public.bank_accounts where user_id=u and connection_id=h and active) or not exists(select 1 from public.bank_connections where id=k and disconnected_at is null and session_id='synthetic-k1') or (select count(*) from public.transactions where user_id=u)<>2 then raise exception 'Disconnect damaged other bank or history';end if;
 update public.bank_connections set sync_token=null,sync_until=null where id=h and user_id=u;
 begin
 perform public.bank_finish_consent(u,'Synthetic Handelsbanken','renew',h,2,'synthetic-stale',now()+interval '60 days','[{"uid":"stale","account_hash":"h-stable","name":"Synthetic","currency":"SEK"}]'::jsonb);
 raise exception 'Expected stale callback rejected';
 exception when raise_exception then if sqlerrm='Expected stale callback rejected' then raise;end if;end;
end $$;
reset role;set local role authenticated;
select set_config('request.jwt.claim.role','authenticated',true);
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000602',true);
do $$ begin
 if exists(select id from public.bank_connections) or exists(select id from public.bank_accounts) then raise exception 'Cross-owner bank read';end if;
 begin perform public.bank_stop_connection(auth.uid(),gen_random_uuid(),gen_random_uuid());raise exception 'Client could invoke server RPC';exception when insufficient_privilege then null;end;
 begin perform session_id from public.bank_connections;raise exception 'Session exposed';exception when insufficient_privilege then null;end;
end $$;
reset role;set local role anon;select set_config('request.jwt.claim.role','anon',true);
do $$ begin
 begin perform id from public.bank_connections;raise exception 'Anonymous read';exception when insufficient_privilege then null;end;
 begin perform public.bank_reconcile_aliases(gen_random_uuid());raise exception 'Anonymous repair';exception when insufficient_privilege then null;end;
end $$;
rollback;
