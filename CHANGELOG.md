# Changelog

## 2.15.1 — 2027-01-01

- Count the current month's savings in the current month when predicting goal dates.
- Keep savings set aside in projected account balances across Home, Forecast and the 12-month view, and show them separately.
- Use the same rolling projection in the app, mm forecast-plan list and mm forecast.

## 2.15.0 — 2027-01-01

- **One unified budget everywhere:** Rent (separate from fixed bills), fixed bills, scheduled debts, family repayments, everyday categories, and savings now show both kr and % of monthly income with plain source lines, and drive Budget, Savings Goals, Home, and the rolling 12-month Forecast from the same figures.
- **0 kr budget & savings support:** Fixed `mm budget set`, `mm budget category-set`, `mm savings`, and app forms to accept `0` kr for savings, debt, rent, fixed bills, family repayments, and saved amounts.
- **Rollover from Expected vs. Actual:** Closed months ending better than forecast carry the surplus into the next month as savings with non-binding suggested destinations (top active goal or extra debt payment); shortfalls are surfaced honestly too.
- **Two dates per goal & visible funding order:** Added month/week/day wanted dates (`wanted_date`, `wanted_precision`), optional explicit `monthly_share_ore`, predicted achieve dates from real budget savings + rollover, on-track/late status badges, and an explicit funding-order banner.
- **Plain labels throughout:** Removed "baseline" and internal jargon across Budget, Savings, Forecast, and Home (zero tables).

## 2.14.0 — 2026-12-25

- **Savings & Goals page (no tables):** Active Goals & Missions and Wishlist tabs with one-click promotion from Wishlist to Active Goal, priority-order waterfall hit-date forecasting, interactive 12-month Savings Trajectory SVG chart with milestone markers, auto-calculated monthly savings rate from the recorded monthly budget baseline, cash balance reconciliation, and inline create/edit/reorder/delete controls.
- **Budgeting page (no tables):** Top check-in hero with live Safe-to-spend this week and Safe per day, top-down monthly money map (Income → Fixed bills & rent → Debt repayments → Planned savings → Safe-to-spend everyday), interactive What-if tweaks to shift SEK toward savings or debt with live recalculation and save/reset, and live everyday category progress bars backed by Spending actuals (including unbudgeted spend rows and inline target editing).
- **Supabase & CLI:** Added additive migration `20261225020000_v2_14_savings_budgeting.sql` (`savings_goals`, `monthly_budgets`, `budget_category_targets` + owner RLS + 7 RPCs) and `mm savings` / `mm budget` CLI commands for Accountant.

## 2.13.0 — 12-month rolling balance & Expected vs. Actual

- Forecast sub-tabs: Detailed 1–6 months, 12-month balance, and Expected vs. Actual (strictly no tables).
- 12-month balance: interactive rolling account balance diagram (Start balance, +In, −Out, Net, End balance rolling forward month to month) backed by explicit accountant-recorded monthly plans, with clickable month rows and drill-down card.
- Expected vs. Actual: interactive paired visual diagram comparing locked monthly baseline snapshots against booked reviewed actuals, highlighting Saved/Surplus vs. Shortfall/Loss with interactive drill-down.
- Additive Supabase migration (20261225010000_v2_13_forecast_12m.sql) adding public.forecast_monthly_plans and public.forecast_monthly_snapshots with owner RLS and RPCs, plus mm forecast-plan and mm forecast-snapshot CLI commands.

## 2.12.0 — Forecast 1–6M, Spending split & Accountant's note redesign

- Forecast: 1–6 month horizon pill selector (1M–6M), hover tooltips showing actual income/outgoing movement deltas (and per-item breakdowns on multi-movement days) alongside resulting balance, restrained chart reference key, colour-coded hero ending balance, and live dynamic What-If scenarios derived strictly from real recorded books (removing hardcoded dead "No recorded scenario" switches).
- Accountant's note: redesigned card across all pages with safe Markdown rendering (headings, bold lead-ins, clean bullet lists, readable measure, and clean Show more / Show less).
- Spending: page-wide All / Regular & Fixed / Everyday mode switch, side-by-side Fixed vs. Everyday split cards with ratio bar, honest everyday daily pace comparison vs. last month, interactive group/category filtering across chart and transactions, and unified Debt repayments row (merging duplicate "Debt payments" and "Debt repayments" rows).
- No database migration required.

## 2.11.0 — Consistency update
- Give Home and Debts distinct due labels: Home shows everything due including everyday spending; Debts shows bills and debts due. Align Home “What I owe” with the Debts ledger, including later-dated invoices.
- Count awaiting-letter debts in forecast and due totals when the accountant records a payable-by date, and clear the unknown-date warning once that date exists.
- Accept an explicit “confirmed: no invoice for this period” resolution so missing Klarna invoice warnings stay cleared and completeness does not reopen them.
- Show the overlap warning only while a recorded debt, bill or obligation still lacks an explicit accountant decision.
- Put the low end of range-valued income on the baseline forecast and show the upside separately. Support a first payment date and per-month income overrides.
- Requires migration 20261223010000_v2_11_consistency.sql; additive; apply before upgrading clients. Redeploy documents-completeness after the migration.

## 2.10.1 — One Debts page
- Restore the previous Debts tab layout, with three summary numbers, Next up, plain groups and expandable payment details.
- Remove the second debt management page; edit directly from the Debts tab.
- Count awaiting-letter debts in due before payday on the Debts page only, without changing forecast schedules.
- Use the same plain view on mobile, including collapsed paid history.
- No migration.

## 2.10.0 — Debts ledger and Debts page
- Show outstanding balances, recorded payments, capital, fees and interest, explicit status, plan, next-payment and interest terms; unknown due dates and settled history are separate.
- Include explicit collector invoice lineage and workspace replacement references without double counting. Keep disputed, unreviewed and unknown balances separate; months left uses recorded plan counts or explicit amortisation terms.
- Add atomic debt bulk changes and audited settlement of debts and one-off bills using existing transactions, plus ledger CLI commands.
- Rebuild desktop Debts cards and payoff planner; show the same ledger on mobile. Preserve accounting roles and existing forecast horizons.
- Requires migration 20261210010000_v2_10_debts_ledger.sql; additive; apply before upgrading clients.

## 2.9.0 — In-app updater and automatic macOS releases
- Check for signed desktop updates on launch and every six hours; offer one-click download, verification, installation and restart, with progress, retry and Later.
- Add manual update checks and the installed version to Manage; web and development builds do not run the updater.
- Publish universal macOS app and DMG releases automatically on new versions merged to main, including signed updater archives and both Mac architectures in latest.json. Commit generated pnpm and Cargo lockfiles.
- No database migration or native mobile UI change.

## 2.8.0 — Four-page desktop and web workspace
- Replace the primary navigation with Home, Spending, Forecast and Debts, with prototype-style charts, expandable timelines, scenario controls, category filtering and a local payoff planner.
- Retain all original management screens in a quiet secondary menu. Bundle licensed Inter and Sora for offline desktop/web use.
- Project only from recorded accountant decisions and known facts. Missing classifications, cash-account scope, duplicate relationships and scenario assignments are flagged, not inferred from free text or category names. Separate cash movements from economic consumption.
- No new database migration; depends on v2.7.0 accurate-spend. Native mobile layout unchanged.

## 2.7.0 — Accurate economic spend and income
- Suggest equal/opposite owned-account transfers within one day, with explicit atomic confirmation/rejection and immutable rationale history.
- Exclude unclassified non-balance Klarna CACC movements from economic totals; link invoice mirrors without adding settlements. Store explicit principal/collector allocations and revisions.
- Date active obligation lines by order date or earliest non-settlement evidence; expose undated lines in completeness rather than guessing.
- Report true spend/income, legacy totals, consumption, transfers, debt repayments, settlements and obligation lines. Preserve configurable author labels with original machine provenance; add version command and manifest-driven mobile footer.

## 2.6.0 — Accountant-authored forecast and organisation
- Store revisioned dated inflow/outflow assumptions with point amounts or ranges, confidence, rationale, evidence and review/expiry dates; compute labelled confidence scenarios without inferring expectations.
- Atomic owner-bound bulk category, bill and subscription judgements retain before/after history and rationale. Direct owner edits are audited; automatic recurring suggestions are retired.
- Unknown obligation dates/instalments remain warnings, not invented commitments.
- Add daily forecast until next certain income, with selected bank cash, known commitments, separate same-day reserve, conditional allowance and 30-day fallback when no certain income exists.
- Include remaining invoice/pay-now balances and evidenced instalment plans in due and forecast. Warn about missing invoices, unknown dates, stale balances and uncertain income; no settlement is counted as spend.
- Support exact expected dates, recurring or one-off income, and uncertainty. Add schedule evidence to obligation revisions; update CLI, apps, docs and regression tests.

## 2.5.0 — Evidence-backed obligation line restatements
- Explicit revision-checked replacement retains superseded lines, original source evidence and all settlements. Show exposes revision history; active lines alone count as spend.
- Flag signed differences up to 100 öre between stated totals and active line sums; larger discrepancies and inexact bank settlements remain rejected.
- Add owner-scoped revision history and disposable PostgreSQL regression; update CLI, docs and exports.

## 2.4.0 — Obligations and settlement accounting (phase 2, PR B)

- Owner-authenticated structured obligations, immutable source references, signed integer-öre lines and full-payment settlements. Atomic validation, append-only amendments and stable gap reviews.
- Recognise settlement cash movements separately from obligation spending; reports, summaries, export and existing app totals include obligation lines once.
- CLI obligations upsert/list/show and interpreted-document completeness. Source bodies remain outside generic exports. No mailbox connection or automated parser.

## 2.3.0 — Source documents (phase 2, PR A)

- Owner-authenticated immutable Outlook email evidence import, canonical SHA-256 hashes, atomic batch idempotency and change/duplicate reviews.
- Document completeness reports ingested message IDs, closed invoice-period gaps, unexplained Handelsbanken Klarna payments and advisory K* candidates.
- CLI documents import/list/show/completeness. Bodies require explicit show --body. No mailbox connection or obligation accounting in this release.


## 2.2.2 — Bank import and Klarna cash-account fix

- Use identical mapped transaction keys in every import batch, including explicit boolean reconciliation_pending and an object for metadata.
- Recognise Klarna payment/current and savings accounts separately from purchase/credit accounts. Keep transfer matching available and resolve obsolete open purchase reviews on the next server reconciliation, without deleting evidence or clearing unrelated blockers.
- No migration or client rebuild required for the server patch.


## 2.2.1 — Full-history bank backfill

- Request up to 24 calendar months of booked transactions with Enable Banking's longest strategy on first sync and once for existing connections.
- Follow continuation keys through empty pages; mark completed backfills in connection metadata without losing existing metadata. Retry incomplete fetches and preserve existing deduplication and reconciliation.
- Keep seven-day overlapping incremental syncs after backfill. Server-only deployment; no additional migration or client rebuild required.


## 2.2.0 — Independent bank connections and workspace refresh

- Separate Add bank, Renew/Reconnect, per-bank Sync, Sync all and confirmed Disconnect. Consent completion atomically preserves connection and account history.
- Stable account identity aliases, per-account import checkpoints and non-destructive duplicate repair; hidden personal decoupled BankID when advertised.
- Calm system-aware desktop/sidebar and mobile navigation, grouped bank cards, searchable activity, focused Review and shared accessible design tokens.
- Additive v2.2 migration and synthetic lifecycle tests. See docs/V2.md for deployment and coverage limitations.


## 2.1.0 — Reconciliation and review

- Retain imported evidence and group direct Klarna charges, deferred invoice payments, internal transfers and duplicates with reversible accounting roles.
- Purchase-date spending, refunds, repayment-date liability movements, provisional unmatched amounts and booked-balance consistency checks.
- Persistent Grok review queue, CLI reconciliation/link decisions and reports; desktop/mobile Review screens and transaction role badges.
- Additive v2.1 migration and rollback-only RLS tests. Enable Banking coverage gaps are flagged, not treated as verified financial flows. See docs/V2.md.


## 2.0.1 — Bank consent fix

- Accept the exact HTTPS auth.enablebanking.com and tilisy.enablebanking.com consent origins in the Edge Function, shared client and native macOS browser opener.
- Show sanitized provider error messages and codes in the desktop and mobile consent flow.
- Add a searchable Sweden bank picker with Handelsbanken, Klarna and existing connections pinned when available.
- No database migration or new dependencies. Redeploy bank-connect and upgrade clients; see docs/V2.md.


## 2.0.0 — Bank sync and flexible planning

- Read-only Enable Banking consent, bank accounts, booked transaction import with stable-reference deduplication, available balance aggregation and hourly cron setup.
- Bank review, literal categorisation rules and recurring subscription/income suggestions across desktop, mobile and CLI.
- Owner-scoped tags, entity tags, notes, budgets, goals, versioned plans and finance metadata; generic CLI query/export/summary and planning writes.
- CLI core finance deletes disabled. No payment initiation, automatic settlement or transfer reconciliation. Apply the v2 migration and configure functions before use; see docs/V2.md.


## 1.3.0 — Payday and reminders

- Manual available-balance snapshot with server timestamp and owner-only RLS.
- Next expected payday, reserved obligations, safe-to-spend estimate and daily allowance; balance review warning.
- Unified due and overdue bill, subscription and debt reminders on desktop/mobile, with existing capped bill payment action.
- CLI due, safe-to-spend and balance commands with documented JSON; regression and RLS tests. See docs/V1.3.md.


## 1.2.0 — 12-month forecast

- Monthly expected income sources with pay-day clamping, category and active status.
- Deterministic full-month income, expense, savings and cumulative savings projections, with annual renewal and final partial debt instalment logic.
- Desktop forecast chart, table and dated item detail; mobile forecast list and income management; CLI forecast and income commands.
- Lazy-loaded desktop screens and separate React/Supabase vendor chunks; no new dependencies.
- Additive income_sources migration, RLS tests and forecast/CLI regressions. See docs/V1.2.md for upgrade and assumptions.


## 1.1.0 — categories, subscriptions and debts

- Managed default and custom income/expense categories with stable assignment keys, editable labels and actual monthly category breakdowns.
- Subscription/membership management with monthly/yearly billing, renewal dates, cancellation and normalized active costs.
- Debt management with original/remaining amounts, monthly instalments, due day and no-interest payoff estimates.
- Desktop and mobile management, CLI list/add/update commands, owner-scoped database migration and isolation/regression tests.
- Existing actual cash flow stays separate from planned commitments. Apply the v1.1 migration before upgrading clients; see docs/V1.1.md.


## 1.0.0 — initial release

- Personal SEK finance tracking on macOS and iOS/Android, backed by Supabase Auth and per-user RLS.
- One-off and monthly recurring bills, month-end clamping, overdue and upcoming occurrences, partial/full payments and payment corrections.
- Monthly actual income, expenses and net cash flow; six-month desktop history and overview.
- Desktop email/password and PKCE magic-link sign-in; mobile password sign-in with native SecureStore.
- Local Grok CLI with validated commands, JSON/table output, private rotated session storage and stale-lock recovery.
- Shared TypeScript domain logic and regression tests; frozen-lockfile CI and draft universal macOS DMG release workflow.

The macOS build is not Developer ID signed or notarized. Bank connections, advanced recurrence, offline/realtime sync and atomic multi-client settlement are outside v1. See docs/SECURITY.md and docs/RELEASE.md for remaining verification requirements.
