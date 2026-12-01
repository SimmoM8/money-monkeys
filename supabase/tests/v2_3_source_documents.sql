-- Synthetic evidence only. Rollback-only: never run against live data.
begin;
insert into auth.users(id) values ('00000000-0000-4000-8000-000000000801'),('00000000-0000-4000-8000-000000000802');
set local role authenticated;
select set_config('request.jwt.claim.role','authenticated',true);
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000801',true);
do $$
declare
 u uuid:=auth.uid(); other_owner uuid:='00000000-0000-4000-8000-000000000802';
 original jsonb; changed jsonb; copy_doc jsonb; fresh jsonb; response jsonb; doc_id uuid; imported_at timestamptz;
 original_hash text:=encode(sha256(convert_to('synthetic@example.invalid'||chr(10)||'2026-10-15T06:22:00Z'||chr(10)||'Synthetic invoice'||chr(10)||'Synthetic body'||chr(10),'UTF8')),'hex');
 changed_hash text:=encode(sha256(convert_to('synthetic@example.invalid'||chr(10)||'2026-10-15T06:22:00Z'||chr(10)||'Synthetic invoice'||chr(10)||'Changed body'||chr(10),'UTF8')),'hex');
begin
 original:=jsonb_build_object('provider_message_id','<synthetic@example.invalid>','sender','synthetic@example.invalid','received_at','2026-10-15T08:22:00+02:00','subject','Synthetic invoice','body_html',null,'body_text','Synthetic body','content_hash',original_hash,'ingested_by','grok','user_id',other_owner);
 response:=public.import_source_documents(jsonb_build_array(original));
 if response->'results'->0->>'inserted' is distinct from 'true' then raise exception 'Initial import failed';end if;
 doc_id:=(response->'results'->0->>'id')::uuid;
 select ingested_at into imported_at from public.source_documents where id=doc_id and user_id=u;
 if imported_at is null then raise exception 'Payload owner was trusted';end if;
 response:=public.import_source_documents(jsonb_build_array(original));
 if response->'results'->0->>'inserted' is distinct from 'false' or (response->'results'->0->>'id')::uuid is distinct from doc_id
 or not exists(select 1 from public.source_documents where id=doc_id and ingested_at=imported_at and body_text='Synthetic body') then raise exception 'Replay changed evidence';end if;
 changed:=original||jsonb_build_object('body_text','Changed body','content_hash',changed_hash);
 fresh:=original||jsonb_build_object('provider_message_id','<fresh@example.invalid>');
 response:=public.import_source_documents(jsonb_build_array(fresh,changed));
 if response->>'error' is distinct from 'Source document already exists with different content.' or (response->'conflicts'->0->>'id')::uuid is distinct from doc_id
 or response->'conflicts'->0->>'content_hash' is distinct from original_hash
 or (select count(*) from public.source_documents)<>1 or not exists(select 1 from public.source_documents where id=doc_id and body_text='Synthetic body')
 or not exists(select 1 from public.review_items where user_id=u and type='source_document_changed' and blocking and status='open' and suggestion->>'source_document_id'=doc_id::text)
 then raise exception 'Conflict did not preserve atomic evidence and review';end if;
 update public.review_items set status='resolved',resolved_by='user',resolution_notes='Synthetic review' where user_id=u and type='source_document_changed';
 perform public.import_source_documents(jsonb_build_array(changed));
 if not exists(select 1 from public.review_items where type='source_document_changed' and status='open' and resolved_by is null) then raise exception 'Real hash conflict did not reopen review';end if;
 copy_doc:=original||jsonb_build_object('provider_message_id','<copy@example.invalid>');
 response:=public.import_source_documents(jsonb_build_array(copy_doc));
 if response->'results'->0->>'inserted' is distinct from 'true' or (select count(*) from public.source_documents)<>2
 or not exists(select 1 from public.review_items where type='source_document_duplicate_hash' and not blocking and status='open') then raise exception 'Distinct message with same hash was lost';end if;
 begin
  perform public.import_source_documents(jsonb_build_array(fresh,original||jsonb_build_object('content_hash',repeat('0',64))));
  raise exception 'Expected hash rejection';
 exception when invalid_parameter_value then null;end;
 if (select count(*) from public.source_documents)<>2 then raise exception 'Invalid batch partially committed';end if;
 begin
  update public.source_documents set body_text='Changed' where id=doc_id;
  raise exception 'Document update allowed';
 exception when insufficient_privilege then null;end;
 begin
  delete from public.source_documents where id=doc_id;
  raise exception 'Document delete allowed';
 exception when insufficient_privilege then null;end;
 begin
  insert into public.source_documents(user_id,provider,provider_message_id,content_hash,sender,received_at,subject,body_text,ingested_by)
  values(other_owner,'outlook_email','<cross-owner@example.invalid>',original_hash,'synthetic@example.invalid','2026-10-15T06:22:00Z','Synthetic invoice','Synthetic body','grok');
  raise exception 'Cross-owner insert allowed';
 exception when insufficient_privilege then null;end;
end $$;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000802',true);
do $$ begin
 if exists(select id from public.source_documents) or exists(select id from public.review_items where type like 'source_document_%') then raise exception 'Cross-owner evidence visible';end if;
end $$;
reset role;set local role anon;select set_config('request.jwt.claim.role','anon',true);
do $$ begin
 begin perform id from public.source_documents;raise exception 'Anonymous evidence read';exception when insufficient_privilege then null;end;
 begin perform public.import_source_documents('[]'::jsonb);raise exception 'Anonymous import allowed';exception when insufficient_privilege then null;end;
end $$;
rollback;
