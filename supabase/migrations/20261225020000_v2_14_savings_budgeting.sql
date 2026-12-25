begin;

-- v2.14.0: Savings & Goals (active goals, missions, wishlists) and Monthly Budgeting (baseline + category targets).
-- Additive and idempotent. Does not infer accountant decisions.

create table if not exists public.savings_goals (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  name text not null check (length(btrim(name)) between 1 and 160),
  kind text not null default 'goal' check (kind in ('goal','mission','wishlist')),
  status text not null default 'active' check (status in ('active','paused','completed','archived')),
  target_ore bigint not null check (target_ore between 1 and 9007199254740991),
  saved_ore bigint not null default 0 check (saved_ore between 0 and 9007199254740991),
  priority integer not null default 0 check (priority between 0 and 10000),
  target_date date check (target_date is null or isfinite(target_date)),
  note text check (note is null or length(btrim(note)) between 1 and 2000),
  rationale text check (rationale is null or length(btrim(rationale)) between 1 and 2000),
  created_by text not null default 'user' check (created_by in ('grok','user')),
  author_label text check (author_label is null or length(author_label) between 1 and 80),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, user_id)
);

create table if not exists public.monthly_budgets (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  year_month text not null check (year_month ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  income_ore bigint not null check (income_ore between 0 and 9007199254740991),
  fixed_bills_ore bigint not null check (fixed_bills_ore between 0 and 9007199254740991),
  debt_repayments_ore bigint not null check (debt_repayments_ore between 0 and 9007199254740991),
  planned_savings_ore bigint not null default 0 check (planned_savings_ore between 0 and 9007199254740991),
  everyday_budget_ore bigint not null check (everyday_budget_ore between 0 and 9007199254740991),
  note text check (note is null or length(btrim(note)) between 1 and 2000),
  rationale text not null check (length(btrim(rationale)) between 1 and 2000),
  created_by text not null default 'grok' check (created_by in ('grok','user')),
  author_label text check (author_label is null or length(author_label) between 1 and 80),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, user_id),
  unique (user_id, year_month)
);

create table if not exists public.budget_category_targets (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  year_month text not null check (year_month ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  category_key text not null check (length(btrim(category_key)) between 1 and 80),
  target_ore bigint not null check (target_ore between 0 and 9007199254740991),
  note text check (note is null or length(btrim(note)) between 1 and 2000),
  rationale text not null check (length(btrim(rationale)) between 1 and 2000),
  created_by text not null default 'grok' check (created_by in ('grok','user')),
  author_label text check (author_label is null or length(author_label) between 1 and 80),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, user_id),
  unique (user_id, year_month, category_key)
);

create index if not exists savings_goals_user_priority_idx
  on public.savings_goals (user_id, kind, priority, created_at);
create index if not exists monthly_budgets_user_month_idx
  on public.monthly_budgets (user_id, year_month);
create index if not exists budget_category_targets_user_month_idx
  on public.budget_category_targets (user_id, year_month, category_key);

drop trigger if exists savings_goals_touch_updated_at on public.savings_goals;
create trigger savings_goals_touch_updated_at
  before update on public.savings_goals
  for each row execute function private.touch_updated_at();

drop trigger if exists monthly_budgets_touch_updated_at on public.monthly_budgets;
create trigger monthly_budgets_touch_updated_at
  before update on public.monthly_budgets
  for each row execute function private.touch_updated_at();

drop trigger if exists budget_category_targets_touch_updated_at on public.budget_category_targets;
create trigger budget_category_targets_touch_updated_at
  before update on public.budget_category_targets
  for each row execute function private.touch_updated_at();

drop trigger if exists stamp_accountant_author on public.savings_goals;
create trigger stamp_accountant_author
  before insert or update on public.savings_goals
  for each row execute function private.stamp_accountant_author();

drop trigger if exists stamp_accountant_author on public.monthly_budgets;
create trigger stamp_accountant_author
  before insert or update on public.monthly_budgets
  for each row execute function private.stamp_accountant_author();

drop trigger if exists stamp_accountant_author on public.budget_category_targets;
create trigger stamp_accountant_author
  before insert or update on public.budget_category_targets
  for each row execute function private.stamp_accountant_author();

alter table public.savings_goals enable row level security;
alter table public.monthly_budgets enable row level security;
alter table public.budget_category_targets enable row level security;

revoke all on public.savings_goals, public.monthly_budgets, public.budget_category_targets from public, anon, authenticated;
grant select on public.savings_goals, public.monthly_budgets, public.budget_category_targets to authenticated;

drop policy if exists savings_goals_select_own on public.savings_goals;
create policy savings_goals_select_own on public.savings_goals
  for select to authenticated using ((select auth.uid()) = user_id);

drop policy if exists monthly_budgets_select_own on public.monthly_budgets;
create policy monthly_budgets_select_own on public.monthly_budgets
  for select to authenticated using ((select auth.uid()) = user_id);

drop policy if exists budget_category_targets_select_own on public.budget_category_targets;
create policy budget_category_targets_select_own on public.budget_category_targets
  for select to authenticated using ((select auth.uid()) = user_id);

create or replace function public.upsert_savings_goal(p_row jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  u uuid := auth.uid();
  gid uuid;
  gname text;
  gkind text;
  gstatus text;
  t_ore bigint;
  s_ore bigint;
  prio integer;
  tdate date;
  rec public.savings_goals;
begin
  if u is null or auth.role() is distinct from 'authenticated' then
    raise exception 'Authentication required.' using errcode='42501';
  end if;
  if jsonb_typeof(p_row) is distinct from 'object' then
    raise exception 'Invalid savings goal.' using errcode='22023';
  end if;
  if exists (
    select 1 from jsonb_object_keys(p_row) k
    where k not in ('id','name','kind','status','target_ore','saved_ore','priority','target_date','note','rationale','created_by')
  ) then
    raise exception 'Invalid savings goal.' using errcode='22023';
  end if;

  gid := nullif(p_row->>'id','')::uuid;
  gname := btrim(coalesce(p_row->>'name',''));
  gkind := coalesce(nullif(p_row->>'kind',''), 'goal');
  gstatus := coalesce(nullif(p_row->>'status',''), 'active');
  if length(gname) not between 1 and 160 or gkind not in ('goal','mission','wishlist') or gstatus not in ('active','paused','completed','archived') then
    raise exception 'Invalid savings goal.' using errcode='22023';
  end if;

  begin
    t_ore := (p_row->>'target_ore')::bigint;
    s_ore := coalesce(nullif(p_row->>'saved_ore','')::bigint, 0);
    prio := coalesce(nullif(p_row->>'priority','')::integer, 0);
    tdate := nullif(p_row->>'target_date','')::date;
  exception when others then
    raise exception 'Invalid savings goal.' using errcode='22023';
  end;
  if t_ore is null or t_ore < 1 or s_ore < 0 or prio < 0 or prio > 10000 then
    raise exception 'Invalid savings goal.' using errcode='22023';
  end if;

  if gid is not null then
    update public.savings_goals set
      name = gname,
      kind = gkind,
      status = gstatus,
      target_ore = t_ore,
      saved_ore = s_ore,
      priority = prio,
      target_date = tdate,
      note = nullif(btrim(p_row->>'note'),''),
      rationale = nullif(btrim(p_row->>'rationale'),'')
    where id = gid and user_id = u
    returning * into rec;
    if rec.id is null then
      raise exception 'Record not found.' using errcode='22023';
    end if;
  else
    insert into public.savings_goals (
      user_id, name, kind, status, target_ore, saved_ore, priority, target_date, note, rationale, created_by
    ) values (
      u, gname, gkind, gstatus, t_ore, s_ore, prio, tdate,
      nullif(btrim(p_row->>'note'),''),
      nullif(btrim(p_row->>'rationale'),''),
      coalesce(nullif(p_row->>'created_by',''), 'user')
    )
    returning * into rec;
  end if;
  return to_jsonb(rec) - 'user_id';
end $$;

create or replace function public.delete_savings_goal(p_id uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare u uuid := auth.uid(); deleted integer;
begin
  if u is null or auth.role() is distinct from 'authenticated' then
    raise exception 'Authentication required.' using errcode='42501';
  end if;
  if p_id is null then
    raise exception 'Invalid savings goal.' using errcode='22023';
  end if;
  delete from public.savings_goals where id = p_id and user_id = u;
  get diagnostics deleted = row_count;
  return jsonb_build_object('deleted', deleted, 'id', p_id);
end $$;

create or replace function public.reorder_savings_goals(p_ids uuid[]) returns jsonb
language plpgsql security definer set search_path='' as $$
declare u uuid := auth.uid(); idx integer; gid uuid; updated integer := 0;
begin
  if u is null or auth.role() is distinct from 'authenticated' then
    raise exception 'Authentication required.' using errcode='42501';
  end if;
  if p_ids is null or cardinality(p_ids) = 0 or cardinality(p_ids) > 200 then
    raise exception 'Invalid savings goal order.' using errcode='22023';
  end if;
  idx := 0;
  foreach gid in array p_ids loop
    update public.savings_goals set priority = idx where id = gid and user_id = u;
    if found then updated := updated + 1; end if;
    idx := idx + 1;
  end loop;
  return jsonb_build_object('updated', updated);
end $$;

create or replace function public.upsert_monthly_budget(p_row jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  u uuid := auth.uid();
  ym text;
  inc bigint;
  fix bigint;
  dbt bigint;
  sav bigint;
  ev bigint;
  rec public.monthly_budgets;
begin
  if u is null or auth.role() is distinct from 'authenticated' then
    raise exception 'Authentication required.' using errcode='42501';
  end if;
  if jsonb_typeof(p_row) is distinct from 'object' then
    raise exception 'Invalid monthly budget.' using errcode='22023';
  end if;
  if exists (
    select 1 from jsonb_object_keys(p_row) k
    where k not in ('year_month','income_ore','fixed_bills_ore','debt_repayments_ore','planned_savings_ore','everyday_budget_ore','note','rationale','created_by')
  ) then
    raise exception 'Invalid monthly budget.' using errcode='22023';
  end if;
  ym := p_row->>'year_month';
  if ym is null or ym !~ '^[0-9]{4}-(0[1-9]|1[0-2])$' or coalesce(length(btrim(p_row->>'rationale')),0) not between 1 and 2000 then
    raise exception 'Invalid monthly budget.' using errcode='22023';
  end if;
  begin
    inc := (p_row->>'income_ore')::bigint;
    fix := (p_row->>'fixed_bills_ore')::bigint;
    dbt := (p_row->>'debt_repayments_ore')::bigint;
    sav := coalesce(nullif(p_row->>'planned_savings_ore','')::bigint, 0);
    ev := (p_row->>'everyday_budget_ore')::bigint;
  exception when others then
    raise exception 'Invalid monthly budget.' using errcode='22023';
  end;
  if inc < 0 or fix < 0 or dbt < 0 or sav < 0 or ev < 0 then
    raise exception 'Invalid monthly budget.' using errcode='22023';
  end if;

  insert into public.monthly_budgets (
    user_id, year_month, income_ore, fixed_bills_ore, debt_repayments_ore,
    planned_savings_ore, everyday_budget_ore, note, rationale, created_by
  ) values (
    u, ym, inc, fix, dbt, sav, ev,
    nullif(btrim(p_row->>'note'),''),
    btrim(p_row->>'rationale'),
    coalesce(nullif(p_row->>'created_by',''), 'grok')
  )
  on conflict (user_id, year_month) do update set
    income_ore = excluded.income_ore,
    fixed_bills_ore = excluded.fixed_bills_ore,
    debt_repayments_ore = excluded.debt_repayments_ore,
    planned_savings_ore = excluded.planned_savings_ore,
    everyday_budget_ore = excluded.everyday_budget_ore,
    note = excluded.note,
    rationale = excluded.rationale,
    created_by = excluded.created_by
  returning * into rec;
  return to_jsonb(rec) - 'user_id';
end $$;

create or replace function public.delete_monthly_budget(p_year_month text, p_rationale text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare u uuid := auth.uid(); deleted integer;
begin
  if u is null or auth.role() is distinct from 'authenticated' then
    raise exception 'Authentication required.' using errcode='42501';
  end if;
  if p_year_month is null or p_year_month !~ '^[0-9]{4}-(0[1-9]|1[0-2])$' or coalesce(length(btrim(p_rationale)),0) not between 1 and 2000 then
    raise exception 'Invalid monthly budget.' using errcode='22023';
  end if;
  delete from public.monthly_budgets where user_id = u and year_month = p_year_month;
  get diagnostics deleted = row_count;
  return jsonb_build_object('deleted', deleted, 'year_month', p_year_month);
end $$;

create or replace function public.upsert_budget_category_target(p_row jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  u uuid := auth.uid();
  ym text;
  ckey text;
  t_ore bigint;
  rec public.budget_category_targets;
begin
  if u is null or auth.role() is distinct from 'authenticated' then
    raise exception 'Authentication required.' using errcode='42501';
  end if;
  if jsonb_typeof(p_row) is distinct from 'object' then
    raise exception 'Invalid budget category target.' using errcode='22023';
  end if;
  if exists (
    select 1 from jsonb_object_keys(p_row) k
    where k not in ('year_month','category_key','target_ore','note','rationale','created_by')
  ) then
    raise exception 'Invalid budget category target.' using errcode='22023';
  end if;
  ym := p_row->>'year_month';
  ckey := btrim(coalesce(p_row->>'category_key',''));
  if ym is null or ym !~ '^[0-9]{4}-(0[1-9]|1[0-2])$' or length(ckey) not between 1 and 80 or coalesce(length(btrim(p_row->>'rationale')),0) not between 1 and 2000 then
    raise exception 'Invalid budget category target.' using errcode='22023';
  end if;
  begin
    t_ore := (p_row->>'target_ore')::bigint;
  exception when others then
    raise exception 'Invalid budget category target.' using errcode='22023';
  end;
  if t_ore is null or t_ore < 0 then
    raise exception 'Invalid budget category target.' using errcode='22023';
  end if;

  insert into public.budget_category_targets (
    user_id, year_month, category_key, target_ore, note, rationale, created_by
  ) values (
    u, ym, ckey, t_ore,
    nullif(btrim(p_row->>'note'),''),
    btrim(p_row->>'rationale'),
    coalesce(nullif(p_row->>'created_by',''), 'grok')
  )
  on conflict (user_id, year_month, category_key) do update set
    target_ore = excluded.target_ore,
    note = excluded.note,
    rationale = excluded.rationale,
    created_by = excluded.created_by
  returning * into rec;
  return to_jsonb(rec) - 'user_id';
end $$;

create or replace function public.delete_budget_category_target(p_year_month text, p_category_key text, p_rationale text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare u uuid := auth.uid(); deleted integer;
begin
  if u is null or auth.role() is distinct from 'authenticated' then
    raise exception 'Authentication required.' using errcode='42501';
  end if;
  if p_year_month is null or p_year_month !~ '^[0-9]{4}-(0[1-9]|1[0-2])$' or coalesce(length(btrim(p_category_key)),0) not between 1 and 80 or coalesce(length(btrim(p_rationale)),0) not between 1 and 2000 then
    raise exception 'Invalid budget category target.' using errcode='22023';
  end if;
  delete from public.budget_category_targets where user_id = u and year_month = p_year_month and category_key = btrim(p_category_key);
  get diagnostics deleted = row_count;
  return jsonb_build_object('deleted', deleted, 'year_month', p_year_month, 'category_key', btrim(p_category_key));
end $$;

revoke all on function
  public.upsert_savings_goal(jsonb),
  public.delete_savings_goal(uuid),
  public.reorder_savings_goals(uuid[]),
  public.upsert_monthly_budget(jsonb),
  public.delete_monthly_budget(text, text),
  public.upsert_budget_category_target(jsonb),
  public.delete_budget_category_target(text, text, text)
from public, anon, authenticated;

grant execute on function
  public.upsert_savings_goal(jsonb),
  public.delete_savings_goal(uuid),
  public.reorder_savings_goals(uuid[]),
  public.upsert_monthly_budget(jsonb),
  public.delete_monthly_budget(text, text),
  public.upsert_budget_category_target(jsonb),
  public.delete_budget_category_target(text, text, text)
to authenticated;

commit;
