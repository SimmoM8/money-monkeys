begin;

-- Keep the total outstanding authoritative, even if a claim has grown.
alter table public.debts
 drop constraint debts_check,
 add constraint debts_remaining_balance_ore_check check(remaining_balance_ore between 0 and 9007199254740991),
 alter column instalment_amount_ore drop not null,
 alter column due_day drop not null,
 add column label text,
 add column case_ref text,
 add column evidence_ref text,
 add column kind text check(kind in ('collector_case','instalment_plan','loan','family','other')),
 add column status text not null default 'active' check(status in ('active','in_plan','with_collector','disputed','settled','needs_review')),
 add column remaining_principal_ore bigint check(remaining_principal_ore between 0 and 9007199254740991),
 add column remaining_fees_ore bigint check(remaining_fees_ore between 0 and 9007199254740991),
 add column remaining_interest_ore bigint check(remaining_interest_ore between 0 and 9007199254740991),
 add column plan_instalments_total integer check(plan_instalments_total>0),
 add column plan_frequency text check(plan_frequency='monthly'),
 add column interest_rate_bps integer check(interest_rate_bps between 0 and 100000),
 add column next_payment_state text check(next_payment_state in ('scheduled','awaiting_notice','none_due')),
 add column next_payment_date date check(isfinite(next_payment_date)),
 add column next_payment_ore bigint check(next_payment_ore between 1 and 9007199254740991),
 add column notice_expected_by date check(isfinite(notice_expected_by)),
 add column workspace_ref text check(length(btrim(workspace_ref)) between 1 and 500),
 add constraint debts_components_check check(
   (remaining_principal_ore is null and remaining_fees_ore is null and remaining_interest_ore is null) or
   (remaining_principal_ore is not null and remaining_fees_ore is not null and remaining_interest_ore is not null
    and remaining_balance_ore=remaining_principal_ore+remaining_fees_ore+remaining_interest_ore)),
 add constraint debts_next_payment_check check(
   case when next_payment_state='scheduled' then next_payment_date is not null
   else next_payment_date is null end),
 add constraint debts_id_user_unique unique(id,user_id);
update public.debts set status='settled' where remaining_balance_ore=0;
create unique index debts_workspace_ref_idx on public.debts(user_id,workspace_ref) where workspace_ref is not null;

create table public.debt_payments (
 id uuid primary key default gen_random_uuid(), user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
 debt_id uuid not null, transaction_id uuid,
 paid_on date not null check(isfinite(paid_on)),
 amount_ore bigint not null check(amount_ore between 1 and 9007199254740991),
 applied_principal_ore bigint check(applied_principal_ore between 0 and 9007199254740991),
 applied_fees_ore bigint check(applied_fees_ore between 0 and 9007199254740991),
 applied_interest_ore bigint check(applied_interest_ore between 0 and 9007199254740991),
 kind text not null check(kind in ('instalment','partial','final','fee','other')),
 note text not null check(length(btrim(note)) between 1 and 2000),
 created_by text not null check(created_by in ('grok','user')),
 created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
 foreign key(debt_id,user_id) references public.debts(id,user_id) on delete cascade,
 foreign key(transaction_id,user_id) references public.transactions(id,user_id),
 check((applied_principal_ore is null and applied_fees_ore is null and applied_interest_ore is null) or
   (applied_principal_ore is not null and applied_fees_ore is not null and applied_interest_ore is not null and
    amount_ore=applied_principal_ore+applied_fees_ore+applied_interest_ore))
);
create unique index debt_payments_transaction_idx on public.debt_payments(user_id,transaction_id) where transaction_id is not null;
create index debt_payments_parent_idx on public.debt_payments(user_id,debt_id);
create table public.debt_items (
 id uuid primary key default gen_random_uuid(), user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
 debt_id uuid not null,
 kind text not null check(kind in ('invoice','collection_fee','interest','reminder_fee','other')),
 label text not null check(length(btrim(label)) between 1 and 500),
 invoice_ref text, amount_ore bigint not null check(amount_ore between 0 and 9007199254740991),
 due_date date check(isfinite(due_date)), bill_id uuid, obligation_id uuid, note text check(length(note)<=2000),
 created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
 foreign key(debt_id,user_id) references public.debts(id,user_id) on delete cascade,
 foreign key(bill_id,user_id) references public.bills(id,user_id),
 foreign key(obligation_id,user_id) references public.obligations(id,user_id),
 check(bill_id is null or obligation_id is null)
);
create unique index debt_items_invoice_ref_idx on public.debt_items(user_id,debt_id,invoice_ref) where invoice_ref is not null;
-- A source claim cannot belong to two collector cases.
create unique index debt_items_bill_idx on public.debt_items(user_id,bill_id) where bill_id is not null;
create unique index debt_items_obligation_idx on public.debt_items(user_id,obligation_id) where obligation_id is not null;
create index debt_items_parent_idx on public.debt_items(user_id,debt_id);

do $$
declare t text;
begin
 foreach t in array array['debt_payments','debt_items'] loop
   execute format('alter table public.%I enable row level security',t);
   execute format('revoke all on public.%I from public,anon,authenticated',t);
   execute format('grant select on public.%I to authenticated',t);
   execute format('create policy owner_read on public.%I for select to authenticated using ((select auth.uid()) = user_id)',t);
   execute format('create trigger touch_updated_at before update on public.%I for each row execute function private.touch_updated_at()',t);
   execute format('alter table public.%I add column author_label text check(author_label is null or length(author_label) between 1 and 80)',t);
   execute format('create trigger stamp_accountant_author before insert or update on public.%I for each row execute function private.stamp_accountant_author()',t);
 end loop;
end $$;
alter table public.accountant_changes drop constraint accountant_changes_entity_type_check,
 add constraint accountant_changes_entity_type_check check(entity_type in ('transactions','categories','bills','subscriptions','debts'));
create trigger audit_finance_debt after insert or update or delete on public.debts for each row execute function private.audit_direct_finance_edit();

-- Guard existing payment evidence against later bill/obligation/reconciliation edits.
create function private.protect_debt_payment_transaction() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if exists(select 1 from public.debt_payments p where p.user_id=old.user_id and p.transaction_id=old.id) then
   if tg_op='DELETE' then
     if pg_trigger_depth()=1 then raise exception 'Debt settlement evidence cannot be deleted.';end if;
     return old;
   end if;
   if new.id<>old.id or new.user_id<>old.user_id or new.amount_ore<>old.amount_ore or new.direction<>old.direction
      or new.transaction_date<>old.transaction_date or new.bill_id is not null or new.occurrence_date is not null
      or new.accounting_role is distinct from old.accounting_role or new.reconciliation_link_id is not null
      or new.liability_account_id is not null or new.bank_account_id is distinct from old.bank_account_id
      or new.external_id is distinct from old.external_id
   then raise exception 'Debt settlement evidence is immutable.';end if;
 end if;
 if tg_op='DELETE' then return old;end if;
 return new;
end $$;
revoke all on function private.protect_debt_payment_transaction() from public,anon,authenticated;
create trigger protect_debt_payment_transaction before update or delete on public.transactions for each row execute function private.protect_debt_payment_transaction();

create function private.protect_debt_payment_obligation() returns trigger language plpgsql security definer set search_path='' as $$
begin
 perform pg_advisory_xact_lock(hashtextextended(new.user_id::text,2101));
 if exists(select 1 from public.debt_payments p where p.user_id=new.user_id and p.transaction_id=new.transaction_id)
 then raise exception 'Transaction already settles a debt.';end if;
 return new;
end $$;
revoke all on function private.protect_debt_payment_obligation() from public,anon,authenticated;
create trigger protect_debt_payment_obligation before insert or update on public.obligation_settlements for each row execute function private.protect_debt_payment_obligation();

create function public.apply_debt_changes(p_rows jsonb) returns jsonb language plpgsql security definer set search_path='' as $$
declare u uuid:=auth.uid(); item jsonb; d jsonb; entry jsonb; eid uuid; expected timestamptz;
 prior public.debts%rowtype; rec public.debts%rowtype; before_data jsonb; after_data jsonb; old_items jsonb;
 audit_id uuid; results jsonb:='[]'; row_num integer:=0; error_message text; failed_constraint text;
begin
 if u is null then raise exception 'Authentication required.' using errcode='42501';end if;
 if jsonb_typeof(p_rows) is distinct from 'array' then raise exception 'Invalid debt batch: expected an array.' using errcode='22023';end if;
 if jsonb_array_length(p_rows) not between 1 and 100 or octet_length(p_rows::text)>500000 then raise exception 'Invalid debt batch: expected 1–100 rows and at most 500000 bytes.' using errcode='22023';end if;
 perform pg_advisory_xact_lock(hashtextextended(u::text,2101));
 perform pg_advisory_xact_lock(hashtextextended(u::text||':accountant-changes',0));
 perform set_config('money_monkeys.accountant_bulk','on',true);
 for item in select value from jsonb_array_elements(p_rows) loop
   row_num:=row_num+1; eid:=null;
   begin
     if jsonb_typeof(item) is distinct from 'object' then raise exception 'Expected a row object.';end if;
     if exists(select 1 from jsonb_object_keys(item) k where k not in ('id','expected_updated_at','rationale','evidence_ref','data','items')) then raise exception 'Unknown row key.';end if;
     eid:=(item->>'id')::uuid; expected:=(item->>'expected_updated_at')::timestamptz; d:=item->'data';
     if eid is null or not(item ? 'expected_updated_at') then raise exception 'id and expected_updated_at are required.';end if;
     if coalesce(length(btrim(item->>'rationale')),0) not between 1 and 2000 or coalesce(length(item->>'evidence_ref'),0)>2000 then raise exception 'A rationale of 1–2000 characters is required.';end if;
     if jsonb_typeof(d) is distinct from 'object' then raise exception 'data must be an object.';end if;
     if exists(select 1 from jsonb_object_keys(d) k where k not in ('creditor','original_amount_ore','remaining_balance_ore','instalment_amount_ore','due_day','notes','label','case_ref','evidence_ref','kind','status','remaining_principal_ore','remaining_fees_ore','remaining_interest_ore','plan_instalments_total','plan_frequency','interest_rate_bps','next_payment_state','next_payment_date','next_payment_ore','notice_expected_by','workspace_ref')) then raise exception 'Unknown debt data key.';end if;
     if exists(select 1 from jsonb_array_elements(results) x where x->>'id'=eid::text) then raise exception 'Duplicate debt ID in batch.';end if;
     select * into prior from public.debts where user_id=u and id=eid for update;
     if (prior.id is null and expected is not null) or (prior.id is not null and expected is distinct from prior.updated_at) then raise exception 'Accountant revision changed. Reload and retry.';end if;
     select coalesce(jsonb_agg(to_jsonb(i) order by i.id),'[]'::jsonb) into old_items from public.debt_items i where i.user_id=u and i.debt_id=eid;
     before_data:=case when prior.id is null then null else to_jsonb(prior)-'metadata'||jsonb_build_object('items',old_items) end;
     -- Merge explicit partial changes into the owned record; defaults for new records only.
     if prior.id is null then
       d:=jsonb_build_object('status','active')||d;
     else d:=to_jsonb(prior)||d;end if;
     if item ? 'evidence_ref' then d:=d||jsonb_build_object('evidence_ref',item->'evidence_ref');end if;
     rec:=jsonb_populate_record(null::public.debts,d);
     if rec.next_payment_state='scheduled' and rec.next_payment_date is null then raise exception 'next_payment_date is required when next_payment_state is ''scheduled''';end if;
     if rec.next_payment_state is distinct from 'scheduled' and rec.next_payment_date is not null then raise exception 'next_payment_date must be null without scheduled state';end if;
     if prior.id is null then
       insert into public.debts(id,user_id,creditor,original_amount_ore,remaining_balance_ore,instalment_amount_ore,due_day,notes,label,case_ref,evidence_ref,kind,status,remaining_principal_ore,remaining_fees_ore,remaining_interest_ore,plan_instalments_total,plan_frequency,interest_rate_bps,next_payment_state,next_payment_date,next_payment_ore,notice_expected_by,workspace_ref)
       values(eid,u,rec.creditor,rec.original_amount_ore,rec.remaining_balance_ore,rec.instalment_amount_ore,rec.due_day,rec.notes,rec.label,rec.case_ref,rec.evidence_ref,rec.kind,rec.status,rec.remaining_principal_ore,rec.remaining_fees_ore,rec.remaining_interest_ore,rec.plan_instalments_total,rec.plan_frequency,rec.interest_rate_bps,rec.next_payment_state,rec.next_payment_date,rec.next_payment_ore,rec.notice_expected_by,rec.workspace_ref) returning * into rec;
     else
       update public.debts set creditor=rec.creditor,original_amount_ore=rec.original_amount_ore,remaining_balance_ore=rec.remaining_balance_ore,instalment_amount_ore=rec.instalment_amount_ore,due_day=rec.due_day,notes=rec.notes,label=rec.label,case_ref=rec.case_ref,evidence_ref=rec.evidence_ref,kind=rec.kind,status=rec.status,remaining_principal_ore=rec.remaining_principal_ore,remaining_fees_ore=rec.remaining_fees_ore,remaining_interest_ore=rec.remaining_interest_ore,plan_instalments_total=rec.plan_instalments_total,plan_frequency=rec.plan_frequency,interest_rate_bps=rec.interest_rate_bps,next_payment_state=rec.next_payment_state,next_payment_date=rec.next_payment_date,next_payment_ore=rec.next_payment_ore,notice_expected_by=rec.notice_expected_by,workspace_ref=rec.workspace_ref where id=eid and user_id=u returning * into rec;
     end if;
     if item ? 'items' then
       if jsonb_typeof(item->'items') is distinct from 'array' then raise exception 'items must be an array.';end if;
       delete from public.debt_items where debt_id=eid and user_id=u;
       for entry in select value from jsonb_array_elements(item->'items') loop
         if jsonb_typeof(entry) is distinct from 'object' then raise exception 'Expected an item object.';end if;
         if exists(select 1 from jsonb_object_keys(entry) k where k not in ('kind','label','invoice_ref','amount_ore','due_date','bill_id','obligation_id','note')) then raise exception 'Unknown debt item key.';end if;
         insert into public.debt_items(user_id,debt_id,kind,label,invoice_ref,amount_ore,due_date,bill_id,obligation_id,note)
         values(u,eid,entry->>'kind',entry->>'label',entry->>'invoice_ref',private.obligation_amount(entry->'amount_ore'),(entry->>'due_date')::date,(entry->>'bill_id')::uuid,(entry->>'obligation_id')::uuid,entry->>'note');
       end loop;
     end if;
     select to_jsonb(rec)-'metadata'||jsonb_build_object('items',coalesce(jsonb_agg(to_jsonb(i) order by i.id),'[]'::jsonb)) into after_data from public.debt_items i where i.user_id=u and i.debt_id=eid;
     insert into public.accountant_changes(user_id,entity_type,entity_id,before_data,after_data,rationale,evidence_ref,created_by)
     values(u,'debts',eid,before_data,after_data,item->>'rationale',item->>'evidence_ref','grok') returning id into audit_id;
     results:=results||jsonb_build_array(jsonb_build_object('id',eid,'row',after_data,'audit_id',audit_id));
   exception when check_violation or not_null_violation or foreign_key_violation or unique_violation then
     get stacked diagnostics failed_constraint=constraint_name;
     raise exception 'Invalid debt batch: row % (%): invalid field or relationship (%)',row_num,coalesce(eid::text,'invalid id'),coalesce(nullif(failed_constraint,''),'required value') using errcode='22023';
   when data_exception then
     raise exception 'Invalid debt batch: row % (%): invalid field type or value.',row_num,coalesce(eid::text,'invalid id') using errcode='22023';
   when raise_exception then
     get stacked diagnostics error_message=message_text;
     raise exception 'Invalid debt batch: row % (%): %',row_num,coalesce(eid::text,'invalid id'),error_message using errcode='22023';
   end;
 end loop;
 perform set_config('money_monkeys.accountant_bulk','off',true);
 return results;
end $$;

-- Existing bank rows are reused; accounting roles remain untouched.
create function private.debt_settlement_transaction(u uuid, tid uuid) returns public.transactions
language plpgsql security definer set search_path='' as $$
declare t public.transactions%rowtype;
begin
 select * into t from public.transactions where user_id=u and id=tid for update;
 if t.id is null or t.direction<>'expense' or t.amount_ore<=0 then raise exception 'Invalid debt settlement: expected an owned expense transaction.' using errcode='22023';end if;
 if t.bill_id is not null or t.reconciliation_link_id is not null or t.liability_account_id is not null or t.accounting_role in ('settlement','transfer','ignored_duplicate')
    or exists(select 1 from public.debt_payments where user_id=u and transaction_id=tid)
    or exists(select 1 from public.obligation_settlements where user_id=u and transaction_id=tid)
 then raise exception 'Invalid debt settlement: transaction is already linked or incompatible.' using errcode='22023';end if;
 return t;
end $$;
revoke all on function private.debt_settlement_transaction(uuid,uuid) from public,anon,authenticated;

-- The rationale precedes the optional split in SQL because defaulted parameters must be last.
create function public.settle_debt_with_transaction(p_debt_id uuid,p_transaction_id uuid,p_kind text,p_rationale text,p_applied jsonb default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare u uuid:=auth.uid(); d public.debts%rowtype; t public.transactions%rowtype; p public.debt_payments%rowtype;
 prior jsonb; principal bigint; fees bigint; interest bigint; left_ore bigint; warning text;
begin
 if u is null then raise exception 'Authentication required.' using errcode='42501';end if;
 if coalesce(length(btrim(p_rationale)),0) not between 1 and 2000 or p_kind is null or p_kind not in ('instalment','partial','final','fee','other') then raise exception 'Invalid debt settlement: kind and rationale are required.' using errcode='22023';end if;
 perform pg_advisory_xact_lock(hashtextextended(u::text,2101));
 perform pg_advisory_xact_lock(hashtextextended(u::text||':accountant-changes',0));
 select * into p from public.debt_payments where user_id=u and transaction_id=p_transaction_id;
 if p.id is not null then
   if p.debt_id<>p_debt_id then raise exception 'Invalid debt settlement: transaction already settles another debt.' using errcode='22023';end if;
   return jsonb_build_object('payment',to_jsonb(p),'idempotent',true);
 end if;
 select * into d from public.debts where user_id=u and id=p_debt_id for update;
 if d.id is null or d.status='settled' or d.remaining_balance_ore=0 then raise exception 'Invalid debt settlement: debt not found or already settled.' using errcode='22023';end if;
 t:=private.debt_settlement_transaction(u,p_transaction_id);
 if t.amount_ore>d.remaining_balance_ore then raise exception 'Invalid debt settlement: payment exceeds remaining balance.' using errcode='22023';end if;
 left_ore:=d.remaining_balance_ore-t.amount_ore;
 if p_kind='final' and left_ore<>0 then raise exception 'Invalid debt settlement: final payment leaves a balance.' using errcode='22023';end if;
 if p_applied is not null and p_applied<>'null'::jsonb then
   if jsonb_typeof(p_applied) is distinct from 'object' then raise exception 'Invalid debt settlement: expected a split object.' using errcode='22023';end if;
   if not(p_applied ?& array['principal_ore','fees_ore','interest_ore']) or exists(select 1 from jsonb_object_keys(p_applied) k where k not in ('principal_ore','fees_ore','interest_ore')) then raise exception 'Invalid debt settlement: provide all three split amounts.' using errcode='22023';end if;
   principal:=private.obligation_amount(p_applied->'principal_ore'); fees:=private.obligation_amount(p_applied->'fees_ore'); interest:=private.obligation_amount(p_applied->'interest_ore');
   if principal is null or fees is null or interest is null or least(principal,fees,interest)<0 or principal+fees+interest<>t.amount_ore then raise exception 'Invalid debt settlement: split must sum to the payment.' using errcode='22023';end if;
   if d.remaining_principal_ore is not null and (principal>d.remaining_principal_ore or fees>d.remaining_fees_ore or interest>d.remaining_interest_ore) then raise exception 'Invalid debt settlement: split exceeds remaining components.' using errcode='22023';end if;
 elsif d.remaining_principal_ore is not null then warning:='Component split cleared: payment allocation not supplied.';end if;
 prior:=to_jsonb(d)-'metadata';
 perform set_config('money_monkeys.accountant_bulk','on',true);
 insert into public.debt_payments(user_id,debt_id,transaction_id,paid_on,amount_ore,applied_principal_ore,applied_fees_ore,applied_interest_ore,kind,note,created_by)
 values(u,d.id,t.id,t.transaction_date,t.amount_ore,principal,fees,interest,p_kind,p_rationale,'grok') returning * into p;
 update public.debts set remaining_balance_ore=left_ore,
   remaining_principal_ore=d.remaining_principal_ore-principal,remaining_fees_ore=d.remaining_fees_ore-fees,remaining_interest_ore=d.remaining_interest_ore-interest,
   status=case when left_ore=0 then 'settled' else d.status end,
   next_payment_state=case when left_ore=0 then 'none_due' else d.next_payment_state end,
   next_payment_date=case when left_ore=0 then null else d.next_payment_date end,
   next_payment_ore=case when left_ore=0 then null else d.next_payment_ore end
 where id=d.id and user_id=u returning * into d;
 insert into public.accountant_changes(user_id,entity_type,entity_id,before_data,after_data,rationale,evidence_ref,created_by)
 values(u,'debts',d.id,prior,(to_jsonb(d)-'metadata')||jsonb_build_object('payment',to_jsonb(p)),p_rationale,d.evidence_ref,'grok');
 perform set_config('money_monkeys.accountant_bulk','off',true);
 return jsonb_build_object('payment',to_jsonb(p),'debt',to_jsonb(d),'warning',warning,'idempotent',false);
end $$;

create function public.settle_bill_with_transaction(p_bill_id uuid,p_transaction_id uuid,p_rationale text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare u uuid:=auth.uid(); b public.bills%rowtype; t public.transactions%rowtype; prior jsonb; paid numeric;
begin
 if u is null then raise exception 'Authentication required.' using errcode='42501';end if;
 if coalesce(length(btrim(p_rationale)),0) not between 1 and 2000 then raise exception 'Invalid bill settlement: rationale required.' using errcode='22023';end if;
 perform pg_advisory_xact_lock(hashtextextended(u::text,2101));
 perform pg_advisory_xact_lock(hashtextextended(u::text||':accountant-changes',0));
 select * into b from public.bills where user_id=u and id=p_bill_id for update;
 if b.id is null or b.recurrence<>'none' or b.status='cancelled' then raise exception 'Invalid bill settlement: expected an owned one-off bill.' using errcode='22023';end if;
 select * into t from public.transactions where user_id=u and id=p_transaction_id for update;
 if t.bill_id=b.id and t.occurrence_date=b.due_date then return jsonb_build_object('bill',to_jsonb(b),'transaction_id',t.id,'idempotent',true);end if;
 if b.status='paid' then raise exception 'Invalid bill settlement: bill already paid.' using errcode='22023';end if;
 t:=private.debt_settlement_transaction(u,p_transaction_id);
 prior:=to_jsonb(b)-'metadata';
 perform set_config('money_monkeys.accountant_bulk','on',true);
 update public.transactions set bill_id=b.id,occurrence_date=b.due_date where id=t.id and user_id=u;
 select coalesce(sum(amount_ore),0) into paid from public.transactions where user_id=u and bill_id=b.id and occurrence_date=b.due_date;
 if paid>=b.amount_ore then update public.bills set status='paid' where id=b.id and user_id=u returning * into b;end if;
 insert into public.accountant_changes(user_id,entity_type,entity_id,before_data,after_data,rationale,evidence_ref,created_by)
 values(u,'bills',b.id,prior,(to_jsonb(b)-'metadata')||jsonb_build_object('transaction_id',t.id,'paid_ore',paid),p_rationale,'Transaction '||t.id::text,'grok');
 perform set_config('money_monkeys.accountant_bulk','off',true);
 return jsonb_build_object('bill',to_jsonb(b),'transaction_id',t.id,'paid_ore',paid,'idempotent',false);
end $$;
revoke all on function public.apply_debt_changes(jsonb),public.settle_debt_with_transaction(uuid,uuid,text,text,jsonb),public.settle_bill_with_transaction(uuid,uuid,text) from public,anon,authenticated;
grant execute on function public.apply_debt_changes(jsonb),public.settle_debt_with_transaction(uuid,uuid,text,text,jsonb),public.settle_bill_with_transaction(uuid,uuid,text) to authenticated;
commit;
