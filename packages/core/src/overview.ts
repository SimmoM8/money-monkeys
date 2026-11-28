import type { Bill, DateOnly, Transaction } from "./database";
import { buildOccurrences, type BillOccurrence } from "./bills";
import { monthlySummary } from "./cash-flow";
import { addDays, monthBounds, requireDate, shiftMonth } from "./dates";
import { checkedAdd } from "./money";

export type MonthlyCashFlow = ReturnType<typeof monthlySummary> & { month: string };

export function lastSixMonths(transactions: readonly Transaction[], month: string): MonthlyCashFlow[] {
  monthBounds(month);
  const months = new Set(Array.from({ length: 6 }, (_, index) => shiftMonth(month, index - 5)));
  // shiftMonth clamps out-of-range dates; omit duplicates and months outside the interval.
  return [...months].filter((value) => value <= month).sort().map((value) => ({
    month: value, ...monthlySummary(transactions, value),
  }));
}

export type FinanceOverview = {
  month: string;
  summary: ReturnType<typeof monthlySummary>;
  stillToPayOre: number;
  overdue: BillOccurrence[];
  dueSoon: BillOccurrence[];
  history: MonthlyCashFlow[];
};

/** Current calendar month plus all unpaid overdue and upcoming seven-day obligations. */
export function buildOverview(
  bills: readonly Bill[], transactions: readonly Transaction[], today: DateOnly,
): FinanceOverview {
  requireDate(today);
  const month = today.slice(0, 7);
  const bounds = monthBounds(month);
  const soonEnd = addDays(today, 7);
  const start = bills.reduce((first, bill) => bill.due_date < first ? bill.due_date : first, bounds.start);
  const end = soonEnd > bounds.end ? soonEnd : bounds.end;
  const outstanding = buildOccurrences(bills, transactions, start, end)
    .filter((row) => row.remainingOre > 0);
  return {
    month,
    summary: monthlySummary(transactions, month),
    stillToPayOre: outstanding.filter((row) => row.dueDate >= bounds.start && row.dueDate <= bounds.end)
      .reduce((sum, row) => checkedAdd(sum, row.remainingOre), 0),
    overdue: outstanding.filter((row) => row.dueDate < today),
    dueSoon: outstanding.filter((row) => row.dueDate >= today && row.dueDate <= soonEnd),
    history: lastSixMonths(transactions, month),
  };
}
