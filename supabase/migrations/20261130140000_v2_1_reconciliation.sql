-- Additive reconciliation layer. Imported records remain the source evidence.
begin;
alter table public.bank_accounts
 add column reported_booked_balance_ore bigint check(reported_booked_balance_ore between -9007199254740991 and 9007199254740991),
 add column booked_balance_at timestamptz;
create table public.transaction_links (
 id uuid primary key default gen_random_uuid(), user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
 kind text not null check(kind in ('klarna_direct_charge','klarna_invoice_payment','internal_transfer','duplicate')),
 source_ids uuid[] not null, target_ids uuid[] not null, mirror_ids uuid[] not null default '{}',
 match_key text not null check(length(match_key)<=4000),
 confidence integer not null check(confidence between 0 and 100),
 status text not null default 'suggested' check(status in ('suggested','confirmed','rejected')),
 created_by text not null check(created_by in ('auto','grok','user')),
 reason text not null check(length(btrim(reason)) between 1 and 2000),
 created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
 unique(id,user_id), unique(user_id,match_key)
);
alter table public.transactions
 add column accounting_role text check(accounting_role in ('spend','income','transfer','debt_repayment','refund','ignored_duplicate')),
 add column accounting_role_source text check(accounting_role_source in ('auto','grok','user')),
 add column reconciliation_pending boolean not null default false,
 add column reconciliation_link_id uuid,
 add column liability_account_id uuid,
 add column liability_delta_ore bigint not null default 0 check(liability_delta_ore between -9007199254740991 and 9007199254740991),
 add constraint transactions_reconciliation_link_fk foreign key(reconciliation_link_id,user_id) references public.transaction_links(id,user_id),
 add constraint transactions_liability_owner_fk foreign key(liability_account_id,user_id) references public.bank_accounts(id,user_id),
 add constraint transactions_liability_shape check((liability_delta_ore=0 and liability_account_id is null) or (liability_account_id is not null and accounting_role is not null and ((accounting_role='spend' and liability_delta_ore=amount_ore) or (accounting_role in ('refund','debt_repayment') and liability_delta_ore=-amount_ore)))),
 add constraint transactions_duplicate_requires_link check(accounting_role is distinct from 'ignored_duplicate' or reconciliation_link_id is not null),
 add constraint transactions_accounting_direction check(accounting_role is null or accounting_role in ('transfer','ignored_duplicate') or (direction='expense' and accounting_role in ('spend','debt_repayment')) or (direction='income' and accounting_role in ('income','refund')));
create index transactions_reconciliation_link_idx on public.transactions(user_id,reconciliation_link_id);
create index transactions_liability_idx on public.transactions(user_id,liability_account_id);
create table public.review_items (
 id uuid primary key default gen_random_uuid(), user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
 item_key text not null check(length(item_key)<=4500), type text not null check(length(type) between 1 and 100),
 transaction_ids uuid[] not null default '{}', link_id uuid,
 question text not null check(length(question) between 1 and 2000),
 suggestion jsonb not null default '{}' check(jsonb_typeof(suggestion)='object'),
 blocking boolean not null default false,
 status text not null default 'open' check(status in ('open','resolved','dismissed')),
 resolution_notes text, resolved_by text check(resolved_by in ('auto','grok','user')),
 created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
 unique(user_id,item_key), unique(id,user_id),
 foreign key(link_id,user_id) references public.transaction_links(id,user_id)
);
alter table public.transaction_links enable row level security;
revoke all on public.transaction_links from public,anon,authenticated;
grant select,insert,update on public.transaction_links to authenticated;
grant select,insert,update on public.transaction_links to service_role;
create policy transaction_links_select on public.transaction_links for select to authenticated using ((select auth.uid()) = user_id);
create policy transaction_links_insert on public.transaction_links for insert to authenticated with check ((select auth.uid()) = user_id);
create policy transaction_links_update on public.transaction_links for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create index transaction_links_owner_status_idx on public.transaction_links(user_id,status);
create trigger transaction_links_touch before update on public.transaction_links for each row execute function private.touch_updated_at();
alter table public.review_items enable row level security;
revoke all on public.review_items from public,anon,authenticated;
grant select,insert,update on public.review_items to authenticated;
grant select,insert,update on public.review_items to service_role;
create policy review_items_select on public.review_items for select to authenticated using ((select auth.uid()) = user_id);
create policy review_items_insert on public.review_items for insert to authenticated with check ((select auth.uid()) = user_id);
create policy review_items_update on public.review_items for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create index review_items_owner_status_idx on public.review_items(user_id,status);
create trigger review_items_touch before update on public.review_items for each row execute function private.touch_updated_at();
grant select,update on public.bank_accounts to service_role;
-- Both sides of a grouped link are validated against the owned, retained transaction rows.
create function private.validate_reconciliation_link() returns trigger language plpgsql set search_path='' as $$
declare ids uuid[]; source_total numeric; target_total numeric; mirror_total numeric; source_dir text; target_dir text; source_account uuid;
begin
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(new.user_id::text,2101));
 if tg_op='UPDATE' and (new.user_id<>old.user_id or new.id<>old.id) then raise exception 'Link identity is immutable'; end if;
 ids:=new.source_ids||new.target_ids||new.mirror_ids;
 if cardinality(new.source_ids) not between 1 and 32 or cardinality(new.target_ids) not between 1 and 32 or cardinality(new.mirror_ids)>32 or array_position(ids,null) is not null
 or (select count(distinct x) from unnest(ids) x)<>cardinality(ids) then raise exception 'Invalid link members'; end if;
 new.match_key:=new.kind||':'||array_to_string(array(select x::text from unnest(new.source_ids) x order by x),',')||':'||array_to_string(array(select x::text from unnest(new.target_ids) x order by x),',')||':'||coalesce(array_to_string(array(select x::text from unnest(new.mirror_ids) x order by x),','),'');
 perform 1 from public.transactions where user_id=new.user_id and id=any(ids) order by id for update;
 if (select count(*) from public.transactions where user_id=new.user_id and id=any(ids))<>cardinality(ids) then raise exception 'Link member not found' using errcode='23503'; end if;
 select sum(amount_ore),min(direction),min(bank_account_id::text)::uuid into source_total,source_dir,source_account from public.transactions where user_id=new.user_id and id=any(new.source_ids);
 select sum(amount_ore),min(direction) into target_total,target_dir from public.transactions where user_id=new.user_id and id=any(new.target_ids);
 select coalesce(sum(amount_ore),0) into mirror_total from public.transactions where user_id=new.user_id and id=any(new.mirror_ids);
 if exists(select 1 from public.transactions where user_id=new.user_id and ((id=any(new.source_ids) and direction<>source_dir) or (id=any(new.target_ids) and direction<>target_dir))) then raise exception 'Mixed direction link'; end if;
 if source_total>9007199254740991 or target_total>9007199254740991 then raise exception 'Link amount exceeds safe range'; end if;
 if new.kind='klarna_invoice_payment' then
   if source_dir<>'expense' or target_dir<>'expense' or target_total>source_total or source_account is null
      or exists(select 1 from public.transactions where user_id=new.user_id and id=any(new.source_ids) and bank_account_id is distinct from source_account)
      or (cardinality(new.mirror_ids)>0 and (mirror_total>target_total or exists(select 1 from public.transactions where user_id=new.user_id and id=any(new.mirror_ids) and (direction<>'income' or bank_account_id is distinct from source_account)))) then raise exception 'Invalid invoice allocation'; end if;
 else
   if source_total<>target_total or cardinality(new.mirror_ids)<>0 then raise exception 'Link amounts do not balance'; end if;
   if new.kind='internal_transfer' then
     if source_dir<>'expense' or target_dir<>'income' or cardinality(new.source_ids)<>1 or cardinality(new.target_ids)<>1
       or source_account is null or exists(select 1 from public.transactions where user_id=new.user_id and id=any(new.target_ids) and (bank_account_id is null or bank_account_id=source_account)) then raise exception 'Invalid transfer'; end if;
   elsif source_dir<>target_dir then raise exception 'Link directions do not agree'; end if;
 end if;
 if new.kind='duplicate' and exists(select 1 from public.transactions where user_id=new.user_id and id=any(ids) and liability_account_id is not null and reconciliation_link_id is distinct from new.id) then raise exception 'Liability entries require invoice reconciliation'; end if;
 if new.kind in ('klarna_direct_charge','klarna_invoice_payment') then
   if exists(select 1 from public.transactions t left join public.bank_accounts a on a.id=t.bank_account_id and a.user_id=t.user_id left join public.bank_connections c on c.id=a.connection_id and c.user_id=t.user_id where t.user_id=new.user_id and ((t.id=any(new.source_ids) and (c.aspsp_name is null or c.aspsp_name not ilike '%klarna%' or a.currency<>'SEK')) or (t.id=any(new.target_ids) and (c.aspsp_name is null or c.aspsp_name not ilike '%handelsbanken%' or a.currency<>'SEK')))) then raise exception 'Klarna link accounts do not agree'; end if;
 end if;
 if new.status='confirmed' then
   if new.created_by='auto' and exists(select 1 from public.transactions where user_id=new.user_id and id=any(ids) and accounting_role_source in ('user','grok') and reconciliation_link_id is distinct from new.id) then raise exception 'Reviewed role changed; refresh plan'; end if;
   if exists(select 1 from public.transactions where user_id=new.user_id and id=any(ids) and reconciliation_link_id is not null and reconciliation_link_id<>new.id) then raise exception 'Transaction already has a confirmed link'; end if;
   -- Never suppress a linked bill settlement or quietly reclassify one as transfer/repayment.
   if exists(select 1 from public.transactions where user_id=new.user_id and bill_id is not null and (id=any(new.target_ids||new.mirror_ids) or (new.kind='internal_transfer' and id=any(new.source_ids)))) then raise exception 'Existing bill settlement must be reconciled separately'; end if;
 end if;
 return new;
end $$;
create trigger validate_reconciliation_link before insert or update on public.transaction_links for each row execute function private.validate_reconciliation_link();
create function private.apply_reconciliation_link() returns trigger language plpgsql set search_path='' as $$
declare account uuid;
begin
 if tg_op='UPDATE' and old.status='confirmed' then
   update public.transactions set accounting_role=null,accounting_role_source=null,reconciliation_link_id=null,liability_account_id=null,liability_delta_ore=0,reconciliation_pending=true
   where user_id=old.user_id and reconciliation_link_id=old.id;
   -- Removed members need a fresh actionable queue item; a previously resolved match must not hide them.
   insert into public.review_items(user_id,item_key,type,transaction_ids,question,suggestion,blocking)
   select old.user_id,'reversed_link:'||old.id::text||':'||t.id::text,'reversed_link',array[t.id],
     'A confirmed link was reversed or changed. Verify this entry before counting it again.',
     jsonb_build_object('previousLinkId',old.id,'previousKind',old.kind),true
   from public.transactions t
   where t.user_id=old.user_id and t.id=any(old.source_ids||old.target_ids||old.mirror_ids)
     and (new.status<>'confirmed' or not (t.id=any(new.source_ids||new.target_ids||new.mirror_ids)))
   on conflict(user_id,item_key) do update set status='open',resolution_notes=null,resolved_by=null;
 end if;
 if new.status<>'confirmed' then return new; end if;
 if new.kind='klarna_invoice_payment' then
   select bank_account_id into account from public.transactions where user_id=new.user_id and id=new.source_ids[1];
 end if;
 update public.transactions set
  accounting_role=case when new.kind='internal_transfer' then 'transfer' when new.kind in ('klarna_direct_charge','klarna_invoice_payment') and direction='income' then 'refund' when new.kind='duplicate' and accounting_role='refund' then 'refund' when direction='income' then 'income' else 'spend' end,
  accounting_role_source=new.created_by,reconciliation_link_id=new.id,reconciliation_pending=false,
  liability_account_id=account,liability_delta_ore=case when account is null then 0 else amount_ore end
 where user_id=new.user_id and id=any(new.source_ids);
 update public.transactions set
  accounting_role=case new.kind when 'internal_transfer' then 'transfer' when 'klarna_invoice_payment' then 'debt_repayment' else 'ignored_duplicate' end,
  accounting_role_source=new.created_by,reconciliation_link_id=new.id,reconciliation_pending=false,
  liability_account_id=account,liability_delta_ore=case when account is null then 0 else -amount_ore end
 where user_id=new.user_id and id=any(new.target_ids);
 update public.transactions set accounting_role='ignored_duplicate',accounting_role_source=new.created_by,reconciliation_link_id=new.id,reconciliation_pending=false,liability_account_id=null,liability_delta_ore=0
 where user_id=new.user_id and id=any(new.mirror_ids);
 update public.review_items set status='resolved',resolved_by=new.created_by,resolution_notes='Confirmed link covers these entries.'
 where user_id=new.user_id and status='open' and type in ('uncertain_match','unmatched_klarna_payment','unmatched_klarna_purchase','unmatched_transfer','unpaid_klarna_purchase','reversed_link','unclassified')
 and cardinality(transaction_ids)>0 and transaction_ids <@ (new.source_ids||new.target_ids||new.mirror_ids);
 return new;
end $$;
create trigger apply_reconciliation_link after insert or update on public.transaction_links for each row execute function private.apply_reconciliation_link();
-- Prevent edits that invalidate confirmed links, or destruction of bank evidence. Ordinary category/metadata edits remain possible.
create function private.protect_reconciliation_transaction() returns trigger language plpgsql set search_path='' as $$
begin
 if tg_op='INSERT' then
   if new.reconciliation_link_id is not null or new.accounting_role='ignored_duplicate' then raise exception 'Create duplicate accounting through a confirmed link'; end if;
   return new;
 end if;
 if tg_op='DELETE' then
   if pg_trigger_depth()=1 and (old.bank_account_id is not null or exists(select 1 from public.transaction_links where user_id=old.user_id and old.id=any(source_ids||target_ids||mirror_ids)) or exists(select 1 from public.review_items where user_id=old.user_id and old.id=any(transaction_ids))) then raise exception 'Bank or linked transaction evidence cannot be deleted'; end if;
   return old;
 end if;
 if (old.bank_account_id is not null or old.reconciliation_link_id is not null) and
   (new.amount_ore is distinct from old.amount_ore or new.direction is distinct from old.direction or new.transaction_date is distinct from old.transaction_date or new.bank_account_id is distinct from old.bank_account_id or new.external_id is distinct from old.external_id or new.user_id is distinct from old.user_id or new.id is distinct from old.id) then raise exception 'Bank or linked transaction identity is immutable'; end if;
 if pg_trigger_depth()=1 and (old.reconciliation_link_id is not null or new.reconciliation_link_id is not null) and
   (new.accounting_role is distinct from old.accounting_role or new.accounting_role_source is distinct from old.accounting_role_source or new.reconciliation_link_id is distinct from old.reconciliation_link_id or new.liability_delta_ore is distinct from old.liability_delta_ore or new.liability_account_id is distinct from old.liability_account_id or new.reconciliation_pending is distinct from old.reconciliation_pending or new.bill_id is distinct from old.bill_id or new.occurrence_date is distinct from old.occurrence_date) then raise exception 'Change confirmed accounting through its link'; end if;
 return new;
end $$;
create trigger protect_reconciliation_transaction before insert or update or delete on public.transactions for each row execute function private.protect_reconciliation_transaction();
create function private.validate_review_entities() returns trigger language plpgsql set search_path='' as $$
begin
 if array_position(new.transaction_ids,null) is not null or (select count(distinct x) from unnest(new.transaction_ids) x)<>cardinality(new.transaction_ids) or
    (select count(*) from public.transactions where user_id=new.user_id and id=any(new.transaction_ids))<>cardinality(new.transaction_ids) then raise exception 'Review member not found' using errcode='23503'; end if;
 return new;
end $$;
create trigger validate_review_entities before insert or update on public.review_items for each row execute function private.validate_review_entities();
-- User and cron run the same invoker-scoped atomic application. No service credentials in the client.
create function public.reconcile_apply_plan(p_user_id uuid,p_plan jsonb) returns jsonb language plpgsql security invoker set search_path='' as $$
declare l record; q record; role_row record; link_uuid uuid; inserted integer:=0; queued integer:=0; changed integer; pending uuid[];
begin
 if auth.role() is distinct from 'service_role' and auth.uid() is distinct from p_user_id then raise exception 'Owner mismatch' using errcode='42501'; end if;
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_user_id::text,2101));
 for l in select * from jsonb_to_recordset(p_plan->'links') as x(kind text,source_ids uuid[],target_ids uuid[],mirror_ids uuid[],match_key text,confidence integer,status text,reason text) loop
   if l.status not in ('suggested','confirmed') or (l.status='confirmed' and l.confidence<95) then raise exception 'Invalid automatic link'; end if;
   insert into public.transaction_links(user_id,kind,source_ids,target_ids,mirror_ids,match_key,confidence,status,created_by,reason)
   values(p_user_id,l.kind,l.source_ids,l.target_ids,l.mirror_ids,l.match_key,l.confidence,l.status,'auto',l.reason)
   on conflict(user_id,match_key) do nothing;
   get diagnostics changed=row_count; inserted:=inserted+changed;
   -- Upgrade a previously suggested exact group only after fresh unambiguous evidence; never override rejection.
   if l.status='confirmed' then
     update public.transaction_links set status='confirmed',confidence=l.confidence,reason=l.reason
     where user_id=p_user_id and match_key=l.match_key and status='suggested' and created_by='auto';
   end if;
 end loop;
 for role_row in select * from jsonb_to_recordset(p_plan->'roles') as x(id uuid,role text,liability_account_id uuid,liability_delta_ore bigint) loop
   if role_row.role not in ('spend','refund') then raise exception 'Invalid automatic role'; end if;
   update public.transactions set accounting_role=role_row.role,accounting_role_source='auto',liability_account_id=role_row.liability_account_id,liability_delta_ore=role_row.liability_delta_ore,reconciliation_pending=false
   where user_id=p_user_id and id=role_row.id and reconciliation_link_id is null and accounting_role is null;
 end loop;
 select coalesce(array_agg(x::uuid),'{}') into pending from jsonb_array_elements_text(p_plan->'pending_ids') x;
 update public.transactions set reconciliation_pending=true where user_id=p_user_id and id=any(pending) and reconciliation_link_id is null and not reconciliation_pending and coalesce(accounting_role_source,'auto')='auto';
 for q in select * from jsonb_to_recordset(p_plan->'reviews') as x(item_key text,type text,transaction_ids uuid[],question text,suggestion jsonb,blocking boolean,link_key text) loop
   link_uuid:=null;
   if q.link_key is not null then select id into link_uuid from public.transaction_links where user_id=p_user_id and match_key=q.link_key and (status='suggested' or (status='confirmed' and q.type='invoice_extension')); if link_uuid is null then continue; end if; end if;
   insert into public.review_items(user_id,item_key,type,transaction_ids,link_id,question,suggestion,blocking)
   values(p_user_id,q.item_key,q.type,q.transaction_ids,link_uuid,q.question,q.suggestion,q.blocking)
   on conflict(user_id,item_key) do nothing;
   get diagnostics changed=row_count; queued:=queued+changed;
 end loop;
 -- Competing suggestions become obsolete when a member is confirmed elsewhere; retain history.
 update public.review_items ri set status='dismissed',resolved_by='auto',resolution_notes='A member was confirmed in a different link; review the remaining unresolved entries.'
 where ri.user_id=p_user_id and ri.status='open' and ri.type='uncertain_match' and exists(
   select 1 from public.transactions t where t.user_id=p_user_id and t.id=any(ri.transaction_ids) and t.reconciliation_link_id is not null and t.reconciliation_link_id is distinct from ri.link_id);
 return jsonb_build_object('linksInserted',inserted,'reviewsInserted',queued);
end $$;
-- Link decisions are atomic with row roles and the review item. Rejected links are retained for audit and suppression.
create function public.reconcile_decide(p_user_id uuid,p_action text,p_author text,p_note text,p_review_id uuid default null,p_link_id uuid default null,p_draft jsonb default null) returns jsonb language plpgsql security invoker set search_path='' as $$
declare q public.review_items%rowtype; link_uuid uuid; ids uuid[]; source uuid[]; target uuid[]; mirrors uuid[]; role_value text; liability uuid; delta bigint; changed integer;
begin
 if auth.uid() is distinct from p_user_id or p_author is null or p_author not in ('grok','user') then raise exception 'Owner mismatch' using errcode='42501'; end if;
 if p_action is null or p_action not in ('confirm','reject','relink','create') or length(btrim(coalesce(p_note,''))) not between 1 and 2000 then raise exception 'Invalid reconciliation decision'; end if;
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_user_id::text,2101));
 link_uuid:=p_link_id;
 if p_review_id is not null then
   select * into q from public.review_items where user_id=p_user_id and id=p_review_id and status='open' for update;
   if not found then raise exception 'Review item not open'; end if;
   link_uuid:=coalesce(link_uuid,q.link_id);
   if link_uuid is not null and p_draft ? 'role' then raise exception 'Choose link confirmation or role classification, not both'; end if;
   if p_action='confirm' and q.type='invoice_extension' then p_action:='relink';p_draft:=q.suggestion->'draft'; end if;
 end if;
 if p_action in ('create','relink') then
   if p_draft is null then raise exception 'Link details required'; end if;
   select array(select x::uuid from jsonb_array_elements_text(p_draft->'source_ids') x),array(select x::uuid from jsonb_array_elements_text(p_draft->'target_ids') x),array(select x::uuid from jsonb_array_elements_text(coalesce(p_draft->'mirror_ids','[]')) x) into source,target,mirrors;
   if p_review_id is not null and cardinality(q.transaction_ids)>0 and not (q.transaction_ids && (source||target||mirrors)) then raise exception 'Relink must include a reviewed entry'; end if;
   if link_uuid is null then
     insert into public.transaction_links(user_id,kind,source_ids,target_ids,mirror_ids,match_key,confidence,status,created_by,reason)
     values(p_user_id,p_draft->>'kind',source,target,mirrors,'',100,'confirmed',p_author,p_note) returning id into link_uuid;
   else
     update public.transaction_links set kind=p_draft->>'kind',source_ids=source,target_ids=target,mirror_ids=mirrors,status='confirmed',confidence=100,created_by=p_author,reason=p_note
     where user_id=p_user_id and id=link_uuid;
     if not found then raise exception 'Link not found'; end if;
   end if;
 elsif link_uuid is not null then
   -- Reject an extension proposal, not the already confirmed invoice group.
   if p_review_id is not null and q.type='invoice_extension' and p_action='reject' then
     link_uuid:=null;
   else
   update public.transaction_links set status=case when p_action='confirm' then 'confirmed' else 'rejected' end,created_by=p_author,reason=p_note
   where user_id=p_user_id and id=link_uuid;
   if not found then raise exception 'Link not found'; end if;
   end if;
 elsif p_review_id is not null and p_action='confirm' and p_draft ? 'role' then
   if cardinality(q.transaction_ids)<>1 then raise exception 'Classify one transaction at a time'; end if;
   role_value:=p_draft->>'role'; liability:=nullif(p_draft->>'liability_account_id','')::uuid;
   if role_value not in ('spend','income','transfer','debt_repayment','refund') then raise exception 'Invalid accounting role'; end if;
   if role_value='debt_repayment' and liability is null then raise exception 'Debt repayment needs a liability account'; end if;
   if liability is not null and not exists(select 1 from public.bank_accounts a join public.bank_connections c on c.id=a.connection_id and c.user_id=a.user_id where a.id=liability and a.user_id=p_user_id and a.currency='SEK' and c.aspsp_name ilike '%klarna%') then raise exception 'Invalid liability account'; end if;
   update public.transactions set accounting_role=role_value,accounting_role_source=p_author,reconciliation_pending=false,liability_account_id=liability,
   liability_delta_ore=case when liability is null then 0 when role_value='spend' then amount_ore else -amount_ore end
   where user_id=p_user_id and id=q.transaction_ids[1] and reconciliation_link_id is null;
   if not found then raise exception 'Transaction already linked'; end if;
 elsif p_review_id is not null and p_action='confirm' and q.blocking and q.type<>'import_gap' then
   raise exception 'Blocking review requires a link or explicit accounting role';
 elsif p_review_id is null then raise exception 'Review or link required';
 end if;
 if p_review_id is not null then
   -- Do not let an unrelated selected link resolve a queue entry.
   if link_uuid is not null and cardinality(q.transaction_ids)>0 and not exists(select 1 from public.transaction_links where user_id=p_user_id and id=link_uuid and q.transaction_ids && (source_ids||target_ids||mirror_ids)) then raise exception 'Link does not include reviewed entries'; end if;
   update public.review_items set status=case when p_action='reject' then 'dismissed' else 'resolved' end,resolution_notes=p_note,resolved_by=p_author where user_id=p_user_id and id=p_review_id;
 end if;
 return jsonb_build_object('linkId',link_uuid,'reviewId',p_review_id,'action',p_action);
end $$;
revoke all on function public.reconcile_apply_plan(uuid,jsonb),public.reconcile_decide(uuid,text,text,text,uuid,uuid,jsonb) from public,anon;
grant execute on function public.reconcile_apply_plan(uuid,jsonb) to authenticated,service_role;
grant execute on function public.reconcile_decide(uuid,text,text,text,uuid,uuid,jsonb) to authenticated;
revoke all on function private.validate_reconciliation_link(),private.apply_reconciliation_link(),private.protect_reconciliation_transaction(),private.validate_review_entities() from public,anon,authenticated;
commit;
