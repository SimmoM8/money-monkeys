-- Run after all migrations in the disposable PostgreSQL 17 database.
begin;
insert into auth.users(id) values ('00000000-0000-4000-8000-000000000961'),('00000000-0000-4000-8000-000000000962');
set local role authenticated;
select set_config('request.jwt.claim.role','authenticated',true);
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000961',true);
insert into public.categories(key,name,kind) values ('synthetic-runway-income','Synthetic income category','income');
insert into public.income_sources(id,name,amount_ore,pay_day,category) values
 ('00000000-0000-4000-8000-000000000963','Synthetic monthly',10000,31,'synthetic-runway-income');
insert into public.income_sources(id,name,amount_ore,pay_day,category,frequency,uncertain) values
 ('00000000-0000-4000-8000-000000000964','Synthetic pending',20000,1,'synthetic-runway-income','once',true);
do $$
declare payload jsonb; result jsonb; oid uuid; snap jsonb;
begin
 if not exists(select 1 from public.income_sources where frequency='monthly' and not uncertain and expected_date is null) then raise exception 'Income defaults changed';end if;
 begin update public.income_sources set uncertain=false where frequency='once';raise exception 'Undated certain one-off accepted';exception when check_violation then null;end;
 update public.income_sources set expected_date='2026-12-25',uncertain=false where frequency='once';
 if not exists(select 1 from public.income_sources where frequency='once' and expected_date='2026-12-25' and not uncertain) then raise exception 'Income date not persisted';end if;
 perform public.import_source_documents((select jsonb_agg(jsonb_build_object('provider_message_id',m,'sender','synthetic@example.invalid','received_at','2026-10-15T00:00:00Z','subject','Synthetic plan','body_text',m,'content_hash',encode(sha256(convert_to('synthetic@example.invalid'||chr(10)||'2026-10-15T00:00:00Z'||chr(10)||'Synthetic plan'||chr(10)||m||chr(10),'UTF8')),'hex'),'ingested_by','grok')) from unnest(array['synthetic-v26-plan']) m));
 payload:='{"kind":"klarna_payment_plan","status":"open","charge_date":"2026-12-15","total_ore":12500,"note":"Synthetic verified plan","sources":[{"message_id":"synthetic-v26-plan","role":"primary"}],"lines":[{"kind":"purchase","merchant":"Synthetic merchant","amount_ore":12500}],"settlements":[],"instalment_amount_ore":4000}'::jsonb;
 begin perform public.upsert_obligation(payload||'{"instalment_amount_ore":0}'::jsonb);raise exception 'Zero instalment accepted';exception when invalid_parameter_value then if sqlerrm<>'Instalment schedule requires a payment plan, positive amount and next due date.' then raise;end if;end;
 begin perform public.upsert_obligation(payload||'{"charge_date":null}'::jsonb);raise exception 'Undated schedule accepted';exception when invalid_parameter_value then if sqlerrm<>'Instalment schedule requires a payment plan, positive amount and next due date.' then raise;end if;end;
 result:=public.upsert_obligation(payload);oid:=(result->>'id')::uuid;
 if not exists(select 1 from public.obligations where id=oid and instalment_amount_ore=4000 and charge_date='2026-12-15') then raise exception 'Plan schedule not stored';end if;
 result:=public.upsert_obligation((payload-'instalment_amount_ore')||jsonb_build_object('obligation_id',oid));
 if result->>'revision'<>'1' or not exists(select 1 from public.obligations where id=oid and instalment_amount_ore=4000) then raise exception 'Omitted schedule was lost or replay duplicated revision';end if;
 result:=public.upsert_obligation(payload||jsonb_build_object('obligation_id',oid,'charge_date','2027-01-15','instalment_amount_ore',3500));
 if result->>'revision'<>'2' or not exists(select 1 from public.obligation_revisions where obligation_id=oid and revision=2 and instalment_amount_ore=3500 and charge_date='2027-01-15') then raise exception 'Schedule revision evidence missing';end if;
 snap:=public.obligation_accounting_snapshot();
 if jsonb_array_length(snap->'planning_evidence'->'documents')<>1 or snap::text like '%body_text%' or snap::text like '%body_html%' then raise exception 'Planning evidence missing or raw body exposed';end if;
 if not exists(select 1 from jsonb_array_elements(snap->'obligations') o where (o->>'id')::uuid=oid and (o->>'instalment_amount_ore')::bigint=3500) then raise exception 'Snapshot missing schedule';end if;
 begin update public.obligations set instalment_amount_ore=1 where id=oid;raise exception 'Direct schedule write allowed';exception when insufficient_privilege then null;end;
end $$;
set constraints all immediate;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000962',true);
do $$ declare n integer;begin
 if exists(select 1 from public.income_sources) or exists(select 1 from public.obligations) or jsonb_array_length(public.obligation_accounting_snapshot()->'planning_evidence'->'documents')<>0 then raise exception 'Cross-owner forecast evidence leak';end if;
 update public.income_sources set uncertain=true;get diagnostics n=row_count;
 if n<>0 then raise exception 'Cross-owner income update';end if;
end $$;
reset role;set local role anon;select set_config('request.jwt.claim.role','anon',true);
do $$ begin
 begin perform public.obligation_accounting_snapshot();raise exception 'Anonymous planning snapshot allowed';exception when insufficient_privilege then null;end;
end $$;
rollback;
