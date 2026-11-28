import type { Bill, DateOnly, Transaction, TransactionInsert } from "./database";
import { addDays, occurrenceInMonth, requireDate } from "./dates";
import { checkedAdd } from "./money";

export type BillOccurrence = {
  bill: Bill;
  dueDate: DateOnly;
  paidOre: number;
  remainingOre: number;
  payments: Transaction[];
  status: "paid" | "partial" | "pending";
};

function key(billId: string, date: DateOnly) { return billId + ":" + date; }

/** Inclusive date bounds; monthly occurrences never drift from the original anchor. */
export function occurrenceDates(bill: Bill, start: DateOnly, end: DateOnly): DateOnly[] {
  requireDate(start); requireDate(end); requireDate(bill.due_date);
  if (end < start || end < bill.due_date) return [];
  if (bill.recurrence === "none") return bill.due_date >= start ? [bill.due_date] : [];
  const first = start > bill.due_date ? start : bill.due_date;
  let year = Number(first.slice(0, 4));
  let month = Number(first.slice(5, 7));
  const result: DateOnly[] = [];
  while (year * 12 + month <= Number(end.slice(0, 4)) * 12 + Number(end.slice(5, 7))) {
    const date = occurrenceInMonth(bill.due_date, String(year).padStart(4, "0") + "-" + String(month).padStart(2, "0"));
    if (date >= first && date <= end) result.push(date);
    if (++month === 13) { month = 1; year++; }
  }
  return result;
}

/** Payment rows, not bill flags or expected expenses, determine settlement. */
export function buildOccurrences(bills: readonly Bill[], transactions: readonly Transaction[], start: DateOnly, end: DateOnly): BillOccurrence[] {
  const payments = new Map<string, Transaction[]>();
  for (const transaction of transactions) {
    if (transaction.direction !== "expense" || !transaction.bill_id || !transaction.occurrence_date) continue;
    const id = key(transaction.bill_id, transaction.occurrence_date);
    const group = payments.get(id) ?? [];
    group.push(transaction);
    payments.set(id, group);
  }
  return bills.filter((bill) => bill.status !== "cancelled").flatMap((bill) =>
    occurrenceDates(bill, start, end).map((dueDate): BillOccurrence => {
      const linked = (payments.get(key(bill.id, dueDate)) ?? []).filter((row) => row.user_id === bill.user_id);
      const paidOre = linked.reduce((sum, row) => checkedAdd(sum, row.amount_ore), 0);
      const remainingOre = Math.max(0, bill.amount_ore - paidOre);
      return {
        bill, dueDate, paidOre, remainingOre, payments: linked,
        status: remainingOre === 0 ? "paid" : paidOre > 0 ? "partial" : "pending",
      };
    }),
  ).sort(compareOccurrences);
}

export function compareOccurrences(a: BillOccurrence, b: BillOccurrence): number {
  return Number(a.status === "paid") - Number(b.status === "paid") ||
    a.dueDate.localeCompare(b.dueDate) || a.bill.title.localeCompare(b.bill.title) ||
    a.bill.id.localeCompare(b.bill.id);
}

export function dueLabel(occurrence: BillOccurrence, today: DateOnly): string {
  if (occurrence.status === "paid") return "Paid";
  if (occurrence.dueDate < today) return "Overdue";
  if (occurrence.dueDate === today) return "Due today";
  if (occurrence.dueDate <= addDays(today, 7)) return "Due soon";
  return "Upcoming";
}

export function upcomingOccurrences(bills: readonly Bill[], transactions: readonly Transaction[], today: DateOnly): BillOccurrence[] {
  const start = bills.reduce((first, bill) => bill.due_date < first ? bill.due_date : first, today);
  return buildOccurrences(bills, transactions, start, addDays(today, 30))
    .filter((occurrence) => occurrence.status !== "paid" || occurrence.dueDate >= today.slice(0, 7) + "-01");
}

export function paymentForOccurrence(occurrence: BillOccurrence, amountOre: number, paidOn: DateOnly): TransactionInsert {
  if (!Number.isSafeInteger(amountOre) || amountOre <= 0 || amountOre > occurrence.remainingOre) {
    throw new Error("Payment must be positive and no greater than the outstanding amount.");
  }
  return {
    description: occurrence.bill.title, amount_ore: amountOre, direction: "expense",
    category: occurrence.bill.category, transaction_date: requireDate(paidOn),
    bill_id: occurrence.bill.id, occurrence_date: occurrence.dueDate,
  };
}
