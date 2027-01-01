begin;

insert into auth.users (id) values ('11111111-1111-4111-8111-111111111111') on conflict (id) do nothing;

select set_config('request.jwt.claims', '{"sub":"11111111-1111-4111-8111-111111111111","role":"authenticated"}', true);
set local role authenticated;

do $$
declare
  v_b jsonb;
  v_g jsonb;
  v_g2 jsonb;
begin
  -- Verify 0 kr savings + explicit rent_ore + family_repayments_ore succeed
  v_b := public.upsert_monthly_budget(jsonb_build_object(
    'year_month', '2027-01',
    'income_ore', 2800000,
    'rent_ore', 861900,
    'fixed_bills_ore', 210000,
    'debt_repayments_ore', 350000,
    'family_repayments_ore', 100000,
    'planned_savings_ore', 0,
    'everyday_budget_ore', 800000,
    'rationale', 'v2.15 test budget with zero savings'
  ));
  if (v_b->>'rent_ore')::bigint <> 861900 or (v_b->>'family_repayments_ore')::bigint <> 100000 or (v_b->>'planned_savings_ore')::bigint <> 0 then
    raise exception 'Monthly budget v2.15 fields mismatch: %', v_b;
  end if;

  -- Verify month-precision and week-precision wanted_date + monthly_share_ore
  v_g := public.upsert_savings_goal(jsonb_build_object(
    'name', 'Emergency buffer',
    'kind', 'goal',
    'target_ore', 1500000,
    'saved_ore', 0,
    'priority', 0,
    'wanted_date', '2027-06',
    'wanted_precision', 'month',
    'monthly_share_ore', 250000
  ));
  if v_g->>'wanted_date' <> '2027-06' or v_g->>'wanted_precision' <> 'month' or (v_g->>'monthly_share_ore')::bigint <> 250000 then
    raise exception 'Savings goal month wanted_date mismatch: %', v_g;
  end if;

  v_g2 := public.upsert_savings_goal(jsonb_build_object(
    'name', 'Summer trip',
    'kind', 'mission',
    'target_ore', 600000,
    'saved_ore', 100000,
    'priority', 1,
    'wanted_date', '2027-W24',
    'wanted_precision', 'week',
    'monthly_share_ore', 0
  ));
  if v_g2->>'wanted_date' <> '2027-W24' or v_g2->>'wanted_precision' <> 'week' or (v_g2->>'monthly_share_ore')::bigint <> 0 then
    raise exception 'Savings goal week wanted_date mismatch: %', v_g2;
  end if;
end $$;

rollback;
