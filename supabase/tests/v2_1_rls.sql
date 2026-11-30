-- Synthetic, rollback-only checks. Run only on a disposable migrated database.
begin;
insert into auth.users(id) values ('00000000-0000-4000-8000-000000000501'),('00000000-0000-4000-8000-000000000502');
insert into public.bank_connections(id,user_id,aspsp_name,aspsp_country,session_id,status,valid_until) values
 ('00000000-0000-4000-8000-000000000511','00000000-0000-4000-8000-000000000501','Synthetic Klarna','SE','synthetic-k','active',now()+interval '1 day'),
 ('00000000-0000-4000-8000-000000000512','00000000-0000-4000-8000-000000000501','Synthetic Handelsbanken','SE','synthetic-h','active',now()+interval '1 day');
insert into public.bank_accounts(id,user_id,connection_id,external_uid,account_hash,name,currency) values
 ('00000000-0000-4000-8000-000000000521','00000000-0000-4000-8000-000000000501','00000000-0000-4000-8000-000000000511','synthetic-k','synthetic-k','Synthetic credit','SEK'),
 ('00000000-0000-4000-8000-000000000522','00000000-0000-4000-8000-000000000501','00000000-0000-4000-8000-000000000512','synthetic-h','synthetic-h','Synthetic cash','SEK');
set local role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000501',true);
insert into public.transactions(id,description,amount_ore,direction,transaction_date,bank_account_id,external_id) values
 ('00000000-0000-4000-8000-000000000531','Synthetic deferred purchase',10000,'expense','2026-01-03','00000000-0000-4000-8000-000000000521','p1'),
 ('00000000-0000-4000-8000-000000000532','Synthetic invoice payment',4000,'expense','2026-02-01','00000000-0000-4000-8000-000000000522','h1'),
 ('00000000-0000-4000-8000-000000000533','Synthetic later instalment',6000,'expense','2026-02-10','00000000-0000-4000-8000-000000000522','h2');
insert into public.transaction_links(id,kind,source_ids,target_ids,match_key,confidence,status,created_by,reason) values
 ('00000000-0000-4000-8000-000000000541','klarna_invoice_payment',array['00000000-0000-4000-8000-000000000531']::uuid[],array['00000000-0000-4000-8000-000000000532']::uuid[],'',80,'suggested','auto','Synthetic possible partial invoice');
insert into public.review_items(id,item_key,type,transaction_ids,link_id,question,blocking) values
 ('00000000-0000-4000-8000-000000000551','synthetic-review','uncertain_match',array['00000000-0000-4000-8000-000000000531','00000000-0000-4000-8000-000000000532']::uuid[],'00000000-0000-4000-8000-000000000541','Verify synthetic invoice',true);
select public.reconcile_decide(auth.uid(),'confirm','grok','Synthetic statement verified','00000000-0000-4000-8000-000000000551');
do $$ begin
 if (select sum(liability_delta_ore) from public.transactions)<>6000 or
 not exists(select 1 from public.transactions where id='00000000-0000-4000-8000-000000000532' and accounting_role='debt_repayment') or
 not exists(select 1 from public.review_items where id='00000000-0000-4000-8000-000000000551' and status='resolved') then raise exception 'Partial confirmation failed'; end if;
 begin
   update public.transactions set amount_ore=1 where id='00000000-0000-4000-8000-000000000531';
   raise exception 'Expected immutable evidence';
 exception when raise_exception then if sqlerrm='Expected immutable evidence' then raise; end if;
 end;
 begin
   insert into public.transaction_links(kind,source_ids,target_ids,match_key,confidence,status,created_by,reason) values
    ('klarna_invoice_payment',array['00000000-0000-4000-8000-000000000531']::uuid[],array['00000000-0000-4000-8000-000000000533']::uuid[],'',100,'confirmed','grok','Synthetic overlap');
   raise exception 'Expected overlapping confirmation rejection';
 exception when raise_exception then if sqlerrm='Expected overlapping confirmation rejection' then raise; end if;
 end;
end $$;
select public.reconcile_decide(auth.uid(),'relink','grok','Synthetic later payment verified',null,'00000000-0000-4000-8000-000000000541',
 '{"kind":"klarna_invoice_payment","source_ids":["00000000-0000-4000-8000-000000000531"],"target_ids":["00000000-0000-4000-8000-000000000532","00000000-0000-4000-8000-000000000533"],"mirror_ids":[]}'::jsonb);
do $$ begin
 if (select sum(liability_delta_ore) from public.transactions)<>0 or (select count(*) from public.transactions where accounting_role='debt_repayment')<>2 then raise exception 'Extension failed'; end if;
end $$;
select public.reconcile_decide(auth.uid(),'reject','user','Synthetic reversal',null,'00000000-0000-4000-8000-000000000541');
do $$ begin
 if (select count(*) from public.transactions)<>3 or exists(select 1 from public.transactions where accounting_role is not null or reconciliation_link_id is not null or not reconciliation_pending) then raise exception 'Reversal lost evidence or did not reopen accounting'; end if;
 if (select count(*) from public.review_items where type='reversed_link' and status='open')<>3 then raise exception 'Reversal did not reopen the review queue'; end if;
end $$;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000502',true);
do $$ declare n integer; begin
 if exists(select 1 from public.transaction_links) or exists(select 1 from public.review_items) then raise exception 'Cross-owner read'; end if;
 update public.transaction_links set status='confirmed';get diagnostics n=row_count;if n<>0 then raise exception 'Cross-owner update'; end if;
 begin
   insert into public.review_items(item_key,type,transaction_ids,question) values('foreign','test',array['00000000-0000-4000-8000-000000000531']::uuid[],'Forbidden');
   raise exception 'Foreign review member allowed';
 exception when foreign_key_violation then null; end;
 begin
   insert into public.transaction_links(kind,source_ids,target_ids,match_key,confidence,status,created_by,reason) values('duplicate',array['00000000-0000-4000-8000-000000000531']::uuid[],array['00000000-0000-4000-8000-000000000532']::uuid[],'',100,'suggested','user','Forbidden');
   raise exception 'Foreign link member allowed';
 exception when foreign_key_violation then null; end;
 begin
   perform public.reconcile_apply_plan('00000000-0000-4000-8000-000000000501','{"links":[],"roles":[],"pending_ids":[],"reviews":[]}'::jsonb);
   raise exception 'Foreign plan allowed';
 exception when insufficient_privilege then null; end;
end $$;
reset role;set local role anon;select set_config('request.jwt.claim.sub','',true);
do $$ begin
 begin perform 1 from public.transaction_links;raise exception 'Anonymous links read';exception when insufficient_privilege then null;end;
 begin perform 1 from public.review_items;raise exception 'Anonymous reviews read';exception when insufficient_privilege then null;end;
 begin perform public.reconcile_apply_plan('00000000-0000-4000-8000-000000000501','{}'::jsonb);raise exception 'Anonymous RPC';exception when insufficient_privilege then null;end;
end $$;
rollback;
