begin;
-- Author labels are provenance, not authentication or role permissions. Preserve legacy role enums.
create function private.accountant_author_label() returns text language plpgsql stable set search_path='' as $$
declare label text;
begin
 label:=nullif(current_setting('request.headers',true),'')::jsonb->>'x-money-monkeys-author';
 if label is not null and (length(label) not between 1 and 80 or label<>btrim(label) or label ~ '[[:cntrl:]]') then
   raise exception 'Invalid author label.' using errcode='22023';
 end if;
 return label;
end $$;
create function private.stamp_accountant_author() returns trigger language plpgsql security definer set search_path='' as $$
declare label text;
begin
 label:=private.accountant_author_label();
 if label is not null and auth.uid()=new.user_id then new.author_label:=label;end if;
 return new;
end $$;
revoke all on function private.stamp_accountant_author(),private.accountant_author_label() from public,anon,authenticated;
-- Existing columns retain machine-readable grok/user/auto provenance. The new label identifies the caller.
do $$
declare t text;
begin
 foreach t in array array['transactions','bills','categories','subscriptions','debts','income_sources','current_balances','categorisation_rules','transaction_links','review_items','notes','plans','tags','entity_tags','budgets','goals','source_documents','obligations','obligation_sources','obligation_lines','obligation_revisions','obligation_settlements','forecast_assumptions','accountant_changes'] loop
   execute format('alter table public.%I add column author_label text check(author_label is null or length(author_label) between 1 and 80)',t);
   execute format('create trigger stamp_accountant_author before insert or update on public.%I for each row execute function private.stamp_accountant_author()',t);
 end loop;
end $$;

create table public.spend_judgements (
 id uuid primary key default gen_random_uuid(), user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
 transaction_id uuid not null, revision integer not null check(revision>0),
 classification text not null check(classification in ('consumption','loan_principal','debt_collector','klarna_invoice_mirror')),
 excluded_ore bigint not null check(excluded_ore between 0 and 9007199254740991),
 obligation_id uuid, rationale text not null check(length(btrim(rationale)) between 1 and 2000),
 author_label text not null check(length(btrim(author_label)) between 1 and 80),
 created_at timestamptz not null default now(),updated_at timestamptz not null default now(),
 unique(user_id,transaction_id,revision),
 foreign key(transaction_id,user_id) references public.transactions(id,user_id),
 foreign key(obligation_id,user_id) references public.obligations(id,user_id),
 check((classification='klarna_invoice_mirror')=(obligation_id is not null)),
 check((classification='consumption')=(excluded_ore=0))
);
alter table public.spend_judgements enable row level security;
revoke all on public.spend_judgements from public,anon,authenticated;
grant select on public.spend_judgements to authenticated,service_role;
create policy owner_read on public.spend_judgements for select to authenticated using ((select auth.uid()) = user_id);

create table public.transfer_decisions (
 id uuid primary key default gen_random_uuid(), user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
 link_id uuid not null, action text not null check(action in ('confirm','reject')),
 source_id uuid not null,target_id uuid not null,
 rationale text not null check(length(btrim(rationale)) between 1 and 2000),
 author_label text not null check(length(btrim(author_label)) between 1 and 80),
 created_at timestamptz not null default now(),updated_at timestamptz not null default now(),
 foreign key(link_id,user_id) references public.transaction_links(id,user_id),
 foreign key(source_id,user_id) references public.transactions(id,user_id),
 foreign key(target_id,user_id) references public.transactions(id,user_id)
);
alter table public.transfer_decisions enable row level security;
revoke all on public.transfer_decisions from public,anon,authenticated;
grant select on public.transfer_decisions to authenticated;
create policy owner_read on public.transfer_decisions for select to authenticated using ((select auth.uid()) = user_id);

-- The accountant confirms or rejects; SQL verifies owned, distinct SEK accounts, dates and amounts.
create function public.decide_transfers(p_action text,p_rows jsonb) returns jsonb language plpgsql security definer set search_path='' as $$
declare u uuid:=auth.uid(); item jsonb; debit public.transactions%rowtype; credit public.transactions%rowtype; lid uuid; key text; note text; results jsonb:='[]'; audit_id uuid; label text:=coalesce(private.accountant_author_label(),'accountant');
begin
 if u is null then raise exception 'Authentication required.' using errcode='42501';end if;
 if p_action not in ('confirm','reject') or p_action is null or jsonb_typeof(p_rows) is distinct from 'array' or jsonb_array_length(p_rows) not between 1 and 100 then raise exception 'Invalid spend decision.' using errcode='22023';end if;
 perform pg_advisory_xact_lock(hashtextextended(u::text,2101));
 for item in select value from jsonb_array_elements(p_rows) loop
   note:=item->>'rationale';
   if jsonb_typeof(item) is distinct from 'object' or coalesce(length(btrim(note)),0) not between 1 and 2000 then raise exception 'Invalid spend decision.' using errcode='22023';end if;
   select * into debit from public.transactions where user_id=u and id=(item->>'source_id')::uuid for update;
   select * into credit from public.transactions where user_id=u and id=(item->>'target_id')::uuid for update;
   if debit.id is null or credit.id is null or debit.direction<>'expense' or credit.direction<>'income' or debit.amount_ore<>credit.amount_ore or abs(debit.transaction_date-credit.transaction_date)>1
     or debit.bank_account_id is null or credit.bank_account_id is null or debit.bank_account_id=credit.bank_account_id or debit.bill_id is not null or credit.bill_id is not null
     or debit.accounting_role='settlement' or credit.accounting_role='settlement'
     or exists(select 1 from public.spend_judgements j where j.user_id=u and j.transaction_id in (debit.id,credit.id))
     or (select count(*) from public.bank_accounts a where a.user_id=u and a.id in (debit.bank_account_id,credit.bank_account_id) and a.currency='SEK' and a.merged_into_account_id is null)<>2
   then raise exception 'Invalid transfer pair.' using errcode='22023';end if;
   key:='internal_transfer:'||debit.id::text||':'||credit.id::text||':';
   select id into lid from public.transaction_links where user_id=u and match_key=key for update;
   if p_action='confirm' and ((debit.reconciliation_link_id is not null and debit.reconciliation_link_id is distinct from lid) or (credit.reconciliation_link_id is not null and credit.reconciliation_link_id is distinct from lid)) then raise exception 'Transaction already has a confirmed link.' using errcode='22023';end if;
   if lid is null then
     insert into public.transaction_links(user_id,kind,source_ids,target_ids,mirror_ids,match_key,confidence,status,created_by,reason,author_label)
     values(u,'internal_transfer',array[debit.id],array[credit.id],'{}',key,100,case p_action when 'confirm' then 'confirmed' else 'rejected' end,'grok',note,label) returning id into lid;
   else
     update public.transaction_links set status=case p_action when 'confirm' then 'confirmed' else 'rejected' end,confidence=100,created_by='grok',reason=note,author_label=label where user_id=u and id=lid;
   end if;
   if p_action='reject' then
     update public.review_items set status='dismissed',resolution_notes=note,resolved_by='grok' where user_id=u and link_id=lid and status='open' and type='uncertain_match';
     -- Rejected candidates do not suppress otherwise ordinary transactions. Reversed
     -- confirmed links retain their blocking reversed_link reviews.
     update public.transactions t set reconciliation_pending=false where t.user_id=u and t.id in (debit.id,credit.id)
       and t.reconciliation_pending and t.accounting_role is null and t.reconciliation_link_id is null
       and not exists(select 1 from public.review_items q where q.user_id=u and q.status='open' and q.blocking and t.id=any(q.transaction_ids));
   end if;
   insert into public.transfer_decisions(user_id,link_id,action,source_id,target_id,rationale,author_label) values(u,lid,p_action,debit.id,credit.id,note,label) returning id into audit_id;
   results:=results||jsonb_build_array(jsonb_build_object('link_id',lid,'audit_id',audit_id,'action',p_action));
 end loop;
 return results;
end $$;
revoke all on function public.decide_transfers(text,jsonb) from public,anon,authenticated;
grant execute on function public.decide_transfers(text,jsonb) to authenticated;

-- Principal and collector allocation is explicit, including a partial amount for mixed payments.
-- An invoice mirror never becomes another settlement or another purchase.
create function public.upsert_spend_judgements(p_rows jsonb) returns jsonb language plpgsql security definer set search_path='' as $$
declare u uuid:=auth.uid(); item jsonb; t public.transactions%rowtype; prev integer; expected bigint; amount bigint; kind text; oid uuid; note text; results jsonb:='[]'; rec public.spend_judgements%rowtype; label text:=coalesce(private.accountant_author_label(),'accountant');
begin
 if u is null then raise exception 'Authentication required.' using errcode='42501';end if;
 if jsonb_typeof(p_rows) is distinct from 'array' or jsonb_array_length(p_rows) not between 1 and 100 then raise exception 'Invalid spend decision.' using errcode='22023';end if;
 perform pg_advisory_xact_lock(hashtextextended(u::text,2101));
 for item in select value from jsonb_array_elements(p_rows) loop
   if jsonb_typeof(item) is distinct from 'object' then raise exception 'Invalid spend decision.' using errcode='22023';end if;
   select * into t from public.transactions where user_id=u and id=(item->>'transaction_id')::uuid for update;
   expected:=private.obligation_amount(item->'expected_revision'); amount:=private.obligation_amount(item->'excluded_ore');
   kind:=item->>'classification';oid:=(item->>'obligation_id')::uuid;note:=item->>'rationale';
   if t.id is null or t.accounting_role='settlement' or t.reconciliation_link_id is not null or t.bill_id is not null or (t.accounting_role is not null and t.accounting_role not in ('spend','income','refund')) or expected is null or expected<0 or expected>=2147483647 or amount is null or amount<0 or amount>t.amount_ore
     or kind is null or kind not in ('consumption','loan_principal','debt_collector','klarna_invoice_mirror') or coalesce(length(btrim(note)),0) not between 1 and 2000
     or ((kind='consumption')<>(amount=0)) or ((kind='klarna_invoice_mirror')<>(oid is not null))
     or (kind in ('loan_principal','debt_collector') and t.direction<>'expense')
   then raise exception 'Invalid spend decision.' using errcode='22023';end if;
   if kind='klarna_invoice_mirror' and (amount<>t.amount_ore or not exists(select 1 from public.bank_accounts a join public.bank_connections c on c.id=a.connection_id and c.user_id=a.user_id where a.id=t.bank_account_id and a.user_id=u and a.include_balance=false and a.cash_account_type='CACC' and c.aspsp_name ilike '%klarna%')
     or not exists(select 1 from public.obligations o where o.user_id=u and o.id=oid and o.kind='klarna_monthly_invoice' and o.status<>'ignored' and o.total_ore=amount))
   then raise exception 'Invalid Klarna invoice mirror.' using errcode='22023';end if;
   select coalesce(max(revision),0) into prev from public.spend_judgements where user_id=u and transaction_id=t.id;
   if expected<>prev then raise exception 'Accountant revision changed. Reload and retry.' using errcode='22023';end if;
   insert into public.spend_judgements(user_id,transaction_id,revision,classification,excluded_ore,obligation_id,rationale,author_label)
   values(u,t.id,prev+1,kind,amount,oid,note,label) returning * into rec;
   results:=results||jsonb_build_array(to_jsonb(rec));
 end loop;
 return results;
end $$;
revoke all on function public.upsert_spend_judgements(jsonb) from public,anon,authenticated;
grant execute on function public.upsert_spend_judgements(jsonb) to authenticated;

-- Preserve judgement amounts and protect them against later automatic reconciliation.
create function private.protect_spend_judgement() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if exists(select 1 from public.spend_judgements j where j.user_id=old.user_id and j.transaction_id=old.id) then
   if new.amount_ore is distinct from old.amount_ore or new.direction is distinct from old.direction or new.user_id is distinct from old.user_id or new.id is distinct from old.id
     or (new.accounting_role_source='auto' and (new.accounting_role is distinct from old.accounting_role or new.reconciliation_link_id is distinct from old.reconciliation_link_id))
   then raise exception 'Transaction has an accountant spend judgement.' using errcode='22023';end if;
 end if;
 return new;
end $$;
revoke all on function private.protect_spend_judgement() from public,anon,authenticated;
create trigger protect_spend_judgement before update on public.transactions for each row execute function private.protect_spend_judgement();

-- An invoker view uses source roles, excludes known settlement-receipt subjects even if
-- historically labelled primary, and never substitutes charge dates or invoice period ends.
create view public.dated_obligation_spend with (security_invoker=true) as
 select l.id,l.user_id,l.obligation_id,l.merchant,l.amount_ore,coalesce(l.order_date,e.source_date) as spend_date,
 case when l.order_date is not null then 'order_date' when e.source_date is not null then 'non_settlement_source' else 'undated' end as date_basis
 from public.obligation_lines l join public.obligations o on o.id=l.obligation_id and o.user_id=l.user_id
 left join lateral (
   select min((d.received_at at time zone 'Europe/Stockholm')::date) as source_date
   from public.obligation_sources s join public.source_documents d on d.id=s.source_document_id and d.user_id=s.user_id
   where s.user_id=l.user_id and s.obligation_id=l.obligation_id and s.role<>'settlement_notice'
     and lower(d.subject) not like '%payment received%' and lower(d.subject) not like '%payment in progress%'
     and lower(d.subject) not like '%betalning mottagen%' and lower(d.subject) not like '%tagit emot%betalning%'
     and lower(d.subject) not like '%betalning på väg%' and lower(d.subject) not like '%tack för din betalning%'
     and lower(d.subject) not like '%betalning har mottagits%' and lower(d.subject) not like '%betalning är mottagen%'
 ) e on true
 where o.status<>'ignored' and l.superseded_revision is null;
revoke all on public.dated_obligation_spend from public,anon,authenticated;
grant select on public.dated_obligation_spend to authenticated;

create or replace function public.obligation_accounting_snapshot() returns jsonb language sql stable security invoker set search_path='' as $$
 select jsonb_build_object(
 'obligations',coalesce((select jsonb_agg(to_jsonb(o) order by o.id) from public.obligations o where o.user_id=(select auth.uid())),'[]'::jsonb),
 'obligation_sources',coalesce((select jsonb_agg(to_jsonb(s) order by s.id) from public.obligation_sources s where s.user_id=(select auth.uid())),'[]'::jsonb),
 'obligation_lines',coalesce((select jsonb_agg(to_jsonb(l) order by l.id) from public.obligation_lines l where l.user_id=(select auth.uid()) and l.superseded_revision is null),'[]'::jsonb),
 'obligation_line_history',coalesce((select jsonb_agg(to_jsonb(l) order by l.id) from public.obligation_lines l where l.user_id=(select auth.uid()) and l.superseded_revision is not null),'[]'::jsonb),
 'obligation_revisions',coalesce((select jsonb_agg(to_jsonb(r) order by r.obligation_id,r.revision) from public.obligation_revisions r where r.user_id=(select auth.uid())),'[]'::jsonb),
 'obligation_settlements',coalesce((select jsonb_agg(to_jsonb(s) order by s.id) from public.obligation_settlements s where s.user_id=(select auth.uid())),'[]'::jsonb),
 'planning_evidence',jsonb_build_object(
   'documents',coalesce((select jsonb_agg(jsonb_build_object('id',d.id,'provider_message_id',d.provider_message_id,'content_hash',d.content_hash,'sender',d.sender,'subject',d.subject,'received_at',d.received_at) order by d.id) from public.source_documents d where d.user_id=(select auth.uid()) and d.provider='outlook_email'),'[]'::jsonb),
   'accounts',coalesce((select jsonb_agg(jsonb_build_object('id',a.id,'connection_id',a.connection_id,'active',a.active,'include_balance',a.include_balance,'currency',a.currency,'last_balance_ore',a.last_balance_ore,'balance_at',a.balance_at,'merged_into_account_id',a.merged_into_account_id) order by a.id) from public.bank_accounts a where a.user_id=(select auth.uid())),'[]'::jsonb),
   'connections',coalesce((select jsonb_agg(jsonb_build_object('id',c.id,'aspsp_name',c.aspsp_name,'aspsp_country',c.aspsp_country,'status',c.status,'disconnected_at',c.disconnected_at,'valid_until',c.valid_until) order by c.id) from public.bank_connections c where c.user_id=(select auth.uid())),'[]'::jsonb)),
 'transactions',coalesce((select jsonb_agg(to_jsonb(t)||jsonb_build_object(
   'economic_exclusion_kind',case when t.accounting_role='settlement' or t.reconciliation_link_id is not null then null
     when j.classification is not null then nullif(j.classification,'consumption')
     when t.accounting_role is null and a.include_balance=false and a.cash_account_type='CACC' and c.aspsp_name ilike '%klarna%' then 'klarna_unclassified' end,
   'economic_excluded_ore',case when t.accounting_role='settlement' or t.reconciliation_link_id is not null then 0
     when j.classification is not null then j.excluded_ore
     when t.accounting_role is null and a.include_balance=false and a.cash_account_type='CACC' and c.aspsp_name ilike '%klarna%' then t.amount_ore else 0 end,
   'economic_judgement',j.classification is not null and t.accounting_role is distinct from 'settlement' and t.reconciliation_link_id is null,
   'economic_obligation_id',j.obligation_id) order by t.id)
   from public.transactions t
   left join public.bank_accounts a on a.id=t.bank_account_id and a.user_id=t.user_id
   left join public.bank_connections c on c.id=a.connection_id and c.user_id=t.user_id
   left join lateral (select * from public.spend_judgements j where j.user_id=t.user_id and j.transaction_id=t.id order by j.revision desc limit 1) j on true
   where t.user_id=(select auth.uid())),'[]'::jsonb),
 'lines',coalesce((select jsonb_agg(to_jsonb(v)-'user_id' order by v.id) from public.dated_obligation_spend v where v.user_id=(select auth.uid()) and v.spend_date is not null),'[]'::jsonb),
 'undated_lines',coalesce((select jsonb_agg(to_jsonb(v)-'user_id' order by v.id) from public.dated_obligation_spend v where v.user_id=(select auth.uid()) and v.spend_date is null),'[]'::jsonb))
$$;
commit;
