begin;

-- v2.15.0: Unify Monthly Budget, Savings Goals & Forecast
-- Adds explicit rent_ore & family_repayments_ore to monthly_budgets,
-- and wanted_date (month/week/day precision) & monthly_share_ore to savings_goals.
-- Additive and idempotent. Does not infer accountant decisions.

alter table public.monthly_budgets
  add column if not exists rent_ore bigint not null default 0 check (rent_ore between 0 and 9007199254740991),
  add column if not exists family_repayments_ore bigint not null default 0 check (family_repayments_ore between 0 and 9007199254740991);

alter table public.savings_goals
  add column if not exists wanted_date text check (wanted_date is null or wanted_date ~ '^([0-9]{4}-(0[1-9]|1[0-2])(-[0-9]{2})?|[0-9]{4}-W(0[1-9]|[1-4][0-9]|5[0-3]))$'),
  add column if not exists wanted_precision text not null default 'month' check (wanted_precision in ('day','week','month')),
  add column if not exists monthly_share_ore bigint check (monthly_share_ore is null or monthly_share_ore between 0 and 9007199254740991);

-- Backfill wanted_date from target_date for existing rows that don't have wanted_date yet
update public.savings_goals
set wanted_date = to_char(target_date, 'YYYY-MM-DD'),
    wanted_precision = 'day'
where wanted_date is null and target_date is not null;

-- Update upsert_savings_goal RPC to persist wanted_date, wanted_precision, monthly_share_ore
create or replace function public.upsert_savings_goal(p_row jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
  v_id uuid;
  v_name text;
  v_kind text;
  v_status text;
  v_target bigint;
  v_saved bigint;
  v_priority integer;
  v_target_date date;
  v_wanted_date text;
  v_wanted_precision text;
  v_monthly_share bigint;
  v_note text;
  v_rationale text;
  v_created_by text;
  v_out public.savings_goals;
begin
  if v_uid is null then raise exception 'Unauthorized'; end if;
  if p_row is null or jsonb_typeof(p_row) <> 'object' then
    raise exception 'Invalid savings goal payload';
  end if;

  v_id := nullif(btrim(coalesce(p_row->>'id','')), '')::uuid;
  v_name := btrim(coalesce(p_row->>'name',''));
  if length(v_name) < 1 or length(v_name) > 160 then
    raise exception 'Invalid savings goal name';
  end if;

  v_kind := coalesce(nullif(btrim(p_row->>'kind'),''), 'goal');
  if v_kind not in ('goal','mission','wishlist') then
    raise exception 'Invalid savings goal kind';
  end if;

  v_status := coalesce(nullif(btrim(p_row->>'status'),''), 'active');
  if v_status not in ('active','paused','completed','archived') then
    raise exception 'Invalid savings goal status';
  end if;

  v_target := (p_row->>'target_ore')::bigint;
  if v_target is null or v_target < 1 or v_target > 9007199254740991 then
    raise exception 'Invalid target_ore';
  end if;

  v_saved := coalesce((p_row->>'saved_ore')::bigint, 0);
  if v_saved < 0 or v_saved > 9007199254740991 then
    raise exception 'Invalid saved_ore';
  end if;

  v_priority := coalesce((p_row->>'priority')::integer, 0);
  if v_priority < 0 or v_priority > 10000 then
    raise exception 'Invalid priority';
  end if;

  v_target_date := nullif(btrim(coalesce(p_row->>'target_date','')), '')::date;
  v_wanted_date := nullif(btrim(coalesce(p_row->>'wanted_date','')), '');
  if v_wanted_date is null and v_target_date is not null then
    v_wanted_date := to_char(v_target_date, 'YYYY-MM-DD');
  end if;
  if v_wanted_date is not null and v_wanted_date !~ '^([0-9]{4}-(0[1-9]|1[0-2])(-[0-9]{2})?|[0-9]{4}-W(0[1-9]|[1-4][0-9]|5[0-3]))$' then
    raise exception 'Invalid wanted_date (expected YYYY-MM, YYYY-Www, or YYYY-MM-DD)';
  end if;

  v_wanted_precision := coalesce(
    nullif(btrim(p_row->>'wanted_precision'),''),
    case
      when v_wanted_date ~ '^[0-9]{4}-W' then 'week'
      when v_wanted_date ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then 'day'
      else 'month'
    end
  );
  if v_wanted_precision not in ('day','week','month') then
    raise exception 'Invalid wanted_precision';
  end if;

  if p_row ? 'monthly_share_ore' and nullif(btrim(coalesce(p_row->>'monthly_share_ore','')), '') is not null then
    v_monthly_share := (p_row->>'monthly_share_ore')::bigint;
    if v_monthly_share < 0 or v_monthly_share > 9007199254740991 then
      raise exception 'Invalid monthly_share_ore';
    end if;
  else
    v_monthly_share := null;
  end if;

  v_note := nullif(btrim(coalesce(p_row->>'note','')), '');
  v_rationale := nullif(btrim(coalesce(p_row->>'rationale','')), '');
  v_created_by := coalesce(nullif(btrim(p_row->>'created_by'),''), 'user');
  if v_created_by not in ('grok','user') then
    raise exception 'Invalid created_by';
  end if;

  if v_id is not null then
    update public.savings_goals
    set name = v_name,
        kind = v_kind,
        status = v_status,
        target_ore = v_target,
        saved_ore = v_saved,
        priority = v_priority,
        target_date = v_target_date,
        wanted_date = v_wanted_date,
        wanted_precision = v_wanted_precision,
        monthly_share_ore = v_monthly_share,
        note = v_note,
        rationale = v_rationale,
        created_by = v_created_by
    where id = v_id and user_id = v_uid
    returning * into v_out;

    if not found then
      raise exception 'Savings goal not found';
    end if;
  else
    insert into public.savings_goals (
      user_id, name, kind, status, target_ore, saved_ore, priority, target_date,
      wanted_date, wanted_precision, monthly_share_ore, note, rationale, created_by
    ) values (
      v_uid, v_name, v_kind, v_status, v_target, v_saved, v_priority, v_target_date,
      v_wanted_date, v_wanted_precision, v_monthly_share, v_note, v_rationale, v_created_by
    )
    returning * into v_out;
  end if;

  return to_jsonb(v_out);
end;
$$;

-- Update upsert_monthly_budget RPC to persist rent_ore and family_repayments_ore (0 kr allowed everywhere)
create or replace function public.upsert_monthly_budget(p_row jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
  v_month text;
  v_income bigint;
  v_rent bigint;
  v_fixed bigint;
  v_debt bigint;
  v_family bigint;
  v_savings bigint;
  v_everyday bigint;
  v_note text;
  v_rationale text;
  v_created_by text;
  v_out public.monthly_budgets;
begin
  if v_uid is null then raise exception 'Unauthorized'; end if;
  if p_row is null or jsonb_typeof(p_row) <> 'object' then
    raise exception 'Invalid monthly budget payload';
  end if;

  v_month := btrim(coalesce(p_row->>'year_month',''));
  if v_month !~ '^[0-9]{4}-(0[1-9]|1[0-2])$' then
    raise exception 'Invalid year_month';
  end if;

  v_income := (p_row->>'income_ore')::bigint;
  v_rent := coalesce((p_row->>'rent_ore')::bigint, 0);
  v_fixed := (p_row->>'fixed_bills_ore')::bigint;
  v_debt := (p_row->>'debt_repayments_ore')::bigint;
  v_family := coalesce((p_row->>'family_repayments_ore')::bigint, 0);
  v_savings := coalesce((p_row->>'planned_savings_ore')::bigint, 0);
  v_everyday := (p_row->>'everyday_budget_ore')::bigint;

  if v_income is null or v_fixed is null or v_debt is null or v_everyday is null
     or v_income < 0 or v_rent < 0 or v_fixed < 0 or v_debt < 0 or v_family < 0 or v_savings < 0 or v_everyday < 0 then
    raise exception 'Invalid monthly budget amounts';
  end if;

  v_note := nullif(btrim(coalesce(p_row->>'note','')), '');
  v_rationale := btrim(coalesce(p_row->>'rationale',''));
  if length(v_rationale) < 1 or length(v_rationale) > 2000 then
    raise exception 'Rationale is required';
  end if;

  v_created_by := coalesce(nullif(btrim(p_row->>'created_by'),''), 'grok');
  if v_created_by not in ('grok','user') then
    raise exception 'Invalid created_by';
  end if;

  insert into public.monthly_budgets (
    user_id, year_month, income_ore, rent_ore, fixed_bills_ore, debt_repayments_ore,
    family_repayments_ore, planned_savings_ore, everyday_budget_ore, note, rationale, created_by
  ) values (
    v_uid, v_month, v_income, v_rent, v_fixed, v_debt,
    v_family, v_savings, v_everyday, v_note, v_rationale, v_created_by
  )
  on conflict (user_id, year_month) do update
  set income_ore = excluded.income_ore,
      rent_ore = excluded.rent_ore,
      fixed_bills_ore = excluded.fixed_bills_ore,
      debt_repayments_ore = excluded.debt_repayments_ore,
      family_repayments_ore = excluded.family_repayments_ore,
      planned_savings_ore = excluded.planned_savings_ore,
      everyday_budget_ore = excluded.everyday_budget_ore,
      note = excluded.note,
      rationale = excluded.rationale,
      created_by = excluded.created_by
  returning * into v_out;

  return to_jsonb(v_out);
end;
$$;

grant execute on function public.upsert_savings_goal(jsonb) to authenticated;
grant execute on function public.upsert_monthly_budget(jsonb) to authenticated;

commit;
