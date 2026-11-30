begin;
-- Keep the existing unique owner/provider/ASPSP/country key. No global one-bank constraint exists.
alter table public.bank_connections add column disconnected_at timestamptz, add column consent_revision integer not null default 0 check(consent_revision>=0);
grant select(disconnected_at,consent_revision) on public.bank_connections to authenticated;
alter table public.bank_auth_states
 add column intent text check(intent in ('add','renew')),
 add column connection_id uuid,
 add column expected_revision integer,
 add constraint bank_auth_target_owner_fk foreign key(connection_id,user_id) references public.bank_connections(id,user_id);
alter table public.bank_accounts
 add column identity_hashes text[] not null default '{}',
 add column iban_hash text,
 add column merged_into_account_id uuid,
 add column last_transaction_sync_at timestamptz,
 add constraint bank_account_merge_owner_fk foreign key(merged_into_account_id,user_id) references public.bank_accounts(id,user_id),
 add constraint bank_account_no_self_merge check(merged_into_account_id is distinct from id),
 add constraint bank_account_merged_inactive check(merged_into_account_id is null or (not active and not include_balance));
create index bank_account_merge_idx on public.bank_accounts(user_id,merged_into_account_id);
-- Consent credentials and unmasked IBAN never reach the client. A provider account UID is session-scoped.
create function public.bank_finish_consent(p_user_id uuid,p_name text,p_intent text,p_connection_id uuid,p_revision integer,p_session text,p_valid_until timestamptz,p_accounts jsonb)
returns uuid language plpgsql security invoker set search_path='' as $$
declare c public.bank_connections%rowtype; a record; matches uuid[]; canonical uuid; aliases uuid[]; used uuid[]:='{}'; hashes text[]; existing_iban text; existing_currency text;
begin
 if auth.role() is distinct from 'service_role' then raise exception 'Server only' using errcode='42501'; end if;
 if p_intent is null or p_intent not in ('add','renew') or p_valid_until<=now() or coalesce(length(p_session),0)=0 or jsonb_typeof(p_accounts)<>'array' or jsonb_array_length(p_accounts)=0 then raise exception 'Invalid consent'; end if;
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_user_id::text||':SE:'||p_name,2201));
 select * into c from public.bank_connections where user_id=p_user_id and provider='enable-banking' and aspsp_name=p_name and aspsp_country='SE' for update;
 if p_intent='add' then
   if found or p_connection_id is not null then raise exception 'Bank already exists'; end if;
   insert into public.bank_connections(user_id,provider,aspsp_name,aspsp_country,session_id,status,valid_until,consent_revision)
   values(p_user_id,'enable-banking',p_name,'SE',p_session,'active',p_valid_until,1) returning * into c;
 else
   if not found or c.id is distinct from p_connection_id or c.consent_revision is distinct from p_revision or (c.sync_until>now()) then raise exception 'Consent target changed or is syncing'; end if;
 end if;
 for a in select * from jsonb_to_recordset(p_accounts) as x(uid text,account_hash text,identity_hashes text[],iban_hash text,iban_masked text,name text,currency text,cash_account_type text,include_balance boolean) loop
   if coalesce(length(a.uid),0)=0 or coalesce(length(a.account_hash),0)=0 or coalesce(length(a.currency),0)=0 then raise exception 'Missing account identity'; end if;
   hashes:=array(select distinct h from unnest(array[a.account_hash]||coalesce(a.identity_hashes,'{}')) h where h is not null and length(h)>0 order by h);
   -- Stable provider hashes (including secondary BBAN/IBAN hashes) or validated owner-scoped full IBAN hash; never masked digits.
   select coalesce(array_agg(distinct coalesce(b.merged_into_account_id,b.id)),'{}') into matches
   from public.bank_accounts b where b.user_id=p_user_id and b.connection_id=c.id
   and ((array[b.account_hash]||b.identity_hashes) && hashes or (a.iban_hash is not null and b.iban_hash=a.iban_hash))
   and b.currency=a.currency;
   if cardinality(matches)=0 then
     if exists(select 1 from public.bank_accounts b where b.user_id=p_user_id and b.connection_id=c.id and b.account_hash=a.account_hash) then raise exception 'Account identity currency conflict'; end if;
     insert into public.bank_accounts(user_id,connection_id,external_uid,account_hash,identity_hashes,iban_hash,iban_masked,name,currency,cash_account_type,active,include_balance)
     values(p_user_id,c.id,a.uid,a.account_hash,hashes,a.iban_hash,a.iban_masked,a.name,a.currency,a.cash_account_type,true,coalesce(a.include_balance,false)) returning id into canonical;
   else
     -- If two historical rows are proven to be the same account, prefer the oldest canonical ID.
     select b.id,b.iban_hash,b.currency into canonical,existing_iban,existing_currency from public.bank_accounts b
       where b.user_id=p_user_id and b.connection_id=c.id and b.id=any(matches) and b.merged_into_account_id is null order by b.created_at,b.id limit 1 for update;
     if canonical is null then raise exception 'Invalid account alias'; end if;
     if exists(select 1 from public.bank_accounts b where b.user_id=p_user_id and b.connection_id=c.id and b.id=any(matches) and b.iban_hash is not null and a.iban_hash is not null and b.iban_hash<>a.iban_hash) then raise exception 'Conflicting account IBAN evidence'; end if;
     if canonical=any(used) or exists(select 1 from unnest(matches) m where m=any(used)) then raise exception 'Duplicate account in consent'; end if;
     select coalesce(array_agg(b.id),'{}') into aliases from public.bank_accounts b where b.user_id=p_user_id and b.connection_id=c.id and b.id<>canonical and (b.id=any(matches) or b.merged_into_account_id=any(matches));
     select array(select distinct h from public.bank_accounts b cross join lateral unnest(array[b.account_hash]||b.identity_hashes) h where b.user_id=p_user_id and b.connection_id=c.id and (b.id=canonical or b.id=any(aliases)) union select unnest(hashes) order by 1) into hashes;
     -- Keep original IDs and transaction FKs. Alias rows are inactive and excluded from cash.
     update public.bank_accounts set merged_into_account_id=canonical,active=false,include_balance=false where user_id=p_user_id and connection_id=c.id and id=any(aliases);
     update public.bank_accounts set external_uid=a.uid,identity_hashes=hashes,iban_hash=coalesce(a.iban_hash,existing_iban),iban_masked=coalesce(a.iban_masked,iban_masked),
       name=a.name,cash_account_type=a.cash_account_type,active=true,balance_at=null,booked_balance_at=null
       where user_id=p_user_id and id=canonical;
   end if;
   if canonical=any(used) then raise exception 'Duplicate account in consent'; end if;
   used:=array_append(used,canonical);
 end loop;
 update public.bank_accounts set active=false where user_id=p_user_id and connection_id=c.id and not(id=any(used)) and active;
 -- A historical row with only the same masked suffix is not proof of identity.
 -- Keep both accounts and queue the suspected alias for statement verification.
 insert into public.review_items(user_id,item_key,type,transaction_ids,question,suggestion,blocking)
 select p_user_id,'possible_account_alias:'||least(current_account.id,b.id)::text||':'||greatest(current_account.id,b.id)::text,'import_gap','{}',
   'Two historical/current accounts have the same masked suffix, but stable identity does not prove they are the same. Verify account identity and historical imports.',
   jsonb_build_object('accountIds',array[current_account.id,b.id],'maskedSuffix',current_account.iban_masked),true
 from public.bank_accounts current_account join public.bank_accounts b on b.user_id=current_account.user_id and b.connection_id=current_account.connection_id and b.id<>current_account.id and b.currency=current_account.currency and b.iban_masked=current_account.iban_masked
 where current_account.user_id=p_user_id and current_account.connection_id=c.id and current_account.active and not b.active and current_account.merged_into_account_id is null and b.merged_into_account_id is null and current_account.iban_masked is not null
 on conflict(user_id,item_key) do nothing;
 -- New session and all account changes commit together. Existing checkpoint and ID stay intact.
 if p_intent='renew' then
   update public.bank_connections set session_id=p_session,status='active',valid_until=p_valid_until,disconnected_at=null,last_error=null,consent_revision=consent_revision+1,sync_token=null,sync_until=null
   where user_id=p_user_id and id=c.id;
 end if;
 update public.current_balances set bank_balance_stale=true where user_id=p_user_id and balance_source='bank';
 return c.id;
end $$;
create function public.bank_stop_connection(p_user_id uuid,p_connection_id uuid,p_token uuid) returns text
language plpgsql security invoker set search_path='' as $$
declare c public.bank_connections%rowtype;
begin
 if auth.role() is distinct from 'service_role' then raise exception 'Server only' using errcode='42501'; end if;
 select * into c from public.bank_connections where user_id=p_user_id and id=p_connection_id for update;
 if not found then raise exception 'Connection not found'; end if;
 if c.disconnected_at is not null then return null; end if;
 if c.sync_until>now() then raise exception 'Connection is syncing'; end if;
 update public.bank_connections set disconnected_at=now(),consent_revision=consent_revision+1,sync_token=p_token,sync_until=now()+interval '2 minutes',last_error=null
 where user_id=p_user_id and id=c.id;
 update public.bank_accounts set active=false where user_id=p_user_id and connection_id=c.id;
 update public.current_balances set bank_balance_stale=true where user_id=p_user_id and balance_source='bank';
 return c.session_id;
end $$;
-- Learn stable alternatives from the current provider session, including for accounts renewed before 2.2.
-- Current active account remains the canonical sync target; older inactive IDs retain their history.
create function public.bank_enrich_account_identity(p_user_id uuid,p_connection_id uuid,p_token uuid,p_uid text,p_hashes text[])
returns integer language plpgsql security invoker set search_path='' as $$
declare a public.bank_accounts%rowtype; aliases uuid[]; combined text[]; changed integer;
begin
 if auth.role() is distinct from 'service_role' then raise exception 'Server only' using errcode='42501'; end if;
 perform 1 from public.bank_connections where user_id=p_user_id and id=p_connection_id and sync_token=p_token and disconnected_at is null for update;
 if not found then raise exception 'Sync lease changed'; end if;
 select * into a from public.bank_accounts where user_id=p_user_id and connection_id=p_connection_id and external_uid=p_uid and active and merged_into_account_id is null;
 if not found then return 0; end if;
 -- Verify that the session UID also agrees with stored stable identity; never equate UIDs across sessions.
 if not ((array[a.account_hash]||a.identity_hashes) && p_hashes) then
   insert into public.review_items(user_id,item_key,type,transaction_ids,question,suggestion,blocking)
   values(p_user_id,'account_identity_conflict:'||a.id::text,'import_gap','{}','Current session account identifier disagrees with saved stable identity. Verify bank coverage.',jsonb_build_object('accountId',a.id),true)
   on conflict(user_id,item_key) do nothing;
   return 0;
 end if;
 combined:=array(select distinct h from unnest(array[a.account_hash]||a.identity_hashes||p_hashes) h where h is not null and length(h)>0 order by h);
 select coalesce(array_agg(b.id),'{}') into aliases from public.bank_accounts b
 where b.user_id=p_user_id and b.connection_id=p_connection_id and b.id<>a.id and not b.active and b.merged_into_account_id is null and b.currency=a.currency
 and ((array[b.account_hash]||b.identity_hashes) && combined or (a.iban_hash is not null and b.iban_hash=a.iban_hash))
 and (a.iban_hash is null or b.iban_hash is null or a.iban_hash=b.iban_hash);
 -- Flatten earlier aliases to a single canonical account.
 update public.bank_accounts set merged_into_account_id=a.id,active=false,include_balance=false where user_id=p_user_id and connection_id=p_connection_id and (id=any(aliases) or merged_into_account_id=any(aliases));
 get diagnostics changed=row_count;
 select array(select distinct h from public.bank_accounts b cross join lateral unnest(array[b.account_hash]||b.identity_hashes) h where b.user_id=p_user_id and b.connection_id=p_connection_id and (b.id=a.id or b.merged_into_account_id=a.id) union select unnest(combined) order by 1) into combined;
 update public.bank_accounts set identity_hashes=combined where user_id=p_user_id and id=a.id and identity_hashes is distinct from combined;
 return changed;
end $$;
revoke all on function public.bank_enrich_account_identity(uuid,uuid,uuid,text,text[]) from public,anon,authenticated;
grant execute on function public.bank_enrich_account_identity(uuid,uuid,uuid,text,text[]) to service_role;
-- Existing aliases can contain duplicate historical references. Exact single pairs only; everything else stays in Review.
create function public.bank_reconcile_aliases(p_user_id uuid) returns integer
language plpgsql security invoker set search_path='' as $$
declare g record; candidate record; first_row public.transactions%rowtype; second_row public.transactions%rowtype; changed integer:=0;
begin
 if auth.role() is distinct from 'service_role' then raise exception 'Server only' using errcode='42501'; end if;
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_user_id::text,2101));
 for g in
   select coalesce(a.merged_into_account_id,a.id) canonical,t.external_id,array_agg(t.id order by (a.merged_into_account_id is not null),t.created_at,t.id) ids
   from public.transactions t join public.bank_accounts a on a.user_id=t.user_id and a.id=t.bank_account_id
   where t.user_id=p_user_id and t.external_id is not null and (a.merged_into_account_id is not null or exists(select 1 from public.bank_accounts b where b.user_id=p_user_id and b.merged_into_account_id=a.id))
   group by coalesce(a.merged_into_account_id,a.id),t.external_id having count(*)>1
 loop
   select * into first_row from public.transactions where user_id=p_user_id and id=g.ids[1];
   select * into second_row from public.transactions where user_id=p_user_id and id=g.ids[2];
   if cardinality(g.ids)=2 and first_row.reconciliation_link_id is not null and first_row.reconciliation_link_id=second_row.reconciliation_link_id and (second_row.accounting_role='ignored_duplicate' or first_row.accounting_role='ignored_duplicate') then continue; end if;
   if cardinality(g.ids)=2 and first_row.amount_ore=second_row.amount_ore and first_row.direction=second_row.direction and first_row.transaction_date=second_row.transaction_date
     and first_row.reconciliation_link_id is null and second_row.reconciliation_link_id is null and first_row.liability_account_id is null and second_row.liability_account_id is null
     and first_row.accounting_role is null and second_row.accounting_role is null and first_row.bill_id is null and second_row.bill_id is null
     and not exists(select 1 from public.transaction_links l where l.user_id=p_user_id and l.kind='duplicate' and l.status='rejected' and g.ids <@ (l.source_ids||l.target_ids)) then
     insert into public.transaction_links(user_id,kind,source_ids,target_ids,match_key,confidence,status,created_by,reason)
     values(p_user_id,'duplicate',array[first_row.id],array[second_row.id],'',100,'confirmed','auto','Same proven account identity and identical stable booked reference, amount, direction and date.')
     on conflict(user_id,match_key) do nothing;
     if found then changed:=changed+1;continue;end if;
   end if;
   insert into public.review_items(user_id,item_key,type,transaction_ids,question,suggestion,blocking)
   values(p_user_id,'account_alias_duplicate:'||g.canonical::text||':'||md5(g.external_id),'import_gap',g.ids,'Possible duplicated history after bank renewal. Verify stable reference and existing links; original rows retained.',jsonb_build_object('canonicalAccountId',g.canonical),true)
   on conflict(user_id,item_key) do nothing;
   update public.transactions set reconciliation_pending=true where user_id=p_user_id and id=any(g.ids) and reconciliation_link_id is null and accounting_role_source is distinct from 'user' and accounting_role_source is distinct from 'grok';
 end loop;
 -- Without stable account identity, a matching reference across active/inactive accounts is only a review candidate.
 for candidate in
   select x.id first_id,y.id second_id,a.id current_id,b.id historical_id
   from public.transactions x join public.bank_accounts a on a.user_id=x.user_id and a.id=x.bank_account_id
   join public.bank_accounts b on b.user_id=a.user_id and b.connection_id=a.connection_id and b.currency=a.currency and b.id<>a.id and not b.active and b.merged_into_account_id is null
   join public.transactions y on y.user_id=x.user_id and y.bank_account_id=b.id and y.external_id=x.external_id and y.amount_ore=x.amount_ore and y.direction=x.direction and y.transaction_date=x.transaction_date
   where x.user_id=p_user_id and a.active and a.merged_into_account_id is null and x.external_id is not null
 loop
   if exists(select 1 from public.transaction_links l where l.user_id=p_user_id and l.kind='duplicate' and l.status='confirmed' and array[candidate.first_id,candidate.second_id] <@ (l.source_ids||l.target_ids)) then continue; end if;
   insert into public.review_items(user_id,item_key,type,transaction_ids,question,suggestion,blocking)
   values(p_user_id,'possible_legacy_duplicate:'||least(candidate.first_id,candidate.second_id)::text||':'||greatest(candidate.first_id,candidate.second_id)::text,'import_gap',
     array[candidate.first_id,candidate.second_id],'Matching booked references on current and historical accounts; account identity is not proven. Verify both statements before suppressing either entry.',
     jsonb_build_object('accountIds',array[candidate.current_id,candidate.historical_id]),true)
   on conflict(user_id,item_key) do nothing;
   if found then
     update public.transactions set reconciliation_pending=true where user_id=p_user_id and id=any(array[candidate.first_id,candidate.second_id])
       and reconciliation_link_id is null and accounting_role_source is distinct from 'user' and accounting_role_source is distinct from 'grok';
   end if;
 end loop;
 return changed;
end $$;
revoke all on function public.bank_finish_consent(uuid,text,text,uuid,integer,text,timestamptz,jsonb),public.bank_stop_connection(uuid,uuid,uuid),public.bank_reconcile_aliases(uuid) from public,anon,authenticated;
grant execute on function public.bank_finish_consent(uuid,text,text,uuid,integer,text,timestamptz,jsonb),public.bank_stop_connection(uuid,uuid,uuid),public.bank_reconcile_aliases(uuid) to service_role;
commit;
