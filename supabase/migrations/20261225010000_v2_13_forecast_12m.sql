-- v2.13.0: rolling 12-month forecast plans and locked monthly baseline snapshots.
-- Additive and idempotent. Does not infer accountant decisions.
begin;

create table if not exists public.forecast_monthly_plans (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  year_month text not null check (year_month ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  expected_in_ore bigint not null check (expected_in_ore between 0 and 9007199254740991),
  expected_out_ore bigint not null check (expected_out_ore between 0 and 9007199254740991),
  breakdown jsonb check (breakdown is null or jsonb_typeof(breakdown) = 'object'),
  note text check (note is null or length(btrim(note)) between 1 and 2000),
  rationale text not null check (length(btrim(rationale)) between 1 and 2000),
  created_by text not null default 'grok' check (created_by in ('grok','user')),
  author_label text check (author_label is null or length(author_label) between 1 and 80),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, user_id),
  unique (user_id, year_month)
);

create table if not exists public.forecast_monthly_snapshots (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  year_month text not null check (year_month ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  expected_in_ore bigint not null check (expected_in_ore between 0 and 9007199254740991),
  expected_out_ore bigint not null check (expected_out_ore between 0 and 9007199254740991),
  expected_net_ore bigint not null check (expected_net_ore = expected_in_ore - expected_out_ore),
  expected_start_balance_ore bigint check (expected_start_balance_ore is null or expected_start_balance_ore between -9007199254740991 and 9007199254740991),
  expected_end_balance_ore bigint check (expected_end_balance_ore is null or expected_end_balance_ore between -9007199254740991 and 9007199254740991),
  locked_at timestamptz not null default now(),
  note text check (note is null or length(btrim(note)) between 1 and 2000),
  rationale text not null check (length(btrim(rationale)) between 1 and 2000),
  created_by text not null default 'grok' check (created_by in ('grok','user')),
  author_label text check (author_label is null or length(author_label) between 1 and 80),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, user_id),
  unique (user_id, year_month)
);

create index if not exists forecast_monthly_plans_month_idx
  on public.forecast_monthly_plans (user_id, year_month);
create index if not exists forecast_monthly_snapshots_month_idx
  on public.forecast_monthly_snapshots (user_id, year_month);

drop trigger if exists forecast_monthly_plans_touch_updated_at on public.forecast_monthly_plans;
create trigger forecast_monthly_plans_touch_updated_at
  before update on public.forecast_monthly_plans
  for each row execute function private.touch_updated_at();

drop trigger if exists forecast_monthly_snapshots_touch_updated_at on public.forecast_monthly_snapshots;
create trigger forecast_monthly_snapshots_touch_updated_at
  before update on public.forecast_monthly_snapshots
  for each row execute function private.touch_updated_at();

drop trigger if exists stamp_accountant_author on public.forecast_monthly_plans;
create trigger stamp_accountant_author
  before insert or update on public.forecast_monthly_plans
  for each row execute function private.stamp_accountant_author();

drop trigger if exists stamp_accountant_author on public.forecast_monthly_snapshots;
create trigger stamp_accountant_author
  before insert or update on public.forecast_monthly_snapshots
  for each row execute function private.stamp_accountant_author();

alter table public.forecast_monthly_plans enable row level security;
alter table public.forecast_monthly_snapshots enable row level security;

revoke all on public.forecast_monthly_plans, public.forecast_monthly_snapshots from public, anon, authenticated;
grant select on public.forecast_monthly_plans, public.forecast_monthly_snapshots to authenticated;

drop policy if exists forecast_monthly_plans_select_own on public.forecast_monthly_plans;
create policy forecast_monthly_plans_select_own on public.forecast_monthly_plans
  for select to authenticated using ((select auth.uid()) = user_id);

drop policy if exists forecast_monthly_snapshots_select_own on public.forecast_monthly_snapshots;
create policy forecast_monthly_snapshots_select_own on public.forecast_monthly_snapshots
  for select to authenticated using ((select auth.uid()) = user_id);

create or replace function public.upsert_forecast_monthly_plan(p_row jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  u uuid := auth.uid();
  ym text;
  in_ore bigint;
  out_ore bigint;
  rec public.forecast_monthly_plans;
begin
  if u is null or auth.role() is distinct from 'authenticated' then
    raise exception 'Authentication required.' using errcode='42501';
  end if;
  if jsonb_typeof(p_row) is distinct from 'object' then
    raise exception 'Invalid monthly forecast plan.' using errcode='22023';
  end if;
  if exists (
    select 1 from jsonb_object_keys(p_row) k
    where k not in ('year_month','expected_in_ore','expected_out_ore','breakdown','note','rationale')
  ) then
    raise exception 'Invalid monthly forecast plan.' using errcode='22023';
  end if;
  ym := p_row->>'year_month';
  if ym is null or ym !~ '^[0-9]{4}-(0[1-9]|1[0-2])$' then
    raise exception 'Invalid monthly forecast plan.' using errcode='22023';
  end if;
  if coalesce(length(btrim(p_row->>'rationale')),0) not between 1 and 2000 then
    raise exception 'Invalid monthly forecast plan.' using errcode='22023';
  end if;
  if (p_row ? 'breakdown') and p_row->'breakdown' is not null and jsonb_typeof(p_row->'breakdown') <> 'object' then
    raise exception 'Invalid monthly forecast plan.' using errcode='22023';
  end if;
  begin
    in_ore := (p_row->>'expected_in_ore')::bigint;
    out_ore := (p_row->>'expected_out_ore')::bigint;
  exception when others then
    raise exception 'Invalid monthly forecast plan.' using errcode='22023';
  end;
  if in_ore is null or out_ore is null or in_ore < 0 or out_ore < 0 then
    raise exception 'Invalid monthly forecast plan.' using errcode='22023';
  end if;

  insert into public.forecast_monthly_plans (
    user_id, year_month, expected_in_ore, expected_out_ore, breakdown, note, rationale, created_by
  ) values (
    u, ym, in_ore, out_ore,
    case when p_row ? 'breakdown' and p_row->'breakdown' is not null then p_row->'breakdown' else null end,
    nullif(btrim(p_row->>'note'),''),
    btrim(p_row->>'rationale'),
    'grok'
  )
  on conflict (user_id, year_month) do update set
    expected_in_ore = excluded.expected_in_ore,
    expected_out_ore = excluded.expected_out_ore,
    breakdown = excluded.breakdown,
    note = excluded.note,
    rationale = excluded.rationale,
    created_by = excluded.created_by
  returning * into rec;
  return to_jsonb(rec) - 'user_id';
end $$;

create or replace function public.delete_forecast_monthly_plan(p_year_month text, p_rationale text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare u uuid := auth.uid(); deleted integer;
begin
  if u is null or auth.role() is distinct from 'authenticated' then
    raise exception 'Authentication required.' using errcode='42501';
  end if;
  if p_year_month is null or p_year_month !~ '^[0-9]{4}-(0[1-9]|1[0-2])$' or coalesce(length(btrim(p_rationale)),0) not between 1 and 2000 then
    raise exception 'Invalid monthly forecast plan.' using errcode='22023';
  end if;
  delete from public.forecast_monthly_plans where user_id = u and year_month = p_year_month;
  get diagnostics deleted = row_count;
  return jsonb_build_object('deleted', deleted, 'year_month', p_year_month);
end $$;

create or replace function public.upsert_forecast_monthly_snapshot(p_row jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  u uuid := auth.uid();
  ym text;
  in_ore bigint;
  out_ore bigint;
  start_bal bigint;
  end_bal bigint;
  rec public.forecast_monthly_snapshots;
begin
  if u is null or auth.role() is distinct from 'authenticated' then
    raise exception 'Authentication required.' using errcode='42501';
  end if;
  if jsonb_typeof(p_row) is distinct from 'object' then
    raise exception 'Invalid monthly forecast snapshot.' using errcode='22023';
  end if;
  if exists (
    select 1 from jsonb_object_keys(p_row) k
    where k not in ('year_month','expected_in_ore','expected_out_ore','expected_start_balance_ore','expected_end_balance_ore','note','rationale')
  ) then
    raise exception 'Invalid monthly forecast snapshot.' using errcode='22023';
  end if;
  ym := p_row->>'year_month';
  if ym is null or ym !~ '^[0-9]{4}-(0[1-9]|1[0-2])$' then
    raise exception 'Invalid monthly forecast snapshot.' using errcode='22023';
  end if;
  if coalesce(length(btrim(p_row->>'rationale')),0) not between 1 and 2000 then
    raise exception 'Invalid monthly forecast snapshot.' using errcode='22023';
  end if;
  begin
    in_ore := (p_row->>'expected_in_ore')::bigint;
    out_ore := (p_row->>'expected_out_ore')::bigint;
    start_bal := nullif(p_row->>'expected_start_balance_ore','')::bigint;
    end_bal := nullif(p_row->>'expected_end_balance_ore','')::bigint;
  exception when others then
    raise exception 'Invalid monthly forecast snapshot.' using errcode='22023';
  end;
  if in_ore is null or out_ore is null or in_ore < 0 or out_ore < 0 then
    raise exception 'Invalid monthly forecast snapshot.' using errcode='22023';
  end if;

  insert into public.forecast_monthly_snapshots (
    user_id, year_month, expected_in_ore, expected_out_ore, expected_net_ore,
    expected_start_balance_ore, expected_end_balance_ore, locked_at, note, rationale, created_by
  ) values (
    u, ym, in_ore, out_ore, in_ore - out_ore,
    start_bal, end_bal, now(),
    nullif(btrim(p_row->>'note'),''),
    btrim(p_row->>'rationale'),
    'grok'
  )
  on conflict (user_id, year_month) do update set
    expected_in_ore = excluded.expected_in_ore,
    expected_out_ore = excluded.expected_out_ore,
    expected_net_ore = excluded.expected_net_ore,
    expected_start_balance_ore = excluded.expected_start_balance_ore,
    expected_end_balance_ore = excluded.expected_end_balance_ore,
    locked_at = now(),
    note = excluded.note,
    rationale = excluded.rationale,
    created_by = excluded.created_by
  returning * into rec;
  return to_jsonb(rec) - 'user_id';
end $$;

create or replace function public.delete_forecast_monthly_snapshot(p_year_month text, p_rationale text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare u uuid := auth.uid(); deleted integer;
begin
  if u is null or auth.role() is distinct from 'authenticated' then
    raise exception 'Authentication required.' using errcode='42501';
  end if;
  if p_year_month is null or p_year_month !~ '^[0-9]{4}-(0[1-9]|1[0-2])$' or coalesce(length(btrim(p_rationale)),0) not between 1 and 2000 then
    raise exception 'Invalid monthly forecast snapshot.' using errcode='22023';
  end if;
  delete from public.forecast_monthly_snapshots where user_id = u and year_month = p_year_month;
  get diagnostics deleted = row_count;
  return jsonb_build_object('deleted', deleted, 'year_month', p_year_month);
end $$;

revoke all on function
  public.upsert_forecast_monthly_plan(jsonb),
  public.delete_forecast_monthly_plan(text, text),
  public.upsert_forecast_monthly_snapshot(jsonb),
  public.delete_forecast_monthly_snapshot(text, text)
from public, anon, authenticated;

grant execute on function
  public.upsert_forecast_monthly_plan(jsonb),
  public.delete_forecast_monthly_plan(text, text),
  public.upsert_forecast_monthly_snapshot(jsonb),
  public.delete_forecast_monthly_snapshot(text, text)
to authenticated;

commit;
