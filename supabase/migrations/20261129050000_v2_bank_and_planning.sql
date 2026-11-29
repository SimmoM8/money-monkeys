begin;
alter table public.categories add constraint categories_id_owner_unique unique(id,user_id);
create table public.bank_connections (
 id uuid primary key default gen_random_uuid(), user_id uuid not null default auth.uid() references auth.users(id) on delete cascade, created_at timestamptz not null default now(), updated_at timestamptz not null default now(), unique(id,user_id), provider text not null default 'enable-banking' check(provider='enable-banking'),
 aspsp_name text not null, aspsp_country text not null check(aspsp_country='SE'),
 session_id text not null, status text not null check(status in ('active','expired','error','setup_failed')),
 valid_until timestamptz not null, last_synced_at timestamptz, last_error text,
 sync_token uuid, sync_until timestamptz, unique(user_id,provider,aspsp_name,aspsp_country)
);
-- Explicit column privileges: never grant table-wide SELECT on connection credentials.
alter table public.bank_connections enable row level security;
revoke all on public.bank_connections from public, anon, authenticated;
grant select(id,user_id,provider,aspsp_name,aspsp_country,status,valid_until,last_synced_at,last_error,created_at,updated_at) on public.bank_connections to authenticated;
grant all on public.bank_connections to service_role;
create policy bank_connections_select on public.bank_connections for select to authenticated using ((select auth.uid()) = user_id);

create table public.bank_accounts (
 id uuid primary key default gen_random_uuid(), user_id uuid not null default auth.uid() references auth.users(id) on delete cascade, created_at timestamptz not null default now(), updated_at timestamptz not null default now(), unique(id,user_id), connection_id uuid not null, external_uid text not null, account_hash text not null,
 name text not null, iban_masked text, currency text not null, cash_account_type text,
 active boolean not null default true, include_balance boolean not null default false,
 last_balance_ore bigint check(last_balance_ore between -9007199254740991 and 9007199254740991), balance_at timestamptz,
 unique(user_id,connection_id,account_hash), foreign key(connection_id,user_id) references public.bank_connections(id,user_id)
);
alter table public.bank_accounts enable row level security;
revoke all on public.bank_accounts from public, anon, authenticated;
grant select on public.bank_accounts to authenticated;
grant all on public.bank_accounts to service_role;
create policy bank_accounts_select on public.bank_accounts for select to authenticated using ((select auth.uid()) = user_id);


create index bank_accounts_owner_idx on public.bank_accounts(user_id);
grant update(include_balance) on public.bank_accounts to authenticated;
create policy bank_accounts_update on public.bank_accounts for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

create table public.bank_auth_states (
 state_hash text primary key, user_id uuid not null references auth.users(id) on delete cascade,
 aspsp_name text not null, expires_at timestamptz not null
);
alter table public.bank_auth_states enable row level security;
-- No authenticated policy: consent state is consumed only by server callback.
revoke all on public.bank_auth_states from public, anon, authenticated;
grant all on public.bank_auth_states to service_role;

create table public.categorisation_rules (
 id uuid primary key default gen_random_uuid(), user_id uuid not null default auth.uid() references auth.users(id) on delete cascade, created_at timestamptz not null default now(), updated_at timestamptz not null default now(), unique(id,user_id), match_pattern text not null check(length(btrim(match_pattern)) between 1 and 500),
 category_id uuid not null, priority integer not null default 0 check(priority between -10000 and 10000),
 created_by text not null check(created_by in ('grok','user','system')),
 foreign key(category_id,user_id) references public.categories(id,user_id),
 unique(user_id,match_pattern)
);
alter table public.categorisation_rules enable row level security;
revoke all on public.categorisation_rules from public, anon, authenticated;
grant select, insert, update, delete on public.categorisation_rules to authenticated;
grant all on public.categorisation_rules to service_role;
create policy categorisation_rules_select on public.categorisation_rules for select to authenticated using ((select auth.uid()) = user_id);
create policy categorisation_rules_insert on public.categorisation_rules for insert to authenticated with check ((select auth.uid()) = user_id);
create policy categorisation_rules_update on public.categorisation_rules for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy categorisation_rules_delete on public.categorisation_rules for delete to authenticated using ((select auth.uid()) = user_id);
create index categorisation_rules_owner_idx on public.categorisation_rules(user_id);
alter table public.transactions
 add column bank_account_id uuid, add column external_id text, add column booking_status text check(booking_status in ('BOOK','PDNG')),
 add column counterparty text, add column raw_description text,
 add column category_source text check(category_source in ('rule','grok','user')),
 add column needs_review boolean not null default false,
 add constraint transactions_bank_owner_fk foreign key(bank_account_id,user_id) references public.bank_accounts(id,user_id),
 add constraint transactions_bank_identity_check check((bank_account_id is null) = (external_id is null));
grant select on public.categories, public.categorisation_rules to service_role;
grant select,insert,update on public.transactions,public.current_balances to service_role;
create unique index transactions_bank_external_unique on public.transactions(user_id,bank_account_id,external_id) where external_id is not null;
-- A full unique constraint also permits PostgREST ON CONFLICT inference (NULLs remain distinct).
alter table public.transactions add constraint transactions_bank_external_key unique(user_id,bank_account_id,external_id);
-- Pending entries are not imported into actual cash flow. Existing manual rows unchanged.
alter table public.transactions add column metadata jsonb check(metadata is null or jsonb_typeof(metadata)='object');
alter table public.bills add column metadata jsonb check(metadata is null or jsonb_typeof(metadata)='object');
alter table public.subscriptions add column metadata jsonb check(metadata is null or jsonb_typeof(metadata)='object');
alter table public.debts add column metadata jsonb check(metadata is null or jsonb_typeof(metadata)='object');
alter table public.income_sources add column metadata jsonb check(metadata is null or jsonb_typeof(metadata)='object');
alter table public.categories add column metadata jsonb check(metadata is null or jsonb_typeof(metadata)='object');
alter table public.current_balances add column metadata jsonb check(metadata is null or jsonb_typeof(metadata)='object');
grant update(metadata) on public.categories to authenticated;
alter table public.current_balances
 add column balance_source text not null default 'manual' check(balance_source in ('manual','bank')),
 add column bank_balance_at timestamptz,
 add column bank_balance_stale boolean not null default false;
-- Bank provenance is separate from as_of (the existing write timestamp).
create table public.tags (id uuid primary key default gen_random_uuid(), user_id uuid not null default auth.uid() references auth.users(id) on delete cascade, created_at timestamptz not null default now(), updated_at timestamptz not null default now(), unique(id,user_id), name text not null check(length(btrim(name)) between 1 and 100), unique(user_id,name));
alter table public.tags enable row level security;
revoke all on public.tags from public, anon, authenticated;
grant select, insert, update, delete on public.tags to authenticated;
grant all on public.tags to service_role;
create policy tags_select on public.tags for select to authenticated using ((select auth.uid()) = user_id);
create policy tags_insert on public.tags for insert to authenticated with check ((select auth.uid()) = user_id);
create policy tags_update on public.tags for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy tags_delete on public.tags for delete to authenticated using ((select auth.uid()) = user_id);
create index tags_owner_idx on public.tags(user_id);
create trigger tags_touch before update on public.tags for each row execute function private.touch_updated_at();
create table public.entity_tags (id uuid primary key default gen_random_uuid(), user_id uuid not null default auth.uid() references auth.users(id) on delete cascade, created_at timestamptz not null default now(), updated_at timestamptz not null default now(), unique(id,user_id), tag_id uuid not null, entity_type text not null check(entity_type in ('transactions','bills','subscriptions','debts','income_sources')), entity_id uuid not null, foreign key(tag_id,user_id) references public.tags(id,user_id) on delete cascade, unique(user_id,tag_id,entity_type,entity_id));
alter table public.entity_tags enable row level security;
revoke all on public.entity_tags from public, anon, authenticated;
grant select, insert, update, delete on public.entity_tags to authenticated;
grant all on public.entity_tags to service_role;
create policy entity_tags_select on public.entity_tags for select to authenticated using ((select auth.uid()) = user_id);
create policy entity_tags_insert on public.entity_tags for insert to authenticated with check ((select auth.uid()) = user_id);
create policy entity_tags_update on public.entity_tags for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy entity_tags_delete on public.entity_tags for delete to authenticated using ((select auth.uid()) = user_id);
create index entity_tags_owner_idx on public.entity_tags(user_id);
create trigger entity_tags_touch before update on public.entity_tags for each row execute function private.touch_updated_at();
create table public.notes (id uuid primary key default gen_random_uuid(), user_id uuid not null default auth.uid() references auth.users(id) on delete cascade, created_at timestamptz not null default now(), updated_at timestamptz not null default now(), unique(id,user_id), entity_type text check(entity_type in ('transactions','bills','subscriptions','debts','income_sources')), entity_id uuid, body text not null check(length(body) between 1 and 50000), author text not null default 'user' check(author in ('grok','user')), check((entity_type is null) = (entity_id is null)));
alter table public.notes enable row level security;
revoke all on public.notes from public, anon, authenticated;
grant select, insert, update, delete on public.notes to authenticated;
grant all on public.notes to service_role;
create policy notes_select on public.notes for select to authenticated using ((select auth.uid()) = user_id);
create policy notes_insert on public.notes for insert to authenticated with check ((select auth.uid()) = user_id);
create policy notes_update on public.notes for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy notes_delete on public.notes for delete to authenticated using ((select auth.uid()) = user_id);
create index notes_owner_idx on public.notes(user_id);
create trigger notes_touch before update on public.notes for each row execute function private.touch_updated_at();
create table public.budgets (id uuid primary key default gen_random_uuid(), user_id uuid not null default auth.uid() references auth.users(id) on delete cascade, created_at timestamptz not null default now(), updated_at timestamptz not null default now(), unique(id,user_id), category_id uuid, tag_id uuid, period text not null check(period in ('month','week','custom')), amount_ore bigint not null check(amount_ore between 1 and 9007199254740991), start_date date, end_date date, check(num_nonnulls(category_id,tag_id)=1), check(period <> 'custom' or (start_date is not null and end_date is not null)), check(start_date is null or end_date is null or start_date <= end_date), foreign key(category_id,user_id) references public.categories(id,user_id), foreign key(tag_id,user_id) references public.tags(id,user_id));
alter table public.budgets enable row level security;
revoke all on public.budgets from public, anon, authenticated;
grant select, insert, update on public.budgets to authenticated;
grant all on public.budgets to service_role;
create policy budgets_select on public.budgets for select to authenticated using ((select auth.uid()) = user_id);
create policy budgets_insert on public.budgets for insert to authenticated with check ((select auth.uid()) = user_id);
create policy budgets_update on public.budgets for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

create index budgets_owner_idx on public.budgets(user_id);
create trigger budgets_touch before update on public.budgets for each row execute function private.touch_updated_at();
create table public.goals (id uuid primary key default gen_random_uuid(), user_id uuid not null default auth.uid() references auth.users(id) on delete cascade, created_at timestamptz not null default now(), updated_at timestamptz not null default now(), unique(id,user_id), name text not null check(length(btrim(name)) between 1 and 500), target_ore bigint not null check(target_ore between 1 and 9007199254740991), target_date date, progress_source text not null default 'manual' check(progress_source in ('manual','balance','tag')), progress_ore bigint not null default 0 check(progress_ore between 0 and 9007199254740991), tag_id uuid, status text not null default 'active' check(status in ('active','completed','cancelled')), check(progress_source <> 'tag' or tag_id is not null), foreign key(tag_id,user_id) references public.tags(id,user_id));
alter table public.goals enable row level security;
revoke all on public.goals from public, anon, authenticated;
grant select, insert, update on public.goals to authenticated;
grant all on public.goals to service_role;
create policy goals_select on public.goals for select to authenticated using ((select auth.uid()) = user_id);
create policy goals_insert on public.goals for insert to authenticated with check ((select auth.uid()) = user_id);
create policy goals_update on public.goals for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

create index goals_owner_idx on public.goals(user_id);
create trigger goals_touch before update on public.goals for each row execute function private.touch_updated_at();
create table public.plans (id uuid primary key default gen_random_uuid(), user_id uuid not null default auth.uid() references auth.users(id) on delete cascade, created_at timestamptz not null default now(), updated_at timestamptz not null default now(), unique(id,user_id), title text not null check(length(btrim(title)) between 1 and 500), period text not null check(length(btrim(period)) between 1 and 100), body text not null default '' check(length(body)<=50000), payload jsonb not null default '{}' check(jsonb_typeof(payload)='object'), author text not null default 'user' check(author in ('grok','user')), version integer not null default 1 check(version>0));
alter table public.plans enable row level security;
revoke all on public.plans from public, anon, authenticated;
grant select, insert, update on public.plans to authenticated;
grant all on public.plans to service_role;
create policy plans_select on public.plans for select to authenticated using ((select auth.uid()) = user_id);
create policy plans_insert on public.plans for insert to authenticated with check ((select auth.uid()) = user_id);
create policy plans_update on public.plans for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

create index plans_owner_idx on public.plans(user_id);
create trigger plans_touch before update on public.plans for each row execute function private.touch_updated_at();
-- Polymorphic references must belong to the same owner. No dynamic SQL.
create function private.check_finance_entity() returns trigger language plpgsql set search_path='' as $$
declare found_entity boolean;
begin
 if new.entity_id is null then return new; end if;
 case new.entity_type
 when 'transactions' then select exists(select 1 from public.transactions where id=new.entity_id and user_id=new.user_id) into found_entity;
 when 'bills' then select exists(select 1 from public.bills where id=new.entity_id and user_id=new.user_id) into found_entity;
 when 'subscriptions' then select exists(select 1 from public.subscriptions where id=new.entity_id and user_id=new.user_id) into found_entity;
 when 'debts' then select exists(select 1 from public.debts where id=new.entity_id and user_id=new.user_id) into found_entity;
 when 'income_sources' then select exists(select 1 from public.income_sources where id=new.entity_id and user_id=new.user_id) into found_entity;
 else found_entity := false;
 end case;
 if not found_entity then raise exception 'Entity not found' using errcode='23503'; end if;
 return new;
end $$;
revoke all on function private.check_finance_entity() from public,anon,authenticated;
create trigger entity_tags_check before insert or update on public.entity_tags for each row execute function private.check_finance_entity();
create trigger notes_entity_check before insert or update on public.notes for each row execute function private.check_finance_entity();
-- Keep revision monotonic even for direct authenticated updates.
create function private.bump_plan_version() returns trigger language plpgsql set search_path='' as $$
begin new.version := old.version + 1; return new; end $$;
revoke all on function private.bump_plan_version() from public,anon,authenticated;
create trigger plans_revision before update on public.plans for each row execute function private.bump_plan_version();
-- Concurrent acceptance of the same stable bank suggestion cannot create duplicate plans.
create unique index subscriptions_bank_suggestion_unique on public.subscriptions(user_id,(metadata->>'bank_suggestion_id')) where metadata->>'bank_suggestion_id' is not null;
create unique index income_sources_bank_suggestion_unique on public.income_sources(user_id,(metadata->>'bank_suggestion_id')) where metadata->>'bank_suggestion_id' is not null;
commit;
