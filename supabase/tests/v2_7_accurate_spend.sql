-- Disposable PostgreSQL regression. All amounts and identifiers are synthetic.
begin;
insert into auth.users(id) values ('00000000-0000-4000-8000-000000000701'),('00000000-0000-4000-8000-000000000702');
insert into public.bank_connections(id,user_id,aspsp_name,aspsp_country,session_id,status,valid_until) values
 ('00000000-0000-4000-8000-000000000711','00000000-0000-4000-8000-000000000701','Synthetic Handelsbanken','SE','synthetic-h','active',now()+interval '60 days'),
 ('00000000-0000-4000-8000-000000000712','00000000-0000-4000-8000-000000000701','Synthetic Klarna','SE','synthetic-k','active',now()+interval '60 days'),
 ('00000000-0000-4000-8000-000000000713','00000000-0000-4000-8000-000000000702','Synthetic bank','SE','synthetic-f','active',now()+interval '60 days');
insert into public.bank_accounts(id,user_id,connection_id,external_uid,account_hash,name,currency,cash_account_type,include_balance) values
 ('00000000-0000-4000-8000-000000000721','00000000-0000-4000-8000-000000000701','00000000-0000-4000-8000-000000000711','synthetic-a','synthetic-a','Synthetic A','SEK','CACC',true),
 ('00000000-0000-4000-8000-000000000722','00000000-0000-4000-8000-000000000701','00000000-0000-4000-8000-000000000711','synthetic-b','synthetic-b','Synthetic B','SEK','SVGS',true),
 ('00000000-0000-4000-8000-000000000723','00000000-0000-4000-8000-000000000701','00000000-0000-4000-8000-000000000712','synthetic-k','synthetic-k','Synthetic C','SEK','CACC',false),
 ('00000000-0000-4000-8000-000000000724','00000000-0000-4000-8000-000000000702','00000000-0000-4000-8000-000000000713','synthetic-f','synthetic-f','Synthetic foreign','SEK','CACC',true);
insert into public.transactions(id,user_id,bank_account_id,external_id,description,amount_ore,direction,transaction_date) values
 ('00000000-0000-4000-8000-000000000731','00000000-0000-4000-8000-000000000701','00000000-0000-4000-8000-000000000721','out','Synthetic transfer out',7100,'expense','2026-10-01'),
 ('00000000-0000-4000-8000-000000000732','00000000-0000-4000-8000-000000000701','00000000-0000-4000-8000-000000000722','in','Synthetic transfer in',7100,'income','2026-10-02'),
 ('00000000-0000-4000-8000-000000000733','00000000-0000-4000-8000-000000000701','00000000-0000-4000-8000-000000000723','mirror','Synthetic card debit',8100,'expense','2026-10-10'),
 ('00000000-0000-4000-8000-000000000734','00000000-0000-4000-8000-000000000701','00000000-0000-4000-8000-000000000723','credit','Synthetic card credit',8100,'income','2026-10-10'),
 ('00000000-0000-4000-8000-000000000735','00000000-0000-4000-8000-000000000701','00000000-0000-4000-8000-000000000721','repay','Synthetic mixed payment',1500,'expense','2026-10-10'),
 ('00000000-0000-4000-8000-000000000736','00000000-0000-4000-8000-000000000702','00000000-0000-4000-8000-000000000724','foreign','Synthetic foreign credit',7100,'income','2026-10-02'),
 ('00000000-0000-4000-8000-000000000737','00000000-0000-4000-8000-000000000701','00000000-0000-4000-8000-000000000721','settlement','Synthetic invoice payment',8100,'expense','2026-10-10');
set local role authenticated;
select set_config('request.jwt.claim.role','authenticated',true);
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000701',true);
select set_config('request.headers','{"x-money-monkeys-author":"Synthetic accountant"}',true);
do $$
declare pair jsonb; judgment jsonb; snap jsonb; oid uuid; undated_id uuid; response jsonb; mid text; subject_text text; received text;
 debit constant uuid:='00000000-0000-4000-8000-000000000731';
 credit constant uuid:='00000000-0000-4000-8000-000000000732';
 mirror constant uuid:='00000000-0000-4000-8000-000000000733';
 repay constant uuid:='00000000-0000-4000-8000-000000000735';
begin
 pair:=jsonb_build_object('source_id',debit,'target_id',credit,'rationale','Reviewed both synthetic accounts');
 snap:=public.obligation_accounting_snapshot();
 if (select count(*) from jsonb_array_elements(snap->'transactions') t where t->>'economic_exclusion_kind'='klarna_unclassified' and (t->>'economic_excluded_ore')::bigint=8100)<>2 then raise exception 'Unclassified card movements not excluded';end if;
 begin
   perform public.decide_transfers('confirm',jsonb_build_array(pair,pair||'{"target_id":"00000000-0000-4000-8000-000000000736"}'));
   raise exception 'Foreign member accepted';
 exception when invalid_parameter_value then if sqlerrm<>'Invalid transfer pair.' then raise;end if;end;
 if exists(select 1 from public.transfer_decisions) or exists(select 1 from public.transactions where accounting_role='transfer') then raise exception 'Partial transfer batch committed';end if;
 perform public.decide_transfers('reject',jsonb_build_array(pair));
 if exists(select 1 from public.transactions where accounting_role='transfer') then raise exception 'Rejected transfer altered roles';end if;
 perform public.decide_transfers('confirm',jsonb_build_array(pair));
 if (select count(*) from public.transactions where id in (debit,credit) and accounting_role='transfer' and author_label='Synthetic accountant')<>2 then raise exception 'Confirmed pair or author label missing';end if;
 if (select count(*) from public.transfer_decisions where author_label='Synthetic accountant')<>2 then raise exception 'Transfer history missing';end if;

 -- The primary is a late receipt; earlier original purchase evidence controls the date.
 for mid,subject_text,received in select * from (values
   ('synthetic-v27-original','Synthetic purchase','2026-09-10T00:00:00Z'),
   ('synthetic-v27-receipt','Payment received','2026-11-02T00:00:00Z'),
   ('synthetic-v27-notice','Synthetic settlement notice','2026-08-01T00:00:00Z'),
   ('synthetic-v27-undated','Payment in progress','2026-11-04T00:00:00Z')) x(m,s,d)
 loop
   perform public.import_source_documents(jsonb_build_array(jsonb_build_object('provider_message_id',mid,'sender','synthetic@example.invalid','received_at',received,'subject',subject_text,'body_text',mid,
     'content_hash',encode(sha256(convert_to('synthetic@example.invalid'||chr(10)||received||chr(10)||subject_text||chr(10)||mid||chr(10),'UTF8')),'hex'),'ingested_by','grok')));
 end loop;
 response:=public.upsert_obligation('{"kind":"klarna_monthly_invoice","status":"settled","period_start":"2026-09-15","period_end":"2026-10-14","charge_date":"2026-10-28","total_ore":8100,"currency":"SEK","note":"Synthetic verified invoice","sources":[{"message_id":"synthetic-v27-receipt","role":"primary"},{"message_id":"synthetic-v27-original","role":"supporting"},{"message_id":"synthetic-v27-notice","role":"settlement_notice"}],"lines":[{"kind":"purchase","merchant":"Synthetic merchant","amount_ore":8000},{"kind":"fee","merchant":"Synthetic fee","amount_ore":100,"order_date":"2026-09-15"}],"settlements":[{"transaction_id":"00000000-0000-4000-8000-000000000737","kind":"klarna_invoice_payment","amount_ore":8100}]}'::jsonb);
 oid:=(response->>'id')::uuid;
 response:=public.upsert_obligation('{"kind":"klarna_payment_plan","status":"open","charge_date":"2026-11-20","total_ore":200,"currency":"SEK","note":"Synthetic missing original source","sources":[{"message_id":"synthetic-v27-undated","role":"primary"}],"lines":[{"kind":"purchase","merchant":"Synthetic merchant","amount_ore":200}],"settlements":[]}'::jsonb);
 undated_id:=(response->>'id')::uuid;
 snap:=public.obligation_accounting_snapshot();
 if not exists(select 1 from jsonb_array_elements(snap->'lines') l where l->>'obligation_id'=oid::text and l->>'spend_date'='2026-09-10' and l->>'date_basis'='non_settlement_source') then raise exception 'Earliest original date not used';end if;
 if not exists(select 1 from jsonb_array_elements(snap->'lines') l where l->>'obligation_id'=oid::text and l->>'spend_date'='2026-09-15' and l->>'date_basis'='order_date') then raise exception 'Explicit date not respected';end if;
 if not exists(select 1 from jsonb_array_elements(snap->'undated_lines') l where l->>'obligation_id'=undated_id::text and l->'spend_date'='null'::jsonb) then raise exception 'Missing reliable date not flagged';end if;
 if not exists(select 1 from public.obligation_revisions where obligation_id=oid and author_label='Synthetic accountant') then raise exception 'Obligation revision author not stamped';end if;
 if not exists(select 1 from public.source_documents where provider_message_id='synthetic-v27-original' and author_label='Synthetic accountant') then raise exception 'Document author not stamped';end if;
 judgment:=jsonb_build_object('transaction_id',mirror,'expected_revision',0,'classification','klarna_invoice_mirror','excluded_ore',8100,'obligation_id',oid,'rationale','Matched synthetic invoice');
 perform public.upsert_spend_judgements(jsonb_build_array(judgment));
 judgment:=jsonb_build_object('transaction_id',repay,'expected_revision',0,'classification','loan_principal','excluded_ore',1200,'rationale','Synthetic principal allocation');
 perform public.upsert_spend_judgements(jsonb_build_array(judgment));
 begin perform public.upsert_spend_judgements(jsonb_build_array(judgment));raise exception 'Stale judgement accepted';exception when invalid_parameter_value then if sqlerrm<>'Accountant revision changed. Reload and retry.' then raise;end if;end;
 perform public.upsert_spend_judgements(jsonb_build_array(judgment||'{"expected_revision":1,"excluded_ore":1000,"classification":"debt_collector"}'));
 snap:=public.obligation_accounting_snapshot();
 if not exists(select 1 from jsonb_array_elements(snap->'transactions') t where t->>'id'=mirror::text and t->>'economic_exclusion_kind'='klarna_invoice_mirror' and t->>'economic_obligation_id'=oid::text) then raise exception 'Invoice mirror reference missing';end if;
 if not exists(select 1 from jsonb_array_elements(snap->'transactions') t where t->>'id'=repay::text and t->>'economic_exclusion_kind'='debt_collector' and (t->>'economic_excluded_ore')::bigint=1000 and (t->>'amount_ore')::bigint=1500) then raise exception 'Latest judgement or raw bank amount incorrect';end if;
 if (select count(*) from public.spend_judgements where transaction_id=repay)<>2 then raise exception 'Judgement history lost';end if;
 if (select count(*) from public.obligation_settlements where obligation_id=oid)<>1 then raise exception 'Mirror created another settlement';end if;
 begin update public.spend_judgements set excluded_ore=0;raise exception 'Direct judgement update allowed';exception when insufficient_privilege then null;end;
 begin delete from public.transfer_decisions;raise exception 'Transfer history deletion allowed';exception when insufficient_privilege then null;end;
 perform set_config('request.headers','{}',true);
 perform public.upsert_spend_judgements(jsonb_build_array(judgment||'{"expected_revision":2,"excluded_ore":0,"classification":"consumption"}'));
 if not exists(select 1 from public.spend_judgements where transaction_id=repay and revision=3 and author_label='accountant') then raise exception 'Default author missing';end if;
end $$;
set constraints all immediate;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000702',true);
do $$ begin
 if exists(select 1 from public.spend_judgements) or exists(select 1 from public.transfer_decisions) or exists(select 1 from public.dated_obligation_spend) then raise exception 'Cross-owner spend evidence exposed';end if;
 begin perform public.decide_transfers('confirm','[{"source_id":"00000000-0000-4000-8000-000000000731","target_id":"00000000-0000-4000-8000-000000000732","rationale":"Forbidden"}]');raise exception 'Foreign transfer accepted';exception when invalid_parameter_value then if sqlerrm<>'Invalid transfer pair.' then raise;end if;end;
end $$;
reset role;set local role anon;select set_config('request.jwt.claim.role','anon',true);
do $$ begin
 begin perform public.upsert_spend_judgements('[]');raise exception 'Anonymous write allowed';exception when insufficient_privilege then null;end;
 begin perform 1 from public.spend_judgements;raise exception 'Anonymous read allowed';exception when insufficient_privilege then null;end;
end $$;
rollback;
