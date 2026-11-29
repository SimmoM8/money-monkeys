# Money Monkeys — v1 plan

Desktop-first personal finance app for upcoming bills and monthly money in versus out. Manual entry in the apps and through a restricted Grok integration; Supabase is the source of truth. SEK only, using Sweden's local calendar dates.

## Milestones

- [x] 1. Bootstrap monorepo — pnpm workspaces, strict TypeScript, shared package and project rules. Done when pnpm install and pnpm typecheck work.
- [x] 2. Desktop shell — scaffold Tauri v2 with React, Vite and TypeScript. Done when a window opens on macOS.
- [x] 3. Supabase setup — create project, migration, Auth and RLS tests. Done when the owner can access their data and anonymous and other-user access is denied.
- [ ] 4. Desktop authentication — sign-in and platform-appropriate session handling. Done when sign-in survives reopening the app.
- [x] 5. Bills CRUD — create, edit, list, delete/cancel and record payments for one-off and monthly recurring bills. Done when due dates and individual occurrence payments work.
- [x] 6. Monthly cash flow — manually record income and expenses, calculate monthly totals and net. Done when totals reflect actual transaction dates without double counting bills.
- [x] 7. Overview — combine upcoming/overdue bills and monthly cash flow. Done when the desktop dashboard works end to end.
- [x] 8. Grok integration — local Node CLI using normal owner Supabase Auth and user-scoped RLS; no Edge Function, service-role key or raw SQL. Done when synthetic test records can be created and listed without bypassing RLS.
- [ ] 9. Expo mobile — reuse core and Supabase for a basic mobile view. Done when the same data is available on phone and Mac.
- [ ] 10. Test and release — test recurrence, dates, totals, permissions and package the Mac app. Done when a verified usable v1 build is ready.

**Milestone 2 status:** Owner verified install, TypeScript and Vite build and merged PR #2. Native launch/build were not explicitly reported; verify on macOS with the auth flow.

**Milestones 3–4 status:** PR #3 merged. Owner confirmed install, typecheck, Vite build, applied migration and RLS checks. Auth redirect configuration and native sign-in/restart/magic-link checks still need confirmation; keep milestone 4 open until verified.

**Milestones 5–6 status:** PR #4 merged. Owner verified installation, 19 Vitest tests, typecheck, Vite build and rolled-back live-schema write smoke tests (month-end clamping, payment dates, optimistic locking and schedule protection).

**Milestone 7 status:** PR #5 merged. Owner verified 31 tests, typecheck, Vite build, overview math, month-end due window and linked payment cap.

**Milestone 8 status:** PR #6 merged. Owner verified 31 core and 25 CLI tests, typecheck, build and rejection of unauthenticated calls, bad input and secret keys against the live project.

**Milestone 9 status:** PR #7 merged. Owner verified 62 tests, all typechecks, desktop web build, Expo doctor 20/20 and both Metro exports. Native mobile sign-in/persistence and cross-device acceptance still need confirmation.

**Milestone 10 status:** v1.0.0 versions, regression tests, CI and universal macOS draft-release workflow implemented. See RELEASE.md and SECURITY.md. Keep release acceptance open until frozen install, CI, dependency/history review, native build/auth and mobile runtime checks pass. No tag or published release created yet.

## Data decisions

- Bills represent obligations; transactions represent actual money movement.
- Store positive integer öre and a direction for transactions; use date-only values for due and transaction dates.
- Monthly recurring bills use an anchor date, clamping to month end when needed without drifting the anchor.
- Link bill payments to the correct occurrence date so late and partial payments can be attributed correctly. Never mark a whole recurring schedule paid after a single payment.
- The deployed v1 schema enforces occurrence linkage. Paid/partial/unpaid UI state is derived from linked expenses for both one-off and recurring bills; the stored paid flag is legacy metadata, not cash movement. Cancelled schedules remain in management only. Mark unpaid is a correction that deletes the selected occurrence's payment rows after confirmation. No new migration is needed.
- Restrict account creation to the owner; test per-user isolation with a separate test account.

## Out of scope

Bank links (Enable Banking, Handelsbanken and Klarna), automatic import, budgets, forecasts, notifications, multiple currencies and complex recurrence rules. Revisit after v1.

## Approved post-v1 roadmap

- [x] v1.1 — managed spending/income categories; subscriptions and memberships; debts and payoff estimates. PR #10 merged (5798624); owner verified 112 tests, typecheck, desktop web build and CI; live migration recorded as 20261128033336.
- [x] v1.2 — 12-month forecast and income sources. PR #11 merged (69e0c38); owner verified 141 tests, typecheck, build, largest chunk 230 kB and CI; live migration recorded as 20261128034707.
- [x] v1.3 — payday safe-to-spend, manual balance, unified due-soon view and Grok CLI reminders. Merged before v2 (main 7183268).
- [ ] v2 — read-only Enable Banking sync, review/rules/recurring suggestions, flexible planning records and generic owner-scoped CLI analysis. Implemented in feat/v2; pending CI, migration, sandbox and restricted production acceptance (V2.md).
