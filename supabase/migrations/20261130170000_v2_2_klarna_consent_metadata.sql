begin;
-- Persist partial provider coverage without changing any existing account/session constraints.
alter table public.bank_connections
 add column metadata jsonb not null default '{}'::jsonb check(jsonb_typeof(metadata)='object');

-- Keep the existing eight-argument function intact; the callback uses this overload.
-- Both consent and the coverage count commit (or roll back) together.
create function public.bank_finish_consent(
 p_user_id uuid,p_name text,p_intent text,p_connection_id uuid,p_revision integer,
 p_session text,p_valid_until timestamptz,p_accounts jsonb,p_skipped_accounts integer
) returns uuid language plpgsql security invoker set search_path='' as $$
declare connection_uuid uuid;
begin
 if auth.role() is distinct from 'service_role' then
   raise exception 'Server only' using errcode='42501';
 end if;
 if p_skipped_accounts is null or p_skipped_accounts<0 then
   raise exception 'Invalid skipped account count';
 end if;
 connection_uuid:=public.bank_finish_consent(p_user_id,p_name,p_intent,p_connection_id,p_revision,p_session,p_valid_until,p_accounts);
 update public.bank_connections
 set metadata=metadata||jsonb_build_object('skipped_accounts_without_uid',p_skipped_accounts)
 where user_id=p_user_id and id=connection_uuid;
 if not found then raise exception 'Connection not found'; end if;
 return connection_uuid;
end $$;
revoke all on function public.bank_finish_consent(uuid,text,text,uuid,integer,text,timestamptz,jsonb,integer) from public,anon,authenticated;
grant execute on function public.bank_finish_consent(uuid,text,text,uuid,integer,text,timestamptz,jsonb,integer) to service_role;
commit;
