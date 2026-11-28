# Money Monkeys — Agent & Development Rules

## Project purpose

Track upcoming bills and monthly cash flow. Mac desktop is primary, Expo mobile is secondary, and Supabase is the source of truth. Keep v1 small, secure, reliable and maintainable. Follow docs/PLAN.md.

## Architecture

- TypeScript monorepo using pnpm workspaces.
- `apps/desktop`: Tauri v2, React, Vite.
- `apps/mobile`: Expo, React Native, Expo Router.
- `packages/core`: framework-agnostic shared types, business logic, validation and Supabase client factory.
- `packages/cli`: local Node CLI for authorised assistant access using the shared repository and normal Supabase Auth.
- `supabase`: versioned SQL migrations, Edge Functions and security tests.
- Keep platform-specific UI and session storage outside core. Avoid unnecessary frameworks and abstractions.

## Naming conventions

- Files and folders: kebab-case; React component files: PascalCase.tsx.
- Functions and variables: camelCase; types and interfaces: PascalCase.
- True constants: UPPER_SNAKE_CASE.
- Database tables and columns: snake_case.
- Name features by business purpose.

## Code quality

- Use strict TypeScript; avoid any unless justified.
- Prefer small focused functions and components; separate business logic from UI.
- Reuse shared logic; validate external input and handle errors explicitly.
- Store money as integer öre; validate safe integers. Use ISO date-only strings for financial calendar dates.
- Keep comments useful and concise; do not over-engineer.

## Git workflow

- Keep main functional. Use short-lived feat/, fix/, chore/ or docs/ branches.
- Use Conventional Commits, e.g. feat: add upcoming bills list; fix: correct monthly balance calculation; chore: configure pnpm workspaces; docs: update setup instructions.
- Open small focused PRs into main; prefer squash merges.
- Run relevant tests, lint and typecheck before merging.
- Commit pnpm-lock.yaml; use the pinned pnpm version and frozen installs after the lockfile exists.

## Secrets and privacy

- This repository is public. Never commit actual personal finance data, private identifiers, credentials, tokens or .env files.
- Maintain .env.example with placeholders only.
- Supabase publishable keys can be used in clients; secret and service-role keys must remain server-side. Never embed privileged credentials in Tauri, Expo or shared client code.
- Enforce RLS on every user-data table; test anonymous access and cross-user isolation.
- Never put sensitive data in logs, fixtures, PR descriptions or Git history.
- Treat Grok and external integrations as untrusted callers requiring authentication and authorisation. Use least privilege and user-scoped access; never disable RLS to fix permission errors.
- The CLI must never accept credential values in argv or expose session data. Keep its mode-600 session file outside the repository; serialize refreshes and require explicit IDs for writes/deletes. RLS, not the CLI command allowlist, is the security boundary.

## Database conventions

- Version all schema changes in SQL migrations; do not edit deployed migrations.
- Use UUID primary keys, ownership columns, explicit constraints and foreign keys.
- Use timestamptz for timestamps and date for financial calendar dates.
- Store monetary amounts as integer öre. Test financial calculations and RLS.
- Do not use real financial records as fixtures.

## Agent behaviour

- Read this file and inspect existing code before making changes.
- Follow the agreed roadmap; avoid unrelated features or dependencies.
- Prefer the simplest working solution and explain important architectural decisions.
- Never claim tests pass or work is complete without verification.
- Do not access or modify production financial data unless explicitly authorised; never create real bills, transactions or payments as tests.
- Keep changes reviewable and reversible.

## Definition of done

1. Requested functionality works.
2. Relevant tests, typecheck and lint pass where configured.
3. Security and RLS requirements remain satisfied.
4. Documentation is updated when necessary.

Document exactly what remains unverified when a check cannot be run.
