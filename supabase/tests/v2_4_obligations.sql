-- Synthetic rollback-only regression: never use on production data.
begin;
insert into auth.users(id) values ('00000000-0000-4000-8000-000000000901'),('00000000-0000-4000-8000-000000000902');
insert into public.bank_connections(id,user_id,aspsp_name,aspsp_country,session_id,status,valid_until) values
 ('00000000-0000-4000-8000-000000000911','00000000-0000-4000-8000-000000000901','Synthetic Handelsbanken','SE','synthetic-session','active',now()+interval '60 days'),
 ('00000000-0000-4000-8000-000000000912','00000000-0000-4000-8000-000000000902','Synthetic Handelsbanken','SE','synthetic-other-session','active',now()+interval '60 days');
insert into public.bank_accounts(id,user_id,connection_id,external_uid,account_hash,name,currency) values
 ('00000000-0000-4000-8000-000000000921','00000000-0000-4000-8000-000000000901','00000000-0000-4000-8000-000000000911','synthetic-account','synthetic-hash','Synthetic account','SEK'),
 ('00000000-0000-4000-8000-000000000922','00000000-0000-4000-8000-000000000902','00000000-0000-4000-8000-000000000912','synthetic-other-account','synthetic-other-hash','Synthetic account','SEK');
insert into public.transactions(id,user_id,bank_account_id,external_id,description,amount_ore,direction,transaction_date,reconciliation_pending) values
 ('00000000-0000-4000-8000-000000000931','00000000-0000-4000-8000-000000000901','00000000-0000-4000-8000-000000000921','p1','Synthetic payment 1',50000,'expense','2026-11-03',true),
 ('00000000-0000-4000-8000-000000000932','00000000-0000-4000-8000-000000000901','00000000-0000-4000-8000-000000000921','p2','Synthetic payment 2',79400,'expense','2026-11-17',true),
 ('00000000-0000-4000-8000-000000000933','00000000-0000-4000-8000-000000000901','00000000-0000-4000-8000-000000000921','p3','Synthetic pay now',45900,'expense','2026-11-20',true),
 ('00000000-0000-4000-8000-000000000934','00000000-0000-4000-8000-000000000902','00000000-0000-4000-8000-000000000922','foreign','Synthetic foreign',45900,'expense','2026-11-20',true);
set local role authenticated;
select set_config('request.jwt.claim.role','authenticated',true);
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000901',true);
do $$
declare u uuid:=auth.uid(); oid uuid; paynow_id uuid; response jsonb; base jsonb; amendment jsonb; paynow jsonb; test_case record; data_snapshot jsonb; key text;
 first_payment constant text:='00000000-0000-4000-8000-000000000931';
 second_payment constant text:='00000000-0000-4000-8000-000000000932';
 paynow_payment constant text:='00000000-0000-4000-8000-000000000933';
 foreign_payment constant text:='00000000-0000-4000-8000-000000000934';
 original_line_id uuid;
begin
 -- Ingest synthetic immutable documents using the actual PR A path.
 perform public.import_source_documents((select jsonb_agg(jsonb_build_object('provider_message_id',m,'sender','synthetic@example.invalid','received_at','2026-10-15T00:00:00Z','subject','Synthetic invoice','body_text',m,'content_hash',encode(sha256(convert_to('synthetic@example.invalid'||chr(10)||'2026-10-15T00:00:00Z'||chr(10)||'Synthetic invoice'||chr(10)||m||chr(10),'UTF8')),'hex'),'ingested_by','grok')) from unnest(array['synthetic-invoice','synthetic-fee','synthetic-paynow','synthetic-other','synthetic-ignore']) m));
 base:='{"kind":"klarna_monthly_invoice","status":"open","period_start":"2026-09-15","period_end":"2026-10-14","charge_date":"2026-10-28","total_ore":123400,"currency":"SEK","note":"Synthetic verified invoice","sources":[{"message_id":"synthetic-invoice","role":"primary"}],"lines":[{"kind":"purchase","merchant":"Synthetic merchant","amount_ore":123400,"order_ref":"synthetic-order","order_date":"2026-10-02"}],"settlements":[]}'::jsonb;
 for test_case in select * from (values
   (base||'{"total_ore":123401}'::jsonb,'Line amounts must equal the obligation total.'),
   (base||'{"total_ore":1234.5}'::jsonb,'Amounts must be integer öre.'),
   (base||'{"total_ore":"1234.5"}'::jsonb,'Amounts must be integer öre.'),
   (base||'{"currency":"EUR"}'::jsonb,'Currency must be SEK.'),
   (base||'{"sources":[{"message_id":"not-ingested","role":"primary"}]}'::jsonb,'Source document not ingested.'),
   (base||'{"status":"settled"}'::jsonb,'Settlement totals do not match status.'),
   (base||jsonb_build_object('status','partial','settlements',jsonb_build_array(jsonb_build_object('transaction_id',first_payment,'kind','klarna_invoice_payment','amount_ore',49999))),'Settlement amount must equal the bank transaction amount.'),
   (base||jsonb_build_object('settlements',jsonb_build_array(jsonb_build_object('transaction_id',first_payment,'kind','klarna_invoice_payment','amount_ore',50000))),'Settlement totals do not match status.')
 ) v(payload,message) loop
   begin
     perform public.upsert_obligation(test_case.payload);
     raise exception 'Invalid obligation accepted';
   exception when invalid_parameter_value then
     if sqlerrm<>test_case.message then raise exception 'Unexpected validation error: %',sqlerrm;end if;
   end;
 end loop;
 if exists(select 1 from public.obligations) or exists(select 1 from public.obligation_sources) or exists(select 1 from public.obligation_lines) or exists(select 1 from public.obligation_settlements) then raise exception 'Rejected writes left partial rows';end if;
 -- Insert partial invoice. The injected user_id is ignored.
 insert into public.review_items(user_id,item_key,type,transaction_ids,question,blocking) values(u,'synthetic-unmatched','unmatched_klarna_payment',array[first_payment::uuid,second_payment::uuid],'Synthetic group',true);
 insert into public.review_items(user_id,item_key,type,question,blocking) values(u,'missing_klarna_invoice:2026-09-15:2026-10-14','missing_klarna_invoice','Synthetic gap',true);
 insert into public.review_items(user_id,item_key,type,question,blocking) values(u,'uninterpreted:synthetic-invoice','uninterpreted_source_document','Synthetic source gap',false);
 response:=public.upsert_obligation(base||jsonb_build_object('user_id','00000000-0000-4000-8000-000000000902','status','partial','settlements',jsonb_build_array(jsonb_build_object('transaction_id',first_payment,'kind','klarna_invoice_payment','amount_ore',50000))));
 oid:=(response->>'id')::uuid;
 if not exists(select 1 from public.obligations where id=oid and user_id=u and status='partial') or response->>'remaining_ore'<>'73400' then raise exception 'Partial insert or owner binding failed';end if;
 if not exists(select 1 from public.transactions where id=first_payment::uuid and accounting_role='settlement' and accounting_role_source='grok' and not reconciliation_pending and liability_account_id is null and liability_delta_ore=0) then raise exception 'Settlement role not assigned';end if;
 if not exists(select 1 from public.review_items where item_key='synthetic-unmatched' and status='open') or exists(select 1 from public.review_items where item_key in ('missing_klarna_invoice:2026-09-15:2026-10-14','uninterpreted:synthetic-invoice') and status<>'resolved') then raise exception 'Review coverage incorrectly resolved';end if;
 select id into original_line_id from public.obligation_lines where obligation_id=oid;
 amendment:=base||jsonb_build_object('obligation_id',oid,'status','settled','total_ore',129400,'sources',base->'sources'||'[{"message_id":"synthetic-fee","role":"amendment"}]'::jsonb,'lines',base->'lines'||'[{"kind":"fee","merchant":"Synthetic provider","amount_ore":6000}]'::jsonb,'settlements',jsonb_build_array(jsonb_build_object('transaction_id',first_payment,'kind','klarna_invoice_payment','amount_ore',50000),jsonb_build_object('transaction_id',second_payment,'kind','klarna_invoice_payment','amount_ore',79400)));
 response:=public.upsert_obligation(amendment);
 if response->>'status'<>'settled' or response->>'remaining_ore'<>'0' then raise exception 'Amendment failed';end if;
 perform public.upsert_obligation(amendment);
 if (select count(*) from public.obligation_lines where obligation_id=oid)<>2 or (select count(*) from public.obligation_sources where obligation_id=oid)<>2 or (select count(*) from public.obligation_settlements where obligation_id=oid)<>2 or not exists(select 1 from public.obligation_lines where id=original_line_id) then raise exception 'Amendment replay duplicated or replaced evidence';end if;
 if not exists(select 1 from public.review_items where item_key='synthetic-unmatched' and status='resolved' and resolved_by='grok') then raise exception 'Fully covered payment review not resolved';end if;
 -- Distinct second invoice and reused order/source/settlement are rejected.
 begin perform public.upsert_obligation(base||'{"sources":[{"message_id":"synthetic-other","role":"primary"}]}'::jsonb);raise exception 'Duplicate invoice allowed';exception when invalid_parameter_value then if sqlerrm<>'Invoice period already exists.' then raise;end if;end;
 paynow:='{"kind":"klarna_pay_now","status":"settled","total_ore":45900,"note":"Synthetic pay now","sources":[{"message_id":"synthetic-paynow","role":"primary"}],"lines":[{"kind":"purchase","merchant":"Synthetic shop","amount_ore":45900,"order_ref":"synthetic-paynow","order_date":"2026-11-16"}]}'::jsonb||jsonb_build_object('settlements',jsonb_build_array(jsonb_build_object('transaction_id',paynow_payment,'amount_ore',45900,'kind','klarna_direct_charge')));
 begin perform public.upsert_obligation(paynow||jsonb_build_object('settlements',jsonb_build_array(jsonb_build_object('transaction_id',foreign_payment,'amount_ore',45900,'kind','klarna_direct_charge'))));raise exception 'Foreign payment allowed';exception when invalid_parameter_value then if sqlerrm<>'Bank transaction not found.' then raise;end if;end;
 begin perform public.upsert_obligation(paynow||'{"lines":[{"kind":"purchase","merchant":"Synthetic shop","amount_ore":45900,"order_ref":"synthetic-order"}]}'::jsonb);raise exception 'Reused order ref allowed';exception when invalid_parameter_value then if sqlerrm<>'Order reference already used.' then raise;end if;end;
 begin perform public.upsert_obligation(paynow||'{"sources":[{"message_id":"synthetic-invoice","role":"primary"}]}'::jsonb);raise exception 'Reused source allowed';exception when invalid_parameter_value then if sqlerrm<>'Source document already used.' then raise;end if;end;
 response:=public.upsert_obligation(paynow);paynow_id:=(response->>'id')::uuid;
 perform public.upsert_obligation('{"kind":"ignore","status":"ignored","total_ore":0,"note":"Checked","ignore_reason":"Synthetic non-payable","sources":[{"message_id":"synthetic-ignore","role":"primary"}],"lines":[],"settlements":[]}'::jsonb);
 if (select count(*) from public.obligations)<>3 then raise exception 'Expected invoice, pay-now and ignore';end if;
 data_snapshot:=public.obligation_accounting_snapshot();
 if (select sum((l->>'amount_ore')::bigint) from jsonb_array_elements(data_snapshot->'lines') l)<>175300 or (select count(*) from jsonb_array_elements(data_snapshot->'transactions') t where t->>'accounting_role'='settlement')<>3 or data_snapshot::text like '%body_html%' then raise exception 'Accounting snapshot incorrect';end if;
 -- Stale completeness should not reopen a real resolved gap.
 perform public.refresh_obligation_reviews('[{"item_key":"missing_klarna_invoice:2026-09-15:2026-10-14","type":"missing_klarna_invoice","transaction_ids":[],"question":"Synthetic gap","suggestion":{"period_start":"2026-09-15","period_end":"2026-10-14"},"blocking":true}]'::jsonb);
 if exists(select 1 from public.review_items where item_key='missing_klarna_invoice:2026-09-15:2026-10-14' and status='open') then raise exception 'Stale gap reopened';end if;
 -- Existing automatic SQL application must preserve Grok settlement roles and pending bits.
 perform public.reconcile_apply_plan(u,jsonb_build_object('links','[]'::jsonb,'reviews','[]'::jsonb,'roles',jsonb_build_array(jsonb_build_object('id',paynow_payment,'role','spend','liability_account_id',null,'liability_delta_ore',0)),'pending_ids',jsonb_build_array(paynow_payment)));
 if not exists(select 1 from public.transactions where id=paynow_payment::uuid and accounting_role='settlement' and accounting_role_source='grok' and not reconciliation_pending) then raise exception 'Auto reconciliation reset settlement';end if;
 begin update public.transactions set accounting_role='spend' where id=paynow_payment::uuid;raise exception 'Settlement role changed';exception when raise_exception then if sqlerrm='Settlement role changed' then raise;end if;end;
 begin update public.obligations set total_ore=1 where id=oid;raise exception 'Direct write allowed';exception when insufficient_privilege then null;end;
end $$;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000902',true);
do $$ begin
 if exists(select id from public.obligations) or exists(select id from public.obligation_sources) or exists(select id from public.obligation_lines) or exists(select id from public.obligation_settlements) or jsonb_array_length(public.obligation_accounting_snapshot()->'lines')<>0 then raise exception 'Cross-owner obligation evidence exposed';end if;
 begin perform public.upsert_obligation('{"kind":"ignore","status":"ignored","total_ore":0,"note":"Synthetic","ignore_reason":"Synthetic","sources":[{"message_id":"synthetic-invoice","role":"primary"}],"lines":[],"settlements":[]}'::jsonb);raise exception 'Foreign document used';exception when invalid_parameter_value then if sqlerrm<>'Source document not ingested.' then raise;end if;end;
end $$;
reset role;set local role anon;select set_config('request.jwt.claim.role','anon',true);
do $$ begin
 begin perform id from public.obligations;raise exception 'Anonymous obligation read';exception when insufficient_privilege then null;end;
 begin perform public.upsert_obligation('{}'::jsonb);raise exception 'Anonymous upsert';exception when insufficient_privilege then null;end;
end $$;
rollback;
