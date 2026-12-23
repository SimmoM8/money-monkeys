-- Disposable database only. Every record is synthetic.
begin;
insert into auth.users(id) values ('00000000-0000-4000-8000-000000002201'),('00000000-0000-4000-8000-000000002202');
insert into public.income_sources(id,user_id,name,amount_ore,pay_day,category,active)
values ('00000000-0000-4000-8000-000000002210','00000000-0000-4000-8000-000000002201','Synthetic income',10000,25,'other-income',true);
insert into public.review_items(id,user_id,item_key,type,transaction_ids,question,suggestion,blocking,status)
values ('00000000-0000-4000-8000-000000002220','00000000-0000-4000-8000-000000002201','missing_klarna_invoice:2026-10-15:2026-11-14','missing_klarna_invoice','{}','Closed period','{"period_start":"2026-10-15","period_end":"2026-11-14"}',true,'dismissed');
set local role authenticated;
select set_config('request.jwt.claim.role','authenticated',true);
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000002201',true);
do $$
declare result jsonb;
begin
  result:=public.upsert_income_occurrence_override(jsonb_build_object(
    'income_source_id','00000000-0000-4000-8000-000000002210',
    'occurrence_month','2027-01',
    'amount_ore',391000,
    'uncertain',true,
    'rationale','Synthetic January hours unknown'
  ));
  if result->>'amount_ore'<>'391000' then raise exception 'Override was not stored'; end if;
  result:=public.confirm_no_klarna_invoice('2026-10-15','2026-11-14','Synthetic confirmation','Checked the Klarna app');
  if result->>'resolution'<>'no_invoice' then raise exception 'Resolution was not stored'; end if;
  if (select status from public.review_items where id='00000000-0000-4000-8000-000000002220')<>'resolved' then
    raise exception 'Confirmed period did not resolve the review';
  end if;
  perform public.refresh_obligation_reviews(jsonb_build_array(jsonb_build_object(
    'item_key','missing_klarna_invoice:2026-10-15:2026-11-14',
    'type','missing_klarna_invoice',
    'transaction_ids','{}'::uuid[],
    'question','Closed period',
    'suggestion',jsonb_build_object('period_start','2026-10-15','period_end','2026-11-14'),
    'blocking',true
  )));
  if (select status from public.review_items where id='00000000-0000-4000-8000-000000002220')<>'resolved' then
    raise exception 'Completeness reopened a confirmed no-invoice period';
  end if;
end $$;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000002202',true);
do $$ begin
  if exists(select 1 from public.income_occurrence_overrides) or exists(select 1 from public.invoice_period_resolutions) then
    raise exception 'Cross-owner read';
  end if;
  begin
    perform public.upsert_income_occurrence_override(jsonb_build_object(
      'income_source_id','00000000-0000-4000-8000-000000002210',
      'occurrence_month','2027-02',
      'amount_ore',10000,
      'rationale','Foreign write'
    ));
    raise exception 'Cross-owner write accepted';
  exception when invalid_parameter_value then null;
  end;
end $$;
rollback;
