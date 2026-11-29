# Money Monkeys mobile

Native iOS/Android app using Expo SDK 58 (Expo 58.1.x, React Native 0.88.1, React 19.3, Expo Router) and the existing shared finance repository. Mobile v1 supports password login, overview, bill creation/payments, and monthly transaction creation/listing. Full edit/delete management and magic links remain desktop features.

## Install and configure

Use Node 22.13+ (or a Node version supported by Expo SDK 58) and the root's pinned pnpm 10.0.0. From the repository root:

```sh
pnpm install --no-frozen-lockfile
cp apps/mobile/.env.example apps/mobile/.env
pnpm test
pnpm typecheck
pnpm typecheck:mobile
pnpm --filter @money-monkeys/desktop build:web
```

Set EXPO_PUBLIC_SUPABASE_URL and EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY in apps/mobile/.env to your existing project's HTTPS URL and sb_publishable_ key. These are client-public values, not administrative credentials. Never enter a secret/service-role key, or commit the actual .env. The placeholder-only example is safe to commit. Use the already deployed schema; no migration is needed. No web target is provided because session storage uses native SecureStore.

Expo's standard Metro config discovers the pnpm monorepo automatically. Keep pnpm's default isolated linker; SDK 54+ supports it. If native dependency resolution fails, first check Expo's dependency validation and clear Metro's cache. Only switch the root nodeLinker to hoisted if a reproduced native resolution issue requires it; regenerate the lockfile in that case. Do not copy core code or add manual watchFolders.

```sh
cd apps/mobile
pnpm exec expo install --check
pnpm dlx expo-doctor
pnpm exec expo export --platform ios
pnpm exec expo export --platform android
```

Use expo install --fix only if version validation identifies a mismatch, then review and commit the regenerated lockfile. Expo SDK 58 uses Xcode 27 tooling for iOS; install compatible Xcode or use a compatible development build. From the repo root, for a native development build:

```sh
pnpm --filter @money-monkeys/mobile ios
# or, with the Android SDK and an emulator/device:
pnpm --filter @money-monkeys/mobile android
```

After building, start Metro with `pnpm --filter @money-monkeys/mobile start --dev-client`. Expo Go can also be used if the installed version supports SDK 58 and its native modules: run `pnpm --filter @money-monkeys/mobile start --go` and open the project. Restart with --clear after changing Metro settings. For a physical phone, ensure the phone can reach Metro or use the Expo tunnel option. Generated native folders are ignored; regenerate through Expo when needed.

## Auth and data

- Sign in using the same Supabase owner email/password. There is no signup UI or mobile magic-link flow. Protected routes keep finance screens behind the session.
- The Supabase client stores sessions in Expo SecureStore using iOS device-only Keychain accessibility and Android's native encrypted storage. The adapter splits larger session payloads into small ASCII chunks and commits a generation manifest after all chunks are saved. It deletes the previous generation on rotation and deletes the current generation on logout. Interrupted writes can leave inaccessible orphaned encrypted chunks; this is not a custom backup or migration facility.
- Auth refresh uses Supabase's process lock and native app foreground/background events. Verify restore after closing and reopening the app. Sign-out uses local scope.
- Finance state is user-scoped, held in memory and loaded from the existing repository; pull to refresh and foreground refresh retrieve changes from Mac/CLI. No local financial cache or realtime subscription is added.
- Overview calculations, payment occurrence attribution, amount parsing and cash-flow summaries come from core. Mark paid opens a form prefilled with the outstanding balance and today's date. A confirmed payment creates one linked expense, not another manual transaction. Partial payments and actual payment dates are supported. Bills lists upcoming/overdue occurrences plus all schedules; monthly recurring bills retain their original anchor.
- Cash flow lists actual transactions for a selected month and supports adding income or expenses. Dates use the Swedish calendar and amounts are integer öre. Mobile does not yet expose schedule editing/deletion, transaction editing/deletion or mark unpaid; use desktop for those operations.
- RLS is unchanged. The publishable key is not an authorisation bypass. Avoid concurrent edits to the same payment occurrence across clients: existing settlement checks are not atomic across devices.

## Acceptance checks

Use a disposable Supabase project with the same v1 migration and a synthetic user to test mutations. Confirm:
1. Workspace install, Expo dependency check, core/CLI tests, all typechecks, desktop web build and both mobile Metro exports succeed.
2. Launch on iOS and, if available, Android. Missing configuration and unauthenticated screens show no financial records; invalid passwords fail safely.
3. Sign in, close and reopen, background/foreground, and sign out. Verify the finance screens disappear and reopening after sign-out requires login.
4. Overview totals agree with desktop, including prior-month overdue and next-month due-soon items. Test empty data and negative net.
5. Add a synthetic one-off and monthly bill (anchor on the 31st); check recurrence clamping and due-soon ordering.
6. Record a partial and then full payment, including a late payment; verify only one expense per recorded payment and the remaining balance updates.
7. Add synthetic income and expenses, navigate months, and confirm the same records appear on Mac/CLI after refresh. Create a synthetic record on Mac and refresh on phone.
8. Test invalid amount/date inputs and network failure; writes must not silently retry. Clean up synthetic records using desktop or CLI only in the test project.

No production data was used for this scaffold. Commit the regenerated root pnpm-lock.yaml after verification.

## v1.1 management

Apply the v1.1 migration before starting this version. The Manage tab contains category, subscription and debt lists and add/edit forms; subscriptions/debts also support confirmed deletion. Bill and transaction creation use category selectors, and Cash flow shows a monthly category breakdown. See ../../docs/V1.1.md for validation and calculation semantics.

## v1.2 forecast

Use Manage > Income sources and the Forecast tab after applying the v1.2 migration. All totals use shared core and the same full-month assumptions as desktop/CLI. See ../../docs/V1.2.md.

## v1.3 payday

After applying the v1.3 migration, Overview includes the same balance snapshot, payday calculations and combined due lists as desktop. Bill payment actions reuse the existing editor. Maintain the manual balance and planned subscription/debt values; see ../../docs/V1.3.md.

## v2

After the v2 migration and Edge Function setup, use Bank to open consent in the system browser, sync, review and accept recurring suggestions. Planning exposes the shared records. See ../../docs/V2.md.
