# Money Monkeys — release

## Preflight

Use Node 22.13+ (latest supported Node 22 patch recommended), pnpm 10.0.0, Xcode Command Line Tools and stable Rust. From the repository root:

```sh
pnpm install --no-frozen-lockfile
pnpm install --frozen-lockfile
pnpm test
pnpm typecheck
pnpm --filter @money-monkeys/desktop build:web
```

Regenerate and commit pnpm-lock.yaml if needed; never edit it manually. Only esbuild is approved for dependency build scripts in the root package manifest. Investigate any other required build script before approving it; do not approve all scripts. Generate and commit the Cargo.lock from the native app build for reproducibility (it was absent before this release PR). Review the security checks in SECURITY.md, including dependency audit, before tagging.

## Configure Supabase

Use the existing project and deployed schema. For v2, ensure prior migrations have been applied, then apply the migration and deploy bank functions documented in [V2.md](V2.md) before upgrading clients. For a fresh project only, apply the initial migration once as described in ../supabase/README.md. Never reapply it to the existing database.

1. Enable the Email provider in Authentication settings.
2. Create and confirm the single owner account with a strong unique password in Authentication > Users. Verify it works, then disable public signups (Allow new users to sign up). Do not enable anonymous sign-in.
3. In Authentication > URL Configuration, allow these exact redirect URLs:

   - `com.simmom8.moneymonkeys://auth/callback`
   - `http://127.0.0.1:1420/`

   Keep the default magic-link ConfirmationURL template. Native PKCE links must be opened on the same Mac/app environment where requested; install/open the app bundle to register its scheme. No wildcard redirects.

4. Verify RLS is enabled on bills and transactions; confirm no anonymous access and no other account can access the owner's records. Run the existing SQL smoke test in a disposable project.

## Build locally on Mac

Copy the root .env.example to apps/desktop/.env and enter the hosted project URL and sb_publishable_ key. Do not commit the file or use a secret/service-role key. Vite embeds public settings at build time.

```sh
xcode-select -p
rustup update stable
rustup target add aarch64-apple-darwin x86_64-apple-darwin
pnpm --filter @money-monkeys/desktop icons
pnpm --filter @money-monkeys/desktop tauri build --target universal-apple-darwin --bundles dmg
```

For a local host-architecture build, use `pnpm --filter @money-monkeys/desktop tauri build` after generating icons. The universal DMG is under apps/desktop/src-tauri/target/universal-apple-darwin/release/bundle/dmg/ (host builds may use target/release/bundle/dmg/). If the universal target fails, diagnose first; Apple Silicon-only fallback is --target aarch64-apple-darwin --bundles dmg and is not compatible with Intel Macs.

Open the DMG, drag Money Monkeys to Applications, then launch it. This release has no Developer ID signature or Apple notarization (platform ad-hoc signing may occur). If macOS blocks a trusted build because the developer cannot be verified, dismiss the warning, open System Settings > Privacy & Security, select Open Anyway for that app, and confirm. Only do this for your own verified build from the expected repository; never override a malware/damaged-app warning or disable Gatekeeper globally. Apple instructions: https://support.apple.com/en-us/102445.

## GitHub Actions release

In repository Settings > Secrets and variables > Actions > Variables, create these repository variables:

- VITE_SUPABASE_URL — hosted HTTPS project URL.
- VITE_SUPABASE_PUBLISHABLE_KEY — sb_publishable_ key.

These are deliberately public client configuration, not secrets. They will be embedded in the binary; never put a privileged key there. The workflow uses the automatic GITHUB_TOKEN only to upload release assets. No Apple signing credentials are configured.

After the release PR is merged and CI is green, either push the matching version tag from main:

```sh
git switch main
git pull --ff-only origin main
git tag -a v2.2.2 -m "Money Monkeys v2.2.2"
git push origin v2.2.2
```

Or dispatch Release macOS manually on main (or the matching existing tag) in GitHub Actions. The workflow derives the tag from package.json, checks version consistency and rejects mismatched tags. It builds on macos-latest with stable Rust, both Apple targets and pnpm, generates icons, and uses tauri-action to upload the universal DMG to a **draft** release. It does not publish automatically. Do not run both paths concurrently or rerun against an already published release. If a tag exists, ensure it points to the exact intended commit. Download the draft asset, verify it launches, and inspect its contents before publishing manually. Prefer testing the native artifact before publishing; CI's desktop web build is not native verification.

## Grok CLI

Follow GROK.md for private config. From the checkout root:

```sh
node packages/cli/bin/money-monkeys.mjs login
node packages/cli/bin/money-monkeys.mjs whoami --json
node packages/cli/bin/money-monkeys.mjs overview --json
```

Use a dedicated authenticated CLI session; never share refresh tokens with desktop/mobile or pass credentials via argv. The executable may also be invoked directly. Grok requires a trusted local runner; no remote service is deployed.

## Mobile via Expo Go

Copy apps/mobile/.env.example to apps/mobile/.env and set the EXPO_PUBLIC_SUPABASE_URL and EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY values for the same project. Install Expo Go compatible with SDK 58, then:

```sh
pnpm --filter @money-monkeys/mobile start --go
```

Scan the Metro QR code on the same network or use a tunnel if needed. If Expo Go does not support your SDK/device, create a native development build using the mobile README. Mobile is not an App Store or Play Store release.

## Acceptance before publication

- Fresh frozen install, all Vitest tests, all package typechecks, desktop web build and CI pass.
- Expo dependency check, doctor and both native Metro exports pass.
- Native DMG installs/opens on the supported Mac architecture; sign in, close/reopen, sign out, test installed-app magic link and refresh.
- Mobile sign-in/restart/sign-out, synthetic bill creation/payment and transaction creation; compare Mac/CLI/mobile totals after refresh.
- CLI login, identity, refresh, logout, malformed input, stale lock recovery and synthetic create/list/delete.
- Verify draft release contains the expected v2.2.2 DMG and no secrets, real financial records or unexpected updater artifacts. Use a disposable project for mutation tests, never production fixtures.
