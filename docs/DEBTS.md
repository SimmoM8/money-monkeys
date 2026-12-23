# Debts (v2.11.0)

The ledger is a read-only projection of explicit owner/accountant records. No creditor name, note, category, or title determines status, interest or duplicate relationships.

## Sources and total

- Debt rows store original claim, current remaining balance, explicit components, status, kind, plan and payment state.
- Unreplaced off-catalog workspace entries, reviewed one-off bills and open obligations use the existing workspace decision format. Recurring bills and subscriptions are not outstanding debts.
- Explicit debt_items links supersede linked bills/obligations; workspace_ref replaces the specified legacy workspace entry. Existing valid duplicateOf relationships still apply. For debt rows the explicit new status and kind take precedence over legacy non-duplicate workspace classifications; the latest recorded debt audit supplies the rationale. Item amounts describe lineage, not extra outstanding debt.
- Owed includes active, in_plan and with_collector items, including family. Disputed, needs_review and unknown balances are listed separately. Settled status or zero remaining is settled. Capital + fees + interest + unsplit equals owed; unsplit is not assumed to be capital.

## Payments and plans

Recorded debt_payments determine paid-to-date; claim = paid + remaining. Original amount is informational only, so a growing claim does not invent progress. Without recorded payments or a plan count, the UI omits the progress bar rather than estimating payments from the original amount. The underlying data still compares the item sum with the tracked claim for review. Payment allocations and source lineage remain evidence.

A scheduled next payment uses the recorded date and amount (falling back to the recorded instalment or remaining balance), overdue dates remain visible. Awaiting_notice has no confirmed due date. When the accountant records notice_expected_by, that date is treated as the assumed payable-by date in forecast, due and bills-and-debts-due totals. Without that date the amount stays unscheduled and the unknown-date warning remains. None_due is explicit. Legacy null states may use the old due_day for forecasts only. A monthly plan generates dated instalments while remaining balance and recorded plan count last. The forecast horizon is unchanged.

Months remaining uses the explicit instalment count less recorded instalment/final payments, or amortisation using the explicit annual basis-point rate and payment amount (including explicit 0%). If payment does not cover interest or terms are missing, no numeric estimate is shown. Schedule projection does not add assumed interest to the recorded remaining amount.

Use the reviewed bulk RPC and settlement commands in GROK.md for auditable writes. The single desktop Debts tab opens its record editor directly from a debt’s details; the mobile Debts section uses the same plain words and groups. Bank linking remains via the CLI. After a partial payment, review and explicitly update the next date and amount. No automatic date advancement or spend reclassification.

## Release

v2.11.0 requires migration 20261223010000_v2_11_consistency.sql. The existing v2.10.0 migration remains a prerequisite. Legacy clients retain their original columns and schedules; after recording a component split, later balance edits must keep it consistent or explicitly clear it. New ledger tables are read-only under owner RLS, and RPCs validate owned links and record audit rationale.

## One page

The three summary numbers show non-family outstanding debt (family separately), bills and debts due, and paid so far from settled entries. If no settled payments are recorded, the third number shows the next payment instead. Next up shows at most three payments, overdue first, then by recorded date. The upcoming helper uses the same payday as Home, counts awaiting letters only when a payable-by date is recorded and falls in the current period, and projects later monthly instalments through the end of next month. Without a recorded payday, the current period ends at month end. Unknown amounts are not guessed; the total shows known amounts with an explicit unknown-amount message. Home uses a different due label because it also includes subscriptions and everyday spending. Home “What I owe” uses the same outstanding ledger total as this page, including later-dated invoices.

Groups use explicit status, kind and source fields: debt collectors, payment plans, rent and bills, loans and other, family, disputed. Expand a row to see recorded invoices, payments and case details, with notes under More and an edit sheet for debt records. Paid history is collapsed by default; unnamed earlier obligations are folded into one line. The payoff planner retains its previous dated current-month selection rules. Payment history uses existing payment or transaction references; a missing booking date stays unknown.
