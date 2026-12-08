# Money Monkeys — release

## Preflight

Use Node 22.13+ (latest supported Node 22 patch recommended), pnpm 10.0.0, Xcode Command Line Tools and stable Rust. From the repository root:

```sh
pnpm install --frozen-lockfile
pnpm test
pnpm typecheck
pnpm --filter @money-monkeys/desktop build:web
```

Regenerate and commit pnpm-lock.yaml if needed; never edit it manually. Only esbuild is approved for dependency build scripts in the root package manifest. Investigate any other required build script before approving it; do not approve all scripts. The generated desktop Cargo.lock is committed. Regenerate it with Cargo when changing Rust dependencies or bumping the application version; use locked builds and tests. Review the security checks in SECURITY.md, including dependency audit, before tagging.

## Configure Supabase

Use the existing project and deployed schema. For v2, ensure prior migrations have been applied, then apply the migration and deploy bank functions documented in [V2.md](V2.md) before upgrading clients. For a fresh project only, apply the initial migration once as described in ../supabase/README.md. Never reapply it to the existing database.

1. Enable the Email provider in Authentication settings.
2. Create and confirm the single owner account with a strong unique password in Authentication > Users. Verify it works, then disable public signups (Allow new users to sign up). Do not enable anonymous sign-in.
3. In Authentication > URL Configuration, allow these exact redirect URLs:

   - `com.simmom8.moneymonkeys://auth/callback`
   - `http://127.0.0.1:1420/`

   Keep the default magic-link ConfirmationURL template. Native PKCE links must be opened on the same Mac/app environment where requested; install/open the app bundle to register its scheme. No wildcard redirects.

4. Verify RLS is enabled on bills and transactions; confirm no anonymous access and no other account can access the owner's records. Run the existing SQL smoke test in a disposable project.

## Desktop releases and updates

Normal release process:

1. Bump the root, desktop, mobile, core and CLI package versions, Expo version, Tauri config version and Cargo package version together. Regenerate Cargo.lock (and pnpm-lock.yaml if dependencies change); add the matching CHANGELOG.md section.
2. Open a PR into main. Confirm frozen install, all tests, typecheck, desktop web build and CI pass. CI checks the installed Tauri npm API, CLI and plugin major/minor versions against Cargo.lock before a native build; update both sides together when changing Tauri dependencies. Review the release changes and squash merge.
3. Release macOS runs automatically on main. It validates versions and extracts the matching changelog notes. An existing release with that version (including a draft) is skipped, so ordinary merges do not rebuild. A conflicting pre-existing Git tag fails rather than releasing different code under the same tag.
4. For a new version, GitHub Actions builds a universal Apple Silicon + Intel app and DMG with Tauri updater signatures, then publishes a stable release and latest.json. The job checks both darwin-aarch64 and darwin-x86_64 point to the same signed .app.tar.gz and checks the published signature asset. No manual publication step is needed.
5. The installed v2.9.0+ desktop app checks on launch and every six hours. Manage → Check for updates checks immediately and shows the current version. Update & restart downloads and verifies the signed archive through Tauri, replaces the app and relaunches. Later hides the banner until the next launch; manual checking can reopen it. Save unfinished edits first. Web/PWA and development builds never invoke the updater.

The workflow also supports an existing matching v* tag or manual dispatch on main/a matching version tag. All release triggers share one concurrency group. Do not reuse a version for different code. If an upload fails after the release is created, the verification job fails; investigate the incomplete release before removing that incomplete release and retrying the same commit, or publish a corrected higher version. An existing release is never automatically overwritten. The release is published before its final asset verification because the Tauri action is configured with releaseDraft:false; the client handles temporary missing manifests as a failed check, not as permission to install unverified files.

### Signing and configuration

The existing repository Actions variables VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY contain public client settings. Never put a privileged Supabase key there. The existing secrets TAURI_SIGNING_PRIVATE_KEY and TAURI_SIGNING_PRIVATE_KEY_PASSWORD sign updater artifacts; the private key lives only in repository secrets and on Benjamin's Mac at `~/.tauri/money-monkeys.key`. Never commit, print or distribute the private key or its password. The corresponding public key is embedded in the app; do not rotate it casually. If the private key is lost, old installed apps cannot trust a newly signed update and users must reinstall manually once with a new trusted key. GITHUB_TOKEN is scoped to release publication; PR CI does not use signing secrets.

Updater signatures are **not Apple Developer ID code signing or notarization**. The first v2.9.0 install is still a manual bootstrap from the trusted release DMG: install in Applications and approve opening once (right-click → Open where supported, or System Settings → Privacy & Security → Open Anyway on recent macOS). Only approve the expected trusted app; never disable Gatekeeper globally or override malware/damaged-app warnings. Later signed in-app updates are intended to avoid browser-download quarantine and manual approval, but this must be verified on the actual Mac; macOS policies and installation permissions may still prompt or prevent replacement. If the app is running from a read-only DMG or a protected directory, move it to a writable Applications location before using the updater.

### Local development

For native development use Node 22, pnpm 10.0.0, stable Rust and Xcode Command Line Tools. Configure the public Supabase settings in apps/desktop/.env (never commit). Generate icons with the existing desktop icons script. Dev and web builds do not check for updates. Release builds with updater artifacts require the matching signing key in the build environment; use the existing Actions workflow for production releases rather than copying the key into the repository.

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
- Verify the published version has a universal DMG, signed universal app archive and latest.json with both Mac architecture entries. Test v2.9.0 → a newer signed release on the actual Mac, including Later, manual check, progress, failure/retry, relaunch, session preservation and Gatekeeper behaviour. No private data or keys in release artifacts. Use a disposable project for mutation tests, never production fixtures.
