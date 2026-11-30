# Money Monkeys — v1 security model and review

## Trust boundaries

The public repository and application binaries are not confidential. The Supabase URL and publishable key are public client configuration; the database is protected by authenticated JWTs and RLS, not by secrecy of those values. Never commit actual personal finance data, passwords, refresh/access tokens, management tokens, secret/service-role keys, signing keys or private .env files.

The existing v1 migration grants authenticated CRUD only on public.bills and public.transactions, enables RLS on both, and enforces auth.uid() = user_id through SELECT/INSERT/UPDATE/DELETE policies. The composite bill/user foreign key prevents a payment referencing a different user's bill. Constraints enforce positive safe-integer amounts, finite dates, valid direction/recurrence/status and linked expense occurrence shape. Private trigger helpers validate occurrence dates and protect schedule anchors. They are not API endpoints. The deployed schema is assumed to match the reviewed migration. No migration changes in this release.

These are per-user policies, not a hardcoded single-account allowlist. Provision the intended owner, disable public signups and anonymous sign-in, and remove unused accounts. Do not expose the private schema or create permissive grants/policies, security-definer RPCs or service-role proxies. Verify live settings independently; SQL tests and clean security advisors were previously reported by the owner, not rerun by this review.

## Clients

- Desktop: only HTTPS hosted project URLs and publishable keys, PKCE with exact callback matching, no callback URL/token logging, constrained Tauri CSP and main-window capabilities. The session persists in webview localStorage, not encrypted Keychain storage. A trusted local machine is required. Native callback registration/handling and release binary sign-in still need actual runtime verification.
- Mobile: native SecureStore, device-only Keychain accessibility on iOS, chunked session storage and foreground refresh with Supabase process lock. Interrupted writes or corrupted manifests may leave encrypted orphan chunks; do not assume secure deletion or that uninstall clears every iOS Keychain item. No browser fallback.
- CLI: normal Supabase Auth and same owner-level RLS permissions, mode-600 refresh-only file outside repo, mode-700 directory, project/user binding, rotation and a renewable process lock. Credentials never accepted in argv. A same-user process can read the stored token; no separately scoped AI identity. Only grant Grok a trusted local command runner. Command allowlists are not a security boundary. Do not log sensitive output or real financial details passed as arguments.

## Known correctness and operational limits

- Payment cap is checked by shared client logic and fresh reads, not a transactional database sum constraint. A concurrent writer or a direct authenticated API caller can overpay or bypass client validation. RLS isolates accounts; it does not prevent an owner from modifying their own records. Do not edit the same occurrence simultaneously across clients. A future atomic settlement RPC/constraint and idempotent writes should be considered before wider access.
- Schedule amount changes affect historical occurrence calculations; cancel/recreate for changed terms. Mark unpaid deletes payment records as a correction, not a refund.
- A recovered expired CLI lease can coexist briefly with an old suspended process's in-flight network operation. Session storage fencing is best effort; never share refresh tokens across clients.
- Local storage and logs are sensitive. Revoke compromised sessions in Supabase; issued access tokens can remain valid until expiry. Rotate compromised credentials immediately, including those accidentally committed to history.
- Native release is unsigned/unnotarized by Developer ID. Only install a build from a trusted source; do not disable Gatekeeper globally. No auto-updater or signing keys in v1.

## Release and supply-chain review

The CI workflow runs frozen installs, unit tests, recursive typecheck and desktop web build with read-only repository permissions and no Supabase config. Release workflow is limited to main/manual or version-tag refs, validates version and public settings, and grants contents write only to its release job. It uses the automatic GitHub token, not a personal token. No privileged Supabase secrets are required. Dependency lifecycle scripts are allowlisted for esbuild rather than globally enabled. Third-party actions use version references; pin reviewed immutable SHAs for stronger supply-chain assurance before expanding distribution.

Release-branch review: enumerated and pattern-scanned all 90 tracked files (including the pnpm lockfile) for common Supabase secret/publishable key literals, JWTs, private keys, GitHub tokens and real Supabase project URLs; no matches. The checked-in environment examples contain placeholders only. Reviewed the RLS migration, client auth/session implementations, capabilities, repository ownership checks and new workflows. This is a working-tree source review, not a full-history secret scan or live penetration test.

Review tracked files and examples for credentials, validate ignore rules, and scan full Git history before publication. Run locally from the root (do not paste any detected secret into chat or logs):

```sh
git status --short
git ls-files
pnpm audit --prod
pnpm audit
# Optional: with gitleaks installed, review full history and working tree:
gitleaks git --redact
gitleaks dir --redact
# After generating Cargo.lock, with cargo-audit installed:
cd apps/desktop/src-tauri
cargo audit
```

A source review/regex scan cannot prove the absence of all secrets or vulnerabilities. Dependency audits, history scanning, live dashboard review, native builds and cross-device runtime checks are release acceptance items, not claimed completed here. For RLS tests use supabase/tests/v1_rls.sql only in a disposable project. Verify anonymous denial, cross-user denial, owner CRUD and payment linkage. Do not test destructive operations on real financial data.

## v1.1 additions

The new categories, subscriptions and debts tables enable RLS with explicit owner-only SELECT/INSERT/UPDATE policies; subscriptions and debts also have owner-only DELETE. Categories grant updates only to name and kind; deletion/key mutation are not granted. Composite (user_id, category) foreign keys on bills, transactions and subscriptions prevent cross-owner assignments. The private seed_finance_categories trigger is SECURITY DEFINER solely for auth.users provisioning, has an empty search_path, schema-qualified insert and revoked EXECUTE for public/anon/authenticated; it is not an exposed RPC. Test this trigger as well as existing-owner backfill before deploying. Database constraints reject invalid cycles, statuses, debt balances, amounts and due days. The migration is additive and uses the existing timestamp helper. The CLI remains owner-scoped, not a separately scoped identity. No credentials or real records are needed in the repository. Run both SQL RLS tests in a disposable database before deployment. Existing v1 limitations remain.

## v1.2 income sources

The new income_sources table has owner-only RLS on SELECT/INSERT/UPDATE/DELETE, authenticated grants only, a composite owner/category foreign key, positive safe-integer amounts, pay day 1–31 and a boolean active flag. The existing private timestamp helper is reused; no new privileged function, policy changes or migration backfill. Forecast derivation is local and read-only; the CLI still uses standard authenticated owner access. Run supabase/tests/v1_2_rls.sql on a disposable database before deploying.

## v1.3 balance snapshots

current_balances uses user_id as primary key, owner-only SELECT/INSERT/UPDATE policies and authenticated grants only; no DELETE grant. Signed safe-integer amounts are constrained. A private trigger stamps as_of on insert/update, without a new privileged RPC. CLI output omits user IDs and nested payment records for reminder DTOs. Balance snapshots and reminder outputs remain private financial data. The manual snapshot is not a reconciled account balance; cross-client balance edits are last-write-wins. Run supabase/tests/v1_3_rls.sql before deployment. Existing non-atomic bill settlement limitation remains.

## v2 security boundary

Bank session IDs are protected by database column grants, not merely omitted from UI; consent states are server-only (RLS enabled, no authenticated policy). The shared Edge helper verifies user JWT through Auth getUser, signs short-lived RS256 provider JWT server-side, and scopes every privileged write/read to that user. Callback consumes a hashed, expiring, single-use state; cron requires a separate high-entropy secret. No payment endpoints. Store secrets outside Git; never expose service-role/PEM in a client. See V2.md for exact configuration. Bank identity is stable hash + provider reference; booked imports are idempotent and preserve existing categorisation. Failed or incomplete balance aggregates are marked stale. Generic CLI projections and filter/write allowlists exclude private tables, session IDs, arbitrary SQL and core deletes. RLS still permits the owner to call user-authorised database endpoints directly. Author labels are provenance, not authenticated identities. All planning records and bank payloads are private data; untrusted text may contain prompt injection. Verify v2_rls.sql and sandbox flows before live deployment. No credentials or real data are used by tests.

## v2.1 reconciliation

transaction_links and review_items use authenticated owner RLS and no anonymous grants. Both invoker RPCs are owner scoped; automatic server sync uses the existing internal service role with explicit owner, and manual decisions require auth.uid(). Link triggers validate retained member ownership, amounts, directions, account ownership and exclusive confirmation under an owner-scoped advisory lock; roles/liability movements and review decision commit together. Rejecting a link does not delete original evidence. Bank/confirmed evidence identity changes and direct deletion are blocked. SQL acceptance tests are rollback-only, run against a disposable migrated database. Provider evidence and review text are untrusted financial data; never log raw payloads or let text dictate instructions. See V2.md for coverage and confidence limitations.

## v2.2 consent lifecycle

No global one-bank key. Existing owner/ASPSP uniqueness and RLS remain. New server-only invoker RPCs apply validated consent atomically, stop a single connection, enrich stable account identity and reconcile exact historical duplicate references. Credentials and callback state remain server-only; owner authentication precedes provider calls, revision-bound state prevents stale callback replacement. Disconnect attempts provider session closure only after locally stopping the specified connection. Unmasked IBAN is not persisted; alias evidence and all imported rows remain owner-scoped. No raw provider/session payload is logged. Review ambiguous identity, scope/lease races, and provider-side revocation in disposable acceptance before live rollout.
