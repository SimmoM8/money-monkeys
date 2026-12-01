begin;
-- Append-only accountant expectations. A logical assumption has successive immutable revisions.
create table public.forecast_assumptions (
 id uuid primary key default gen_random_uuid(), user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
 assumption_id uuid not null, revision integer not null check(revision>0),
 name text not null check(length(btrim(name)) between 1 and 200),
 direction text not null check(direction in ('inflow','outflow')),
 expected_date date not null check(isfinite(expected_date)),
 min_amount_ore bigint not null check(min_amount_ore between 0 and 9007199254740991),
 max_amount_ore bigint not null check(max_amount_ore between 1 and 9007199254740991 and max_amount_ore>=min_amount_ore),
 confidence text not null check(confidence in ('certain','likely','uncertain')),
 rationale text not null check(length(btrim(rationale)) between 1 and 2000),
 evidence_ref text not null check(length(btrim(evidence_ref)) between 1 and 2000),
 source_document_id uuid,
 invoice_period_end date check(invoice_period_end is null or (isfinite(invoice_period_end) and extract(day from invoice_period_end)=14 and direction='outflow')),
 review_date date not null check(isfinite(review_date)),
 expires_on date not null check(isfinite(expires_on) and expires_on>=review_date),
 status text not null check(status in ('active','withdrawn')),
 created_by text not null check(created_by in ('grok','user')),
 created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
 unique(user_id,assumption_id,revision),
 foreign key(source_document_id,user_id) references public.source_documents(id,user_id)
);
alter table public.forecast_assumptions enable row level security;
revoke all on public.forecast_assumptions from public,anon,authenticated;
grant select on public.forecast_assumptions to authenticated;
create policy owner_read on public.forecast_assumptions for select to authenticated using ((select auth.uid()) = user_id);
create table public.accountant_changes (
 id uuid primary key default gen_random_uuid(), user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
 entity_type text not null check(entity_type in ('transactions','categories','bills','subscriptions')),
 entity_id uuid not null, before_data jsonb, after_data jsonb not null,
 rationale text not null check(length(btrim(rationale)) between 1 and 2000), evidence_ref text,
 created_by text not null check(created_by in ('grok','user')),
 created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create index accountant_changes_entity_idx on public.accountant_changes(user_id,entity_type,entity_id,created_at);
alter table public.accountant_changes enable row level security;
revoke all on public.accountant_changes from public,anon,authenticated;
grant select on public.accountant_changes to authenticated;
create policy owner_read on public.accountant_changes for select to authenticated using ((select auth.uid()) = user_id);

create function public.upsert_forecast_assumptions(p_rows jsonb) returns jsonb language plpgsql security definer set search_path='' as $$
declare u uuid:=auth.uid(); item jsonb; aid uuid; prev integer; expected bigint; rec public.forecast_assumptions%rowtype; results jsonb:='[]'; period date;
begin
 if u is null then raise exception 'Authentication required.' using errcode='42501';end if;
 if jsonb_typeof(p_rows) is distinct from 'array' or jsonb_array_length(p_rows) not between 1 and 100 or octet_length(p_rows::text)>500000 then raise exception 'Invalid accountant batch.' using errcode='22023';end if;
 perform pg_advisory_xact_lock(hashtextextended(u::text||':forecast-assumptions',0));
 for item in select value from jsonb_array_elements(p_rows) loop
   if jsonb_typeof(item) is distinct from 'object' or exists(select 1 from jsonb_object_keys(item) k where k not in ('assumption_id','expected_revision','name','direction','expected_date','amount_ore','min_amount_ore','max_amount_ore','confidence','rationale','evidence_ref','source_document_id','invoice_period_end','review_date','expires_on','status')) then raise exception 'Invalid accountant batch.' using errcode='22023';end if;
   if exists(select 1 from unnest(array['expected_date','review_date','expires_on']) k where coalesce(item->>k,'') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}
   expected:=private.obligation_amount(item->'expected_revision');
   if aid is null or expected is null or expected<0 or expected>=2147483647 then raise exception 'Invalid accountant batch.' using errcode='22023';end if;
   if exists(select 1 from jsonb_array_elements(results) x where x->>'assumption_id'=aid::text) then raise exception 'Invalid accountant batch.' using errcode='22023';end if;
   select coalesce(max(revision),0) into prev from public.forecast_assumptions where user_id=u and assumption_id=aid;
   if prev<>expected then raise exception 'Accountant revision changed. Reload and retry.' using errcode='22023';end if;
   if item ? 'amount_ore' then
     if item ? 'min_amount_ore' or item ? 'max_amount_ore' then raise exception 'Invalid accountant batch.' using errcode='22023';end if;
     item:=item||jsonb_build_object('min_amount_ore',item->'amount_ore','max_amount_ore',item->'amount_ore');
   end if;
   period:=(item->>'invoice_period_end')::date;
   if period is not null and coalesce(item->>'status','active')='active' and exists(
     select 1 from (select distinct on (assumption_id) * from public.forecast_assumptions where user_id=u order by assumption_id,revision desc) a
     where a.assumption_id<>aid and a.invoice_period_end=period and a.status='active'
   ) then raise exception 'Invoice assumption already exists. Revise or withdraw it.' using errcode='22023';end if;
   insert into public.forecast_assumptions(user_id,assumption_id,revision,name,direction,expected_date,min_amount_ore,max_amount_ore,confidence,rationale,evidence_ref,source_document_id,invoice_period_end,review_date,expires_on,status,created_by)
   values(u,aid,prev+1,item->>'name',item->>'direction',(item->>'expected_date')::date,private.obligation_amount(item->'min_amount_ore'),private.obligation_amount(item->'max_amount_ore'),item->>'confidence',item->>'rationale',item->>'evidence_ref',(item->>'source_document_id')::uuid,period,(item->>'review_date')::date,(item->>'expires_on')::date,coalesce(item->>'status','active'),'grok') returning * into rec;
   results:=results||jsonb_build_array(to_jsonb(rec));
 end loop;
 return results;
end $$;
revoke all on function public.upsert_forecast_assumptions(jsonb) from public,anon,authenticated;
grant execute on function public.upsert_forecast_assumptions(jsonb) to authenticated;

-- Fixed owner-bound bulk writes. Explicitly allow only catalog and category fields;
-- no raw SQL, ledger amounts, settlement roles, payment links or arbitrary metadata.
create function public.apply_accountant_changes(p_entity text,p_rows jsonb) returns jsonb language plpgsql security definer set search_path='' as $$
declare u uuid:=auth.uid(); item jsonb; d jsonb; eid uuid; expected timestamptz; old_data jsonb; new_data jsonb; allowed text[]; results jsonb:='[]'; audit_id uuid; cat text;
begin
 if u is null then raise exception 'Authentication required.' using errcode='42501';end if;
 if p_entity not in ('transactions','categories','bills','subscriptions') or jsonb_typeof(p_rows) is distinct from 'array' or jsonb_array_length(p_rows) not between 1 and 100 or octet_length(p_rows::text)>500000 then raise exception 'Invalid accountant batch.' using errcode='22023';end if;
 perform pg_advisory_xact_lock(hashtextextended(u::text||':accountant-changes',0));
 perform set_config('money_monkeys.accountant_bulk','on',true);
 for item in select value from jsonb_array_elements(p_rows) loop
   if jsonb_typeof(item) is distinct from 'object' or exists(select 1 from jsonb_object_keys(item) k where k not in ('id','expected_updated_at','rationale','evidence_ref','data')) or coalesce(length(btrim(item->>'rationale')),0) not between 1 and 2000 or coalesce(length(item->>'evidence_ref'),0)>2000 then raise exception 'Invalid accountant batch.' using errcode='22023';end if;
   eid:=(item->>'id')::uuid; expected:=(item->>'expected_updated_at')::timestamptz; d:=item->'data';
   if eid is null or jsonb_typeof(d) is distinct from 'object' then raise exception 'Invalid accountant batch.' using errcode='22023';end if;
   if exists(select 1 from jsonb_array_elements(results) x where x->>'id'=eid::text) then raise exception 'Invalid accountant batch.' using errcode='22023';end if;
   old_data:=null;new_data:=null;
   case p_entity
   when 'transactions' then
     allowed:=array['category'];
     select jsonb_build_object('id',t.id,'category',t.category,'category_source',t.category_source,'needs_review',t.needs_review,'updated_at',t.updated_at) into old_data from public.transactions t where t.user_id=u and t.id=eid for update;
   when 'categories' then
     allowed:=array['key','name','kind'];
     select to_jsonb(t)-'metadata' into old_data from public.categories t where t.user_id=u and t.id=eid for update;
   when 'bills' then
     allowed:=array['title','amount_ore','due_date','recurrence','category','status','notes'];
     select to_jsonb(t)-'metadata' into old_data from public.bills t where t.user_id=u and t.id=eid for update;
   when 'subscriptions' then
     allowed:=array['name','amount_ore','billing_cycle','next_renewal','category','status'];
     select to_jsonb(t)-'metadata' into old_data from public.subscriptions t where t.user_id=u and t.id=eid for update;
   else raise exception 'Invalid accountant batch.' using errcode='22023';
   end case;
   if exists(select 1 from jsonb_object_keys(d) k where not(k=any(allowed))) or not(d ?& (case when p_entity='bills' then array_remove(allowed,'notes') else allowed end)) then raise exception 'Invalid accountant batch.' using errcode='22023';end if;
   if (old_data is null and (expected is not null or p_entity='transactions')) or (old_data is not null and (expected is null or (old_data->>'updated_at')::timestamptz<>expected)) then raise exception 'Accountant revision changed. Reload and retry.' using errcode='22023';end if;
   cat:=d->>'category';
   if p_entity<>'categories' and (cat is null or not exists(select 1 from public.categories c where c.user_id=u and c.key=cat)) then raise exception 'Category not found or ambiguous.' using errcode='22023';end if;
   case p_entity
   when 'transactions' then
     update public.transactions t set category=cat,category_source='grok',needs_review=false where t.id=eid and t.user_id=u returning jsonb_build_object('id',t.id,'category',t.category,'category_source',t.category_source,'needs_review',t.needs_review,'updated_at',t.updated_at) into new_data;
   when 'categories' then
     if old_data is null then
       insert into public.categories as t(id,user_id,key,name,kind) values(eid,u,d->>'key',d->>'name',d->>'kind') returning to_jsonb(t)-'metadata' into new_data;
     else
       if old_data->>'key' is distinct from d->>'key' then raise exception 'Category keys are immutable.' using errcode='22023';end if;
       update public.categories t set name=d->>'name',kind=d->>'kind' where t.id=eid and t.user_id=u returning to_jsonb(t)-'metadata' into new_data;
     end if;
   when 'bills' then
     if d->>'status' not in ('pending','cancelled') or coalesce(d->>'due_date','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2} then raise exception 'Invalid accountant batch.' using errcode='22023';end if;
     if old_data is null then
       insert into public.bills as t(id,user_id,title,amount_ore,due_date,recurrence,category,status,notes) values(eid,u,d->>'title',private.obligation_amount(d->'amount_ore'),(d->>'due_date')::date,d->>'recurrence',cat,d->>'status',d->>'notes') returning to_jsonb(t)-'metadata' into new_data;
     else
       update public.bills t set title=d->>'title',amount_ore=private.obligation_amount(d->'amount_ore'),due_date=(d->>'due_date')::date,recurrence=d->>'recurrence',category=cat,status=d->>'status',notes=d->>'notes' where t.id=eid and t.user_id=u returning to_jsonb(t)-'metadata' into new_data;
     end if;
   when 'subscriptions' then
     if coalesce(d->>'next_renewal','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2} then raise exception 'Invalid accountant batch.' using errcode='22023';end if;
     if old_data is null then
       insert into public.subscriptions as t(id,user_id,name,amount_ore,billing_cycle,next_renewal,category,status) values(eid,u,d->>'name',private.obligation_amount(d->'amount_ore'),d->>'billing_cycle',(d->>'next_renewal')::date,cat,d->>'status') returning to_jsonb(t)-'metadata' into new_data;
     else
       update public.subscriptions t set name=d->>'name',amount_ore=private.obligation_amount(d->'amount_ore'),billing_cycle=d->>'billing_cycle',next_renewal=(d->>'next_renewal')::date,category=cat,status=d->>'status' where t.id=eid and t.user_id=u returning to_jsonb(t)-'metadata' into new_data;
     end if;
   end case;
   if new_data is null then raise exception 'Accountant revision changed. Reload and retry.' using errcode='22023';end if;
   insert into public.accountant_changes(user_id,entity_type,entity_id,before_data,after_data,rationale,evidence_ref,created_by)
   values(u,p_entity,eid,old_data,new_data,item->>'rationale',item->>'evidence_ref','grok') returning id into audit_id;
   results:=results||jsonb_build_array(jsonb_build_object('id',eid,'audit_id',audit_id,'row',new_data));
 end loop;
 perform set_config('money_monkeys.accountant_bulk','off',true);
 return results;
end $;
revoke all on function public.apply_accountant_changes(text,jsonb) from public,anon,authenticated;
grant execute on function public.apply_accountant_changes(text,jsonb) to authenticated;
-- Legacy UI/direct owner edits are also visible in the history. They cannot provide an
-- accountant rationale, so explicitly mark that absence; bulk RPC records its own audit.
create function private.audit_direct_finance_edit() returns trigger language plpgsql security definer set search_path='' as $
declare u uuid:=auth.uid(); b jsonb; a jsonb; eid uuid; author text:='user';
begin
 if u is null or current_setting('money_monkeys.accountant_bulk',true)='on' then return null;end if;
 if tg_op<>'INSERT' then b:=to_jsonb(old);end if;
 if tg_op<>'DELETE' then a:=to_jsonb(new);end if;
 if coalesce(a->>'user_id',b->>'user_id') is distinct from u::text then return null;end if;
 eid:=coalesce(a->>'id',b->>'id')::uuid;
 if tg_table_name='transactions' then
   if tg_op<>'UPDATE' or (b->'category',b->'category_source') is not distinct from (a->'category',a->'category_source') then return null;end if;
   author:=case when a->>'category_source'='grok' then 'grok' else 'user' end;
   b:=jsonb_build_object('id',eid,'category',b->'category','category_source',b->'category_source','needs_review',b->'needs_review','updated_at',b->'updated_at');
   a:=jsonb_build_object('id',eid,'category',a->'category','category_source',a->'category_source','needs_review',a->'needs_review','updated_at',a->'updated_at');
 else
   b:=b-'metadata';a:=a-'metadata';
   if tg_op='UPDATE' and b-'updated_at' is not distinct from a-'updated_at' then return null;end if;
 end if;
 insert into public.accountant_changes(user_id,entity_type,entity_id,before_data,after_data,rationale,created_by)
 values(u,tg_table_name,eid,b,coalesce(a,'null'::jsonb),'Direct edit; rationale not supplied.',author);
 return null;
end $;
revoke all on function private.audit_direct_finance_edit() from public,anon,authenticated;
create trigger audit_finance_category after insert or update or delete on public.categories for each row execute function private.audit_direct_finance_edit();
create trigger audit_finance_bill after insert or update or delete on public.bills for each row execute function private.audit_direct_finance_edit();
create trigger audit_finance_subscription after insert or update or delete on public.subscriptions for each row execute function private.audit_direct_finance_edit();
create trigger audit_finance_transaction_category after update of category,category_source on public.transactions for each row execute function private.audit_direct_finance_edit();
commit;
 or left(item->>k,4)='0000') or (item->>'invoice_period_end' is not null and (item->>'invoice_period_end' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}
   expected:=private.obligation_amount(item->'expected_revision');
   if aid is null or expected is null or expected<0 or expected>=2147483647 then raise exception 'Invalid accountant batch.' using errcode='22023';end if;
   select coalesce(max(revision),0) into prev from public.forecast_assumptions where user_id=u and assumption_id=aid;
   if prev<>expected then raise exception 'Accountant revision changed. Reload and retry.' using errcode='22023';end if;
   if item ? 'amount_ore' then
     if item ? 'min_amount_ore' or item ? 'max_amount_ore' then raise exception 'Invalid accountant batch.' using errcode='22023';end if;
     item:=item||jsonb_build_object('min_amount_ore',item->'amount_ore','max_amount_ore',item->'amount_ore');
   end if;
   period:=(item->>'invoice_period_end')::date;
   if period is not null and coalesce(item->>'status','active')='active' and exists(
     select 1 from (select distinct on (assumption_id) * from public.forecast_assumptions where user_id=u order by assumption_id,revision desc) a
     where a.assumption_id<>aid and a.invoice_period_end=period and a.status='active'
   ) then raise exception 'Invoice assumption already exists. Revise or withdraw it.' using errcode='22023';end if;
   insert into public.forecast_assumptions(user_id,assumption_id,revision,name,direction,expected_date,min_amount_ore,max_amount_ore,confidence,rationale,evidence_ref,source_document_id,invoice_period_end,review_date,expires_on,status,created_by)
   values(u,aid,prev+1,item->>'name',item->>'direction',(item->>'expected_date')::date,private.obligation_amount(item->'min_amount_ore'),private.obligation_amount(item->'max_amount_ore'),item->>'confidence',item->>'rationale',item->>'evidence_ref',(item->>'source_document_id')::uuid,period,(item->>'review_date')::date,(item->>'expires_on')::date,coalesce(item->>'status','active'),'grok') returning * into rec;
   results:=results||jsonb_build_array(to_jsonb(rec));
 end loop;
 return results;
end $$;
revoke all on function public.upsert_forecast_assumptions(jsonb) from public,anon,authenticated;
grant execute on function public.upsert_forecast_assumptions(jsonb) to authenticated;

-- Fixed owner-bound bulk writes. Explicitly allow only catalog and category fields;
-- no raw SQL, ledger amounts, settlement roles, payment links or arbitrary metadata.
create function public.apply_accountant_changes(p_entity text,p_rows jsonb) returns jsonb language plpgsql security definer set search_path='' as $$
declare u uuid:=auth.uid(); item jsonb; d jsonb; eid uuid; expected timestamptz; old_data jsonb; new_data jsonb; allowed text[]; results jsonb:='[]'; audit_id uuid; cat text;
begin
 if u is null then raise exception 'Authentication required.' using errcode='42501';end if;
 if p_entity not in ('transactions','categories','bills','subscriptions') or jsonb_typeof(p_rows) is distinct from 'array' or jsonb_array_length(p_rows) not between 1 and 100 or octet_length(p_rows::text)>500000 then raise exception 'Invalid accountant batch.' using errcode='22023';end if;
 perform pg_advisory_xact_lock(hashtextextended(u::text||':accountant-changes',0));
 for item in select value from jsonb_array_elements(p_rows) loop
   if jsonb_typeof(item) is distinct from 'object' or exists(select 1 from jsonb_object_keys(item) k where k not in ('id','expected_updated_at','rationale','evidence_ref','data')) or coalesce(length(btrim(item->>'rationale')),0) not between 1 and 2000 or coalesce(length(item->>'evidence_ref'),0)>2000 then raise exception 'Invalid accountant batch.' using errcode='22023';end if;
   eid:=(item->>'id')::uuid; expected:=(item->>'expected_updated_at')::timestamptz; d:=item->'data';
   if eid is null or jsonb_typeof(d) is distinct from 'object' then raise exception 'Invalid accountant batch.' using errcode='22023';end if;
   old_data:=null;new_data:=null;
   case p_entity
   when 'transactions' then
     allowed:=array['category'];
     select jsonb_build_object('id',t.id,'category',t.category,'category_source',t.category_source,'needs_review',t.needs_review,'updated_at',t.updated_at) into old_data from public.transactions t where t.user_id=u and t.id=eid for update;
   when 'categories' then
     allowed:=array['key','name','kind'];
     select to_jsonb(t)-'metadata' into old_data from public.categories t where t.user_id=u and t.id=eid for update;
   when 'bills' then
     allowed:=array['title','amount_ore','due_date','recurrence','category','status','notes'];
     select to_jsonb(t)-'metadata' into old_data from public.bills t where t.user_id=u and t.id=eid for update;
   when 'subscriptions' then
     allowed:=array['name','amount_ore','billing_cycle','next_renewal','category','status'];
     select to_jsonb(t)-'metadata' into old_data from public.subscriptions t where t.user_id=u and t.id=eid for update;
   else raise exception 'Invalid accountant batch.' using errcode='22023';
   end case;
   if exists(select 1 from jsonb_object_keys(d) k where not(k=any(allowed))) or not(d ?& (case when p_entity='bills' then array_remove(allowed,'notes') else allowed end)) then raise exception 'Invalid accountant batch.' using errcode='22023';end if;
   if (old_data is null and (expected is not null or p_entity='transactions')) or (old_data is not null and (expected is null or (old_data->>'updated_at')::timestamptz<>expected)) then raise exception 'Accountant revision changed. Reload and retry.' using errcode='22023';end if;
   cat:=d->>'category';
   if p_entity<>'categories' and (cat is null or not exists(select 1 from public.categories c where c.user_id=u and c.key=cat)) then raise exception 'Category not found or ambiguous.' using errcode='22023';end if;
   case p_entity
   when 'transactions' then
     update public.transactions t set category=cat,category_source='grok',needs_review=false where t.id=eid and t.user_id=u returning jsonb_build_object('id',t.id,'category',t.category,'category_source',t.category_source,'needs_review',t.needs_review,'updated_at',t.updated_at) into new_data;
   when 'categories' then
     if old_data is null then
       insert into public.categories as t(id,user_id,key,name,kind) values(eid,u,d->>'key',d->>'name',d->>'kind') returning to_jsonb(t)-'metadata' into new_data;
     else
       if old_data->>'key' is distinct from d->>'key' then raise exception 'Category keys are immutable.' using errcode='22023';end if;
       update public.categories t set name=d->>'name',kind=d->>'kind' where t.id=eid and t.user_id=u returning to_jsonb(t)-'metadata' into new_data;
     end if;
   when 'bills' then
     if d->>'status' not in ('pending','cancelled') or not coalesce(isfinite((d->>'due_date')::date),false) then raise exception 'Invalid accountant batch.' using errcode='22023';end if;
     if old_data is null then
       insert into public.bills as t(id,user_id,title,amount_ore,due_date,recurrence,category,status,notes) values(eid,u,d->>'title',private.obligation_amount(d->'amount_ore'),(d->>'due_date')::date,d->>'recurrence',cat,d->>'status',d->>'notes') returning to_jsonb(t)-'metadata' into new_data;
     else
       update public.bills t set title=d->>'title',amount_ore=private.obligation_amount(d->'amount_ore'),due_date=(d->>'due_date')::date,recurrence=d->>'recurrence',category=cat,status=d->>'status',notes=d->>'notes' where t.id=eid and t.user_id=u returning to_jsonb(t)-'metadata' into new_data;
     end if;
   when 'subscriptions' then
     if not coalesce(isfinite((d->>'next_renewal')::date),false) then raise exception 'Invalid accountant batch.' using errcode='22023';end if;
     if old_data is null then
       insert into public.subscriptions as t(id,user_id,name,amount_ore,billing_cycle,next_renewal,category,status) values(eid,u,d->>'name',private.obligation_amount(d->'amount_ore'),d->>'billing_cycle',(d->>'next_renewal')::date,cat,d->>'status') returning to_jsonb(t)-'metadata' into new_data;
     else
       update public.subscriptions t set name=d->>'name',amount_ore=private.obligation_amount(d->'amount_ore'),billing_cycle=d->>'billing_cycle',next_renewal=(d->>'next_renewal')::date,category=cat,status=d->>'status' where t.id=eid and t.user_id=u returning to_jsonb(t)-'metadata' into new_data;
     end if;
   end case;
   if new_data is null then raise exception 'Accountant revision changed. Reload and retry.' using errcode='22023';end if;
   insert into public.accountant_changes(user_id,entity_type,entity_id,before_data,after_data,rationale,evidence_ref,created_by)
   values(u,p_entity,eid,old_data,new_data,item->>'rationale',item->>'evidence_ref','grok') returning id into audit_id;
   results:=results||jsonb_build_array(jsonb_build_object('id',eid,'audit_id',audit_id,'row',new_data));
 end loop;
 return results;
end $$;
revoke all on function public.apply_accountant_changes(text,jsonb) from public,anon,authenticated;
grant execute on function public.apply_accountant_changes(text,jsonb) to authenticated;
commit;
 or left(item->>'invoice_period_end',4)='0000')) then raise exception 'Invalid accountant batch.' using errcode='22023';end if;
   aid:=(item->>'assumption_id')::uuid;
   expected:=private.obligation_amount(item->'expected_revision');
   if aid is null or expected is null or expected<0 or expected>=2147483647 then raise exception 'Invalid accountant batch.' using errcode='22023';end if;
   select coalesce(max(revision),0) into prev from public.forecast_assumptions where user_id=u and assumption_id=aid;
   if prev<>expected then raise exception 'Accountant revision changed. Reload and retry.' using errcode='22023';end if;
   if item ? 'amount_ore' then
     if item ? 'min_amount_ore' or item ? 'max_amount_ore' then raise exception 'Invalid accountant batch.' using errcode='22023';end if;
     item:=item||jsonb_build_object('min_amount_ore',item->'amount_ore','max_amount_ore',item->'amount_ore');
   end if;
   period:=(item->>'invoice_period_end')::date;
   if period is not null and coalesce(item->>'status','active')='active' and exists(
     select 1 from (select distinct on (assumption_id) * from public.forecast_assumptions where user_id=u order by assumption_id,revision desc) a
     where a.assumption_id<>aid and a.invoice_period_end=period and a.status='active'
   ) then raise exception 'Invoice assumption already exists. Revise or withdraw it.' using errcode='22023';end if;
   insert into public.forecast_assumptions(user_id,assumption_id,revision,name,direction,expected_date,min_amount_ore,max_amount_ore,confidence,rationale,evidence_ref,source_document_id,invoice_period_end,review_date,expires_on,status,created_by)
   values(u,aid,prev+1,item->>'name',item->>'direction',(item->>'expected_date')::date,private.obligation_amount(item->'min_amount_ore'),private.obligation_amount(item->'max_amount_ore'),item->>'confidence',item->>'rationale',item->>'evidence_ref',(item->>'source_document_id')::uuid,period,(item->>'review_date')::date,(item->>'expires_on')::date,coalesce(item->>'status','active'),'grok') returning * into rec;
   results:=results||jsonb_build_array(to_jsonb(rec));
 end loop;
 return results;
end $$;
revoke all on function public.upsert_forecast_assumptions(jsonb) from public,anon,authenticated;
grant execute on function public.upsert_forecast_assumptions(jsonb) to authenticated;

-- Fixed owner-bound bulk writes. Explicitly allow only catalog and category fields;
-- no raw SQL, ledger amounts, settlement roles, payment links or arbitrary metadata.
create function public.apply_accountant_changes(p_entity text,p_rows jsonb) returns jsonb language plpgsql security definer set search_path='' as $$
declare u uuid:=auth.uid(); item jsonb; d jsonb; eid uuid; expected timestamptz; old_data jsonb; new_data jsonb; allowed text[]; results jsonb:='[]'; audit_id uuid; cat text;
begin
 if u is null then raise exception 'Authentication required.' using errcode='42501';end if;
 if p_entity not in ('transactions','categories','bills','subscriptions') or jsonb_typeof(p_rows) is distinct from 'array' or jsonb_array_length(p_rows) not between 1 and 100 or octet_length(p_rows::text)>500000 then raise exception 'Invalid accountant batch.' using errcode='22023';end if;
 perform pg_advisory_xact_lock(hashtextextended(u::text||':accountant-changes',0));
 for item in select value from jsonb_array_elements(p_rows) loop
   if jsonb_typeof(item) is distinct from 'object' or exists(select 1 from jsonb_object_keys(item) k where k not in ('id','expected_updated_at','rationale','evidence_ref','data')) or coalesce(length(btrim(item->>'rationale')),0) not between 1 and 2000 or coalesce(length(item->>'evidence_ref'),0)>2000 then raise exception 'Invalid accountant batch.' using errcode='22023';end if;
   eid:=(item->>'id')::uuid; expected:=(item->>'expected_updated_at')::timestamptz; d:=item->'data';
   if eid is null or jsonb_typeof(d) is distinct from 'object' then raise exception 'Invalid accountant batch.' using errcode='22023';end if;
   old_data:=null;new_data:=null;
   case p_entity
   when 'transactions' then
     allowed:=array['category'];
     select jsonb_build_object('id',t.id,'category',t.category,'category_source',t.category_source,'needs_review',t.needs_review,'updated_at',t.updated_at) into old_data from public.transactions t where t.user_id=u and t.id=eid for update;
   when 'categories' then
     allowed:=array['key','name','kind'];
     select to_jsonb(t)-'metadata' into old_data from public.categories t where t.user_id=u and t.id=eid for update;
   when 'bills' then
     allowed:=array['title','amount_ore','due_date','recurrence','category','status','notes'];
     select to_jsonb(t)-'metadata' into old_data from public.bills t where t.user_id=u and t.id=eid for update;
   when 'subscriptions' then
     allowed:=array['name','amount_ore','billing_cycle','next_renewal','category','status'];
     select to_jsonb(t)-'metadata' into old_data from public.subscriptions t where t.user_id=u and t.id=eid for update;
   else raise exception 'Invalid accountant batch.' using errcode='22023';
   end case;
   if exists(select 1 from jsonb_object_keys(d) k where not(k=any(allowed))) or not(d ?& (case when p_entity='bills' then array_remove(allowed,'notes') else allowed end)) then raise exception 'Invalid accountant batch.' using errcode='22023';end if;
   if (old_data is null and (expected is not null or p_entity='transactions')) or (old_data is not null and (expected is null or (old_data->>'updated_at')::timestamptz<>expected)) then raise exception 'Accountant revision changed. Reload and retry.' using errcode='22023';end if;
   cat:=d->>'category';
   if p_entity<>'categories' and (cat is null or not exists(select 1 from public.categories c where c.user_id=u and c.key=cat)) then raise exception 'Category not found or ambiguous.' using errcode='22023';end if;
   case p_entity
   when 'transactions' then
     update public.transactions t set category=cat,category_source='grok',needs_review=false where t.id=eid and t.user_id=u returning jsonb_build_object('id',t.id,'category',t.category,'category_source',t.category_source,'needs_review',t.needs_review,'updated_at',t.updated_at) into new_data;
   when 'categories' then
     if old_data is null then
       insert into public.categories as t(id,user_id,key,name,kind) values(eid,u,d->>'key',d->>'name',d->>'kind') returning to_jsonb(t)-'metadata' into new_data;
     else
       if old_data->>'key' is distinct from d->>'key' then raise exception 'Category keys are immutable.' using errcode='22023';end if;
       update public.categories t set name=d->>'name',kind=d->>'kind' where t.id=eid and t.user_id=u returning to_jsonb(t)-'metadata' into new_data;
     end if;
   when 'bills' then
     if d->>'status' not in ('pending','cancelled') or not coalesce(isfinite((d->>'due_date')::date),false) then raise exception 'Invalid accountant batch.' using errcode='22023';end if;
     if old_data is null then
       insert into public.bills as t(id,user_id,title,amount_ore,due_date,recurrence,category,status,notes) values(eid,u,d->>'title',private.obligation_amount(d->'amount_ore'),(d->>'due_date')::date,d->>'recurrence',cat,d->>'status',d->>'notes') returning to_jsonb(t)-'metadata' into new_data;
     else
       update public.bills t set title=d->>'title',amount_ore=private.obligation_amount(d->'amount_ore'),due_date=(d->>'due_date')::date,recurrence=d->>'recurrence',category=cat,status=d->>'status',notes=d->>'notes' where t.id=eid and t.user_id=u returning to_jsonb(t)-'metadata' into new_data;
     end if;
   when 'subscriptions' then
     if not coalesce(isfinite((d->>'next_renewal')::date),false) then raise exception 'Invalid accountant batch.' using errcode='22023';end if;
     if old_data is null then
       insert into public.subscriptions as t(id,user_id,name,amount_ore,billing_cycle,next_renewal,category,status) values(eid,u,d->>'name',private.obligation_amount(d->'amount_ore'),d->>'billing_cycle',(d->>'next_renewal')::date,cat,d->>'status') returning to_jsonb(t)-'metadata' into new_data;
     else
       update public.subscriptions t set name=d->>'name',amount_ore=private.obligation_amount(d->'amount_ore'),billing_cycle=d->>'billing_cycle',next_renewal=(d->>'next_renewal')::date,category=cat,status=d->>'status' where t.id=eid and t.user_id=u returning to_jsonb(t)-'metadata' into new_data;
     end if;
   end case;
   if new_data is null then raise exception 'Accountant revision changed. Reload and retry.' using errcode='22023';end if;
   insert into public.accountant_changes(user_id,entity_type,entity_id,before_data,after_data,rationale,evidence_ref,created_by)
   values(u,p_entity,eid,old_data,new_data,item->>'rationale',item->>'evidence_ref','grok') returning id into audit_id;
   results:=results||jsonb_build_array(jsonb_build_object('id',eid,'audit_id',audit_id,'row',new_data));
 end loop;
 return results;
end $$;
revoke all on function public.apply_accountant_changes(text,jsonb) from public,anon,authenticated;
grant execute on function public.apply_accountant_changes(text,jsonb) to authenticated;
commit;
 or left(d->>'due_date',4)='0000' or not coalesce(isfinite((d->>'due_date')::date),false) then raise exception 'Invalid accountant batch.' using errcode='22023';end if;
     if old_data is null then
       insert into public.bills as t(id,user_id,title,amount_ore,due_date,recurrence,category,status,notes) values(eid,u,d->>'title',private.obligation_amount(d->'amount_ore'),(d->>'due_date')::date,d->>'recurrence',cat,d->>'status',d->>'notes') returning to_jsonb(t)-'metadata' into new_data;
     else
       update public.bills t set title=d->>'title',amount_ore=private.obligation_amount(d->'amount_ore'),due_date=(d->>'due_date')::date,recurrence=d->>'recurrence',category=cat,status=d->>'status',notes=d->>'notes' where t.id=eid and t.user_id=u returning to_jsonb(t)-'metadata' into new_data;
     end if;
   when 'subscriptions' then
     if not coalesce(isfinite((d->>'next_renewal')::date),false) then raise exception 'Invalid accountant batch.' using errcode='22023';end if;
     if old_data is null then
       insert into public.subscriptions as t(id,user_id,name,amount_ore,billing_cycle,next_renewal,category,status) values(eid,u,d->>'name',private.obligation_amount(d->'amount_ore'),d->>'billing_cycle',(d->>'next_renewal')::date,cat,d->>'status') returning to_jsonb(t)-'metadata' into new_data;
     else
       update public.subscriptions t set name=d->>'name',amount_ore=private.obligation_amount(d->'amount_ore'),billing_cycle=d->>'billing_cycle',next_renewal=(d->>'next_renewal')::date,category=cat,status=d->>'status' where t.id=eid and t.user_id=u returning to_jsonb(t)-'metadata' into new_data;
     end if;
   end case;
   if new_data is null then raise exception 'Accountant revision changed. Reload and retry.' using errcode='22023';end if;
   insert into public.accountant_changes(user_id,entity_type,entity_id,before_data,after_data,rationale,evidence_ref,created_by)
   values(u,p_entity,eid,old_data,new_data,item->>'rationale',item->>'evidence_ref','grok') returning id into audit_id;
   results:=results||jsonb_build_array(jsonb_build_object('id',eid,'audit_id',audit_id,'row',new_data));
 end loop;
 return results;
end $$;
revoke all on function public.apply_accountant_changes(text,jsonb) from public,anon,authenticated;
grant execute on function public.apply_accountant_changes(text,jsonb) to authenticated;
commit;
 or left(item->>k,4)='0000') or (item->>'invoice_period_end' is not null and (item->>'invoice_period_end' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}
   expected:=private.obligation_amount(item->'expected_revision');
   if aid is null or expected is null or expected<0 or expected>=2147483647 then raise exception 'Invalid accountant batch.' using errcode='22023';end if;
   select coalesce(max(revision),0) into prev from public.forecast_assumptions where user_id=u and assumption_id=aid;
   if prev<>expected then raise exception 'Accountant revision changed. Reload and retry.' using errcode='22023';end if;
   if item ? 'amount_ore' then
     if item ? 'min_amount_ore' or item ? 'max_amount_ore' then raise exception 'Invalid accountant batch.' using errcode='22023';end if;
     item:=item||jsonb_build_object('min_amount_ore',item->'amount_ore','max_amount_ore',item->'amount_ore');
   end if;
   period:=(item->>'invoice_period_end')::date;
   if period is not null and coalesce(item->>'status','active')='active' and exists(
     select 1 from (select distinct on (assumption_id) * from public.forecast_assumptions where user_id=u order by assumption_id,revision desc) a
     where a.assumption_id<>aid and a.invoice_period_end=period and a.status='active'
   ) then raise exception 'Invoice assumption already exists. Revise or withdraw it.' using errcode='22023';end if;
   insert into public.forecast_assumptions(user_id,assumption_id,revision,name,direction,expected_date,min_amount_ore,max_amount_ore,confidence,rationale,evidence_ref,source_document_id,invoice_period_end,review_date,expires_on,status,created_by)
   values(u,aid,prev+1,item->>'name',item->>'direction',(item->>'expected_date')::date,private.obligation_amount(item->'min_amount_ore'),private.obligation_amount(item->'max_amount_ore'),item->>'confidence',item->>'rationale',item->>'evidence_ref',(item->>'source_document_id')::uuid,period,(item->>'review_date')::date,(item->>'expires_on')::date,coalesce(item->>'status','active'),'grok') returning * into rec;
   results:=results||jsonb_build_array(to_jsonb(rec));
 end loop;
 return results;
end $$;
revoke all on function public.upsert_forecast_assumptions(jsonb) from public,anon,authenticated;
grant execute on function public.upsert_forecast_assumptions(jsonb) to authenticated;

-- Fixed owner-bound bulk writes. Explicitly allow only catalog and category fields;
-- no raw SQL, ledger amounts, settlement roles, payment links or arbitrary metadata.
create function public.apply_accountant_changes(p_entity text,p_rows jsonb) returns jsonb language plpgsql security definer set search_path='' as $$
declare u uuid:=auth.uid(); item jsonb; d jsonb; eid uuid; expected timestamptz; old_data jsonb; new_data jsonb; allowed text[]; results jsonb:='[]'; audit_id uuid; cat text;
begin
 if u is null then raise exception 'Authentication required.' using errcode='42501';end if;
 if p_entity not in ('transactions','categories','bills','subscriptions') or jsonb_typeof(p_rows) is distinct from 'array' or jsonb_array_length(p_rows) not between 1 and 100 or octet_length(p_rows::text)>500000 then raise exception 'Invalid accountant batch.' using errcode='22023';end if;
 perform pg_advisory_xact_lock(hashtextextended(u::text||':accountant-changes',0));
 for item in select value from jsonb_array_elements(p_rows) loop
   if jsonb_typeof(item) is distinct from 'object' or exists(select 1 from jsonb_object_keys(item) k where k not in ('id','expected_updated_at','rationale','evidence_ref','data')) or coalesce(length(btrim(item->>'rationale')),0) not between 1 and 2000 or coalesce(length(item->>'evidence_ref'),0)>2000 then raise exception 'Invalid accountant batch.' using errcode='22023';end if;
   eid:=(item->>'id')::uuid; expected:=(item->>'expected_updated_at')::timestamptz; d:=item->'data';
   if eid is null or jsonb_typeof(d) is distinct from 'object' then raise exception 'Invalid accountant batch.' using errcode='22023';end if;
   old_data:=null;new_data:=null;
   case p_entity
   when 'transactions' then
     allowed:=array['category'];
     select jsonb_build_object('id',t.id,'category',t.category,'category_source',t.category_source,'needs_review',t.needs_review,'updated_at',t.updated_at) into old_data from public.transactions t where t.user_id=u and t.id=eid for update;
   when 'categories' then
     allowed:=array['key','name','kind'];
     select to_jsonb(t)-'metadata' into old_data from public.categories t where t.user_id=u and t.id=eid for update;
   when 'bills' then
     allowed:=array['title','amount_ore','due_date','recurrence','category','status','notes'];
     select to_jsonb(t)-'metadata' into old_data from public.bills t where t.user_id=u and t.id=eid for update;
   when 'subscriptions' then
     allowed:=array['name','amount_ore','billing_cycle','next_renewal','category','status'];
     select to_jsonb(t)-'metadata' into old_data from public.subscriptions t where t.user_id=u and t.id=eid for update;
   else raise exception 'Invalid accountant batch.' using errcode='22023';
   end case;
   if exists(select 1 from jsonb_object_keys(d) k where not(k=any(allowed))) or not(d ?& (case when p_entity='bills' then array_remove(allowed,'notes') else allowed end)) then raise exception 'Invalid accountant batch.' using errcode='22023';end if;
   if (old_data is null and (expected is not null or p_entity='transactions')) or (old_data is not null and (expected is null or (old_data->>'updated_at')::timestamptz<>expected)) then raise exception 'Accountant revision changed. Reload and retry.' using errcode='22023';end if;
   cat:=d->>'category';
   if p_entity<>'categories' and (cat is null or not exists(select 1 from public.categories c where c.user_id=u and c.key=cat)) then raise exception 'Category not found or ambiguous.' using errcode='22023';end if;
   case p_entity
   when 'transactions' then
     update public.transactions t set category=cat,category_source='grok',needs_review=false where t.id=eid and t.user_id=u returning jsonb_build_object('id',t.id,'category',t.category,'category_source',t.category_source,'needs_review',t.needs_review,'updated_at',t.updated_at) into new_data;
   when 'categories' then
     if old_data is null then
       insert into public.categories as t(id,user_id,key,name,kind) values(eid,u,d->>'key',d->>'name',d->>'kind') returning to_jsonb(t)-'metadata' into new_data;
     else
       if old_data->>'key' is distinct from d->>'key' then raise exception 'Category keys are immutable.' using errcode='22023';end if;
       update public.categories t set name=d->>'name',kind=d->>'kind' where t.id=eid and t.user_id=u returning to_jsonb(t)-'metadata' into new_data;
     end if;
   when 'bills' then
     if d->>'status' not in ('pending','cancelled') or not coalesce(isfinite((d->>'due_date')::date),false) then raise exception 'Invalid accountant batch.' using errcode='22023';end if;
     if old_data is null then
       insert into public.bills as t(id,user_id,title,amount_ore,due_date,recurrence,category,status,notes) values(eid,u,d->>'title',private.obligation_amount(d->'amount_ore'),(d->>'due_date')::date,d->>'recurrence',cat,d->>'status',d->>'notes') returning to_jsonb(t)-'metadata' into new_data;
     else
       update public.bills t set title=d->>'title',amount_ore=private.obligation_amount(d->'amount_ore'),due_date=(d->>'due_date')::date,recurrence=d->>'recurrence',category=cat,status=d->>'status',notes=d->>'notes' where t.id=eid and t.user_id=u returning to_jsonb(t)-'metadata' into new_data;
     end if;
   when 'subscriptions' then
     if not coalesce(isfinite((d->>'next_renewal')::date),false) then raise exception 'Invalid accountant batch.' using errcode='22023';end if;
     if old_data is null then
       insert into public.subscriptions as t(id,user_id,name,amount_ore,billing_cycle,next_renewal,category,status) values(eid,u,d->>'name',private.obligation_amount(d->'amount_ore'),d->>'billing_cycle',(d->>'next_renewal')::date,cat,d->>'status') returning to_jsonb(t)-'metadata' into new_data;
     else
       update public.subscriptions t set name=d->>'name',amount_ore=private.obligation_amount(d->'amount_ore'),billing_cycle=d->>'billing_cycle',next_renewal=(d->>'next_renewal')::date,category=cat,status=d->>'status' where t.id=eid and t.user_id=u returning to_jsonb(t)-'metadata' into new_data;
     end if;
   end case;
   if new_data is null then raise exception 'Accountant revision changed. Reload and retry.' using errcode='22023';end if;
   insert into public.accountant_changes(user_id,entity_type,entity_id,before_data,after_data,rationale,evidence_ref,created_by)
   values(u,p_entity,eid,old_data,new_data,item->>'rationale',item->>'evidence_ref','grok') returning id into audit_id;
   results:=results||jsonb_build_array(jsonb_build_object('id',eid,'audit_id',audit_id,'row',new_data));
 end loop;
 return results;
end $$;
revoke all on function public.apply_accountant_changes(text,jsonb) from public,anon,authenticated;
grant execute on function public.apply_accountant_changes(text,jsonb) to authenticated;
commit;
 or left(item->>'invoice_period_end',4)='0000')) then raise exception 'Invalid accountant batch.' using errcode='22023';end if;
   aid:=(item->>'assumption_id')::uuid;
   expected:=private.obligation_amount(item->'expected_revision');
   if aid is null or expected is null or expected<0 or expected>=2147483647 then raise exception 'Invalid accountant batch.' using errcode='22023';end if;
   select coalesce(max(revision),0) into prev from public.forecast_assumptions where user_id=u and assumption_id=aid;
   if prev<>expected then raise exception 'Accountant revision changed. Reload and retry.' using errcode='22023';end if;
   if item ? 'amount_ore' then
     if item ? 'min_amount_ore' or item ? 'max_amount_ore' then raise exception 'Invalid accountant batch.' using errcode='22023';end if;
     item:=item||jsonb_build_object('min_amount_ore',item->'amount_ore','max_amount_ore',item->'amount_ore');
   end if;
   period:=(item->>'invoice_period_end')::date;
   if period is not null and coalesce(item->>'status','active')='active' and exists(
     select 1 from (select distinct on (assumption_id) * from public.forecast_assumptions where user_id=u order by assumption_id,revision desc) a
     where a.assumption_id<>aid and a.invoice_period_end=period and a.status='active'
   ) then raise exception 'Invoice assumption already exists. Revise or withdraw it.' using errcode='22023';end if;
   insert into public.forecast_assumptions(user_id,assumption_id,revision,name,direction,expected_date,min_amount_ore,max_amount_ore,confidence,rationale,evidence_ref,source_document_id,invoice_period_end,review_date,expires_on,status,created_by)
   values(u,aid,prev+1,item->>'name',item->>'direction',(item->>'expected_date')::date,private.obligation_amount(item->'min_amount_ore'),private.obligation_amount(item->'max_amount_ore'),item->>'confidence',item->>'rationale',item->>'evidence_ref',(item->>'source_document_id')::uuid,period,(item->>'review_date')::date,(item->>'expires_on')::date,coalesce(item->>'status','active'),'grok') returning * into rec;
   results:=results||jsonb_build_array(to_jsonb(rec));
 end loop;
 return results;
end $$;
revoke all on function public.upsert_forecast_assumptions(jsonb) from public,anon,authenticated;
grant execute on function public.upsert_forecast_assumptions(jsonb) to authenticated;

-- Fixed owner-bound bulk writes. Explicitly allow only catalog and category fields;
-- no raw SQL, ledger amounts, settlement roles, payment links or arbitrary metadata.
create function public.apply_accountant_changes(p_entity text,p_rows jsonb) returns jsonb language plpgsql security definer set search_path='' as $$
declare u uuid:=auth.uid(); item jsonb; d jsonb; eid uuid; expected timestamptz; old_data jsonb; new_data jsonb; allowed text[]; results jsonb:='[]'; audit_id uuid; cat text;
begin
 if u is null then raise exception 'Authentication required.' using errcode='42501';end if;
 if p_entity not in ('transactions','categories','bills','subscriptions') or jsonb_typeof(p_rows) is distinct from 'array' or jsonb_array_length(p_rows) not between 1 and 100 or octet_length(p_rows::text)>500000 then raise exception 'Invalid accountant batch.' using errcode='22023';end if;
 perform pg_advisory_xact_lock(hashtextextended(u::text||':accountant-changes',0));
 for item in select value from jsonb_array_elements(p_rows) loop
   if jsonb_typeof(item) is distinct from 'object' or exists(select 1 from jsonb_object_keys(item) k where k not in ('id','expected_updated_at','rationale','evidence_ref','data')) or coalesce(length(btrim(item->>'rationale')),0) not between 1 and 2000 or coalesce(length(item->>'evidence_ref'),0)>2000 then raise exception 'Invalid accountant batch.' using errcode='22023';end if;
   eid:=(item->>'id')::uuid; expected:=(item->>'expected_updated_at')::timestamptz; d:=item->'data';
   if eid is null or jsonb_typeof(d) is distinct from 'object' then raise exception 'Invalid accountant batch.' using errcode='22023';end if;
   old_data:=null;new_data:=null;
   case p_entity
   when 'transactions' then
     allowed:=array['category'];
     select jsonb_build_object('id',t.id,'category',t.category,'category_source',t.category_source,'needs_review',t.needs_review,'updated_at',t.updated_at) into old_data from public.transactions t where t.user_id=u and t.id=eid for update;
   when 'categories' then
     allowed:=array['key','name','kind'];
     select to_jsonb(t)-'metadata' into old_data from public.categories t where t.user_id=u and t.id=eid for update;
   when 'bills' then
     allowed:=array['title','amount_ore','due_date','recurrence','category','status','notes'];
     select to_jsonb(t)-'metadata' into old_data from public.bills t where t.user_id=u and t.id=eid for update;
   when 'subscriptions' then
     allowed:=array['name','amount_ore','billing_cycle','next_renewal','category','status'];
     select to_jsonb(t)-'metadata' into old_data from public.subscriptions t where t.user_id=u and t.id=eid for update;
   else raise exception 'Invalid accountant batch.' using errcode='22023';
   end case;
   if exists(select 1 from jsonb_object_keys(d) k where not(k=any(allowed))) or not(d ?& (case when p_entity='bills' then array_remove(allowed,'notes') else allowed end)) then raise exception 'Invalid accountant batch.' using errcode='22023';end if;
   if (old_data is null and (expected is not null or p_entity='transactions')) or (old_data is not null and (expected is null or (old_data->>'updated_at')::timestamptz<>expected)) then raise exception 'Accountant revision changed. Reload and retry.' using errcode='22023';end if;
   cat:=d->>'category';
   if p_entity<>'categories' and (cat is null or not exists(select 1 from public.categories c where c.user_id=u and c.key=cat)) then raise exception 'Category not found or ambiguous.' using errcode='22023';end if;
   case p_entity
   when 'transactions' then
     update public.transactions t set category=cat,category_source='grok',needs_review=false where t.id=eid and t.user_id=u returning jsonb_build_object('id',t.id,'category',t.category,'category_source',t.category_source,'needs_review',t.needs_review,'updated_at',t.updated_at) into new_data;
   when 'categories' then
     if old_data is null then
       insert into public.categories as t(id,user_id,key,name,kind) values(eid,u,d->>'key',d->>'name',d->>'kind') returning to_jsonb(t)-'metadata' into new_data;
     else
       if old_data->>'key' is distinct from d->>'key' then raise exception 'Category keys are immutable.' using errcode='22023';end if;
       update public.categories t set name=d->>'name',kind=d->>'kind' where t.id=eid and t.user_id=u returning to_jsonb(t)-'metadata' into new_data;
     end if;
   when 'bills' then
     if d->>'status' not in ('pending','cancelled') or not coalesce(isfinite((d->>'due_date')::date),false) then raise exception 'Invalid accountant batch.' using errcode='22023';end if;
     if old_data is null then
       insert into public.bills as t(id,user_id,title,amount_ore,due_date,recurrence,category,status,notes) values(eid,u,d->>'title',private.obligation_amount(d->'amount_ore'),(d->>'due_date')::date,d->>'recurrence',cat,d->>'status',d->>'notes') returning to_jsonb(t)-'metadata' into new_data;
     else
       update public.bills t set title=d->>'title',amount_ore=private.obligation_amount(d->'amount_ore'),due_date=(d->>'due_date')::date,recurrence=d->>'recurrence',category=cat,status=d->>'status',notes=d->>'notes' where t.id=eid and t.user_id=u returning to_jsonb(t)-'metadata' into new_data;
     end if;
   when 'subscriptions' then
     if not coalesce(isfinite((d->>'next_renewal')::date),false) then raise exception 'Invalid accountant batch.' using errcode='22023';end if;
     if old_data is null then
       insert into public.subscriptions as t(id,user_id,name,amount_ore,billing_cycle,next_renewal,category,status) values(eid,u,d->>'name',private.obligation_amount(d->'amount_ore'),d->>'billing_cycle',(d->>'next_renewal')::date,cat,d->>'status') returning to_jsonb(t)-'metadata' into new_data;
     else
       update public.subscriptions t set name=d->>'name',amount_ore=private.obligation_amount(d->'amount_ore'),billing_cycle=d->>'billing_cycle',next_renewal=(d->>'next_renewal')::date,category=cat,status=d->>'status' where t.id=eid and t.user_id=u returning to_jsonb(t)-'metadata' into new_data;
     end if;
   end case;
   if new_data is null then raise exception 'Accountant revision changed. Reload and retry.' using errcode='22023';end if;
   insert into public.accountant_changes(user_id,entity_type,entity_id,before_data,after_data,rationale,evidence_ref,created_by)
   values(u,p_entity,eid,old_data,new_data,item->>'rationale',item->>'evidence_ref','grok') returning id into audit_id;
   results:=results||jsonb_build_array(jsonb_build_object('id',eid,'audit_id',audit_id,'row',new_data));
 end loop;
 return results;
end $$;
revoke all on function public.apply_accountant_changes(text,jsonb) from public,anon,authenticated;
grant execute on function public.apply_accountant_changes(text,jsonb) to authenticated;
commit;
 or left(d->>'next_renewal',4)='0000' or not coalesce(isfinite((d->>'next_renewal')::date),false) then raise exception 'Invalid accountant batch.' using errcode='22023';end if;
     if old_data is null then
       insert into public.subscriptions as t(id,user_id,name,amount_ore,billing_cycle,next_renewal,category,status) values(eid,u,d->>'name',private.obligation_amount(d->'amount_ore'),d->>'billing_cycle',(d->>'next_renewal')::date,cat,d->>'status') returning to_jsonb(t)-'metadata' into new_data;
     else
       update public.subscriptions t set name=d->>'name',amount_ore=private.obligation_amount(d->'amount_ore'),billing_cycle=d->>'billing_cycle',next_renewal=(d->>'next_renewal')::date,category=cat,status=d->>'status' where t.id=eid and t.user_id=u returning to_jsonb(t)-'metadata' into new_data;
     end if;
   end case;
   if new_data is null then raise exception 'Accountant revision changed. Reload and retry.' using errcode='22023';end if;
   insert into public.accountant_changes(user_id,entity_type,entity_id,before_data,after_data,rationale,evidence_ref,created_by)
   values(u,p_entity,eid,old_data,new_data,item->>'rationale',item->>'evidence_ref','grok') returning id into audit_id;
   results:=results||jsonb_build_array(jsonb_build_object('id',eid,'audit_id',audit_id,'row',new_data));
 end loop;
 return results;
end $$;
revoke all on function public.apply_accountant_changes(text,jsonb) from public,anon,authenticated;
grant execute on function public.apply_accountant_changes(text,jsonb) to authenticated;
commit;
 or left(item->>k,4)='0000') or (item->>'invoice_period_end' is not null and (item->>'invoice_period_end' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}
   expected:=private.obligation_amount(item->'expected_revision');
   if aid is null or expected is null or expected<0 or expected>=2147483647 then raise exception 'Invalid accountant batch.' using errcode='22023';end if;
   select coalesce(max(revision),0) into prev from public.forecast_assumptions where user_id=u and assumption_id=aid;
   if prev<>expected then raise exception 'Accountant revision changed. Reload and retry.' using errcode='22023';end if;
   if item ? 'amount_ore' then
     if item ? 'min_amount_ore' or item ? 'max_amount_ore' then raise exception 'Invalid accountant batch.' using errcode='22023';end if;
     item:=item||jsonb_build_object('min_amount_ore',item->'amount_ore','max_amount_ore',item->'amount_ore');
   end if;
   period:=(item->>'invoice_period_end')::date;
   if period is not null and coalesce(item->>'status','active')='active' and exists(
     select 1 from (select distinct on (assumption_id) * from public.forecast_assumptions where user_id=u order by assumption_id,revision desc) a
     where a.assumption_id<>aid and a.invoice_period_end=period and a.status='active'
   ) then raise exception 'Invoice assumption already exists. Revise or withdraw it.' using errcode='22023';end if;
   insert into public.forecast_assumptions(user_id,assumption_id,revision,name,direction,expected_date,min_amount_ore,max_amount_ore,confidence,rationale,evidence_ref,source_document_id,invoice_period_end,review_date,expires_on,status,created_by)
   values(u,aid,prev+1,item->>'name',item->>'direction',(item->>'expected_date')::date,private.obligation_amount(item->'min_amount_ore'),private.obligation_amount(item->'max_amount_ore'),item->>'confidence',item->>'rationale',item->>'evidence_ref',(item->>'source_document_id')::uuid,period,(item->>'review_date')::date,(item->>'expires_on')::date,coalesce(item->>'status','active'),'grok') returning * into rec;
   results:=results||jsonb_build_array(to_jsonb(rec));
 end loop;
 return results;
end $$;
revoke all on function public.upsert_forecast_assumptions(jsonb) from public,anon,authenticated;
grant execute on function public.upsert_forecast_assumptions(jsonb) to authenticated;

-- Fixed owner-bound bulk writes. Explicitly allow only catalog and category fields;
-- no raw SQL, ledger amounts, settlement roles, payment links or arbitrary metadata.
create function public.apply_accountant_changes(p_entity text,p_rows jsonb) returns jsonb language plpgsql security definer set search_path='' as $$
declare u uuid:=auth.uid(); item jsonb; d jsonb; eid uuid; expected timestamptz; old_data jsonb; new_data jsonb; allowed text[]; results jsonb:='[]'; audit_id uuid; cat text;
begin
 if u is null then raise exception 'Authentication required.' using errcode='42501';end if;
 if p_entity not in ('transactions','categories','bills','subscriptions') or jsonb_typeof(p_rows) is distinct from 'array' or jsonb_array_length(p_rows) not between 1 and 100 or octet_length(p_rows::text)>500000 then raise exception 'Invalid accountant batch.' using errcode='22023';end if;
 perform pg_advisory_xact_lock(hashtextextended(u::text||':accountant-changes',0));
 for item in select value from jsonb_array_elements(p_rows) loop
   if jsonb_typeof(item) is distinct from 'object' or exists(select 1 from jsonb_object_keys(item) k where k not in ('id','expected_updated_at','rationale','evidence_ref','data')) or coalesce(length(btrim(item->>'rationale')),0) not between 1 and 2000 or coalesce(length(item->>'evidence_ref'),0)>2000 then raise exception 'Invalid accountant batch.' using errcode='22023';end if;
   eid:=(item->>'id')::uuid; expected:=(item->>'expected_updated_at')::timestamptz; d:=item->'data';
   if eid is null or jsonb_typeof(d) is distinct from 'object' then raise exception 'Invalid accountant batch.' using errcode='22023';end if;
   old_data:=null;new_data:=null;
   case p_entity
   when 'transactions' then
     allowed:=array['category'];
     select jsonb_build_object('id',t.id,'category',t.category,'category_source',t.category_source,'needs_review',t.needs_review,'updated_at',t.updated_at) into old_data from public.transactions t where t.user_id=u and t.id=eid for update;
   when 'categories' then
     allowed:=array['key','name','kind'];
     select to_jsonb(t)-'metadata' into old_data from public.categories t where t.user_id=u and t.id=eid for update;
   when 'bills' then
     allowed:=array['title','amount_ore','due_date','recurrence','category','status','notes'];
     select to_jsonb(t)-'metadata' into old_data from public.bills t where t.user_id=u and t.id=eid for update;
   when 'subscriptions' then
     allowed:=array['name','amount_ore','billing_cycle','next_renewal','category','status'];
     select to_jsonb(t)-'metadata' into old_data from public.subscriptions t where t.user_id=u and t.id=eid for update;
   else raise exception 'Invalid accountant batch.' using errcode='22023';
   end case;
   if exists(select 1 from jsonb_object_keys(d) k where not(k=any(allowed))) or not(d ?& (case when p_entity='bills' then array_remove(allowed,'notes') else allowed end)) then raise exception 'Invalid accountant batch.' using errcode='22023';end if;
   if (old_data is null and (expected is not null or p_entity='transactions')) or (old_data is not null and (expected is null or (old_data->>'updated_at')::timestamptz<>expected)) then raise exception 'Accountant revision changed. Reload and retry.' using errcode='22023';end if;
   cat:=d->>'category';
   if p_entity<>'categories' and (cat is null or not exists(select 1 from public.categories c where c.user_id=u and c.key=cat)) then raise exception 'Category not found or ambiguous.' using errcode='22023';end if;
   case p_entity
   when 'transactions' then
     update public.transactions t set category=cat,category_source='grok',needs_review=false where t.id=eid and t.user_id=u returning jsonb_build_object('id',t.id,'category',t.category,'category_source',t.category_source,'needs_review',t.needs_review,'updated_at',t.updated_at) into new_data;
   when 'categories' then
     if old_data is null then
       insert into public.categories as t(id,user_id,key,name,kind) values(eid,u,d->>'key',d->>'name',d->>'kind') returning to_jsonb(t)-'metadata' into new_data;
     else
       if old_data->>'key' is distinct from d->>'key' then raise exception 'Category keys are immutable.' using errcode='22023';end if;
       update public.categories t set name=d->>'name',kind=d->>'kind' where t.id=eid and t.user_id=u returning to_jsonb(t)-'metadata' into new_data;
     end if;
   when 'bills' then
     if d->>'status' not in ('pending','cancelled') or not coalesce(isfinite((d->>'due_date')::date),false) then raise exception 'Invalid accountant batch.' using errcode='22023';end if;
     if old_data is null then
       insert into public.bills as t(id,user_id,title,amount_ore,due_date,recurrence,category,status,notes) values(eid,u,d->>'title',private.obligation_amount(d->'amount_ore'),(d->>'due_date')::date,d->>'recurrence',cat,d->>'status',d->>'notes') returning to_jsonb(t)-'metadata' into new_data;
     else
       update public.bills t set title=d->>'title',amount_ore=private.obligation_amount(d->'amount_ore'),due_date=(d->>'due_date')::date,recurrence=d->>'recurrence',category=cat,status=d->>'status',notes=d->>'notes' where t.id=eid and t.user_id=u returning to_jsonb(t)-'metadata' into new_data;
     end if;
   when 'subscriptions' then
     if not coalesce(isfinite((d->>'next_renewal')::date),false) then raise exception 'Invalid accountant batch.' using errcode='22023';end if;
     if old_data is null then
       insert into public.subscriptions as t(id,user_id,name,amount_ore,billing_cycle,next_renewal,category,status) values(eid,u,d->>'name',private.obligation_amount(d->'amount_ore'),d->>'billing_cycle',(d->>'next_renewal')::date,cat,d->>'status') returning to_jsonb(t)-'metadata' into new_data;
     else
       update public.subscriptions t set name=d->>'name',amount_ore=private.obligation_amount(d->'amount_ore'),billing_cycle=d->>'billing_cycle',next_renewal=(d->>'next_renewal')::date,category=cat,status=d->>'status' where t.id=eid and t.user_id=u returning to_jsonb(t)-'metadata' into new_data;
     end if;
   end case;
   if new_data is null then raise exception 'Accountant revision changed. Reload and retry.' using errcode='22023';end if;
   insert into public.accountant_changes(user_id,entity_type,entity_id,before_data,after_data,rationale,evidence_ref,created_by)
   values(u,p_entity,eid,old_data,new_data,item->>'rationale',item->>'evidence_ref','grok') returning id into audit_id;
   results:=results||jsonb_build_array(jsonb_build_object('id',eid,'audit_id',audit_id,'row',new_data));
 end loop;
 return results;
end $$;
revoke all on function public.apply_accountant_changes(text,jsonb) from public,anon,authenticated;
grant execute on function public.apply_accountant_changes(text,jsonb) to authenticated;
commit;
 or left(item->>'invoice_period_end',4)='0000')) then raise exception 'Invalid accountant batch.' using errcode='22023';end if;
   aid:=(item->>'assumption_id')::uuid;
   expected:=private.obligation_amount(item->'expected_revision');
   if aid is null or expected is null or expected<0 or expected>=2147483647 then raise exception 'Invalid accountant batch.' using errcode='22023';end if;
   select coalesce(max(revision),0) into prev from public.forecast_assumptions where user_id=u and assumption_id=aid;
   if prev<>expected then raise exception 'Accountant revision changed. Reload and retry.' using errcode='22023';end if;
   if item ? 'amount_ore' then
     if item ? 'min_amount_ore' or item ? 'max_amount_ore' then raise exception 'Invalid accountant batch.' using errcode='22023';end if;
     item:=item||jsonb_build_object('min_amount_ore',item->'amount_ore','max_amount_ore',item->'amount_ore');
   end if;
   period:=(item->>'invoice_period_end')::date;
   if period is not null and coalesce(item->>'status','active')='active' and exists(
     select 1 from (select distinct on (assumption_id) * from public.forecast_assumptions where user_id=u order by assumption_id,revision desc) a
     where a.assumption_id<>aid and a.invoice_period_end=period and a.status='active'
   ) then raise exception 'Invoice assumption already exists. Revise or withdraw it.' using errcode='22023';end if;
   insert into public.forecast_assumptions(user_id,assumption_id,revision,name,direction,expected_date,min_amount_ore,max_amount_ore,confidence,rationale,evidence_ref,source_document_id,invoice_period_end,review_date,expires_on,status,created_by)
   values(u,aid,prev+1,item->>'name',item->>'direction',(item->>'expected_date')::date,private.obligation_amount(item->'min_amount_ore'),private.obligation_amount(item->'max_amount_ore'),item->>'confidence',item->>'rationale',item->>'evidence_ref',(item->>'source_document_id')::uuid,period,(item->>'review_date')::date,(item->>'expires_on')::date,coalesce(item->>'status','active'),'grok') returning * into rec;
   results:=results||jsonb_build_array(to_jsonb(rec));
 end loop;
 return results;
end $$;
revoke all on function public.upsert_forecast_assumptions(jsonb) from public,anon,authenticated;
grant execute on function public.upsert_forecast_assumptions(jsonb) to authenticated;

-- Fixed owner-bound bulk writes. Explicitly allow only catalog and category fields;
-- no raw SQL, ledger amounts, settlement roles, payment links or arbitrary metadata.
create function public.apply_accountant_changes(p_entity text,p_rows jsonb) returns jsonb language plpgsql security definer set search_path='' as $$
declare u uuid:=auth.uid(); item jsonb; d jsonb; eid uuid; expected timestamptz; old_data jsonb; new_data jsonb; allowed text[]; results jsonb:='[]'; audit_id uuid; cat text;
begin
 if u is null then raise exception 'Authentication required.' using errcode='42501';end if;
 if p_entity not in ('transactions','categories','bills','subscriptions') or jsonb_typeof(p_rows) is distinct from 'array' or jsonb_array_length(p_rows) not between 1 and 100 or octet_length(p_rows::text)>500000 then raise exception 'Invalid accountant batch.' using errcode='22023';end if;
 perform pg_advisory_xact_lock(hashtextextended(u::text||':accountant-changes',0));
 for item in select value from jsonb_array_elements(p_rows) loop
   if jsonb_typeof(item) is distinct from 'object' or exists(select 1 from jsonb_object_keys(item) k where k not in ('id','expected_updated_at','rationale','evidence_ref','data')) or coalesce(length(btrim(item->>'rationale')),0) not between 1 and 2000 or coalesce(length(item->>'evidence_ref'),0)>2000 then raise exception 'Invalid accountant batch.' using errcode='22023';end if;
   eid:=(item->>'id')::uuid; expected:=(item->>'expected_updated_at')::timestamptz; d:=item->'data';
   if eid is null or jsonb_typeof(d) is distinct from 'object' then raise exception 'Invalid accountant batch.' using errcode='22023';end if;
   old_data:=null;new_data:=null;
   case p_entity
   when 'transactions' then
     allowed:=array['category'];
     select jsonb_build_object('id',t.id,'category',t.category,'category_source',t.category_source,'needs_review',t.needs_review,'updated_at',t.updated_at) into old_data from public.transactions t where t.user_id=u and t.id=eid for update;
   when 'categories' then
     allowed:=array['key','name','kind'];
     select to_jsonb(t)-'metadata' into old_data from public.categories t where t.user_id=u and t.id=eid for update;
   when 'bills' then
     allowed:=array['title','amount_ore','due_date','recurrence','category','status','notes'];
     select to_jsonb(t)-'metadata' into old_data from public.bills t where t.user_id=u and t.id=eid for update;
   when 'subscriptions' then
     allowed:=array['name','amount_ore','billing_cycle','next_renewal','category','status'];
     select to_jsonb(t)-'metadata' into old_data from public.subscriptions t where t.user_id=u and t.id=eid for update;
   else raise exception 'Invalid accountant batch.' using errcode='22023';
   end case;
   if exists(select 1 from jsonb_object_keys(d) k where not(k=any(allowed))) or not(d ?& (case when p_entity='bills' then array_remove(allowed,'notes') else allowed end)) then raise exception 'Invalid accountant batch.' using errcode='22023';end if;
   if (old_data is null and (expected is not null or p_entity='transactions')) or (old_data is not null and (expected is null or (old_data->>'updated_at')::timestamptz<>expected)) then raise exception 'Accountant revision changed. Reload and retry.' using errcode='22023';end if;
   cat:=d->>'category';
   if p_entity<>'categories' and (cat is null or not exists(select 1 from public.categories c where c.user_id=u and c.key=cat)) then raise exception 'Category not found or ambiguous.' using errcode='22023';end if;
   case p_entity
   when 'transactions' then
     update public.transactions t set category=cat,category_source='grok',needs_review=false where t.id=eid and t.user_id=u returning jsonb_build_object('id',t.id,'category',t.category,'category_source',t.category_source,'needs_review',t.needs_review,'updated_at',t.updated_at) into new_data;
   when 'categories' then
     if old_data is null then
       insert into public.categories as t(id,user_id,key,name,kind) values(eid,u,d->>'key',d->>'name',d->>'kind') returning to_jsonb(t)-'metadata' into new_data;
     else
       if old_data->>'key' is distinct from d->>'key' then raise exception 'Category keys are immutable.' using errcode='22023';end if;
       update public.categories t set name=d->>'name',kind=d->>'kind' where t.id=eid and t.user_id=u returning to_jsonb(t)-'metadata' into new_data;
     end if;
   when 'bills' then
     if d->>'status' not in ('pending','cancelled') or not coalesce(isfinite((d->>'due_date')::date),false) then raise exception 'Invalid accountant batch.' using errcode='22023';end if;
     if old_data is null then
       insert into public.bills as t(id,user_id,title,amount_ore,due_date,recurrence,category,status,notes) values(eid,u,d->>'title',private.obligation_amount(d->'amount_ore'),(d->>'due_date')::date,d->>'recurrence',cat,d->>'status',d->>'notes') returning to_jsonb(t)-'metadata' into new_data;
     else
       update public.bills t set title=d->>'title',amount_ore=private.obligation_amount(d->'amount_ore'),due_date=(d->>'due_date')::date,recurrence=d->>'recurrence',category=cat,status=d->>'status',notes=d->>'notes' where t.id=eid and t.user_id=u returning to_jsonb(t)-'metadata' into new_data;
     end if;
   when 'subscriptions' then
     if not coalesce(isfinite((d->>'next_renewal')::date),false) then raise exception 'Invalid accountant batch.' using errcode='22023';end if;
     if old_data is null then
       insert into public.subscriptions as t(id,user_id,name,amount_ore,billing_cycle,next_renewal,category,status) values(eid,u,d->>'name',private.obligation_amount(d->'amount_ore'),d->>'billing_cycle',(d->>'next_renewal')::date,cat,d->>'status') returning to_jsonb(t)-'metadata' into new_data;
     else
       update public.subscriptions t set name=d->>'name',amount_ore=private.obligation_amount(d->'amount_ore'),billing_cycle=d->>'billing_cycle',next_renewal=(d->>'next_renewal')::date,category=cat,status=d->>'status' where t.id=eid and t.user_id=u returning to_jsonb(t)-'metadata' into new_data;
     end if;
   end case;
   if new_data is null then raise exception 'Accountant revision changed. Reload and retry.' using errcode='22023';end if;
   insert into public.accountant_changes(user_id,entity_type,entity_id,before_data,after_data,rationale,evidence_ref,created_by)
   values(u,p_entity,eid,old_data,new_data,item->>'rationale',item->>'evidence_ref','grok') returning id into audit_id;
   results:=results||jsonb_build_array(jsonb_build_object('id',eid,'audit_id',audit_id,'row',new_data));
 end loop;
 return results;
end $$;
revoke all on function public.apply_accountant_changes(text,jsonb) from public,anon,authenticated;
grant execute on function public.apply_accountant_changes(text,jsonb) to authenticated;
commit;
 or left(d->>'due_date',4)='0000' or not coalesce(isfinite((d->>'due_date')::date),false) then raise exception 'Invalid accountant batch.' using errcode='22023';end if;
     if old_data is null then
       insert into public.bills as t(id,user_id,title,amount_ore,due_date,recurrence,category,status,notes) values(eid,u,d->>'title',private.obligation_amount(d->'amount_ore'),(d->>'due_date')::date,d->>'recurrence',cat,d->>'status',d->>'notes') returning to_jsonb(t)-'metadata' into new_data;
     else
       update public.bills t set title=d->>'title',amount_ore=private.obligation_amount(d->'amount_ore'),due_date=(d->>'due_date')::date,recurrence=d->>'recurrence',category=cat,status=d->>'status',notes=d->>'notes' where t.id=eid and t.user_id=u returning to_jsonb(t)-'metadata' into new_data;
     end if;
   when 'subscriptions' then
     if not coalesce(isfinite((d->>'next_renewal')::date),false) then raise exception 'Invalid accountant batch.' using errcode='22023';end if;
     if old_data is null then
       insert into public.subscriptions as t(id,user_id,name,amount_ore,billing_cycle,next_renewal,category,status) values(eid,u,d->>'name',private.obligation_amount(d->'amount_ore'),d->>'billing_cycle',(d->>'next_renewal')::date,cat,d->>'status') returning to_jsonb(t)-'metadata' into new_data;
     else
       update public.subscriptions t set name=d->>'name',amount_ore=private.obligation_amount(d->'amount_ore'),billing_cycle=d->>'billing_cycle',next_renewal=(d->>'next_renewal')::date,category=cat,status=d->>'status' where t.id=eid and t.user_id=u returning to_jsonb(t)-'metadata' into new_data;
     end if;
   end case;
   if new_data is null then raise exception 'Accountant revision changed. Reload and retry.' using errcode='22023';end if;
   insert into public.accountant_changes(user_id,entity_type,entity_id,before_data,after_data,rationale,evidence_ref,created_by)
   values(u,p_entity,eid,old_data,new_data,item->>'rationale',item->>'evidence_ref','grok') returning id into audit_id;
   results:=results||jsonb_build_array(jsonb_build_object('id',eid,'audit_id',audit_id,'row',new_data));
 end loop;
 return results;
end $$;
revoke all on function public.apply_accountant_changes(text,jsonb) from public,anon,authenticated;
grant execute on function public.apply_accountant_changes(text,jsonb) to authenticated;
commit;
 or left(item->>k,4)='0000') or (item->>'invoice_period_end' is not null and (item->>'invoice_period_end' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}
   expected:=private.obligation_amount(item->'expected_revision');
   if aid is null or expected is null or expected<0 or expected>=2147483647 then raise exception 'Invalid accountant batch.' using errcode='22023';end if;
   select coalesce(max(revision),0) into prev from public.forecast_assumptions where user_id=u and assumption_id=aid;
   if prev<>expected then raise exception 'Accountant revision changed. Reload and retry.' using errcode='22023';end if;
   if item ? 'amount_ore' then
     if item ? 'min_amount_ore' or item ? 'max_amount_ore' then raise exception 'Invalid accountant batch.' using errcode='22023';end if;
     item:=item||jsonb_build_object('min_amount_ore',item->'amount_ore','max_amount_ore',item->'amount_ore');
   end if;
   period:=(item->>'invoice_period_end')::date;
   if period is not null and coalesce(item->>'status','active')='active' and exists(
     select 1 from (select distinct on (assumption_id) * from public.forecast_assumptions where user_id=u order by assumption_id,revision desc) a
     where a.assumption_id<>aid and a.invoice_period_end=period and a.status='active'
   ) then raise exception 'Invoice assumption already exists. Revise or withdraw it.' using errcode='22023';end if;
   insert into public.forecast_assumptions(user_id,assumption_id,revision,name,direction,expected_date,min_amount_ore,max_amount_ore,confidence,rationale,evidence_ref,source_document_id,invoice_period_end,review_date,expires_on,status,created_by)
   values(u,aid,prev+1,item->>'name',item->>'direction',(item->>'expected_date')::date,private.obligation_amount(item->'min_amount_ore'),private.obligation_amount(item->'max_amount_ore'),item->>'confidence',item->>'rationale',item->>'evidence_ref',(item->>'source_document_id')::uuid,period,(item->>'review_date')::date,(item->>'expires_on')::date,coalesce(item->>'status','active'),'grok') returning * into rec;
   results:=results||jsonb_build_array(to_jsonb(rec));
 end loop;
 return results;
end $$;
revoke all on function public.upsert_forecast_assumptions(jsonb) from public,anon,authenticated;
grant execute on function public.upsert_forecast_assumptions(jsonb) to authenticated;

-- Fixed owner-bound bulk writes. Explicitly allow only catalog and category fields;
-- no raw SQL, ledger amounts, settlement roles, payment links or arbitrary metadata.
create function public.apply_accountant_changes(p_entity text,p_rows jsonb) returns jsonb language plpgsql security definer set search_path='' as $$
declare u uuid:=auth.uid(); item jsonb; d jsonb; eid uuid; expected timestamptz; old_data jsonb; new_data jsonb; allowed text[]; results jsonb:='[]'; audit_id uuid; cat text;
begin
 if u is null then raise exception 'Authentication required.' using errcode='42501';end if;
 if p_entity not in ('transactions','categories','bills','subscriptions') or jsonb_typeof(p_rows) is distinct from 'array' or jsonb_array_length(p_rows) not between 1 and 100 or octet_length(p_rows::text)>500000 then raise exception 'Invalid accountant batch.' using errcode='22023';end if;
 perform pg_advisory_xact_lock(hashtextextended(u::text||':accountant-changes',0));
 for item in select value from jsonb_array_elements(p_rows) loop
   if jsonb_typeof(item) is distinct from 'object' or exists(select 1 from jsonb_object_keys(item) k where k not in ('id','expected_updated_at','rationale','evidence_ref','data')) or coalesce(length(btrim(item->>'rationale')),0) not between 1 and 2000 or coalesce(length(item->>'evidence_ref'),0)>2000 then raise exception 'Invalid accountant batch.' using errcode='22023';end if;
   eid:=(item->>'id')::uuid; expected:=(item->>'expected_updated_at')::timestamptz; d:=item->'data';
   if eid is null or jsonb_typeof(d) is distinct from 'object' then raise exception 'Invalid accountant batch.' using errcode='22023';end if;
   old_data:=null;new_data:=null;
   case p_entity
   when 'transactions' then
     allowed:=array['category'];
     select jsonb_build_object('id',t.id,'category',t.category,'category_source',t.category_source,'needs_review',t.needs_review,'updated_at',t.updated_at) into old_data from public.transactions t where t.user_id=u and t.id=eid for update;
   when 'categories' then
     allowed:=array['key','name','kind'];
     select to_jsonb(t)-'metadata' into old_data from public.categories t where t.user_id=u and t.id=eid for update;
   when 'bills' then
     allowed:=array['title','amount_ore','due_date','recurrence','category','status','notes'];
     select to_jsonb(t)-'metadata' into old_data from public.bills t where t.user_id=u and t.id=eid for update;
   when 'subscriptions' then
     allowed:=array['name','amount_ore','billing_cycle','next_renewal','category','status'];
     select to_jsonb(t)-'metadata' into old_data from public.subscriptions t where t.user_id=u and t.id=eid for update;
   else raise exception 'Invalid accountant batch.' using errcode='22023';
   end case;
   if exists(select 1 from jsonb_object_keys(d) k where not(k=any(allowed))) or not(d ?& (case when p_entity='bills' then array_remove(allowed,'notes') else allowed end)) then raise exception 'Invalid accountant batch.' using errcode='22023';end if;
   if (old_data is null and (expected is not null or p_entity='transactions')) or (old_data is not null and (expected is null or (old_data->>'updated_at')::timestamptz<>expected)) then raise exception 'Accountant revision changed. Reload and retry.' using errcode='22023';end if;
   cat:=d->>'category';
   if p_entity<>'categories' and (cat is null or not exists(select 1 from public.categories c where c.user_id=u and c.key=cat)) then raise exception 'Category not found or ambiguous.' using errcode='22023';end if;
   case p_entity
   when 'transactions' then
     update public.transactions t set category=cat,category_source='grok',needs_review=false where t.id=eid and t.user_id=u returning jsonb_build_object('id',t.id,'category',t.category,'category_source',t.category_source,'needs_review',t.needs_review,'updated_at',t.updated_at) into new_data;
   when 'categories' then
     if old_data is null then
       insert into public.categories as t(id,user_id,key,name,kind) values(eid,u,d->>'key',d->>'name',d->>'kind') returning to_jsonb(t)-'metadata' into new_data;
     else
       if old_data->>'key' is distinct from d->>'key' then raise exception 'Category keys are immutable.' using errcode='22023';end if;
       update public.categories t set name=d->>'name',kind=d->>'kind' where t.id=eid and t.user_id=u returning to_jsonb(t)-'metadata' into new_data;
     end if;
   when 'bills' then
     if d->>'status' not in ('pending','cancelled') or not coalesce(isfinite((d->>'due_date')::date),false) then raise exception 'Invalid accountant batch.' using errcode='22023';end if;
     if old_data is null then
       insert into public.bills as t(id,user_id,title,amount_ore,due_date,recurrence,category,status,notes) values(eid,u,d->>'title',private.obligation_amount(d->'amount_ore'),(d->>'due_date')::date,d->>'recurrence',cat,d->>'status',d->>'notes') returning to_jsonb(t)-'metadata' into new_data;
     else
       update public.bills t set title=d->>'title',amount_ore=private.obligation_amount(d->'amount_ore'),due_date=(d->>'due_date')::date,recurrence=d->>'recurrence',category=cat,status=d->>'status',notes=d->>'notes' where t.id=eid and t.user_id=u returning to_jsonb(t)-'metadata' into new_data;
     end if;
   when 'subscriptions' then
     if not coalesce(isfinite((d->>'next_renewal')::date),false) then raise exception 'Invalid accountant batch.' using errcode='22023';end if;
     if old_data is null then
       insert into public.subscriptions as t(id,user_id,name,amount_ore,billing_cycle,next_renewal,category,status) values(eid,u,d->>'name',private.obligation_amount(d->'amount_ore'),d->>'billing_cycle',(d->>'next_renewal')::date,cat,d->>'status') returning to_jsonb(t)-'metadata' into new_data;
     else
       update public.subscriptions t set name=d->>'name',amount_ore=private.obligation_amount(d->'amount_ore'),billing_cycle=d->>'billing_cycle',next_renewal=(d->>'next_renewal')::date,category=cat,status=d->>'status' where t.id=eid and t.user_id=u returning to_jsonb(t)-'metadata' into new_data;
     end if;
   end case;
   if new_data is null then raise exception 'Accountant revision changed. Reload and retry.' using errcode='22023';end if;
   insert into public.accountant_changes(user_id,entity_type,entity_id,before_data,after_data,rationale,evidence_ref,created_by)
   values(u,p_entity,eid,old_data,new_data,item->>'rationale',item->>'evidence_ref','grok') returning id into audit_id;
   results:=results||jsonb_build_array(jsonb_build_object('id',eid,'audit_id',audit_id,'row',new_data));
 end loop;
 return results;
end $$;
revoke all on function public.apply_accountant_changes(text,jsonb) from public,anon,authenticated;
grant execute on function public.apply_accountant_changes(text,jsonb) to authenticated;
commit;
 or left(item->>'invoice_period_end',4)='0000')) then raise exception 'Invalid accountant batch.' using errcode='22023';end if;
   aid:=(item->>'assumption_id')::uuid;
   expected:=private.obligation_amount(item->'expected_revision');
   if aid is null or expected is null or expected<0 or expected>=2147483647 then raise exception 'Invalid accountant batch.' using errcode='22023';end if;
   select coalesce(max(revision),0) into prev from public.forecast_assumptions where user_id=u and assumption_id=aid;
   if prev<>expected then raise exception 'Accountant revision changed. Reload and retry.' using errcode='22023';end if;
   if item ? 'amount_ore' then
     if item ? 'min_amount_ore' or item ? 'max_amount_ore' then raise exception 'Invalid accountant batch.' using errcode='22023';end if;
     item:=item||jsonb_build_object('min_amount_ore',item->'amount_ore','max_amount_ore',item->'amount_ore');
   end if;
   period:=(item->>'invoice_period_end')::date;
   if period is not null and coalesce(item->>'status','active')='active' and exists(
     select 1 from (select distinct on (assumption_id) * from public.forecast_assumptions where user_id=u order by assumption_id,revision desc) a
     where a.assumption_id<>aid and a.invoice_period_end=period and a.status='active'
   ) then raise exception 'Invoice assumption already exists. Revise or withdraw it.' using errcode='22023';end if;
   insert into public.forecast_assumptions(user_id,assumption_id,revision,name,direction,expected_date,min_amount_ore,max_amount_ore,confidence,rationale,evidence_ref,source_document_id,invoice_period_end,review_date,expires_on,status,created_by)
   values(u,aid,prev+1,item->>'name',item->>'direction',(item->>'expected_date')::date,private.obligation_amount(item->'min_amount_ore'),private.obligation_amount(item->'max_amount_ore'),item->>'confidence',item->>'rationale',item->>'evidence_ref',(item->>'source_document_id')::uuid,period,(item->>'review_date')::date,(item->>'expires_on')::date,coalesce(item->>'status','active'),'grok') returning * into rec;
   results:=results||jsonb_build_array(to_jsonb(rec));
 end loop;
 return results;
end $$;
revoke all on function public.upsert_forecast_assumptions(jsonb) from public,anon,authenticated;
grant execute on function public.upsert_forecast_assumptions(jsonb) to authenticated;

-- Fixed owner-bound bulk writes. Explicitly allow only catalog and category fields;
-- no raw SQL, ledger amounts, settlement roles, payment links or arbitrary metadata.
create function public.apply_accountant_changes(p_entity text,p_rows jsonb) returns jsonb language plpgsql security definer set search_path='' as $$
declare u uuid:=auth.uid(); item jsonb; d jsonb; eid uuid; expected timestamptz; old_data jsonb; new_data jsonb; allowed text[]; results jsonb:='[]'; audit_id uuid; cat text;
begin
 if u is null then raise exception 'Authentication required.' using errcode='42501';end if;
 if p_entity not in ('transactions','categories','bills','subscriptions') or jsonb_typeof(p_rows) is distinct from 'array' or jsonb_array_length(p_rows) not between 1 and 100 or octet_length(p_rows::text)>500000 then raise exception 'Invalid accountant batch.' using errcode='22023';end if;
 perform pg_advisory_xact_lock(hashtextextended(u::text||':accountant-changes',0));
 for item in select value from jsonb_array_elements(p_rows) loop
   if jsonb_typeof(item) is distinct from 'object' or exists(select 1 from jsonb_object_keys(item) k where k not in ('id','expected_updated_at','rationale','evidence_ref','data')) or coalesce(length(btrim(item->>'rationale')),0) not between 1 and 2000 or coalesce(length(item->>'evidence_ref'),0)>2000 then raise exception 'Invalid accountant batch.' using errcode='22023';end if;
   eid:=(item->>'id')::uuid; expected:=(item->>'expected_updated_at')::timestamptz; d:=item->'data';
   if eid is null or jsonb_typeof(d) is distinct from 'object' then raise exception 'Invalid accountant batch.' using errcode='22023';end if;
   old_data:=null;new_data:=null;
   case p_entity
   when 'transactions' then
     allowed:=array['category'];
     select jsonb_build_object('id',t.id,'category',t.category,'category_source',t.category_source,'needs_review',t.needs_review,'updated_at',t.updated_at) into old_data from public.transactions t where t.user_id=u and t.id=eid for update;
   when 'categories' then
     allowed:=array['key','name','kind'];
     select to_jsonb(t)-'metadata' into old_data from public.categories t where t.user_id=u and t.id=eid for update;
   when 'bills' then
     allowed:=array['title','amount_ore','due_date','recurrence','category','status','notes'];
     select to_jsonb(t)-'metadata' into old_data from public.bills t where t.user_id=u and t.id=eid for update;
   when 'subscriptions' then
     allowed:=array['name','amount_ore','billing_cycle','next_renewal','category','status'];
     select to_jsonb(t)-'metadata' into old_data from public.subscriptions t where t.user_id=u and t.id=eid for update;
   else raise exception 'Invalid accountant batch.' using errcode='22023';
   end case;
   if exists(select 1 from jsonb_object_keys(d) k where not(k=any(allowed))) or not(d ?& (case when p_entity='bills' then array_remove(allowed,'notes') else allowed end)) then raise exception 'Invalid accountant batch.' using errcode='22023';end if;
   if (old_data is null and (expected is not null or p_entity='transactions')) or (old_data is not null and (expected is null or (old_data->>'updated_at')::timestamptz<>expected)) then raise exception 'Accountant revision changed. Reload and retry.' using errcode='22023';end if;
   cat:=d->>'category';
   if p_entity<>'categories' and (cat is null or not exists(select 1 from public.categories c where c.user_id=u and c.key=cat)) then raise exception 'Category not found or ambiguous.' using errcode='22023';end if;
   case p_entity
   when 'transactions' then
     update public.transactions t set category=cat,category_source='grok',needs_review=false where t.id=eid and t.user_id=u returning jsonb_build_object('id',t.id,'category',t.category,'category_source',t.category_source,'needs_review',t.needs_review,'updated_at',t.updated_at) into new_data;
   when 'categories' then
     if old_data is null then
       insert into public.categories as t(id,user_id,key,name,kind) values(eid,u,d->>'key',d->>'name',d->>'kind') returning to_jsonb(t)-'metadata' into new_data;
     else
       if old_data->>'key' is distinct from d->>'key' then raise exception 'Category keys are immutable.' using errcode='22023';end if;
       update public.categories t set name=d->>'name',kind=d->>'kind' where t.id=eid and t.user_id=u returning to_jsonb(t)-'metadata' into new_data;
     end if;
   when 'bills' then
     if d->>'status' not in ('pending','cancelled') or not coalesce(isfinite((d->>'due_date')::date),false) then raise exception 'Invalid accountant batch.' using errcode='22023';end if;
     if old_data is null then
       insert into public.bills as t(id,user_id,title,amount_ore,due_date,recurrence,category,status,notes) values(eid,u,d->>'title',private.obligation_amount(d->'amount_ore'),(d->>'due_date')::date,d->>'recurrence',cat,d->>'status',d->>'notes') returning to_jsonb(t)-'metadata' into new_data;
     else
       update public.bills t set title=d->>'title',amount_ore=private.obligation_amount(d->'amount_ore'),due_date=(d->>'due_date')::date,recurrence=d->>'recurrence',category=cat,status=d->>'status',notes=d->>'notes' where t.id=eid and t.user_id=u returning to_jsonb(t)-'metadata' into new_data;
     end if;
   when 'subscriptions' then
     if not coalesce(isfinite((d->>'next_renewal')::date),false) then raise exception 'Invalid accountant batch.' using errcode='22023';end if;
     if old_data is null then
       insert into public.subscriptions as t(id,user_id,name,amount_ore,billing_cycle,next_renewal,category,status) values(eid,u,d->>'name',private.obligation_amount(d->'amount_ore'),d->>'billing_cycle',(d->>'next_renewal')::date,cat,d->>'status') returning to_jsonb(t)-'metadata' into new_data;
     else
       update public.subscriptions t set name=d->>'name',amount_ore=private.obligation_amount(d->'amount_ore'),billing_cycle=d->>'billing_cycle',next_renewal=(d->>'next_renewal')::date,category=cat,status=d->>'status' where t.id=eid and t.user_id=u returning to_jsonb(t)-'metadata' into new_data;
     end if;
   end case;
   if new_data is null then raise exception 'Accountant revision changed. Reload and retry.' using errcode='22023';end if;
   insert into public.accountant_changes(user_id,entity_type,entity_id,before_data,after_data,rationale,evidence_ref,created_by)
   values(u,p_entity,eid,old_data,new_data,item->>'rationale',item->>'evidence_ref','grok') returning id into audit_id;
   results:=results||jsonb_build_array(jsonb_build_object('id',eid,'audit_id',audit_id,'row',new_data));
 end loop;
 return results;
end $$;
revoke all on function public.apply_accountant_changes(text,jsonb) from public,anon,authenticated;
grant execute on function public.apply_accountant_changes(text,jsonb) to authenticated;
commit;
