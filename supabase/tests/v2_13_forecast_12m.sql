-- Disposable database only. Every record is synthetic.
begin;
insert into auth.users(id) values ('00000000-0000-4000-8000-000000002301'),('00000000-0000-4000-8000-000000002302');
set local role authenticated;
select set_config('request.jwt.claim.role','authenticated',true);
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000002301',true);

do $$
declare res jsonb;
begin
  res := public.upsert_forecast_monthly_plan(jsonb_build_object(
    'year_month','2027-01',
    'expected_in_ore',3205700,
    'expected_out_ore',2100000,
    'note','CSN + wages',
    'rationale','Synthetic January 12-month plan'
  ));
  if res->>'expected_in_ore' <> '3205700' or res->>'expected_out_ore' <> '2100000' then
    raise exception 'Monthly plan was not stored';
  end if;

  res := public.upsert_forecast_monthly_snapshot(jsonb_build_object(
    'year_month','2026-11',
    'expected_in_ore',2400000,
    'expected_out_ore',2150000,
    'expected_start_balance_ore',300000,
    'expected_end_balance_ore',550000,
    'note','Locked before Nov actuals',
    'rationale','Synthetic Nov baseline lock'
  ));
  if res->>'expected_net_ore' <> '250000' then
    raise exception 'Snapshot expected_net_ore was not computed deterministically';
  end if;
end $$;

select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000002302',true);
do $$ begin
  if exists(select 1 from public.forecast_monthly_plans) or exists(select 1 from public.forecast_monthly_snapshots) then
    raise exception 'Cross-owner read leaked forecast rows';
  end if;
  if (public.delete_forecast_monthly_plan('2027-01','Other user delete attempt')->>'deleted')::int <> 0 then
    raise exception 'Cross-owner delete affected another user plan';
  end if;
  if (public.delete_forecast_monthly_snapshot('2026-11','Other user delete attempt')->>'deleted')::int <> 0 then
    raise exception 'Cross-owner delete affected another user snapshot';
  end if;
end $$;

select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000002301',true);
do $$ begin
  if (public.delete_forecast_monthly_plan('2027-01','Cleanup')->>'deleted')::int <> 1 then
    raise exception 'Owner delete did not remove plan';
  end if;
  if (public.delete_forecast_monthly_snapshot('2026-11','Cleanup')->>'deleted')::int <> 1 then
    raise exception 'Owner delete did not remove snapshot';
  end if;
end $$;
rollback;
