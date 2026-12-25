-- Disposable database only. Every record is synthetic.
begin;
insert into auth.users(id) values ('00000000-0000-4000-8000-000000002401'),('00000000-0000-4000-8000-000000002402');
set local role authenticated;
select set_config('request.jwt.claim.role','authenticated',true);
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000002401',true);

do $$
declare g1 jsonb; g2 jsonb; b jsonb; c jsonb;
begin
  g1 := public.upsert_savings_goal(jsonb_build_object('name','Emergency buffer','kind','goal','target_ore',1500000,'saved_ore',250000,'priority',0));
  g2 := public.upsert_savings_goal(jsonb_build_object('name','New desk lamp','kind','wishlist','target_ore',120000,'saved_ore',0,'priority',1));
  if g1->>'name' <> 'Emergency buffer' or g2->>'kind' <> 'wishlist' then
    raise exception 'Savings goals not stored';
  end if;
  -- Promote wishlist to goal
  g2 := public.upsert_savings_goal(jsonb_build_object('id',g2->>'id','name','New desk lamp','kind','goal','target_ore',120000,'saved_ore',0,'priority',1));
  if g2->>'kind' <> 'goal' then raise exception 'Promotion failed'; end if;
  if (public.reorder_savings_goals(array[(g2->>'id')::uuid, (g1->>'id')::uuid])->>'updated')::int <> 2 then
    raise exception 'Reorder failed';
  end if;

  b := public.upsert_monthly_budget(jsonb_build_object(
    'year_month','2027-01','income_ore',2600000,'fixed_bills_ore',900000,'debt_repayments_ore',400000,'planned_savings_ore',500000,'everyday_budget_ore',800000,'rationale','Synthetic Jan budget'
  ));
  if b->>'everyday_budget_ore' <> '800000' then raise exception 'Budget not stored'; end if;

  c := public.upsert_budget_category_target(jsonb_build_object(
    'year_month','2027-01','category_key','groceries','target_ore',350000,'rationale','Synthetic groceries target'
  ));
  if c->>'target_ore' <> '350000' then raise exception 'Category target not stored'; end if;
end $$;

select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000002402',true);
do $$ begin
  if exists(select 1 from public.savings_goals) or exists(select 1 from public.monthly_budgets) or exists(select 1 from public.budget_category_targets) then
    raise exception 'Cross-owner read leaked v2.14 rows';
  end if;
  if (public.delete_monthly_budget('2027-01','Cross user')->>'deleted')::int <> 0 then
    raise exception 'Cross-owner delete affected budget';
  end if;
  if (public.delete_budget_category_target('2027-01','groceries','Cross user')->>'deleted')::int <> 0 then
    raise exception 'Cross-owner delete affected category target';
  end if;
end $$;
rollback;
