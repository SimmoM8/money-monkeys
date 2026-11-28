# Money Monkeys — v1 plan

Desktop-first personal finance app for upcoming bills and monthly money in versus out. Manual entry in the apps and through a restricted Grok integration; Supabase is the source of truth. SEK only, using Sweden's local calendar dates.

## Milestones

- [x] 1. Bootstrap monorepo — pnpm workspaces, strict TypeScript, shared package and project rules. Done when pnpm install and pnpm typecheck work.
- [x] 2. Desktop shell — scaffold Tauri v2 with React, Vite and TypeScript. Done when a window opens on macOS.
- [ ] 3. Supabase setup — create project, migration, Auth and RLS tests. Done when the owner can access their data and anonymous and other-user access is denied.
- [ ] 4. Desktop authentication — sign-in and platform-appropriate session handling. Done when sign-in survives reopening the app.
- [ ] 5. Bills CRUD — create, edit, list, delete/cancel and record payments for one-off and monthly recurring bills. Done when due dates and individual occurrence payments work.
- [ ] 6. Monthly cash flow — manually record income and expenses, calculate monthly totals and net. Done when totals reflect actual transaction dates without double counting bills.
- [ ] 7. Overview — combine upcoming/overdue bills and monthly cash flow. Done when the desktop dashboard works end to end.
- [ ] 8. Grok integration — authenticated, restricted read/write API with user-scoped RLS; no service-role key shared with Grok. Done when synthetic test records can be created and listed without bypassing RLS.
- [ ] 9. Expo mobile — reuse core and Supabase for a basic mobile view. Done when the same data is available on phone and Mac.
- [ ] 10. Test and release — test recurrence, dates, totals, permissions and package the Mac app. Done when a verified usable v1 build is ready.

**Milestone 2 status:** Owner verified install, TypeScript and Vite build and merged PR #2. Native launch/build were not explicitly reported; verify on macOS with the auth flow.

**Milestones 3–4 status:** Schema, RLS smoke checks, shared client/types and desktop authentication implemented. Keep both checkboxes open until migration, RLS tests, native sign-in, restart persistence, sign-out and magic links are verified. Regenerate pnpm-lock.yaml and Cargo.lock for the new dependencies before merging.

## Data decisions

- Bills represent obligations; transactions represent actual money movement.
- Store positive integer öre and a direction for transactions; use date-only values for due and transaction dates.
- Monthly recurring bills use an anchor date, clamping to month end when needed without drifting the anchor.
- Link bill payments to the correct occurrence date so late and partial payments can be attributed correctly. Never mark a whole recurring schedule paid after a single payment.
- Finalise schema and enforce these invariants in milestone 3 before deploying.
- Restrict account creation to the owner; test per-user isolation with a separate test account.

## Out of scope

Bank links (Enable Banking, Handelsbanken and Klarna), automatic import, budgets, forecasts, notifications, multiple currencies and complex recurrence rules. Revisit after v1.
