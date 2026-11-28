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

The dev script generates platform icons from src-tauri/app-icon.svg before launching Tauri. Vite uses port 1420. The welcome window displays SEK imported from the shared core.

For browser-only development: pnpm --filter @money-monkeys/desktop dev:web.

## Build

```sh
pnpm --filter @money-monkeys/desktop build
```

The build script generates icons, checks TypeScript, builds Vite assets and compiles the native macOS app bundle. Generated icons, Rust target output and Tauri schemas are ignored. The placeholder SVG is not final branding. Commit the generated Cargo.lock and updated root pnpm-lock.yaml after local verification; neither was generated in the scaffold PR.

No Supabase connection or credentials are required for this milestone.
