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

