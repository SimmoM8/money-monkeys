import type { ObligationSpend } from "./obligations";
import type { Bill, DateOnly, Transaction } from "./database";
import { buildOccurrences, type BillOccurrence } from "./bills";
import { monthlySummary } from "./cash-flow";
import { addDays, monthBounds, requireDate, shiftMonth } from "./dates";
import { checkedAdd } from "./money";

export type MonthlyCashFlow = ReturnType<typeof monthlySummary> & { month: string };

export function lastSixMonths(transactions: readonly Transaction[], month: string, lines:readonly ObligationSpend[]=[]): MonthlyCashFlow[] {
  monthBounds(month);
  const months = [month];
  let cursor = month;
  for (let index = 1; index < 6; index++) {
    const previous = shiftMonth(cursor, -1);
    if (previous === cursor) break;
    months.unshift(previous);
    cursor = previous;
  }
  return months.map((value) => ({
    month: value, ...monthlySummary(transactions, value, lines),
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
  bills: readonly Bill[], transactions: readonly Transaction[], today: DateOnly, lines:readonly ObligationSpend[]=[],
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
    summary: monthlySummary(transactions, month, lines),
    stillToPayOre: outstanding.filter((row) => row.dueDate >= bounds.start && row.dueDate <= bounds.end)
      .reduce((sum, row) => checkedAdd(sum, row.remainingOre), 0),
    overdue: outstanding.filter((row) => row.dueDate < today),
    dueSoon: outstanding.filter((row) => row.dueDate >= today && row.dueDate <= soonEnd),
    history: lastSixMonths(transactions, month, lines),
  };
}
