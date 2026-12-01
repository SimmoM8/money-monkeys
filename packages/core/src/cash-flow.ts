import type { ObligationSpend } from "./obligations";
import type { Transaction } from "./database";
import { monthBounds } from "./dates";
import { checkedAdd } from "./money";
import { economicAmounts, transactionAccountingTotals } from "./reconciliation";

export function transactionsForMonth(transactions: readonly Transaction[], month: string): Transaction[] {
  const { start, end } = monthBounds(month);
  return transactions.filter((row) => row.transaction_date >= start && row.transaction_date <= end)
    .sort((a, b) => b.transaction_date.localeCompare(a.transaction_date) || a.id.localeCompare(b.id));
}

export function monthlySummary(transactions: readonly Transaction[], month: string, lines:readonly ObligationSpend[]=[]) {
  let incomeOre = 0;
  let expenseOre = 0;
  const rows = transactionsForMonth(transactions, month);
  for (const row of rows) {
    const amounts = economicAmounts(row);
    incomeOre = checkedAdd(incomeOre, amounts.incomeOre);
    expenseOre = checkedAdd(expenseOre, amounts.expenseOre);
  }
  const lineSpend=lines.filter(line=>line.spend_date.slice(0,7)===month);
  const accounting = transactionAccountingTotals(rows,lineSpend);
  expenseOre=checkedAdd(expenseOre,accounting.obligationSpendOre);
  return { incomeOre, expenseOre, netOre: checkedAdd(incomeOre, -expenseOre), ...(accounting.unresolvedCount ? { unresolvedCount: accounting.unresolvedCount, unresolvedIncomeOre: accounting.unresolvedIncomeOre, unresolvedExpenseOre: accounting.unresolvedExpenseOre } : {}) };
}
