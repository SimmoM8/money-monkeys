begin;
create table public.obligations (
 id uuid primary key default gen_random_uuid(), user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
 kind text not null check(kind in ('klarna_monthly_invoice','klarna_pay_now','klarna_payment_plan','ignore')),
 status text not null check(status in ('open','partial','settled','ignored')),
 period_start date, period_end date, charge_date date,
 total_ore bigint not null check(total_ore between 0 and 9007199254740991),
 currency text not null default 'SEK' check(currency='SEK'),
 created_by text not null check(created_by in ('grok','user')),
 note text not null check(length(btrim(note)) between 1 and 2000),
 ignore_reason text check(length(btrim(ignore_reason)) between 1 and 2000),
 created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
 unique(id,user_id),
 check(period_start is null or period_end is null or period_start<=period_end),
 check(kind<>'klarna_monthly_invoice' or (period_start is not null and period_end is not null)),
 check((kind='ignore' and status='ignored' and total_ore=0 and ignore_reason is not null) or (kind<>'ignore' and status<>'ignored' and total_ore>0))
);
create unique index obligations_invoice_period_idx on public.obligations(user_id,period_start,period_end) where kind='klarna_monthly_invoice';
create table public.obligation_sources (
 id uuid primary key default gen_random_uuid(), user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
 obligation_id uuid not null, source_document_id uuid not null,
 role text not null check(role in ('primary','amendment','settlement_notice','supporting')),
 created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
 unique(id,user_id), unique(user_id,source_document_id), unique(obligation_id,source_document_id),
 foreign key(obligation_id,user_id) references public.obligations(id,user_id) on delete cascade,
 foreign key(source_document_id,user_id) references public.source_documents(id,user_id)
);
create unique index obligation_sources_primary_idx on public.obligation_sources(obligation_id) where role='primary';
create table public.obligation_lines (
 id uuid primary key default gen_random_uuid(), user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
 obligation_id uuid not null, kind text not null check(kind in ('purchase','fee','discount','shipping','interest','other')),
 merchant text not null check(length(btrim(merchant)) between 1 and 200),
 amount_ore bigint not null check(amount_ore between -9007199254740991 and 9007199254740991),
 order_date date, order_ref text check(length(btrim(order_ref)) between 1 and 200),
 note text not null default '' check(length(note)<=2000),
 created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
 unique(id,user_id), foreign key(obligation_id,user_id) references public.obligations(id,user_id) on delete cascade,
 check(kind='other' or (kind='discount' and amount_ore<=0) or (kind in ('purchase','fee','shipping','interest') and amount_ore>=0))
);
create unique index obligation_lines_order_ref_idx on public.obligation_lines(user_id,order_ref) where order_ref is not null;
create index obligation_lines_parent_idx on public.obligation_lines(user_id,obligation_id);
create table public.obligation_settlements (
 id uuid primary key default gen_random_uuid(), user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
 obligation_id uuid not null, transaction_id uuid not null,
 amount_ore bigint not null check(amount_ore between 1 and 9007199254740991),
 kind text not null check(kind in ('klarna_direct_charge','klarna_invoice_payment','klarna_instalment')),
 created_by text not null check(created_by in ('grok','user')),
 note text not null check(length(btrim(note)) between 1 and 2000),
 created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
 unique(id,user_id), unique(user_id,transaction_id),
 foreign key(obligation_id,user_id) references public.obligations(id,user_id) on delete cascade,
 foreign key(transaction_id,user_id) references public.transactions(id,user_id)
);
create index obligation_settlements_parent_idx on public.obligation_settlements(user_id,obligation_id);
-- Read-only direct access. The explicitly owner-bound RPC is the only write path.
do $$
declare t text;
begin
 foreach t in array array['obligations','obligation_sources','obligation_lines','obligation_settlements'] loop
   execute format('alter table public.%I enable row level security',t);
   execute format('revoke all on public.%I from public,anon,authenticated',t);
   execute format('grant select on public.%I to authenticated',t);
   execute format('create policy owner_read on public.%I for select to authenticated using ((select auth.uid()) = user_id)',t);
   execute format('create trigger touch_updated_at before update on public.%I for each row execute function private.touch_updated_at()',t);
 end loop;
end $$;
alter table public.transactions drop constraint transactions_accounting_role_check, drop constraint transactions_accounting_direction;
alter table public.transactions add constraint transactions_accounting_role_check check(accounting_role in ('spend','income','transfer','debt_repayment','refund','ignored_duplicate','settlement')),
 add constraint transactions_accounting_direction check(accounting_role is null or accounting_role in ('transfer','ignored_duplicate') or (direction='expense' and accounting_role in ('spend','debt_repayment','settlement')) or (direction='income' and accounting_role in ('income','refund')));
-- Prevent any other write path (including old clients, stale reconciliation plans and link triggers)
-- from creating or changing settlement roles independently of their confirmed evidence.
create function private.protect_obligation_settlement() returns trigger language plpgsql security definer set search_path='' as $$
declare s public.obligation_settlements%rowtype;
begin
 if tg_op='INSERT' then
   if new.accounting_role='settlement' then raise exception 'Settlement requires an obligation.';end if;
   return new;
 end if;
 select * into s from public.obligation_settlements where user_id=old.user_id and transaction_id=old.id;
 if tg_op='DELETE' then
   if pg_trigger_depth()=1 and (found or old.accounting_role='settlement') then raise exception 'Settlement evidence cannot be deleted.';end if;
   return old;
 end if;
 if found then
   if new.accounting_role is distinct from 'settlement' or new.accounting_role_source is distinct from s.created_by
      or new.reconciliation_pending or new.reconciliation_link_id is not null or new.liability_account_id is not null or new.liability_delta_ore<>0
      or new.id<>old.id or new.user_id<>old.user_id or new.amount_ore<>s.amount_ore or new.direction<>'expense'
      or new.bill_id is not null or new.bank_account_id is distinct from old.bank_account_id or new.transaction_date<>old.transaction_date
      or new.external_id is distinct from old.external_id then raise exception 'Settlement accounting is immutable.';end if;
 elsif old.accounting_role='settlement' or new.accounting_role='settlement' then raise exception 'Settlement requires an obligation.';end if;
 return new;
end $$;
create trigger protect_obligation_settlement before insert or update or delete on public.transactions for each row execute function private.protect_obligation_settlement();
create function private.protect_obligation_links() returns trigger language plpgsql security definer set search_path='' as $$
begin
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(new.user_id::text,2101));
 if new.status='confirmed' and exists(select 1 from public.obligation_settlements s where s.user_id=new.user_id and s.transaction_id=any(new.source_ids||new.target_ids||new.mirror_ids))
 then raise exception 'Settlement already belongs to an obligation.';end if;
 return new;
end $$;
create trigger protect_obligation_links before insert or update on public.transaction_links for each row execute function private.protect_obligation_links();
create function private.obligation_amount(value jsonb) returns bigint language plpgsql immutable set search_path='' as $$
declare n numeric;
begin
 if jsonb_typeof(value) not in ('number','string') or value is null or (jsonb_typeof(value)='string' and (value#>>'{}') !~ '^-?[0-9]+) then raise exception 'Amounts must be integer öre.' using errcode='22023';end if;
 begin n:=(value#>>'{}')::numeric; exception when others then raise exception 'Amounts must be integer öre.' using errcode='22023';end;
 if n is null or n<>trunc(n) or n not between -9007199254740991 and 9007199254740991 then raise exception 'Amounts must be integer öre.' using errcode='22023';end if;
 return n::bigint;
end $$;
-- One transaction, owner identity from verified JWT only. Definer is limited to this write contract;
-- tables have no direct authenticated write grants. All lookups/writes are explicitly owner scoped.
create function public.upsert_obligation(p_obligation jsonb) returns jsonb language plpgsql security definer set search_path='' as $$
declare
 u uuid:=auth.uid(); oid uuid; old_obligation public.obligations%rowtype; o public.obligations%rowtype;
 item jsonb; line record; doc uuid; tx public.transactions%rowtype; s public.obligation_settlements%rowtype;
 line_sum numeric:=0; paid_sum numeric:=0; source_ids uuid[]:='{}'; payment_ids uuid[]:='{}'; refs text[]:='{}';
 primary_count integer:=0; n bigint; line_occurrence integer; existing_count integer;
begin
 if u is null or auth.role() is distinct from 'authenticated' then raise exception 'Authentication required.' using errcode='42501';end if;
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(u::text,2101));
 if jsonb_typeof(p_obligation) is distinct from 'object' or jsonb_typeof(p_obligation->'sources') is distinct from 'array' or jsonb_typeof(p_obligation->'lines') is distinct from 'array' or jsonb_typeof(p_obligation->'settlements') is distinct from 'array' then raise exception 'Invalid obligation.' using errcode='22023';end if;
 if jsonb_array_length(p_obligation->'sources') not between 1 and 1000 or jsonb_array_length(p_obligation->'lines')>1000 or jsonb_array_length(p_obligation->'settlements')>1000 then raise exception 'Invalid obligation.' using errcode='22023';end if;
 oid:=nullif(p_obligation->>'obligation_id','')::uuid;
 o.kind:=p_obligation->>'kind';o.status:=p_obligation->>'status';o.currency:=coalesce(p_obligation->>'currency','SEK');
 o.total_ore:=private.obligation_amount(p_obligation->'total_ore');o.note:=p_obligation->>'note';o.ignore_reason:=p_obligation->>'ignore_reason';
 o.period_start:=(p_obligation->>'period_start')::date;o.period_end:=(p_obligation->>'period_end')::date;o.charge_date:=(p_obligation->>'charge_date')::date;
 if o.currency<>'SEK' or (p_obligation ? 'currency' and p_obligation->>'currency' is distinct from 'SEK') then raise exception 'Currency must be SEK.' using errcode='22023';end if;
 if jsonb_typeof(p_obligation->'note') is distinct from 'string' or o.note is null or length(btrim(o.note)) not between 1 and 2000 then raise exception 'Obligation note is required.' using errcode='22023';end if;
 if o.kind is null or o.kind not in ('klarna_monthly_invoice','klarna_pay_now','klarna_payment_plan','ignore') or o.status is null or o.status not in ('open','partial','settled','ignored') then raise exception 'Invalid obligation.' using errcode='22023';end if;
 if (o.period_start>o.period_end) or (o.kind='klarna_monthly_invoice' and (o.period_start is null or o.period_end is null)) or not coalesce(isfinite(o.period_start),true) or not coalesce(isfinite(o.period_end),true) or not coalesce(isfinite(o.charge_date),true) then raise exception 'Invalid invoice period.' using errcode='22023';end if;
 if oid is not null then
   select * into old_obligation from public.obligations where user_id=u and id=oid for update;
   if not found then raise exception 'Obligation not found.' using errcode='22023';end if;
   if old_obligation.kind<>o.kind or old_obligation.period_start is distinct from o.period_start or old_obligation.period_end is distinct from o.period_end then raise exception 'Invalid obligation.' using errcode='22023';end if;
 end if;
 if o.kind='klarna_monthly_invoice' and exists(select 1 from public.obligations b where b.user_id=u and b.kind=o.kind and b.period_start=o.period_start and b.period_end=o.period_end and b.id is distinct from oid) then raise exception 'Invoice period already exists.' using errcode='22023';end if;
 for item in select value from jsonb_array_elements(p_obligation->'sources') loop
   if item->>'role' is null or item->>'role' not in ('primary','amendment','settlement_notice','supporting') then raise exception 'Invalid obligation.' using errcode='22023';end if;
   select id into doc from public.source_documents where user_id=u and provider='outlook_email' and provider_message_id=item->>'message_id';
   if not found then raise exception 'Source document not ingested.' using errcode='22023';end if;
   if doc=any(source_ids) or exists(select 1 from public.obligation_sources where user_id=u and source_document_id=doc and obligation_id is distinct from oid) then raise exception 'Source document already used.' using errcode='22023';end if;
   if exists(select 1 from public.obligation_sources where user_id=u and source_document_id=doc and role<>item->>'role') then raise exception 'Existing sources, lines and settlements must be retained.' using errcode='22023';end if;
   source_ids:=array_append(source_ids,doc);
   if item->>'role'='primary' then primary_count:=primary_count+1;end if;
 end loop;
 if (o.kind<>'ignore' and primary_count<>1) or primary_count>1 then raise exception 'Exactly one primary source is required.' using errcode='22023';end if;
 for item in select value from jsonb_array_elements(p_obligation->'lines') loop
   n:=private.obligation_amount(item->'amount_ore');line_sum:=line_sum+n;
   if item->>'kind' is null or item->>'kind' not in ('purchase','fee','discount','shipping','interest','other') or jsonb_typeof(item->'merchant') is distinct from 'string' or item->>'merchant' is null or length(btrim(item->>'merchant')) not between 1 and 200 or (item->>'kind'='discount' and n>0) or (item->>'kind' in ('purchase','fee','shipping','interest') and n<0) then raise exception 'Invalid obligation.' using errcode='22023';end if;
   if item->>'order_ref' is not null then
     if item->>'order_ref'=any(refs) or exists(select 1 from public.obligation_lines where user_id=u and order_ref=item->>'order_ref' and obligation_id is distinct from oid) then raise exception 'Order reference already used.' using errcode='22023';end if;
     refs:=array_append(refs,item->>'order_ref');
   end if;
 end loop;
 for item in select value from jsonb_array_elements(p_obligation->'settlements') order by value->>'transaction_id' loop
   n:=private.obligation_amount(item->'amount_ore');
   if item->>'kind' is null or item->>'kind' not in ('klarna_direct_charge','klarna_invoice_payment','klarna_instalment') then raise exception 'Invalid settlement kind.' using errcode='22023';end if;
   select * into tx from public.transactions where user_id=u and id=(item->>'transaction_id')::uuid for update;
   if not found or tx.bank_account_id is null then raise exception 'Bank transaction not found.' using errcode='22023';end if;
   if tx.direction<>'expense' then raise exception 'Settlement must be an expense.' using errcode='22023';end if;
   if n<=0 or n<>tx.amount_ore then raise exception 'Settlement amount must equal the bank transaction amount.' using errcode='22023';end if;
   if tx.reconciliation_link_id is not null or tx.liability_account_id is not null or tx.bill_id is not null or tx.accounting_role='ignored_duplicate' then raise exception 'Reverse the existing bank reconciliation link before settling.' using errcode='22023';end if;
   select * into s from public.obligation_settlements where user_id=u and transaction_id=tx.id;
   if tx.id=any(payment_ids) or (found and s.obligation_id is distinct from oid) then raise exception 'Bank transaction already settled.' using errcode='22023';end if;
   if found and s.kind<>item->>'kind' then raise exception 'Existing sources, lines and settlements must be retained.' using errcode='22023';end if;
   payment_ids:=array_append(payment_ids,tx.id);paid_sum:=paid_sum+n;
 end loop;
 if o.kind='ignore' then
   if o.status<>'ignored' or o.total_ore<>0 or o.ignore_reason is null or length(btrim(o.ignore_reason)) not between 1 and 2000 or jsonb_array_length(p_obligation->'lines')<>0 or cardinality(payment_ids)<>0 then raise exception 'An ignore obligation cannot have lines, settlements or a total.' using errcode='22023';end if;
 else
   if o.status='ignored' or o.total_ore<=0 then raise exception 'Invalid obligation.' using errcode='22023';end if;
   if line_sum<>o.total_ore then raise exception 'Line amounts must equal the obligation total.' using errcode='22023';end if;
   if not (o.status='open' and paid_sum=0 or o.status='partial' and paid_sum>0 and paid_sum<o.total_ore or o.status='settled' and paid_sum=o.total_ore) then raise exception 'Settlement totals do not match status.' using errcode='22023';end if;
 end if;
 if oid is not null and (exists(select 1 from public.obligation_sources where user_id=u and obligation_id=oid and not(source_document_id=any(source_ids))) or exists(select 1 from public.obligation_settlements where user_id=u and obligation_id=oid and not(transaction_id=any(payment_ids)))) then raise exception 'Existing sources, lines and settlements must be retained.' using errcode='22023';end if;
 -- Preserve previously stored lines as a multiset. Amendments may append, not silently rewrite.
 if oid is not null then
   for line in select kind,merchant,amount_ore,order_date,order_ref,note,count(*) n from public.obligation_lines where user_id=u and obligation_id=oid group by kind,merchant,amount_ore,order_date,order_ref,note loop
     select count(*) into existing_count from jsonb_array_elements(p_obligation->'lines') x
     where x->>'kind'=line.kind and x->>'merchant'=line.merchant and private.obligation_amount(x->'amount_ore')=line.amount_ore and (x->>'order_date')::date is not distinct from line.order_date and x->>'order_ref' is not distinct from line.order_ref and coalesce(x->>'note','')=line.note;
     if existing_count<line.n then raise exception 'Existing sources, lines and settlements must be retained.' using errcode='22023';end if;
   end loop;
 end if;
 if oid is null then
   insert into public.obligations(user_id,kind,status,period_start,period_end,charge_date,total_ore,currency,created_by,note,ignore_reason)
   values(u,o.kind,o.status,o.period_start,o.period_end,o.charge_date,o.total_ore,'SEK','grok',o.note,o.ignore_reason) returning id into oid;
 else
   update public.obligations set status=o.status,charge_date=o.charge_date,total_ore=o.total_ore,note=o.note,ignore_reason=o.ignore_reason
   where id=oid and user_id=u and (status,charge_date,total_ore,note,ignore_reason) is distinct from (o.status,o.charge_date,o.total_ore,o.note,o.ignore_reason);
 end if;
 insert into public.obligation_sources(user_id,obligation_id,source_document_id,role)
 select u,oid,d.id,x->>'role' from jsonb_array_elements(p_obligation->'sources') x join public.source_documents d on d.user_id=u and d.provider='outlook_email' and d.provider_message_id=x->>'message_id'
 on conflict(user_id,source_document_id) do nothing;
 for line in select x->>'kind' kind,x->>'merchant' merchant,private.obligation_amount(x->'amount_ore') amount_ore,(x->>'order_date')::date order_date,x->>'order_ref' order_ref,coalesce(x->>'note','') note,count(*) n from jsonb_array_elements(p_obligation->'lines') x group by 1,2,3,4,5,6 loop
   select count(*) into existing_count from public.obligation_lines l where l.user_id=u and l.obligation_id=oid and (l.kind,l.merchant,l.amount_ore,l.order_date,l.order_ref,l.note) is not distinct from (line.kind,line.merchant,line.amount_ore,line.order_date,line.order_ref,line.note);
   for line_occurrence in existing_count+1..line.n loop
     insert into public.obligation_lines(user_id,obligation_id,kind,merchant,amount_ore,order_date,order_ref,note) values(u,oid,line.kind,line.merchant,line.amount_ore,line.order_date,line.order_ref,line.note);
   end loop;
 end loop;
 insert into public.obligation_settlements(user_id,obligation_id,transaction_id,amount_ore,kind,created_by,note)
 select u,oid,(x->>'transaction_id')::uuid,private.obligation_amount(x->'amount_ore'),x->>'kind','grok',o.note from jsonb_array_elements(p_obligation->'settlements') x
 on conflict(user_id,transaction_id) do nothing;
 update public.transactions t set accounting_role='settlement',accounting_role_source=s2.created_by,reconciliation_pending=false
 from public.obligation_settlements s2 where t.user_id=u and s2.user_id=u and s2.obligation_id=oid and t.id=s2.transaction_id and (t.accounting_role is distinct from 'settlement' or t.reconciliation_pending);
 update public.review_items q set status='resolved',resolved_by='grok',resolution_notes='Settled by obligation '||oid::text||'.'
 where q.user_id=u and q.status='open' and q.type in ('unmatched_klarna_payment','klarna_possible_settlement') and cardinality(q.transaction_ids)>0
 and not exists(select 1 from unnest(q.transaction_ids) t(id) where not exists(select 1 from public.obligation_settlements s3 where s3.user_id=u and s3.transaction_id=t.id))
 and q.transaction_ids && payment_ids;
 update public.review_items q set status='resolved',resolved_by='grok',resolution_notes='Interpreted by obligation '||oid::text||'.'
 where q.user_id=u and q.status='open' and ((q.type='missing_klarna_invoice' and o.kind='klarna_monthly_invoice' and q.item_key='missing_klarna_invoice:'||o.period_start::text||':'||o.period_end::text)
 or (q.type='uninterpreted_source_document' and exists(select 1 from public.source_documents d where d.user_id=u and d.id=any(source_ids) and q.item_key='uninterpreted:'||d.provider_message_id)));
 return jsonb_build_object('id',oid,'status',o.status,'total_ore',o.total_ore,'settled_ore',paid_sum,'remaining_ore',o.total_ore-paid_sum);
end $$;
revoke all on function public.upsert_obligation(jsonb) from public,anon,authenticated;
grant execute on function public.upsert_obligation(jsonb) to authenticated;
-- A statement-consistent owner snapshot for totals, avoiding races between payment role and line reads.
create function public.obligation_accounting_snapshot() returns jsonb language sql stable security invoker set search_path='' as $$
 select jsonb_build_object(
 'obligations',coalesce((select jsonb_agg(to_jsonb(o) order by o.id) from public.obligations o where o.user_id=(select auth.uid())),'[]'::jsonb),
 'obligation_sources',coalesce((select jsonb_agg(to_jsonb(s) order by s.id) from public.obligation_sources s where s.user_id=(select auth.uid())),'[]'::jsonb),
 'obligation_lines',coalesce((select jsonb_agg(to_jsonb(l) order by l.id) from public.obligation_lines l where l.user_id=(select auth.uid())),'[]'::jsonb),
 'obligation_settlements',coalesce((select jsonb_agg(to_jsonb(s) order by s.id) from public.obligation_settlements s where s.user_id=(select auth.uid())),'[]'::jsonb),
 'transactions',coalesce((select jsonb_agg(to_jsonb(t) order by t.id) from public.transactions t where t.user_id=(select auth.uid())),'[]'::jsonb),
 'lines',coalesce((select jsonb_agg(jsonb_build_object('id',l.id,'obligation_id',l.obligation_id,'merchant',l.merchant,'amount_ore',l.amount_ore,
 'spend_date',coalesce(l.order_date,o.charge_date,o.period_end,(select (d.received_at at time zone 'Europe/Stockholm')::date from public.obligation_sources s join public.source_documents d on d.id=s.source_document_id and d.user_id=s.user_id where s.obligation_id=o.id and s.user_id=o.user_id order by (s.role='primary') desc,d.received_at,d.id limit 1))) order by l.id)
 from public.obligation_lines l join public.obligations o on o.id=l.obligation_id and o.user_id=l.user_id where l.user_id=(select auth.uid()) and o.status<>'ignored'),'[]'::jsonb))
$$;
revoke all on function public.obligation_accounting_snapshot() from public,anon,authenticated;
grant execute on function public.obligation_accounting_snapshot() to authenticated;
-- Recheck computed gaps under the same lock as upsert; stale completeness output cannot reopen resolved evidence.
create function public.refresh_obligation_reviews(p_reviews jsonb) returns jsonb language plpgsql security invoker set search_path='' as $$
declare u uuid:=auth.uid(); q record; key text; ids uuid[]; written integer:=0;
begin
 if u is null or auth.role() is distinct from 'authenticated' then raise exception 'Authentication required.' using errcode='42501';end if;
 if jsonb_typeof(p_reviews) is distinct from 'array' or jsonb_array_length(p_reviews)>200 then raise exception 'Invalid obligation.' using errcode='22023';end if;
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(u::text,2101));
 for q in select * from jsonb_to_recordset(p_reviews) as x(item_key text,type text,transaction_ids uuid[],question text,suggestion jsonb,blocking boolean) loop
   if q.type='missing_klarna_invoice' then
     if exists(select 1 from public.obligations o where o.user_id=u and o.kind='klarna_monthly_invoice' and o.period_start=(q.suggestion->>'period_start')::date and o.period_end=(q.suggestion->>'period_end')::date) then continue;end if;
   elsif q.type='uninterpreted_source_document' then
     if not exists(select 1 from public.source_documents d where d.user_id=u and d.id=(q.suggestion->>'source_document_id')::uuid and not exists(select 1 from public.obligation_sources s where s.user_id=u and s.source_document_id=d.id)) then continue;end if;
   elsif q.type in ('klarna_possible_settlement','unmatched_klarna_payment','klarna_refund_unmodelled') then
     if cardinality(q.transaction_ids)<>1 or not exists(select 1 from public.transactions t where t.user_id=u and t.id=q.transaction_ids[1] and t.accounting_role is distinct from 'settlement' and not exists(select 1 from public.obligation_settlements s where s.user_id=u and s.transaction_id=t.id)) then continue;end if;
     if q.type in ('klarna_possible_settlement','unmatched_klarna_payment') and exists(select 1 from public.review_items ri where ri.user_id=u and ri.type='unmatched_klarna_payment' and ri.status='open' and ri.transaction_ids @> q.transaction_ids) then continue;end if;
   else continue;
   end if;
   insert into public.review_items(user_id,item_key,type,transaction_ids,question,suggestion,blocking)
   values(u,q.item_key,q.type,q.transaction_ids,q.question,q.suggestion,q.blocking)
   on conflict(user_id,item_key) do nothing;
   -- Only reopen verified definite gaps. Preserve dismissed possible payments and refund decisions.
   if q.type in ('missing_klarna_invoice','uninterpreted_source_document','unmatched_klarna_payment') then
     update public.review_items set status='open',resolution_notes=null,resolved_by=null where user_id=u and item_key=q.item_key and type=q.type and status<>'open';
   end if;
   written:=written+1;
 end loop;
 return jsonb_build_object('checked',written);
end $$;
revoke all on function public.refresh_obligation_reviews(jsonb) from public,anon,authenticated;
grant execute on function public.refresh_obligation_reviews(jsonb) to authenticated;
-- A previously calculated bank reconciliation plan can arrive after an obligation was saved.
-- Covered gap reviews must stay resolved; no human resolution is overwritten.
create function private.protect_covered_review() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if new.status='open' and new.type in ('unmatched_klarna_payment','klarna_possible_settlement') and cardinality(new.transaction_ids)>0 and
 not exists(select 1 from unnest(new.transaction_ids) t(id) where not exists(select 1 from public.obligation_settlements s where s.user_id=new.user_id and s.transaction_id=t.id)) then
   new.status:='resolved';new.resolved_by:='auto';new.resolution_notes:='Covered by confirmed obligation settlements.';
 end if;
 return new;
end $$;
create trigger protect_covered_review before insert or update on public.review_items for each row execute function private.protect_covered_review();
commit;
) then raise exception 'Amounts must be integer öre.' using errcode='22023';end if;
 begin n:=(value#>>'{}')::numeric; exception when others then raise exception 'Amounts must be integer öre.' using errcode='22023';end;
 if n is null or n<>trunc(n) or n not between -9007199254740991 and 9007199254740991 then raise exception 'Amounts must be integer öre.' using errcode='22023';end if;
 return n::bigint;
end $$;
-- One transaction, owner identity from verified JWT only. Definer is limited to this write contract;
-- tables have no direct authenticated write grants. All lookups/writes are explicitly owner scoped.
create function public.upsert_obligation(p_obligation jsonb) returns jsonb language plpgsql security definer set search_path='' as $$
declare
 u uuid:=auth.uid(); oid uuid; old_obligation public.obligations%rowtype; o public.obligations%rowtype;
 item jsonb; line record; doc uuid; tx public.transactions%rowtype; s public.obligation_settlements%rowtype;
 line_sum numeric:=0; paid_sum numeric:=0; source_ids uuid[]:='{}'; payment_ids uuid[]:='{}'; refs text[]:='{}';
 primary_count integer:=0; n bigint; line_occurrence integer; existing_count integer;
begin
 if u is null or auth.role() is distinct from 'authenticated' then raise exception 'Authentication required.' using errcode='42501';end if;
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(u::text,2101));
 if jsonb_typeof(p_obligation) is distinct from 'object' or jsonb_typeof(p_obligation->'sources') is distinct from 'array' or jsonb_typeof(p_obligation->'lines') is distinct from 'array' or jsonb_typeof(p_obligation->'settlements') is distinct from 'array' then raise exception 'Invalid obligation.' using errcode='22023';end if;
 if jsonb_array_length(p_obligation->'sources') not between 1 and 1000 or jsonb_array_length(p_obligation->'lines')>1000 or jsonb_array_length(p_obligation->'settlements')>1000 then raise exception 'Invalid obligation.' using errcode='22023';end if;
 oid:=nullif(p_obligation->>'obligation_id','')::uuid;
 o.kind:=p_obligation->>'kind';o.status:=p_obligation->>'status';o.currency:=coalesce(p_obligation->>'currency','SEK');
 o.total_ore:=private.obligation_amount(p_obligation->'total_ore');o.note:=p_obligation->>'note';o.ignore_reason:=p_obligation->>'ignore_reason';
 o.period_start:=(p_obligation->>'period_start')::date;o.period_end:=(p_obligation->>'period_end')::date;o.charge_date:=(p_obligation->>'charge_date')::date;
 if o.currency<>'SEK' or (p_obligation ? 'currency' and p_obligation->>'currency' is distinct from 'SEK') then raise exception 'Currency must be SEK.' using errcode='22023';end if;
 if jsonb_typeof(p_obligation->'note') is distinct from 'string' or o.note is null or length(btrim(o.note)) not between 1 and 2000 then raise exception 'Obligation note is required.' using errcode='22023';end if;
 if o.kind is null or o.kind not in ('klarna_monthly_invoice','klarna_pay_now','klarna_payment_plan','ignore') or o.status is null or o.status not in ('open','partial','settled','ignored') then raise exception 'Invalid obligation.' using errcode='22023';end if;
 if (o.period_start>o.period_end) or (o.kind='klarna_monthly_invoice' and (o.period_start is null or o.period_end is null)) or not coalesce(isfinite(o.period_start),true) or not coalesce(isfinite(o.period_end),true) or not coalesce(isfinite(o.charge_date),true) then raise exception 'Invalid invoice period.' using errcode='22023';end if;
 if oid is not null then
   select * into old_obligation from public.obligations where user_id=u and id=oid for update;
   if not found then raise exception 'Obligation not found.' using errcode='22023';end if;
   if old_obligation.kind<>o.kind or old_obligation.period_start is distinct from o.period_start or old_obligation.period_end is distinct from o.period_end then raise exception 'Invalid obligation.' using errcode='22023';end if;
 end if;
 if o.kind='klarna_monthly_invoice' and exists(select 1 from public.obligations b where b.user_id=u and b.kind=o.kind and b.period_start=o.period_start and b.period_end=o.period_end and b.id is distinct from oid) then raise exception 'Invoice period already exists.' using errcode='22023';end if;
 for item in select value from jsonb_array_elements(p_obligation->'sources') loop
   if item->>'role' is null or item->>'role' not in ('primary','amendment','settlement_notice','supporting') then raise exception 'Invalid obligation.' using errcode='22023';end if;
   select id into doc from public.source_documents where user_id=u and provider='outlook_email' and provider_message_id=item->>'message_id';
   if not found then raise exception 'Source document not ingested.' using errcode='22023';end if;
   if doc=any(source_ids) or exists(select 1 from public.obligation_sources where user_id=u and source_document_id=doc and obligation_id is distinct from oid) then raise exception 'Source document already used.' using errcode='22023';end if;
   if exists(select 1 from public.obligation_sources where user_id=u and source_document_id=doc and role<>item->>'role') then raise exception 'Existing sources, lines and settlements must be retained.' using errcode='22023';end if;
   source_ids:=array_append(source_ids,doc);
   if item->>'role'='primary' then primary_count:=primary_count+1;end if;
 end loop;
 if (o.kind<>'ignore' and primary_count<>1) or primary_count>1 then raise exception 'Exactly one primary source is required.' using errcode='22023';end if;
 for item in select value from jsonb_array_elements(p_obligation->'lines') loop
   n:=private.obligation_amount(item->'amount_ore');line_sum:=line_sum+n;
   if item->>'kind' is null or item->>'kind' not in ('purchase','fee','discount','shipping','interest','other') or jsonb_typeof(item->'merchant') is distinct from 'string' or item->>'merchant' is null or length(btrim(item->>'merchant')) not between 1 and 200 or (item->>'kind'='discount' and n>0) or (item->>'kind' in ('purchase','fee','shipping','interest') and n<0) then raise exception 'Invalid obligation.' using errcode='22023';end if;
   if item->>'order_ref' is not null then
     if item->>'order_ref'=any(refs) or exists(select 1 from public.obligation_lines where user_id=u and order_ref=item->>'order_ref' and obligation_id is distinct from oid) then raise exception 'Order reference already used.' using errcode='22023';end if;
     refs:=array_append(refs,item->>'order_ref');
   end if;
 end loop;
 for item in select value from jsonb_array_elements(p_obligation->'settlements') order by value->>'transaction_id' loop
   n:=private.obligation_amount(item->'amount_ore');
   if item->>'kind' is null or item->>'kind' not in ('klarna_direct_charge','klarna_invoice_payment','klarna_instalment') then raise exception 'Invalid settlement kind.' using errcode='22023';end if;
   select * into tx from public.transactions where user_id=u and id=(item->>'transaction_id')::uuid for update;
   if not found or tx.bank_account_id is null then raise exception 'Bank transaction not found.' using errcode='22023';end if;
   if tx.direction<>'expense' then raise exception 'Settlement must be an expense.' using errcode='22023';end if;
   if n<=0 or n<>tx.amount_ore then raise exception 'Settlement amount must equal the bank transaction amount.' using errcode='22023';end if;
   if tx.reconciliation_link_id is not null or tx.liability_account_id is not null or tx.bill_id is not null or tx.accounting_role='ignored_duplicate' then raise exception 'Reverse the existing bank reconciliation link before settling.' using errcode='22023';end if;
   select * into s from public.obligation_settlements where user_id=u and transaction_id=tx.id;
   if tx.id=any(payment_ids) or (found and s.obligation_id is distinct from oid) then raise exception 'Bank transaction already settled.' using errcode='22023';end if;
   if found and s.kind<>item->>'kind' then raise exception 'Existing sources, lines and settlements must be retained.' using errcode='22023';end if;
   payment_ids:=array_append(payment_ids,tx.id);paid_sum:=paid_sum+n;
 end loop;
 if o.kind='ignore' then
   if o.status<>'ignored' or o.total_ore<>0 or o.ignore_reason is null or length(btrim(o.ignore_reason)) not between 1 and 2000 or jsonb_array_length(p_obligation->'lines')<>0 or cardinality(payment_ids)<>0 then raise exception 'An ignore obligation cannot have lines, settlements or a total.' using errcode='22023';end if;
 else
   if o.status='ignored' or o.total_ore<=0 then raise exception 'Invalid obligation.' using errcode='22023';end if;
   if line_sum<>o.total_ore then raise exception 'Line amounts must equal the obligation total.' using errcode='22023';end if;
   if not (o.status='open' and paid_sum=0 or o.status='partial' and paid_sum>0 and paid_sum<o.total_ore or o.status='settled' and paid_sum=o.total_ore) then raise exception 'Settlement totals do not match status.' using errcode='22023';end if;
 end if;
 if oid is not null and (exists(select 1 from public.obligation_sources where user_id=u and obligation_id=oid and not(source_document_id=any(source_ids))) or exists(select 1 from public.obligation_settlements where user_id=u and obligation_id=oid and not(transaction_id=any(payment_ids)))) then raise exception 'Existing sources, lines and settlements must be retained.' using errcode='22023';end if;
 -- Preserve previously stored lines as a multiset. Amendments may append, not silently rewrite.
 if oid is not null then
   for line in select kind,merchant,amount_ore,order_date,order_ref,note,count(*) n from public.obligation_lines where user_id=u and obligation_id=oid group by kind,merchant,amount_ore,order_date,order_ref,note loop
     select count(*) into existing_count from jsonb_array_elements(p_obligation->'lines') x
     where x->>'kind'=line.kind and x->>'merchant'=line.merchant and private.obligation_amount(x->'amount_ore')=line.amount_ore and (x->>'order_date')::date is not distinct from line.order_date and x->>'order_ref' is not distinct from line.order_ref and coalesce(x->>'note','')=line.note;
     if existing_count<line.n then raise exception 'Existing sources, lines and settlements must be retained.' using errcode='22023';end if;
   end loop;
 end if;
 if oid is null then
   insert into public.obligations(user_id,kind,status,period_start,period_end,charge_date,total_ore,currency,created_by,note,ignore_reason)
   values(u,o.kind,o.status,o.period_start,o.period_end,o.charge_date,o.total_ore,'SEK','grok',o.note,o.ignore_reason) returning id into oid;
 else
   update public.obligations set status=o.status,charge_date=o.charge_date,total_ore=o.total_ore,note=o.note,ignore_reason=o.ignore_reason
   where id=oid and user_id=u and (status,charge_date,total_ore,note,ignore_reason) is distinct from (o.status,o.charge_date,o.total_ore,o.note,o.ignore_reason);
 end if;
 insert into public.obligation_sources(user_id,obligation_id,source_document_id,role)
 select u,oid,d.id,x->>'role' from jsonb_array_elements(p_obligation->'sources') x join public.source_documents d on d.user_id=u and d.provider='outlook_email' and d.provider_message_id=x->>'message_id'
 on conflict(user_id,source_document_id) do nothing;
 for line in select x->>'kind' kind,x->>'merchant' merchant,private.obligation_amount(x->'amount_ore') amount_ore,(x->>'order_date')::date order_date,x->>'order_ref' order_ref,coalesce(x->>'note','') note,count(*) n from jsonb_array_elements(p_obligation->'lines') x group by 1,2,3,4,5,6 loop
   select count(*) into existing_count from public.obligation_lines l where l.user_id=u and l.obligation_id=oid and (l.kind,l.merchant,l.amount_ore,l.order_date,l.order_ref,l.note) is not distinct from (line.kind,line.merchant,line.amount_ore,line.order_date,line.order_ref,line.note);
   for line_occurrence in existing_count+1..line.n loop
     insert into public.obligation_lines(user_id,obligation_id,kind,merchant,amount_ore,order_date,order_ref,note) values(u,oid,line.kind,line.merchant,line.amount_ore,line.order_date,line.order_ref,line.note);
   end loop;
 end loop;
 insert into public.obligation_settlements(user_id,obligation_id,transaction_id,amount_ore,kind,created_by,note)
 select u,oid,(x->>'transaction_id')::uuid,private.obligation_amount(x->'amount_ore'),x->>'kind','grok',o.note from jsonb_array_elements(p_obligation->'settlements') x
 on conflict(user_id,transaction_id) do nothing;
 update public.transactions t set accounting_role='settlement',accounting_role_source=s2.created_by,reconciliation_pending=false
 from public.obligation_settlements s2 where t.user_id=u and s2.user_id=u and s2.obligation_id=oid and t.id=s2.transaction_id and (t.accounting_role is distinct from 'settlement' or t.reconciliation_pending);
 update public.review_items q set status='resolved',resolved_by='grok',resolution_notes='Settled by obligation '||oid::text||'.'
 where q.user_id=u and q.status='open' and q.type in ('unmatched_klarna_payment','klarna_possible_settlement') and cardinality(q.transaction_ids)>0
 and not exists(select 1 from unnest(q.transaction_ids) t(id) where not exists(select 1 from public.obligation_settlements s3 where s3.user_id=u and s3.transaction_id=t.id))
 and q.transaction_ids && payment_ids;
 update public.review_items q set status='resolved',resolved_by='grok',resolution_notes='Interpreted by obligation '||oid::text||'.'
 where q.user_id=u and q.status='open' and ((q.type='missing_klarna_invoice' and o.kind='klarna_monthly_invoice' and q.item_key='missing_klarna_invoice:'||o.period_start::text||':'||o.period_end::text)
 or (q.type='uninterpreted_source_document' and exists(select 1 from public.source_documents d where d.user_id=u and d.id=any(source_ids) and q.item_key='uninterpreted:'||d.provider_message_id)));
 return jsonb_build_object('id',oid,'status',o.status,'total_ore',o.total_ore,'settled_ore',paid_sum,'remaining_ore',o.total_ore-paid_sum);
end $$;
revoke all on function public.upsert_obligation(jsonb) from public,anon,authenticated;
grant execute on function public.upsert_obligation(jsonb) to authenticated;
-- A statement-consistent owner snapshot for totals, avoiding races between payment role and line reads.
create function public.obligation_accounting_snapshot() returns jsonb language sql stable security invoker set search_path='' as $$
 select jsonb_build_object(
 'obligations',coalesce((select jsonb_agg(to_jsonb(o) order by o.id) from public.obligations o where o.user_id=(select auth.uid())),'[]'::jsonb),
 'obligation_sources',coalesce((select jsonb_agg(to_jsonb(s) order by s.id) from public.obligation_sources s where s.user_id=(select auth.uid())),'[]'::jsonb),
 'obligation_lines',coalesce((select jsonb_agg(to_jsonb(l) order by l.id) from public.obligation_lines l where l.user_id=(select auth.uid())),'[]'::jsonb),
 'obligation_settlements',coalesce((select jsonb_agg(to_jsonb(s) order by s.id) from public.obligation_settlements s where s.user_id=(select auth.uid())),'[]'::jsonb),
 'transactions',coalesce((select jsonb_agg(to_jsonb(t) order by t.id) from public.transactions t where t.user_id=(select auth.uid())),'[]'::jsonb),
 'lines',coalesce((select jsonb_agg(jsonb_build_object('id',l.id,'obligation_id',l.obligation_id,'merchant',l.merchant,'amount_ore',l.amount_ore,
 'spend_date',coalesce(l.order_date,o.charge_date,o.period_end,(select (d.received_at at time zone 'Europe/Stockholm')::date from public.obligation_sources s join public.source_documents d on d.id=s.source_document_id and d.user_id=s.user_id where s.obligation_id=o.id and s.user_id=o.user_id order by (s.role='primary') desc,d.received_at,d.id limit 1))) order by l.id)
 from public.obligation_lines l join public.obligations o on o.id=l.obligation_id and o.user_id=l.user_id where l.user_id=(select auth.uid()) and o.status<>'ignored'),'[]'::jsonb))
$$;
revoke all on function public.obligation_accounting_snapshot() from public,anon,authenticated;
grant execute on function public.obligation_accounting_snapshot() to authenticated;
-- Recheck computed gaps under the same lock as upsert; stale completeness output cannot reopen resolved evidence.
create function public.refresh_obligation_reviews(p_reviews jsonb) returns jsonb language plpgsql security invoker set search_path='' as $$
declare u uuid:=auth.uid(); q record; key text; ids uuid[]; written integer:=0;
begin
 if u is null or auth.role() is distinct from 'authenticated' then raise exception 'Authentication required.' using errcode='42501';end if;
 if jsonb_typeof(p_reviews) is distinct from 'array' or jsonb_array_length(p_reviews)>200 then raise exception 'Invalid obligation.' using errcode='22023';end if;
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(u::text,2101));
 for q in select * from jsonb_to_recordset(p_reviews) as x(item_key text,type text,transaction_ids uuid[],question text,suggestion jsonb,blocking boolean) loop
   if q.type='missing_klarna_invoice' then
     if exists(select 1 from public.obligations o where o.user_id=u and o.kind='klarna_monthly_invoice' and o.period_start=(q.suggestion->>'period_start')::date and o.period_end=(q.suggestion->>'period_end')::date) then continue;end if;
   elsif q.type='uninterpreted_source_document' then
     if not exists(select 1 from public.source_documents d where d.user_id=u and d.id=(q.suggestion->>'source_document_id')::uuid and not exists(select 1 from public.obligation_sources s where s.user_id=u and s.source_document_id=d.id)) then continue;end if;
   elsif q.type in ('klarna_possible_settlement','unmatched_klarna_payment','klarna_refund_unmodelled') then
     if cardinality(q.transaction_ids)<>1 or not exists(select 1 from public.transactions t where t.user_id=u and t.id=q.transaction_ids[1] and t.accounting_role is distinct from 'settlement' and not exists(select 1 from public.obligation_settlements s where s.user_id=u and s.transaction_id=t.id)) then continue;end if;
     if q.type in ('klarna_possible_settlement','unmatched_klarna_payment') and exists(select 1 from public.review_items ri where ri.user_id=u and ri.type='unmatched_klarna_payment' and ri.status='open' and ri.transaction_ids @> q.transaction_ids) then continue;end if;
   else continue;
   end if;
   insert into public.review_items(user_id,item_key,type,transaction_ids,question,suggestion,blocking)
   values(u,q.item_key,q.type,q.transaction_ids,q.question,q.suggestion,q.blocking)
   on conflict(user_id,item_key) do nothing;
   -- Only reopen verified definite gaps. Preserve dismissed possible payments and refund decisions.
   if q.type in ('missing_klarna_invoice','uninterpreted_source_document','unmatched_klarna_payment') then
     update public.review_items set status='open',resolution_notes=null,resolved_by=null where user_id=u and item_key=q.item_key and type=q.type and status<>'open';
   end if;
   written:=written+1;
 end loop;
 return jsonb_build_object('checked',written);
end $$;
revoke all on function public.refresh_obligation_reviews(jsonb) from public,anon,authenticated;
grant execute on function public.refresh_obligation_reviews(jsonb) to authenticated;
-- A previously calculated bank reconciliation plan can arrive after an obligation was saved.
-- Covered gap reviews must stay resolved; no human resolution is overwritten.
create function private.protect_covered_review() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if new.status='open' and new.type in ('unmatched_klarna_payment','klarna_possible_settlement') and cardinality(new.transaction_ids)>0 and
 not exists(select 1 from unnest(new.transaction_ids) t(id) where not exists(select 1 from public.obligation_settlements s where s.user_id=new.user_id and s.transaction_id=t.id)) then
   new.status:='resolved';new.resolved_by:='auto';new.resolution_notes:='Covered by confirmed obligation settlements.';
 end if;
 return new;
end $$;
create trigger protect_covered_review before insert or update on public.review_items for each row execute function private.protect_covered_review();
commit;
