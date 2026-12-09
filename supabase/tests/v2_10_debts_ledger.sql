-- Disposable database only. Every record is synthetic.
begin;
insert into auth.users(id) values ('00000000-0000-4000-8000-000000001001'),('00000000-0000-4000-8000-000000001002');
insert into public.debts(id,user_id,creditor,original_amount_ore,remaining_balance_ore,instalment_amount_ore,due_day)
values('00000000-0000-4000-8000-000000001010','00000000-0000-4000-8000-000000001002','Example foreign claim',9000,9000,null,null);
insert into public.bills(id,user_id,title,amount_ore,due_date,recurrence)
values('00000000-0000-4000-8000-000000001020','00000000-0000-4000-8000-000000001001','Example invoice',4500,'2026-01-20','none');
insert into public.transactions(id,user_id,description,amount_ore,direction,transaction_date)
values
 ('00000000-0000-4000-8000-000000001031','00000000-0000-4000-8000-000000001001','Synthetic debit',3000,'expense','2026-01-10'),
 ('00000000-0000-4000-8000-000000001032','00000000-0000-4000-8000-000000001001','Synthetic debit',8000,'expense','2026-01-20'),
 ('00000000-0000-4000-8000-000000001033','00000000-0000-4000-8000-000000001001','Synthetic debit',4500,'expense','2026-01-20'),
 ('00000000-0000-4000-8000-000000001034','00000000-0000-4000-8000-000000001002','Synthetic foreign debit',3000,'expense','2026-01-10');
set local role authenticated;
select set_config('request.jwt.claim.role','authenticated',true);
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000001001',true);
select set_config('request.headers','{"x-money-monkeys-author":"Example accountant"}',true);
do $$
declare
 d constant uuid:='00000000-0000-4000-8000-000000001011';
 another constant uuid:='00000000-0000-4000-8000-000000001012';
 bill constant uuid:='00000000-0000-4000-8000-000000001020';
 t1 constant uuid:='00000000-0000-4000-8000-000000001031';
 t2 constant uuid:='00000000-0000-4000-8000-000000001032';
 t3 constant uuid:='00000000-0000-4000-8000-000000001033';
 foreign_tx constant uuid:='00000000-0000-4000-8000-000000001034';
 stamp timestamptz; row_data jsonb; result jsonb;
begin
 if exists(select 1 from public.debts) then raise exception 'Foreign debt visible';end if;
 row_data:=jsonb_build_object('id',d,'expected_updated_at',null,'rationale','Synthetic reviewed claim','data',
 '{"creditor":"Example collector","original_amount_ore":7000,"remaining_balance_ore":11000,"remaining_principal_ore":8000,"remaining_fees_ore":3000,"remaining_interest_ore":0,"kind":"collector_case","status":"in_plan","next_payment_state":"scheduled","next_payment_date":"2026-01-31","instalment_amount_ore":3000,"plan_frequency":"monthly"}'::jsonb);
 begin
   perform public.apply_debt_changes(jsonb_build_array(row_data,row_data||jsonb_build_object('id',another,'data',row_data->'data'||'{"next_payment_date":null}'::jsonb)));
   raise exception 'Invalid batch accepted';
 exception when invalid_parameter_value then
   if sqlerrm not like 'Invalid debt batch: row 2 (%): next_payment_date is required%' then raise;end if;
 end;
 if exists(select 1 from public.debts) then raise exception 'Batch was not atomic';end if;
 perform public.apply_debt_changes(jsonb_build_array(row_data||jsonb_build_object('items',jsonb_build_array(jsonb_build_object('kind','invoice','label','Example invoice','amount_ore',4500,'bill_id',bill)))));
 if (select remaining_balance_ore from public.debts where id=d)<>11000 then raise exception 'Growing debt rejected';end if;
 if (select count(*) from public.debt_items where debt_id=d and author_label='Example accountant')<>1 then raise exception 'Missing stamped item';end if;
 select updated_at into stamp from public.debts where id=d;
 begin
   perform public.apply_debt_changes(jsonb_build_array(row_data||'{"expected_updated_at":"2000-01-01T00:00:00Z"}'::jsonb));
   raise exception 'Stale write accepted';
 exception when invalid_parameter_value then if sqlerrm not like '%revision changed%' then raise;end if;end;
 perform public.apply_debt_changes(jsonb_build_array(jsonb_build_object('id',d,'expected_updated_at',stamp,'rationale','Replace example item','data','{}'::jsonb,'items','[]'::jsonb)));
 if exists(select 1 from public.debt_items where debt_id=d) then raise exception 'Items not replaced';end if;
 begin
   update public.debts set remaining_fees_ore=1 where id=d;
   raise exception 'Incorrect component sum accepted';
 exception when check_violation then null;end;
 begin
   update public.debts set next_payment_state='awaiting_notice' where id=d;
   raise exception 'Incorrect date accepted';
 exception when check_violation then null;end;
 begin
   insert into public.debt_items(debt_id,kind,label,amount_ore) values(d,'invoice','Example',1);
   raise exception 'Direct item write accepted';
 exception when insufficient_privilege then null;end;
 begin
   insert into public.debt_payments(debt_id,paid_on,amount_ore,kind,note,created_by) values(d,'2026-01-01',1,'partial','Example','user');
   raise exception 'Direct payment write accepted';
 exception when insufficient_privilege then null;end;
 begin
   perform public.settle_debt_with_transaction(d,foreign_tx,'partial','Foreign example');
   raise exception 'Foreign transaction accepted';
 exception when invalid_parameter_value then null;end;
 begin
   perform public.settle_debt_with_transaction(d,t1,'final','Premature final');
   raise exception 'Premature final accepted';
 exception when invalid_parameter_value then null;end;
 perform public.settle_debt_with_transaction(d,t1,'instalment','Example allocation','{"principal_ore":2000,"fees_ore":1000,"interest_ore":0}');
 if not exists(select 1 from public.debts where id=d and remaining_balance_ore=8000 and remaining_principal_ore=6000 and remaining_fees_ore=2000) then raise exception 'Component subtraction incorrect';end if;
 result:=public.settle_debt_with_transaction(d,t1,'instalment','Repeat');
 if result->>'idempotent'<>'true' or (select count(*) from public.debt_payments where debt_id=d)<>1 then raise exception 'Repeated settlement not idempotent';end if;
 begin
   perform public.settle_bill_with_transaction(bill,t1,'Duplicate');
   raise exception 'Double-linked transaction accepted';
 exception when invalid_parameter_value then null;end;
 result:=public.settle_debt_with_transaction(d,t2,'final','Example final');
 if result->>'warning' is null or not exists(select 1 from public.debts where id=d and status='settled' and remaining_balance_ore=0 and next_payment_state='none_due' and next_payment_date is null and remaining_principal_ore is null) then raise exception 'Final settlement incorrect';end if;
 perform public.settle_bill_with_transaction(bill,t3,'Example invoice payment');
 if not exists(select 1 from public.bills where id=bill and status='paid') or not exists(select 1 from public.transactions where id=t3 and bill_id=bill and occurrence_date='2026-01-20') or (select count(*) from public.transactions)<>3 then raise exception 'Bill settlement failed';end if;
 if (select count(*) from public.accountant_changes where entity_type='debts' and entity_id=d)<>4 then raise exception 'Audit count incorrect';end if;
end $$;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000001002',true);
do $$ begin
 if exists(select 1 from public.debt_payments) or exists(select 1 from public.debt_items) then raise exception 'Cross-owner ledger read';end if;
end $$;
set local role anon;
do $$ begin
 begin perform count(*) from public.debt_payments;raise exception 'Anonymous payment read';exception when insufficient_privilege then null;end;
 begin perform count(*) from public.debt_items;raise exception 'Anonymous item read';exception when insufficient_privilege then null;end;
 begin perform public.apply_debt_changes('[]');raise exception 'Anonymous RPC';exception when insufficient_privilege then null;end;
end $$;
rollback;
