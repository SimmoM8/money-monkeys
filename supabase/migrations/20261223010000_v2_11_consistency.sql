-- v2.11.0 consistency: invoice-period resolutions, income ranges and per-occurrence overrides.
-- Additive and idempotent. Does not infer accountant decisions.
begin;

alter table public.income_sources
  add column if not exists max_amount_ore bigint,
  add column if not exists first_payment_on date;

do $$ begin
  alter table public.income_sources
    add constraint income_sources_max_amount_check
    check (max_amount_ore is null or (max_amount_ore between amount_ore and 9007199254740991));
exception when duplicate_object then null;
end $$;

do $$ begin
  alter table public.income_sources
    add constraint income_sources_first_payment_on_check
    check (first_payment_on is null or isfinite(first_payment_on));
exception when duplicate_object then null;
end $$;

-- Composite owner key must exist before the override foreign key.
do $$ begin
  alter table public.income_sources add constraint income_sources_id_user_unique unique (id, user_id);
exception when duplicate_object then null;
end $$;

create table if not exists public.income_occurrence_overrides (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  income_source_id uuid not null,
  occurrence_month text not null check (occurrence_month ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  occurrence_date date check (occurrence_date is null or (isfinite(occurrence_date) and occurrence_date >= (occurrence_month||'-01')::date and occurrence_date < ((occurrence_month||'-01')::date + interval '1 month'))),
  amount_ore bigint check (amount_ore is null or amount_ore between 1 and 9007199254740991),
  max_amount_ore bigint check (max_amount_ore is null or max_amount_ore between 1 and 9007199254740991),
  uncertain boolean not null default false,
  skip boolean not null default false,
  note text check (note is null or length(note)<=2000),
  rationale text not null check (length(btrim(rationale)) between 1 and 2000),
  created_by text not null default 'grok' check (created_by in ('grok','user')),
  author_label text check (author_label is null or length(author_label) between 1 and 80),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, user_id),
  unique (user_id, income_source_id, occurrence_month),
  foreign key (income_source_id, user_id) references public.income_sources(id, user_id) on delete cascade,
  check (skip or amount_ore is not null),
  check (max_amount_ore is null or amount_ore is null or max_amount_ore >= amount_ore),
  check (not skip or (amount_ore is null and max_amount_ore is null))
);

create table if not exists public.invoice_period_resolutions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  period_start date not null check (isfinite(period_start)),
  period_end date not null check (isfinite(period_end) and period_end >= period_start),
  resolution text not null check (resolution = 'no_invoice'),
  rationale text not null check (length(btrim(rationale)) between 1 and 2000),
  evidence_note text check (evidence_note is null or length(btrim(evidence_note)) between 1 and 2000),
  created_by text not null default 'grok' check (created_by in ('grok','user')),
  author_label text check (author_label is null or length(author_label) between 1 and 80),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, user_id),
  unique (user_id, period_start, period_end)
);

create index if not exists income_occurrence_overrides_source_idx
  on public.income_occurrence_overrides (user_id, income_source_id, occurrence_month);
create index if not exists invoice_period_resolutions_period_idx
  on public.invoice_period_resolutions (user_id, period_start, period_end);

drop trigger if exists income_occurrence_overrides_touch_updated_at on public.income_occurrence_overrides;
create trigger income_occurrence_overrides_touch_updated_at
  before update on public.income_occurrence_overrides
  for each row execute function private.touch_updated_at();

drop trigger if exists invoice_period_resolutions_touch_updated_at on public.invoice_period_resolutions;
create trigger invoice_period_resolutions_touch_updated_at
  before update on public.invoice_period_resolutions
  for each row execute function private.touch_updated_at();

drop trigger if exists stamp_accountant_author on public.income_occurrence_overrides;
create trigger stamp_accountant_author
  before insert or update on public.income_occurrence_overrides
  for each row execute function private.stamp_accountant_author();

drop trigger if exists stamp_accountant_author on public.invoice_period_resolutions;
create trigger stamp_accountant_author
  before insert or update on public.invoice_period_resolutions
  for each row execute function private.stamp_accountant_author();

alter table public.income_occurrence_overrides enable row level security;
alter table public.invoice_period_resolutions enable row level security;

revoke all on public.income_occurrence_overrides, public.invoice_period_resolutions from public, anon, authenticated;
grant select on public.income_occurrence_overrides, public.invoice_period_resolutions to authenticated;

drop policy if exists income_occurrence_overrides_select_own on public.income_occurrence_overrides;
create policy income_occurrence_overrides_select_own on public.income_occurrence_overrides
  for select to authenticated using ((select auth.uid()) = user_id);

drop policy if exists invoice_period_resolutions_select_own on public.invoice_period_resolutions;
create policy invoice_period_resolutions_select_own on public.invoice_period_resolutions
  for select to authenticated using ((select auth.uid()) = user_id);

create or replace function public.upsert_income_occurrence_override(p_row jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  u uuid := auth.uid();
  source uuid;
  month text;
  rec public.income_occurrence_overrides;
begin
  if u is null or auth.role() is distinct from 'authenticated' then
    raise exception 'Authentication required.' using errcode='42501';
  end if;
  if jsonb_typeof(p_row) is distinct from 'object' then
    raise exception 'Invalid income override.' using errcode='22023';
  end if;
  if exists (
    select 1 from jsonb_object_keys(p_row) k
    where k not in ('income_source_id','occurrence_month','occurrence_date','amount_ore','max_amount_ore','uncertain','skip','note','rationale')
  ) then
    raise exception 'Invalid income override.' using errcode='22023';
  end if;
  source := (p_row->>'income_source_id')::uuid;
  month := p_row->>'occurrence_month';
  if source is null or month is null or month !~ '^[0-9]{4}-(0[1-9]|1[0-2])$' then
    raise exception 'Invalid income override.' using errcode='22023';
  end if;
  if coalesce(length(btrim(p_row->>'rationale')),0) not between 1 and 2000 then
    raise exception 'Invalid income override.' using errcode='22023';
  end if;
  if not exists (select 1 from public.income_sources s where s.user_id=u and s.id=source) then
    raise exception 'Record not found.' using errcode='22023';
  end if;
  insert into public.income_occurrence_overrides (
    user_id, income_source_id, occurrence_month, occurrence_date, amount_ore, max_amount_ore,
    uncertain, skip, note, rationale, created_by
  ) values (
    u, source, month,
    nullif(p_row->>'occurrence_date','')::date,
    case when coalesce((p_row->>'skip')::boolean,false) then null else (p_row->>'amount_ore')::bigint end,
    case when coalesce((p_row->>'skip')::boolean,false) then null else nullif(p_row->>'max_amount_ore','')::bigint end,
    coalesce((p_row->>'uncertain')::boolean,false),
    coalesce((p_row->>'skip')::boolean,false),
    nullif(btrim(p_row->>'note'),''),
    btrim(p_row->>'rationale'),
    'grok'
  )
  on conflict (user_id, income_source_id, occurrence_month) do update set
    occurrence_date = excluded.occurrence_date,
    amount_ore = excluded.amount_ore,
    max_amount_ore = excluded.max_amount_ore,
    uncertain = excluded.uncertain,
    skip = excluded.skip,
    note = excluded.note,
    rationale = excluded.rationale,
    created_by = excluded.created_by
  returning * into rec;
  return to_jsonb(rec) - 'user_id';
end $$;

create or replace function public.clear_income_occurrence_override(p_income_source_id uuid, p_occurrence_month text, p_rationale text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare u uuid := auth.uid(); deleted integer;
begin
  if u is null or auth.role() is distinct from 'authenticated' then
    raise exception 'Authentication required.' using errcode='42501';
  end if;
  if p_income_source_id is null or p_occurrence_month is null or p_occurrence_month !~ '^[0-9]{4}-(0[1-9]|1[0-2])$'
     or coalesce(length(btrim(p_rationale)),0) not between 1 and 2000 then
    raise exception 'Invalid income override.' using errcode='22023';
  end if;
  delete from public.income_occurrence_overrides
    where user_id=u and income_source_id=p_income_source_id and occurrence_month=p_occurrence_month;
  get diagnostics deleted = row_count;
  if deleted <> 1 then raise exception 'Record not found.' using errcode='22023'; end if;
  return jsonb_build_object('cleared', true, 'income_source_id', p_income_source_id, 'occurrence_month', p_occurrence_month);
end $$;

create or replace function public.confirm_no_klarna_invoice(p_period_start date, p_period_end date, p_rationale text, p_evidence_note text default null) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  u uuid := auth.uid();
  rec public.invoice_period_resolutions;
  item text;
begin
  if u is null or auth.role() is distinct from 'authenticated' then
    raise exception 'Authentication required.' using errcode='42501';
  end if;
  if p_period_start is null or p_period_end is null or p_period_end < p_period_start
     or extract(day from p_period_start) <> 15 or extract(day from p_period_end) <> 14
     or coalesce(length(btrim(p_rationale)),0) not between 1 and 2000
     or (p_evidence_note is not null and length(btrim(p_evidence_note)) not between 1 and 2000) then
    raise exception 'Invalid invoice period resolution.' using errcode='22023';
  end if;
  if exists (
    select 1 from public.obligations o
    where o.user_id=u and o.kind='klarna_monthly_invoice' and o.period_start=p_period_start and o.period_end=p_period_end
  ) then
    raise exception 'Invoice evidence already exists for this period.' using errcode='22023';
  end if;
  insert into public.invoice_period_resolutions (
    user_id, period_start, period_end, resolution, rationale, evidence_note, created_by
  ) values (
    u, p_period_start, p_period_end, 'no_invoice', btrim(p_rationale), nullif(btrim(p_evidence_note),''), 'grok'
  )
  on conflict (user_id, period_start, period_end) do update set
    rationale = excluded.rationale,
    evidence_note = excluded.evidence_note,
    created_by = excluded.created_by
  returning * into rec;
  item := 'missing_klarna_invoice:' || p_period_start::text || ':' || p_period_end::text;
  update public.review_items
    set status='resolved', resolved_by='grok',
        resolution_notes=coalesce(nullif(btrim(p_evidence_note),''), btrim(p_rationale))
    where user_id=u and item_key=item and type='missing_klarna_invoice' and status is distinct from 'resolved';
  return to_jsonb(rec) - 'user_id';
end $$;

revoke all on function public.upsert_income_occurrence_override(jsonb) from public, anon, authenticated;
revoke all on function public.clear_income_occurrence_override(uuid, text, text) from public, anon, authenticated;
revoke all on function public.confirm_no_klarna_invoice(date, date, text, text) from public, anon, authenticated;
grant execute on function public.upsert_income_occurrence_override(jsonb) to authenticated;
grant execute on function public.clear_income_occurrence_override(uuid, text, text) to authenticated;
grant execute on function public.confirm_no_klarna_invoice(date, date, text, text) to authenticated;

-- Completeness must not reopen a period the accountant confirmed has no invoice.
create or replace function public.refresh_obligation_reviews(p_reviews jsonb) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare u uuid:=auth.uid(); q record; key text; ids uuid[]; written integer:=0;
begin
 if u is null or auth.role() is distinct from 'authenticated' then raise exception 'Authentication required.' using errcode='42501';end if;
 if jsonb_typeof(p_reviews) is distinct from 'array' or jsonb_array_length(p_reviews)>200 then raise exception 'Invalid obligation.' using errcode='22023';end if;
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(u::text,2101));
 for q in select * from jsonb_to_recordset(p_reviews) as x(item_key text,type text,transaction_ids uuid[],question text,suggestion jsonb,blocking boolean) loop
   if q.type='missing_klarna_invoice' then
     if exists(select 1 from public.obligations o where o.user_id=u and o.kind='klarna_monthly_invoice' and o.period_start=(q.suggestion->>'period_start')::date and o.period_end=(q.suggestion->>'period_end')::date) then continue;end if;
     if exists(select 1 from public.invoice_period_resolutions r where r.user_id=u and r.resolution='no_invoice' and r.period_start=(q.suggestion->>'period_start')::date and r.period_end=(q.suggestion->>'period_end')::date) then continue;end if;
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
   -- Only reopen verified definite gaps. Preserve dismissed possible payments, refund decisions and confirmed no-invoice periods.
   if q.type in ('missing_klarna_invoice','uninterpreted_source_document','unmatched_klarna_payment') then
     update public.review_items set status='open',resolution_notes=null,resolved_by=null
     where user_id=u and item_key=q.item_key and type=q.type and status<>'open'
       and not (q.type='missing_klarna_invoice' and exists(
         select 1 from public.invoice_period_resolutions r
         where r.user_id=u and r.resolution='no_invoice'
           and r.period_start=(q.suggestion->>'period_start')::date
           and r.period_end=(q.suggestion->>'period_end')::date
       ));
   end if;
   written:=written+1;
 end loop;
 return jsonb_build_object('checked',written);
end $$;

commit;
