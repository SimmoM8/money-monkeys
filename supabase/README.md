# Supabase setup

The owner applies the migration; this repository does not deploy automatically. No real data, tokens, database passwords or management API access tokens belong in Git.

## Apply the initial migration

1. Open the existing Supabase project and ensure the database is fresh (no existing public.bills or public.transactions).
2. Run the entire contents of migrations/20261128010000_v1_schema.sql once in the SQL Editor or using your authorised Supabase Management API database query endpoint. The script runs in a transaction; do not strip the transaction or retry blindly after success.
3. Confirm both public tables exist, RLS is enabled, and each has four owner policies. The private schema holds trigger functions and must not be added to exposed API schemas.
4. If applying through SQL Editor or Management API rather than the Supabase CLI, record the migration as applied in your deployment workflow before using CLI db push later. Do not apply it twice.

The schema uses text categories (no separate category table in v1), integer öre, date-only calendar dates, one-off/monthly recurrence, and separate actual transactions. Linked payments require the exact occurrence date; late or partial payments can share that occurrence. Changing a bill anchor/recurrence after linked payments is forbidden; cancel the old schedule and create a new one. Deleting a bill with linked payments is blocked by its foreign key. Recurring bills cannot be marked paid globally.

## Auth configuration

- Enable the Email provider; create/confirm your owner user in Authentication > Users, set a password, then disable public signups (Allow new users to sign up). Do not expose admin credentials to clients.
- Add exact allowed redirect URLs under Authentication > URL Configuration: `com.simmom8.moneymonkeys://auth/callback` for the installed Mac app and `http://127.0.0.1:1420/` for optional local browser testing.
- Keep the default Magic Link email template using ConfirmationURL for the PKCE code flow. Configure SMTP if default email delivery is restricted; never share the SMTP credentials.
- Magic links are requested with shouldCreateUser false. Open the email on the same Mac/app environment where requested because the PKCE verifier is stored there.
- Copy the project URL and publishable key into apps/desktop/.env (see desktop README). Do not use a secret or service-role key.

## Verification

Run tests/v1_rls.sql with psql or SQL Editor on a disposable/local Supabase database after applying the migration. It creates two synthetic auth users inside a rolled-back transaction, checks ownership defaults, reads, cross-user writes/linkage, anonymous access and recurrence constraints. An exception indicates failure. Never run this fixture against production.

On the actual personal project, verify the owner can sign in and read both tables, unauthenticated API access is denied, and sign-out clears the local session. Use a disposable project for cross-user tests. RLS isolates accounts; disabling public signups makes this a personal app, not an unrestricted multi-user service.

If using CLI migrations later, initialise/link the local Supabase CLI separately and keep the migration history consistent. Verify hand-written core database types against generated Supabase types when the schema is applied.

## v1.1 upgrade

After the original v1 migration, apply migrations/20261128040000_v1_1_categories_subscriptions_debts.sql once in a transaction using the existing migration process. Back up first and test on a disposable copy. It seeds defaults for all existing auth users, imports existing category strings, adds owner-linked category foreign keys, and creates subscriptions and debts with RLS. The private auth.users trigger seeds future accounts. Do not edit or reapply the deployed v1 migration. Run tests/v1_rls.sql and tests/v1_1_rls.sql in a disposable project. New clients require the v1.1 schema; deploy it before upgrading. Existing arbitrary category keys must already exist in categories before creating bills or transactions. See ../docs/V1.1.md.

## v1.2 upgrade

Apply migrations/20261128050000_v1_2_income_sources.sql once after v1.1. The live v1.1 migration is recorded as 20261128033336; do not reapply the previous migration. The new migration only creates income_sources, its index, constraints, timestamp trigger, grants and RLS. Test all three RLS scripts in a disposable project. Apply before upgrading clients. See ../docs/V1.2.md.

## v1.3 upgrade

Apply migrations/20261128060000_v1_3_current_balance.sql once after v1.2 (recorded live as 20261128034707). Do not reapply earlier migrations. It only creates current_balances, grants, RLS and a server timestamp trigger; no backfill or changes to existing data. Test all RLS scripts in a disposable project before deploying. Apply before upgrading clients. See ../docs/V1.3.md.

## v2 upgrade

Apply migrations/20261129050000_v2_bank_and_planning.sql once after v1.3, without reapplying earlier recorded versions. Run all SQL RLS tests including tests/v2_rls.sql against a disposable project. Configure and deploy the four Edge Functions and optional hourly cron according to ../docs/V2.md. Never expose private keys, provider session IDs or service-role credentials. No live deployment is automated by this repo.

## v2.1 upgrade

Apply migrations/20261130140000_v2_1_reconciliation.sql once after v2.0; do not reapply earlier migrations. Verify all RLS scripts plus tests/v2_1_rls.sql in a disposable database only. Redeploy bank-sync and bank-callback to use the new shared reconciliation module. Run the initial dry-run and review before relying on economic totals. See ../docs/V2.md.

## v2.2 upgrade

Apply migrations/20261130160000_v2_2_multi_bank.sql once after v2.1. Run tests/v2_2_multi_bank.sql and prior rollback-only tests in a disposable database, never live. Redeploy all bank functions including bank-disconnect. Existing cron is unchanged. See ../docs/V2.md for independent consent, alias repair and limitations.

## v2.3.0 source documents

Apply migrations/20261201010000_v2_3_source_documents.sql after the existing migrations. It adds immutable owner-scoped source_documents and a security-invoker import RPC. Run tests/v2_3_source_documents.sql only in a disposable database. Deploy:

```sh
supabase functions deploy documents-import --use-api --no-verify-jwt
supabase functions deploy documents-completeness --use-api --no-verify-jwt
```

Both functions verify the user JWT, then use an RLS-scoped client with the platform-provided SUPABASE_URL and SUPABASE_ANON_KEY. No cron authentication or additional secrets. See docs/GROK.md for the command contracts and PR A limitations.


## v2.4.0 obligations

Apply `migrations/20261201020000_v2_4_obligations.sql` once after the v2.3.0 source-document migration. New obligation tables expose owner-filtered SELECT only; the fixed, owner-bound transactional RPC enforces write invariants. Test `tests/v2_4_obligations.sql` against a disposable migrated database, never live owner data.

```sh
supabase functions deploy obligations-upsert --use-api --no-verify-jwt
supabase functions deploy documents-completeness --use-api --no-verify-jwt
supabase functions deploy bank-sync --use-api --no-verify-jwt
supabase functions deploy bank-callback --use-api --no-verify-jwt
```

The two document/obligation endpoints independently verify the caller's owner JWT and use that JWT for database calls. No additional keys or Microsoft integration. Update CLI and apps before relying on line-based economic totals.

## v2.5.0 obligation line supersession
Apply `migrations/20261201223000_v2_5_obligation_line_supersede.sql` after v2.4.0. It preserves all existing lines and sources as baseline revision 1, exposes owner-only read access to revisions, and replaces the owner-bound RPC and accounting snapshot in place. Redeploy obligations-upsert and update clients. Run `tests/v2_5_obligation_line_supersede.sql` alongside the existing SQL tests against a disposable migrated PostgreSQL database. Never run synthetic tests against production.

## v2.6.0 obligation-aware forecast
Apply `migrations/20261202010000_v2_6_obligation_aware_forecast.sql` after v2.5.0. This adds optional obligation instalment schedule fields, expected income date/frequency/uncertainty, and owner-filtered planning evidence in the existing read-only accounting snapshot. Existing income remains monthly/certain unless changed; existing obligations have no inferred instalment amount. No new table or RLS policy is required. Redeploy obligations-upsert (the shared validator retains the schedule fields); the existing documents-completeness endpoint requires no change. Run `tests/v2_6_obligation_aware_forecast.sql` and the preceding migration tests in a disposable PostgreSQL 17 database before upgrading clients. Never run synthetic tests against production.

Apply `migrations/20261202020000_v2_6_accountant_judgements.sql` next. This adds owner-read-only assumption revisions and accountant change history, fixed authenticated RPCs, and audit triggers for direct owner edits. No deployed migration is changed. Run `tests/v2_6_accountant_judgements.sql` with the preceding tests before upgrading. Assumptions are never transactions or obligations and do not affect economic spend.

## v2.7.0 accurate spend
Apply `migrations/20261203010000_v2_7_accurate_spend.sql` after v2.6.0. It adds append-only spend judgements and transfer decisions, owner-only read policies and authenticated transactional RPCs. The invoker snapshot exposes derived exclusion fields without modifying imported amounts or settlement evidence. The invoker view dates active obligation lines and isolates undated lines. Existing author/provenance enums remain unchanged; an additive author_label records the CLI caller. Redeploy bank-sync, bank-callback, documents-import, documents-completeness and obligations-upsert so shared reconciliation and author forwarding are updated. Run `tests/v2_7_accurate_spend.sql` and the previous PostgreSQL 17 tests before upgrading CLI/apps. Never run synthetic tests against production.

## v2.10.0 — Debts ledger

After v2.7 accurate-spend, apply `migrations/20261210010000_v2_10_debts_ledger.sql` once, before merging the client release or installing it. New debt columns are nullable or defaulted; existing zero balances are backfilled to settled, other balances remain active. New read-only ledger tables use owner RLS and authenticated RPCs. Existing migration files and accounting roles are unchanged. Verify with `tests/v2_10_debts_ledger.sql` on a disposable database, never on production. Record the migration as applied; do not reapply it. See [DEBTS.md](../docs/DEBTS.md).
