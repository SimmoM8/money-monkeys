import type { Bill, Transaction } from "./database";
import { occurrenceDates } from "./bills";
import { checkedAdd, formatSek } from "./money";

/** Total bill amount minus OTHER payments for this exact occurrence.
 * The current transaction's previous amount is not subtracted.
 * Cancelled schedules still retain editable payment history.
 */
export function linkedPaymentLimit(
  row: Transaction, bills: readonly Bill[], transactions: readonly Transaction[],
): number | null {
  if (row.bill_id === null) return null;
  const bill = bills.find((value) => value.id === row.bill_id && value.user_id === row.user_id);
  if (!bill || !row.occurrence_date || row.direction !== "expense" ||
      occurrenceDates(bill, row.occurrence_date, row.occurrence_date).length !== 1) {
    throw new Error("Cannot verify the linked bill occurrence. Refresh and retry.");
  }
  const otherPaid = transactions.filter((value) =>
    value.id !== row.id && value.user_id === row.user_id &&
    value.bill_id === row.bill_id && value.occurrence_date === row.occurrence_date &&
    value.direction === "expense",
  ).reduce((sum, value) => checkedAdd(sum, value.amount_ore), 0);
  return Math.max(0, bill.amount_ore - otherPaid);
}

export function validatePaymentEdit(amountOre: number, limit: number | null): void {
  if (!Number.isSafeInteger(amountOre) || amountOre <= 0) {
    throw new Error("Amount must be a positive safe integer in öre.");
  }
  if (limit !== null && amountOre > limit) {
    throw new Error(limit === 0
      ? "Other payments already cover this bill. Delete the extra payment if it was recorded incorrectly."
      : "Payment cannot exceed " + formatSek(limit) + " after other payments for this occurrence.");
  }
}
