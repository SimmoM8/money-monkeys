begin;
create table public.source_documents (
 id uuid primary key default gen_random_uuid(),
 user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
 provider text not null check(provider='outlook_email'),
 provider_message_id text not null check(length(provider_message_id) between 1 and 1024 and length(btrim(provider_message_id))>0),
 content_hash text not null check(content_hash ~ '^[0-9a-f]{64}$'),
 sender text not null check(length(sender) between 1 and 320 and length(btrim(sender))>0),
 received_at timestamptz not null check(isfinite(received_at)),
 subject text not null default '' check(length(subject)<=2000),
 body_html text, body_text text,
 ingested_by text not null check(ingested_by in ('grok','user')),
 ingested_at timestamptz not null default now(),
 created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
 unique(id,user_id), unique(user_id,provider,provider_message_id),
 check(coalesce(length(body_html),0)>0 or coalesce(length(body_text),0)>0),
 check(content_hash=encode(sha256(convert_to(sender||chr(10)||to_char(received_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"')||chr(10)||subject||chr(10)||coalesce(nullif(body_html,''),body_text)||chr(10),'UTF8')),'hex'))
);
alter table public.source_documents enable row level security;
revoke all on public.source_documents from public,anon,authenticated;
grant select on public.source_documents to authenticated;
grant insert(provider,provider_message_id,content_hash,sender,received_at,subject,body_html,body_text,ingested_by,user_id) on public.source_documents to authenticated;
create policy source_documents_select on public.source_documents for select to authenticated using ((select auth.uid()) = user_id);
create policy source_documents_insert on public.source_documents for insert to authenticated with check ((select auth.uid()) = user_id);
create index source_documents_received_idx on public.source_documents(user_id,received_at,id);
create index source_documents_hash_idx on public.source_documents(user_id,content_hash);
-- Immutable evidence: no authenticated update/delete grants or policies.
-- Use one stable RFC 5322 Message-ID namespace (or consistently supplied Outlook item IDs), never mix.
-- Return conflicts rather than raising: conflict reviews must commit while no new documents are inserted.
create function public.import_source_documents(p_documents jsonb) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare
 u uuid:=auth.uid(); d record; old_doc public.source_documents%rowtype;
 result jsonb:='[]'; conflicts jsonb:='[]'; inserted_id uuid; duplicate_ids uuid[];
begin
 if u is null or auth.role() is distinct from 'authenticated' then raise exception 'Authentication required.' using errcode='42501';end if;
 if jsonb_typeof(p_documents) is distinct from 'array' then raise exception 'Invalid source document.' using errcode='22023';end if;
 if jsonb_array_length(p_documents) not between 1 and 100 then raise exception 'Invalid source document.' using errcode='22023';end if;
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(u::text,2301));
 -- Validate the entire batch before performing any writes, including direct authenticated RPC callers.
 for d in select * from jsonb_to_recordset(p_documents) as x(provider_message_id text,content_hash text,sender text,received_at timestamptz,subject text,body_html text,body_text text,ingested_by text) loop
   if d.provider_message_id is null or length(d.provider_message_id) not between 1 and 1024 or length(btrim(d.provider_message_id))=0
   or d.sender is null or length(d.sender) not between 1 and 320 or length(btrim(d.sender))=0
   or d.received_at is null or not isfinite(d.received_at) or d.subject is null or length(d.subject)>2000
   or (coalesce(length(d.body_html),0)=0 and coalesce(length(d.body_text),0)=0)
   or d.ingested_by is null or d.ingested_by not in ('grok','user')
   or d.content_hash is distinct from encode(sha256(convert_to(d.sender||chr(10)||to_char(d.received_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"')||chr(10)||d.subject||chr(10)||coalesce(nullif(d.body_html,''),d.body_text)||chr(10),'UTF8')),'hex')
   then raise exception 'Invalid source document.' using errcode='22023';end if;
 end loop;
 if exists(select 1 from jsonb_to_recordset(p_documents) as x(provider_message_id text,content_hash text) group by provider_message_id having count(distinct content_hash)>1) then
   raise exception 'Conflicting message IDs in import batch.' using errcode='22023';
 end if;
 for d in select distinct on (provider_message_id) provider_message_id,content_hash from jsonb_to_recordset(p_documents) as x(provider_message_id text,content_hash text) order by provider_message_id loop
   select * into old_doc from public.source_documents where user_id=u and provider='outlook_email' and provider_message_id=d.provider_message_id;
   if found and old_doc.content_hash<>d.content_hash then
     conflicts:=conflicts||jsonb_build_array(jsonb_build_object('message_id',d.provider_message_id,'id',old_doc.id,'content_hash',old_doc.content_hash));
     insert into public.review_items(user_id,item_key,type,question,suggestion,blocking)
     values(u,'source_document_changed:outlook_email:'||d.provider_message_id,'source_document_changed','Source document already exists with different content. Compare the original with the new source.',jsonb_build_object('source_document_id',old_doc.id,'existing_hash',old_doc.content_hash,'incoming_hash',d.content_hash),true)
     on conflict(user_id,item_key) do update set status='open',blocking=true,suggestion=excluded.suggestion,resolution_notes=null,resolved_by=null;
   end if;
 end loop;
 if jsonb_array_length(conflicts)>0 then
   return jsonb_build_object('error','Source document already exists with different content.','conflicts',conflicts);
 end if;
 for d in select * from jsonb_to_recordset(p_documents) as x(provider_message_id text,content_hash text,sender text,received_at timestamptz,subject text,body_html text,body_text text,ingested_by text) loop
   inserted_id:=null;
   insert into public.source_documents(user_id,provider,provider_message_id,content_hash,sender,received_at,subject,body_html,body_text,ingested_by)
   values(u,'outlook_email',d.provider_message_id,d.content_hash,d.sender,d.received_at,d.subject,d.body_html,d.body_text,d.ingested_by)
   on conflict(user_id,provider,provider_message_id) do nothing returning id into inserted_id;
   select * into strict old_doc from public.source_documents where user_id=u and provider='outlook_email' and provider_message_id=d.provider_message_id;
   -- An out-of-band insert that races this RPC cannot bypass immutability or report success for a changed hash.
   if old_doc.content_hash<>d.content_hash then raise exception 'Source document changed concurrently. Retry import.' using errcode='40001';end if;
   result:=result||jsonb_build_array(jsonb_build_object('message_id',d.provider_message_id,'id',old_doc.id,'inserted',inserted_id is not null,'content_hash',old_doc.content_hash));
   if inserted_id is not null then
     select array_agg(id order by id) into duplicate_ids from public.source_documents where user_id=u and content_hash=d.content_hash and id<>inserted_id;
     if cardinality(duplicate_ids)>0 then
       insert into public.review_items(user_id,item_key,type,question,suggestion,blocking)
       values(u,'source_document_duplicate_hash:outlook_email:'||d.content_hash,'source_document_duplicate_hash','Different source message IDs share the same content hash. Verify whether they are copies.',jsonb_build_object('content_hash',d.content_hash,'source_document_ids',duplicate_ids||inserted_id),false)
       on conflict(user_id,item_key) do update set status='open',suggestion=excluded.suggestion,resolution_notes=null,resolved_by=null;
     end if;
   end if;
 end loop;
 return jsonb_build_object('results',result);
end $$;
revoke all on function public.import_source_documents(jsonb) from public,anon,authenticated;
grant execute on function public.import_source_documents(jsonb) to authenticated;
commit;
