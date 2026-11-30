import type { Transaction } from "./database";
import { monthBounds } from "./dates";
import { checkedAdd } from "./money";
import { economicAmounts } from "./reconciliation";

export function transactionsForMonth(transactions: readonly Transaction[], month: string): Transaction[] {
  const { start, end } = monthBounds(month);
  return transactions.filter((row) => row.transaction_date >= start && row.transaction_date <= end)
    .sort((a, b) => b.transaction_date.localeCompare(a.transaction_date) || a.id.localeCompare(b.id));
}

export function monthlySummary(transactions: readonly Transaction[], month: string) {
  let incomeOre = 0;
  let expenseOre = 0;
  for (const row of transactionsForMonth(transactions, month)) {
    const amounts = economicAmounts(row);
    incomeOre = checkedAdd(incomeOre, amounts.incomeOre);
    expenseOre = checkedAdd(expenseOre, amounts.expenseOre);
  }
  return { incomeOre, expenseOre, netOre: checkedAdd(incomeOre, -expenseOre) };
}
