# Changelog

## 1.0.0 — initial release

- Personal SEK finance tracking on macOS and iOS/Android, backed by Supabase Auth and per-user RLS.
- One-off and monthly recurring bills, month-end clamping, overdue and upcoming occurrences, partial/full payments and payment corrections.
- Monthly actual income, expenses and net cash flow; six-month desktop history and overview.
- Desktop email/password and PKCE magic-link sign-in; mobile password sign-in with native SecureStore.
- Local Grok CLI with validated commands, JSON/table output, private rotated session storage and stale-lock recovery.
- Shared TypeScript domain logic and regression tests; frozen-lockfile CI and draft universal macOS DMG release workflow.

The macOS build is not Developer ID signed or notarized. Bank connections, advanced recurrence, offline/realtime sync and atomic multi-client settlement are outside v1. See docs/SECURITY.md and docs/RELEASE.md for remaining verification requirements.
