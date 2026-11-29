# Money Monkeys desktop

Tauri v2 + React + Vite + TypeScript. Run commands from the repository root.

## macOS prerequisites

- Node.js 22 or newer and pnpm 10.0.0.
- Xcode Command Line Tools (xcode-select --install if missing).
- Rust stable with cargo (install through rustup if missing).

## Development

```sh
pnpm install --no-frozen-lockfile
pnpm typecheck
pnpm --filter @money-monkeys/desktop dev
```

The dev script generates platform icons from src-tauri/app-icon.svg before launching Tauri. Vite uses port 1420. Configure authentication as described below before signing in. The signed-in home displays SEK imported from the shared core.

For browser-only development: pnpm --filter @money-monkeys/desktop dev:web.

## Build

```sh
pnpm --filter @money-monkeys/desktop build
```

The build script generates icons, checks TypeScript, builds Vite assets and compiles the native macOS app bundle. Generated icons, Rust target output and Tauri schemas are ignored. The placeholder SVG is not final branding. Commit the generated Cargo.lock and updated root pnpm-lock.yaml after local verification; neither was generated in the scaffold PR.

## Supabase authentication

From the repository root:

```sh
cp .env.example apps/desktop/.env
```

Set VITE_SUPABASE_URL to your hosted project URL and VITE_SUPABASE_PUBLISHABLE_KEY to the project's sb_publishable_ key. The app deliberately rejects legacy JWT and secret keys, and accepts hosted supabase.co URLs only. Restart the dev server after editing env. For packaged builds, set env before building; Vite embeds these public settings. See ../../supabase/README.md for migration, owner account, signup and redirect configuration.

- Email/password works in the native window and local Vite browser after setup.
- Magic links use PKCE, with no automatic user creation. For macOS, build and install/open the app bundle to register its custom URL scheme. A plain tauri dev run may not register it. Request the link in the installed app, then open it on the same Mac. For browser-only testing, use exactly http://127.0.0.1:1420/ and the same browser profile.
- Sessions persist in the webview's localStorage via Supabase Auth. This is v1 persistence, not encrypted Keychain storage; do not use on a shared/untrusted Mac. Development, browser and packaged builds have separate storage origins. Sign-out revokes the local session without signing out other devices.
- Verify password sign-in, restart persistence, local sign-out and magic link in the installed bundle. Never log passwords, tokens or callback URLs. Native compilation and callback handling require macOS verification.


## Bills and cash flow

After authentication, Overview opens by default. Bills lists outstanding overdue occurrences and the next 30 days. Due soon means within seven calendar days. Use By month for historical/future occurrences and All schedules to edit or cancel future or cancelled schedules. Add bills with their first due date; monthly recurrence clamps short months to the last day without drifting.

Record payment defaults to the outstanding amount; enter the actual payment date and reduce the amount for a partial payment. This creates a linked expense once. Mark unpaid is a correction only: it deletes that occurrence's recorded payments after confirmation. It is not a refund. A one-off bill's stored paid flag does not create cash movement; its displayed balance comes from linked expenses. Do not separately enter a manual expense for a linked bill payment. Cancel schedules with existing payments rather than deleting them. Editing a schedule's amount affects all occurrences; cancel and create a replacement if terms change. The existing schema has no effective-dated amount history.

Cash flow filters transactions by actual calendar month in Sweden and shows income, expenses and net. Add/edit/delete manual transactions; linked bill expenses can be edited/deleted here as well, updating the derived bill balance. Edited linked amounts cannot exceed the bill amount minus all other payments for the same occurrence; the repository rechecks the limit before updating. Refresh pulls any changes from external clients. The desktop serialises writes and refreshes before recording payments, but the current schema has no atomic cross-device settlement operation; avoid simultaneous edits of the same occurrence from another client.

## Milestones 5–6 verification

```sh
pnpm install --no-frozen-lockfile
pnpm test
pnpm typecheck
pnpm --filter @money-monkeys/desktop build:web
pnpm --filter @money-monkeys/desktop dev
```

Use a disposable Supabase project/test account with synthetic records; do not test destructive operations on real financial data. Verify bill CRUD, cancellation, short-month recurrence, late/partial payment, mark unpaid, transaction CRUD, refresh, sign-out and monthly totals. No additional database migration is required.

## Overview (milestone 7)

Overview shows the current Swedish calendar month's actual income, expenses and net, plus the outstanding amount of all bill occurrences due within that month. Older overdue balances are listed separately, not added to the monthly outstanding total. The next-seven-days list includes today through seven calendar days ahead, even across a month boundary. Paid and cancelled occurrences are excluded from both lists. Mark paid opens the existing payment form with the remaining amount and today's actual payment date prefilled; confirm or adjust before saving.

The six-month chart includes the current month and five preceding calendar months, including zero-activity months. It uses SVG with a shared scale for both series and an exact-value table, without adding dependencies. Current-month totals follow the existing cash flow definition (all recorded transactions dated in that calendar month).

Verification: run pnpm test, pnpm typecheck and pnpm --filter @money-monkeys/desktop build:web. Open the signed-in desktop app with a disposable test account. Check empty data, partial and late payments, dates across month boundaries, refresh, overview navigation and the chart. Test editing a linked payment with other payments present: the maximum is the original bill amount less the other payments, not less the payment being edited. The original amount is permitted if within that cap. If other payments already cover the bill, delete an incorrect extra payment instead. Client-side checks are not an atomic multi-client database settlement operation.

No database migration, new dependency or lockfile change is needed for milestone 7.

## v1.1 management

After applying the new migration (see ../../docs/V1.1.md), use Categories, Subscriptions and Debts in the finance navigation. Bill and transaction forms use managed category selectors; Cash flow includes a category breakdown. Planned costs/balances are maintained separately from actual transactions.

## v1.2 forecast

Use Income sources to maintain monthly expected income, then Forecast for twelve full calendar months, a chart and exact totals. Select a month to inspect planned items. Finance screens are lazy-loaded with separated React/Supabase vendor chunks; verify the installed Tauri app loads all chunks. See ../../docs/V1.2.md.

## v1.3 payday

After applying the v1.3 migration, Overview contains the balance entry, safe-to-spend estimate, due-before-payday and unified seven-day reminders. Mark paid uses existing bill payment editor. Update the manual balance after actual money movement; see ../../docs/V1.3.md.

## v2

Apply the v2 migration and configure the bank functions (../../docs/V2.md). Bank opens consent in the macOS default browser, then shows sync status, selected balances, review items and recurring suggestions. Planning shows shared tags, notes, budgets, goals and plans with simple editable JSON fields. Test the native browser-opening command in the installed app.
