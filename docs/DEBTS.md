# Debts ledger (v2.10.0)

The ledger is a read-only projection of explicit owner/accountant records. No creditor name, note, category, or title determines status, interest or duplicate relationships.

## Sources and total

- Debt rows store original claim, current remaining balance, explicit components, status, kind, plan and payment state.
- Unreplaced off-catalog workspace entries, reviewed one-off bills and open obligations use the existing workspace decision format. Recurring bills and subscriptions are not outstanding debts.
- Explicit debt_items links supersede linked bills/obligations; workspace_ref replaces the specified legacy workspace entry. Existing valid duplicateOf relationships still apply. For debt rows the explicit new status and kind take precedence over legacy non-duplicate workspace classifications; the latest recorded debt audit supplies the rationale. Item amounts describe lineage, not extra outstanding debt.
- Owed includes active, in_plan and with_collector items, including family. Disputed, needs_review and unknown balances are listed separately. Settled status or zero remaining is settled. Capital + fees + interest + unsplit equals owed; unsplit is not assumed to be capital.

## Payments and plans

Recorded debt_payments determine paid-to-date; claim = paid + remaining. Original amount is informational only, so a growing claim does not invent progress. Without payment history, the UI shows no recorded payments rather than estimating payments from the original amount. The item sum is compared with the tracked claim for review. Payment allocations and source lineage remain evidence.

A scheduled next payment uses the recorded date and amount (falling back to the recorded instalment or remaining balance), overdue dates remain visible. Awaiting_notice has no date and may include notice_expected_by. None_due is explicit. Legacy null states may use the old due_day for forecasts only. A monthly plan generates dated instalments while remaining balance and recorded plan count last. The forecast horizon is unchanged.

Months remaining uses the explicit instalment count less recorded instalment/final payments, or amortisation using the explicit annual basis-point rate and payment amount (including explicit 0%). If payment does not cover interest or terms are missing, no numeric estimate is shown. Schedule projection does not add assumed interest to the recorded remaining amount.

Use the reviewed bulk RPC and settlement commands in GROK.md for auditable writes. The UI offers the record editor; bank linking is via the CLI. After a partial payment, review and explicitly update the next date and amount. No automatic date advancement or spend reclassification.

## Release

Apply the additive migration before merging/upgrading. Legacy clients retain their original columns and schedules; after recording a component split, later balance edits must keep it consistent or explicitly clear it. New ledger tables are read-only under owner RLS, and RPCs validate owned links and record audit rationale.

The next-30-days figure sums recorded next payments dated from today through today + 30 days, inclusive. Overdue payments remain visible separately and in the payoff planner. Payment history uses existing payment or transaction references; a missing booking date stays unknown.
