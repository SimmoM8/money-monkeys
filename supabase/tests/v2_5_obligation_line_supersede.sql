-- Disposable PostgreSQL regression, run after all migrations; synthetic evidence only.
begin;
insert into auth.users(id) values ('00000000-0000-4000-8000-000000000951'),('00000000-0000-4000-8000-000000000952');
insert into public.bank_connections(id,user_id,aspsp_name,aspsp_country,session_id,status,valid_until) values
 ('00000000-0000-4000-8000-000000000953','00000000-0000-4000-8000-000000000951','Synthetic bank','SE','synthetic-session-v25','active',now()+interval '60 days');
insert into public.bank_accounts(id,user_id,connection_id,external_uid,account_hash,name,currency) values
 ('00000000-0000-4000-8000-000000000954','00000000-0000-4000-8000-000000000951','00000000-0000-4000-8000-000000000953','synthetic-account-v25','synthetic-hash-v25','Synthetic account','SEK');
insert into public.transactions(id,user_id,bank_account_id,external_id,description,amount_ore,direction,transaction_date,reconciliation_pending) values
 ('00000000-0000-4000-8000-000000000955','00000000-0000-4000-8000-000000000951','00000000-0000-4000-8000-000000000954','p-v25','Synthetic payment',10000,'expense','2026-10-10',true);
set local role authenticated;
select set_config('request.jwt.claim.role','authenticated',true);
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000951',true);
do $$
declare oid uuid; response jsonb; base jsonb; restated jsonb; snap jsonb; original uuid;
begin
 perform public.import_source_documents((select jsonb_agg(jsonb_build_object('provider_message_id',m,'sender','synthetic@example.invalid','received_at','2026-10-15T00:00:00Z','subject','Synthetic invoice','body_text',m,'content_hash',encode(sha256(convert_to('synthetic@example.invalid'||chr(10)||'2026-10-15T00:00:00Z'||chr(10)||'Synthetic invoice'||chr(10)||m||chr(10),'UTF8')),'hex'),'ingested_by','grok')) from unnest(array['synthetic-v25-primary','synthetic-v25-detail','synthetic-v25-other']) m));
 base:='{"kind":"klarna_payment_plan","status":"partial","total_ore":20000,"note":"Synthetic original","sources":[{"message_id":"synthetic-v25-primary","role":"primary"}],"lines":[{"kind":"purchase","merchant":"Synthetic coarse line","amount_ore":20000,"order_ref":"v25-order"}],"settlements":[{"transaction_id":"00000000-0000-4000-8000-000000000955","amount_ore":10000,"kind":"klarna_instalment"}]}'::jsonb;
 response:=public.upsert_obligation(base);oid:=(response->>'id')::uuid;
 if response->>'revision'<>'1' then raise exception 'Initial revision missing';end if;
 select id into original from public.obligation_lines where obligation_id=oid;
 restated:=base||jsonb_build_object('obligation_id',oid,'note','Synthetic restatement','total_ore',18054,'sources',base->'sources'||'[{"message_id":"synthetic-v25-detail","role":"amendment"}]'::jsonb,'lines','[{"kind":"purchase","merchant":"Synthetic shop","amount_ore":17000,"order_ref":"v25-order"},{"kind":"interest","merchant":"Synthetic provider","amount_ore":1000}]'::jsonb);
 begin perform public.upsert_obligation(restated);raise exception 'Silent restatement allowed';exception when invalid_parameter_value then if sqlerrm<>'Existing sources, lines and settlements must be retained.' then raise;end if;end;
 restated:=restated||'{"replace":true,"expected_revision":1,"revision_source_message_id":"synthetic-v25-detail"}'::jsonb;
 begin perform public.upsert_obligation(restated||'{"total_ore":18101}'::jsonb);raise exception 'Excessive rounding accepted';exception when invalid_parameter_value then if sqlerrm<>'Line amounts must equal the obligation total.' then raise;end if;end;
 if (select revision from public.obligations where id=oid)<>1 or not exists(select 1 from public.obligation_lines where id=original and superseded_revision is null) then raise exception 'Failed replacement mutated evidence';end if;
 response:=public.upsert_obligation(restated);
 if response->>'revision'<>'2' or response->>'rounding_delta_ore'<>'54' or response->>'remaining_ore'<>'8054' then raise exception 'Replacement response incorrect';end if;
 if not exists(select 1 from public.obligation_lines where id=original and introduced_revision=1 and superseded_revision=2) or (select count(*) from public.obligation_lines where obligation_id=oid and superseded_revision is null)<>2 then raise exception 'Line history missing';end if;
 if not exists(select 1 from public.obligation_revisions r join public.source_documents d on d.id=r.evidence_document_id and d.user_id=r.user_id where r.obligation_id=oid and r.revision=2 and r.rounding_delta_ore=54 and r.mode='replace' and d.provider_message_id='synthetic-v25-detail' and cardinality(r.source_document_ids)=2) then raise exception 'Revision source evidence missing';end if;
 if not exists(select 1 from public.review_items where item_key='obligation_rounding:'||oid::text and status='open' and not blocking) then raise exception 'Rounding review missing';end if;
 snap:=public.obligation_accounting_snapshot();
 if (select sum((l->>'amount_ore')::bigint) from jsonb_array_elements(snap->'lines') l)<>18000 or jsonb_array_length(snap->'obligation_lines')<>2 or jsonb_array_length(snap->'obligation_line_history')<>1 or (select count(*) from jsonb_array_elements(snap->'transactions') t where t->>'accounting_role'='settlement')<>1 then raise exception 'Historical spend or settlement leaked into accounting';end if;
 begin perform public.upsert_obligation(restated);raise exception 'Stale revision accepted';exception when invalid_parameter_value then if sqlerrm<>'Obligation revision changed. Reload and retry.' then raise;end if;end;
 begin perform public.upsert_obligation(restated||'{"expected_revision":2,"status":"open","settlements":[]}'::jsonb);raise exception 'Settlement removed';exception when invalid_parameter_value then if sqlerrm<>'Existing sources, lines and settlements must be retained.' then raise;end if;end;
 response:=public.upsert_obligation(restated-'replace'-'expected_revision');
 if response->>'revision'<>'2' then raise exception 'Append replay changed revision';end if;
 response:=public.upsert_obligation(restated||'{"expected_revision":2,"total_ore":18000}'::jsonb);
 if response->>'revision'<>'3' or response->>'rounding_delta_ore'<>'0' or exists(select 1 from public.review_items where item_key='obligation_rounding:'||oid::text and status='open') then raise exception 'Rounding resolution failed';end if;
 begin update public.obligation_lines set superseded_revision=null where id=original;raise exception 'Direct write allowed';exception when insufficient_privilege then null;end;
end $$;
set constraints all immediate;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000952',true);
do $$ begin
 if exists(select 1 from public.obligation_revisions) or exists(select 1 from public.obligation_lines) or jsonb_array_length(public.obligation_accounting_snapshot()->'obligation_line_history')<>0 then raise exception 'Cross-owner revision leak';end if;
end $$;
reset role;set local role anon;select set_config('request.jwt.claim.role','anon',true);
do $$ begin
 begin perform id from public.obligation_revisions;raise exception 'Anonymous revision read';exception when insufficient_privilege then null;end;
end $$;
rollback;
