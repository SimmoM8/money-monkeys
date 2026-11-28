import type { Transaction } from "./database";
import { monthBounds } from "./dates";
import { checkedAdd } from "./money";

export function transactionsForMonth(transactions: readonly Transaction[], month: string): Transaction[] {
  const { start, end } = monthBounds(month);
  return transactions.filter((row) => row.transaction_date >= start && row.transaction_date <= end)
    .sort((a, b) => b.transaction_date.localeCompare(a.transaction_date) || a.id.localeCompare(b.id));
}

export function monthlySummary(transactions: readonly Transaction[], month: string) {
  let incomeOre = 0;
  let expenseOre = 0;
  for (const row of transactionsForMonth(transactions, month)) {
    if (row.direction === "income") incomeOre = checkedAdd(incomeOre, row.amount_ore);
    else expenseOre = checkedAdd(expenseOre, row.amount_ore);
  }
  return { incomeOre, expenseOre, netOre: checkedAdd(incomeOre, -expenseOre) };
}
