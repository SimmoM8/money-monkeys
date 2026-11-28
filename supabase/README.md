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
