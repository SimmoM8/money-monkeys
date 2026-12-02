-- Synthetic regression; apply all migrations on a disposable database first.
begin;
insert into auth.users(id) values ('00000000-0000-4000-8000-000000000971'),('00000000-0000-4000-8000-000000000972');
set local role authenticated;
select set_config('request.jwt.claim.role','authenticated',true);
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000971',true);
do $$
declare a jsonb; b jsonb; result jsonb; cat uuid:='00000000-0000-4000-8000-000000000973'; bill uuid:='00000000-0000-4000-8000-000000000974'; sub uuid:='00000000-0000-4000-8000-000000000975'; tx uuid:='00000000-0000-4000-8000-000000000976'; stamp timestamptz;
begin
 a:='{"assumption_id":"00000000-0000-4000-8000-000000000977","expected_revision":0,"name":"Synthetic invoice","direction":"outflow","expected_date":"2026-12-28","min_amount_ore":170000,"max_amount_ore":190000,"confidence":"likely","rationale":"Synthetic comparison","evidence_ref":"synthetic-document-reference","invoice_period_end":"2026-12-14","review_date":"2026-12-20","expires_on":"2026-12-31"}';
 result:=public.upsert_forecast_assumptions(jsonb_build_array(a));
 if result->0->>'revision'<>'1' or result->0->>'created_by'<>'grok' then raise exception 'Initial assumption missing';end if;
 begin perform public.upsert_forecast_assumptions(jsonb_build_array(a));raise exception 'Stale assumption accepted';exception when invalid_parameter_value then if sqlerrm<>'Accountant revision changed. Reload and retry.' then raise;end if;end;
 b:=a||'{"assumption_id":"00000000-0000-4000-8000-000000000978","min_amount_ore":1.5,"invoice_period_end":null}'::jsonb;
 begin perform public.upsert_forecast_assumptions(jsonb_build_array(a||'{"expected_revision":1}'::jsonb,b));raise exception 'Fractional amount accepted';exception when invalid_parameter_value then if sqlerrm<>'Amounts must be integer öre.' then raise;end if;end;
 if (select count(*) from public.forecast_assumptions)<>1 then raise exception 'Failed assumption batch was not atomic';end if;
 result:=public.upsert_forecast_assumptions(jsonb_build_array(a||'{"expected_revision":1,"min_amount_ore":175000,"max_amount_ore":185000}'::jsonb));
 if result->0->>'revision'<>'2' or (select count(*) from public.forecast_assumptions)<>2 then raise exception 'Assumption revision missing';end if;
 begin perform public.upsert_forecast_assumptions(jsonb_build_array(a||'{"assumption_id":"00000000-0000-4000-8000-000000000978"}'::jsonb));raise exception 'Duplicate invoice estimate accepted';exception when invalid_parameter_value then if sqlerrm<>'Invoice assumption already exists. Revise or withdraw it.' then raise;end if;end;
 begin update public.forecast_assumptions set rationale='Forbidden';raise exception 'History update accepted';exception when insufficient_privilege then null;end;
 result:=public.apply_accountant_changes('categories',jsonb_build_array(jsonb_build_object('id',cat,'rationale','Synthetic category','data','{"key":"synthetic-accountant","name":"Synthetic category","kind":"expense"}'::jsonb)));
 if not exists(select 1 from public.accountant_changes where entity_id=cat and before_data is null and after_data->>'key'='synthetic-accountant' and created_by='grok') then raise exception 'Category creation audit missing';end if;
 select updated_at into stamp from public.categories where id=cat;
 perform public.apply_accountant_changes('categories',jsonb_build_array(jsonb_build_object('id',cat,'expected_updated_at',stamp,'rationale','Synthetic rename','data','{"key":"synthetic-accountant","name":"Renamed","kind":"expense"}'::jsonb)));
 if not exists(select 1 from public.accountant_changes where entity_id=cat and before_data->>'name'='Synthetic category' and after_data->>'name'='Renamed') then raise exception 'Category rename audit missing';end if;
 perform public.apply_accountant_changes('bills',jsonb_build_array(jsonb_build_object('id',bill,'rationale','Synthetic invoice evidence','data','{"title":"Synthetic bill","amount_ore":1000,"due_date":"2026-12-24","recurrence":"none","category":"synthetic-accountant","status":"pending"}'::jsonb)));
 perform public.apply_accountant_changes('subscriptions',jsonb_build_array(jsonb_build_object('id',sub,'rationale','Synthetic recurring contract','data','{"name":"Synthetic subscription","amount_ore":2000,"billing_cycle":"monthly","next_renewal":"2026-12-23","category":"synthetic-accountant","status":"active"}'::jsonb)));
 select updated_at into stamp from public.subscriptions where id=sub;
 perform public.apply_accountant_changes('subscriptions',jsonb_build_array(jsonb_build_object('id',sub,'expected_updated_at',stamp,'rationale','Synthetic cancellation','data','{"name":"Synthetic subscription","amount_ore":2000,"billing_cycle":"monthly","next_renewal":"2026-12-23","category":"synthetic-accountant","status":"cancelled"}'::jsonb)));
 if not exists(select 1 from public.accountant_changes where entity_id=sub and before_data->>'status'='active' and after_data->>'status'='cancelled') then raise exception 'Subscription history missing';end if;
 insert into public.transactions(id,description,amount_ore,direction,transaction_date,category) values(tx,'Synthetic debit',1000,'expense','2026-12-02','other');
 select updated_at into stamp from public.transactions where id=tx;
 perform public.apply_accountant_changes('transactions',jsonb_build_array(jsonb_build_object('id',tx,'expected_updated_at',stamp,'rationale','Synthetic categorisation','data','{"category":"synthetic-accountant"}'::jsonb)));
 if not exists(select 1 from public.transactions where id=tx and amount_ore=1000 and category='synthetic-accountant' and category_source='grok') or not exists(select 1 from public.accountant_changes where entity_id=tx and before_data->>'category'='other' and after_data->>'category'='synthetic-accountant') then raise exception 'Categorisation audit or ledger invariant failed';end if;
 begin perform public.apply_accountant_changes('transactions',jsonb_build_array(jsonb_build_object('id',tx,'expected_updated_at',stamp,'rationale','Forbidden amount','data','{"category":"other","amount_ore":1}'::jsonb)));raise exception 'Ledger edit accepted';exception when invalid_parameter_value then if sqlerrm<>'Invalid accountant batch.' then raise;end if;end;
 update public.bills set title='Direct owner edit' where id=bill;
 if not exists(select 1 from public.accountant_changes where entity_id=bill and before_data->>'title'='Synthetic bill' and after_data->>'title'='Direct owner edit' and rationale='Direct edit; rationale not supplied.') then raise exception 'Direct edit audit missing';end if;
 begin delete from public.accountant_changes;raise exception 'Audit deletion allowed';exception when insufficient_privilege then null;end;
end $$;
set constraints all immediate;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000972',true);
do $$ begin
 if exists(select 1 from public.forecast_assumptions) or exists(select 1 from public.accountant_changes) then raise exception 'Cross-owner judgement evidence exposed';end if;
 begin perform public.apply_accountant_changes('transactions','[{"id":"00000000-0000-4000-8000-000000000976","rationale":"Forbidden","data":{"category":"other"}}]'::jsonb);raise exception 'Foreign transaction edit allowed';exception when invalid_parameter_value then if sqlerrm<>'Accountant revision changed. Reload and retry.' then raise;end if;end;
end $$;
reset role;set local role anon;select set_config('request.jwt.claim.role','anon',true);
do $$ begin
 begin perform public.upsert_forecast_assumptions('[]'::jsonb);raise exception 'Anonymous assumption write allowed';exception when insufficient_privilege then null;end;
end $$;
rollback;
