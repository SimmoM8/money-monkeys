begin;
-- Revision 1 is the migrated baseline; no previously accepted line or source is deleted.
alter table public.obligations add column revision integer not null default 1 check(revision>0),
 add column rounding_delta_ore bigint not null default 0 check(rounding_delta_ore between -100 and 100);
alter table public.obligation_lines add column introduced_revision integer not null default 1 check(introduced_revision>0),
 add column superseded_revision integer check(superseded_revision>introduced_revision);
create table public.obligation_revisions (
 id uuid primary key default gen_random_uuid(), user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
 obligation_id uuid not null, revision integer not null check(revision>0),
 mode text not null check(mode in ('baseline','initial','append','replace')),
 total_ore bigint not null check(total_ore between 0 and 9007199254740991),
 rounding_delta_ore bigint not null check(rounding_delta_ore between -100 and 100),
 note text not null check(length(btrim(note)) between 1 and 2000),
 evidence_document_id uuid not null, source_document_ids uuid[] not null check(cardinality(source_document_ids)>0 and evidence_document_id=any(source_document_ids)),
 created_by text not null check(created_by in ('grok','user')),
 created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
 unique(id,user_id), unique(obligation_id,user_id,revision),
 foreign key(obligation_id,user_id) references public.obligations(id,user_id) on delete cascade,
 foreign key(evidence_document_id,user_id) references public.source_documents(id,user_id)
);
alter table public.obligation_revisions enable row level security;
revoke all on public.obligation_revisions from public,anon,authenticated;
grant select on public.obligation_revisions to authenticated;
create policy owner_read on public.obligation_revisions for select to authenticated using ((select auth.uid()) = user_id);
insert into public.obligation_revisions(user_id,obligation_id,revision,mode,total_ore,rounding_delta_ore,note,evidence_document_id,source_document_ids,created_by)
select o.user_id,o.id,1,'baseline',o.total_ore,0,o.note,
 (select s.source_document_id from public.obligation_sources s where s.user_id=o.user_id and s.obligation_id=o.id order by (s.role='primary') desc,s.created_at,s.id limit 1),
 (select array_agg(s.source_document_id order by s.id) from public.obligation_sources s where s.user_id=o.user_id and s.obligation_id=o.id),o.created_by
from public.obligations o;
alter table public.obligation_lines
 add foreign key(obligation_id,user_id,introduced_revision) references public.obligation_revisions(obligation_id,user_id,revision) deferrable initially deferred,
 add foreign key(obligation_id,user_id,superseded_revision) references public.obligation_revisions(obligation_id,user_id,revision) deferrable initially deferred;
-- Active uniqueness permits a replacement to retain the same order ref. The owner-locked RPC
-- still rejects reuse on any other obligation, including its superseded history.
drop index public.obligation_lines_order_ref_idx;
create unique index obligation_lines_order_ref_idx on public.obligation_lines(user_id,order_ref) where order_ref is not null and superseded_revision is null;
create index obligation_lines_historical_ref_idx on public.obligation_lines(user_id,order_ref) where order_ref is not null;
create or replace function public.upsert_obligation(p_obligation jsonb) returns jsonb language plpgsql security definer set search_path='' as $$
declare
 u uuid:=auth.uid(); oid uuid; old_obligation public.obligations%rowtype; o public.obligations%rowtype;
 item jsonb; line record; doc uuid; tx public.transactions%rowtype; s public.obligation_settlements%rowtype;
 line_sum numeric:=0; paid_sum numeric:=0; source_ids uuid[]:='{}'; payment_ids uuid[]:='{}'; refs text[]:='{}';
 primary_count integer:=0; n bigint; line_occurrence integer; existing_count integer;
 replacing boolean:=false; expected bigint; next_revision integer; changed boolean; delta bigint;
 evidence_message text; evidence_id uuid;
begin
 if u is null or auth.role() is distinct from 'authenticated' then raise exception 'Authentication required.' using errcode='42501';end if;
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(u::text,2101));
 if jsonb_typeof(p_obligation) is distinct from 'object' or jsonb_typeof(p_obligation->'sources') is distinct from 'array' or jsonb_typeof(p_obligation->'lines') is distinct from 'array' or jsonb_typeof(p_obligation->'settlements') is distinct from 'array' then raise exception 'Invalid obligation.' using errcode='22023';end if;
 if jsonb_array_length(p_obligation->'sources') not between 1 and 1000 or jsonb_array_length(p_obligation->'lines')>1000 or jsonb_array_length(p_obligation->'settlements')>1000 then raise exception 'Invalid obligation.' using errcode='22023';end if;
 oid:=nullif(p_obligation->>'obligation_id','')::uuid;
 if p_obligation ? 'replace' and jsonb_typeof(p_obligation->'replace') is distinct from 'boolean' then raise exception 'Invalid obligation.' using errcode='22023';end if;
 replacing:=coalesce((p_obligation->>'replace')::boolean,false);
 if p_obligation->>'expected_revision' is not null then
   expected:=private.obligation_amount(p_obligation->'expected_revision');
   if expected not between 1 and 2147483647 then raise exception 'Invalid obligation revision.' using errcode='22023';end if;
 end if;
 if replacing and (oid is null or expected is null) then raise exception 'Replacement requires an obligation ID and expected revision.' using errcode='22023';end if;
 if not replacing and expected is not null then raise exception 'Expected revision requires replacement mode.' using errcode='22023';end if;
 evidence_message:=p_obligation->>'revision_source_message_id';
 if replacing and (evidence_message is null or length(btrim(evidence_message)) not between 1 and 1024) then raise exception 'Replacement requires cited revision evidence.' using errcode='22023';end if;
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
   if replacing and expected<>old_obligation.revision then raise exception 'Obligation revision changed. Reload and retry.' using errcode='22023';end if;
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
   if item->>'message_id'=evidence_message then evidence_id:=doc;end if;
   if item->>'role'='primary' then primary_count:=primary_count+1;end if;
 end loop;
 if evidence_message is not null and evidence_id is null then raise exception 'Replacement requires cited revision evidence.' using errcode='22023';end if;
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
   if line_sum<=0 or line_sum>9007199254740991 or abs(line_sum-o.total_ore)>100 then raise exception 'Line amounts must equal the obligation total.' using errcode='22023';end if;
   if not (o.status='open' and paid_sum=0 or o.status='partial' and paid_sum>0 and paid_sum<o.total_ore or o.status='settled' and paid_sum=o.total_ore) then raise exception 'Settlement totals do not match status.' using errcode='22023';end if;
 end if;
 if oid is not null and (exists(select 1 from public.obligation_sources where user_id=u and obligation_id=oid and not(source_document_id=any(source_ids))) or exists(select 1 from public.obligation_settlements where user_id=u and obligation_id=oid and not(transaction_id=any(payment_ids)))) then raise exception 'Existing sources, lines and settlements must be retained.' using errcode='22023';end if;
 -- Normal amendments retain the current active multiset. Replacements retain historical rows instead.
 if oid is not null and not replacing then
   for line in select kind,merchant,amount_ore,order_date,order_ref,note,count(*) n from public.obligation_lines where user_id=u and obligation_id=oid and superseded_revision is null group by kind,merchant,amount_ore,order_date,order_ref,note loop
     select count(*) into existing_count from jsonb_array_elements(p_obligation->'lines') x
     where x->>'kind'=line.kind and x->>'merchant'=line.merchant and private.obligation_amount(x->'amount_ore')=line.amount_ore and (x->>'order_date')::date is not distinct from line.order_date and x->>'order_ref' is not distinct from line.order_ref and coalesce(x->>'note','')=line.note;
     if existing_count<line.n then raise exception 'Existing sources, lines and settlements must be retained.' using errcode='22023';end if;
   end loop;
 end if;
 delta:=(o.total_ore-line_sum)::bigint;
 changed:=oid is null or replacing;
 if oid is not null and not changed then
   changed:=(old_obligation.status,old_obligation.charge_date,old_obligation.total_ore,old_obligation.note,old_obligation.ignore_reason,old_obligation.rounding_delta_ore)
     is distinct from (o.status,o.charge_date,o.total_ore,o.note,o.ignore_reason,delta)
     or (select count(*) from public.obligation_sources where user_id=u and obligation_id=oid)<>cardinality(source_ids)
     or (select count(*) from public.obligation_settlements where user_id=u and obligation_id=oid)<>cardinality(payment_ids)
     or (select count(*) from public.obligation_lines where user_id=u and obligation_id=oid and superseded_revision is null)<>jsonb_array_length(p_obligation->'lines');
 end if;
 next_revision:=case when oid is null then 1 when changed then old_obligation.revision+1 else old_obligation.revision end;
 if oid is null then
   insert into public.obligations(user_id,kind,status,period_start,period_end,charge_date,total_ore,currency,created_by,note,ignore_reason,revision,rounding_delta_ore)
   values(u,o.kind,o.status,o.period_start,o.period_end,o.charge_date,o.total_ore,'SEK','grok',o.note,o.ignore_reason,next_revision,delta) returning id into oid;
 else
   update public.obligations set status=o.status,charge_date=o.charge_date,total_ore=o.total_ore,note=o.note,ignore_reason=o.ignore_reason,revision=next_revision,rounding_delta_ore=delta
   where id=oid and user_id=u and changed;
 end if;
 insert into public.obligation_sources(user_id,obligation_id,source_document_id,role)
 select u,oid,d.id,x->>'role' from jsonb_array_elements(p_obligation->'sources') x join public.source_documents d on d.user_id=u and d.provider='outlook_email' and d.provider_message_id=x->>'message_id'
 on conflict(user_id,source_document_id) do nothing;
 if changed then
   if evidence_id is null then
     select source_document_id into evidence_id from public.obligation_sources where user_id=u and obligation_id=oid order by (role='primary') desc,created_at,id limit 1;
   end if;
   insert into public.obligation_revisions(user_id,obligation_id,revision,mode,total_ore,rounding_delta_ore,note,evidence_document_id,source_document_ids,created_by)
   values(u,oid,next_revision,case when old_obligation.id is null then 'initial' when replacing then 'replace' else 'append' end,o.total_ore,delta,o.note,evidence_id,source_ids,'grok');
 end if;
 if replacing then
   update public.obligation_lines set superseded_revision=next_revision where user_id=u and obligation_id=oid and superseded_revision is null;
 end if;
 for line in select x->>'kind' kind,x->>'merchant' merchant,private.obligation_amount(x->'amount_ore') amount_ore,(x->>'order_date')::date order_date,x->>'order_ref' order_ref,coalesce(x->>'note','') note,count(*) n from jsonb_array_elements(p_obligation->'lines') x group by 1,2,3,4,5,6 loop
   select count(*) into existing_count from public.obligation_lines l where l.user_id=u and l.obligation_id=oid and l.superseded_revision is null and (l.kind,l.merchant,l.amount_ore,l.order_date,l.order_ref,l.note) is not distinct from (line.kind,line.merchant,line.amount_ore,line.order_date,line.order_ref,line.note);
   for line_occurrence in existing_count+1..line.n loop
     insert into public.obligation_lines(user_id,obligation_id,kind,merchant,amount_ore,order_date,order_ref,note,introduced_revision) values(u,oid,line.kind,line.merchant,line.amount_ore,line.order_date,line.order_ref,line.note,next_revision);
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
 -- Rounding never creates synthetic spend or changes the exact bank settlement invariant.
 if changed and delta<>0 then
   insert into public.review_items(user_id,item_key,type,question,suggestion,blocking)
   values(u,'obligation_rounding:'||oid::text,'obligation_rounding','Stated total differs from active line sum by up to 100 öre. Verify the source rounding.',
     jsonb_build_object('obligation_id',oid,'revision',next_revision,'rounding_delta_ore',delta,'stated_total_ore',o.total_ore,'line_sum_ore',line_sum),false)
   on conflict(user_id,item_key) do update set question=excluded.question,suggestion=excluded.suggestion,status='open',resolution_notes=null,resolved_by=null;
 elsif changed then
   update public.review_items set status='resolved',resolved_by='grok',resolution_notes='Active line sum now equals the stated total.'
   where user_id=u and item_key='obligation_rounding:'||oid::text and status='open';
 end if;
 return jsonb_build_object('id',oid,'status',o.status,'total_ore',o.total_ore,'settled_ore',paid_sum,'remaining_ore',o.total_ore-paid_sum,'revision',next_revision,'rounding_delta_ore',delta);
end $$;

create or replace function public.obligation_accounting_snapshot() returns jsonb language sql stable security invoker set search_path='' as $$
 select jsonb_build_object(
 'obligations',coalesce((select jsonb_agg(to_jsonb(o) order by o.id) from public.obligations o where o.user_id=(select auth.uid())),'[]'::jsonb),
 'obligation_sources',coalesce((select jsonb_agg(to_jsonb(s) order by s.id) from public.obligation_sources s where s.user_id=(select auth.uid())),'[]'::jsonb),
 'obligation_lines',coalesce((select jsonb_agg(to_jsonb(l) order by l.id) from public.obligation_lines l where l.user_id=(select auth.uid()) and l.superseded_revision is null),'[]'::jsonb),
 'obligation_line_history',coalesce((select jsonb_agg(to_jsonb(l) order by l.id) from public.obligation_lines l where l.user_id=(select auth.uid()) and l.superseded_revision is not null),'[]'::jsonb),
 'obligation_revisions',coalesce((select jsonb_agg(to_jsonb(r) order by r.obligation_id,r.revision) from public.obligation_revisions r where r.user_id=(select auth.uid())),'[]'::jsonb),
 'obligation_settlements',coalesce((select jsonb_agg(to_jsonb(s) order by s.id) from public.obligation_settlements s where s.user_id=(select auth.uid())),'[]'::jsonb),
 'transactions',coalesce((select jsonb_agg(to_jsonb(t) order by t.id) from public.transactions t where t.user_id=(select auth.uid())),'[]'::jsonb),
 'lines',coalesce((select jsonb_agg(jsonb_build_object('id',l.id,'obligation_id',l.obligation_id,'merchant',l.merchant,'amount_ore',l.amount_ore,
 'spend_date',coalesce(l.order_date,o.charge_date,o.period_end,(select (d.received_at at time zone 'Europe/Stockholm')::date from public.obligation_sources s join public.source_documents d on d.id=s.source_document_id and d.user_id=s.user_id where s.obligation_id=o.id and s.user_id=o.user_id order by (s.role='primary') desc,d.received_at,d.id limit 1))) order by l.id)
 from public.obligation_lines l join public.obligations o on o.id=l.obligation_id and o.user_id=l.user_id where l.user_id=(select auth.uid()) and o.status<>'ignored' and l.superseded_revision is null),'[]'::jsonb))
$$;

commit;
