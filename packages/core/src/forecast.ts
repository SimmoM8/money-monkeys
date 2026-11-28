import type { Bill, Subscription, Debt, IncomeSource } from "./database";
import { occurrenceDates } from "./bills";
import { requireDate, monthBounds, occurrenceInMonth, shiftMonth } from "./dates";
import { checkedAdd } from "./money";
import { debtDueDate } from "./catalog";

export const DEFAULT_FORECAST_MONTHS = 12;
export const MAX_FORECAST_MONTHS = 120;

export type ForecastInput = {
  bills: readonly Bill[];
  subscriptions: readonly Subscription[];
  debts: readonly Debt[];
  income: readonly IncomeSource[];
};
export type ForecastItem = {
  source: "bill" | "subscription" | "debt" | "income";
  id: string;
  name: string;
  date: string;
  amountOre: number;
};
export type ForecastMonth = {
  month: string;
  incomeOre: number;
  expenseOre: number;
  savingsOre: number;
  cumulativeSavingsOre: number;
  billsOre: number;
  subscriptionsOre: number;
  debtsOre: number;
  items: ForecastItem[];
};

export function requireForecastMonths(months: number): number {
  if (!Number.isInteger(months) || months < 1 || months > MAX_FORECAST_MONTHS) {
    throw new Error("Forecast months must be an integer from 1 to 120.");
  }
  return months;
}

function dayInMonth(day: number, month: string): string {
  if (!Number.isInteger(day) || day < 1 || day > 31) throw new Error("Day must be 1–31.");
  return month + "-" + String(Math.min(day, Number(monthBounds(month).end.slice(8)))).padStart(2, "0");
}

/** Full calendar month projections, not actual transactions or remaining-to-pay.
 * Start with the month containing today, including dates before today in that month.
 */
export function buildForecast(input: ForecastInput, today: string, months = DEFAULT_FORECAST_MONTHS): ForecastMonth[] {
  const start = requireDate(today).slice(0, 7);
  requireForecastMonths(months);
  const balances = input.debts.map((debt) => debt.remaining_balance_ore);
  const result: ForecastMonth[] = [];
  let cumulative = 0;
  let month = start;
  for (let index = 0; index < months; index++) {
    if (index > 0) {
      const next = shiftMonth(month, 1);
      if (next === month) throw new Error("Forecast exceeds the supported calendar range.");
      month = next;
    }
    const bounds = monthBounds(month);
    const items: ForecastItem[] = [];
    let incomeOre = 0, billsOre = 0, subscriptionsOre = 0, debtsOre = 0;
    for (const source of input.income) {
      if (!source.active) continue;
      incomeOre = checkedAdd(incomeOre, source.amount_ore);
      items.push({ source: "income", id: source.id, name: source.name, date: dayInMonth(source.pay_day, month), amountOre: source.amount_ore });
    }
    for (const bill of input.bills) {
      if (bill.status === "cancelled" || bill.recurrence !== "monthly") continue;
      for (const date of occurrenceDates(bill, bounds.start, bounds.end)) {
        billsOre = checkedAdd(billsOre, bill.amount_ore);
        items.push({ source: "bill", id: bill.id, name: bill.title, date, amountOre: bill.amount_ore });
      }
    }
    for (const sub of input.subscriptions) {
      if (sub.status !== "active") continue;
      const renewal = requireDate(sub.next_renewal);
      // Monthly subscriptions are assumed active for every projected month.
      // Yearly renewals repeat in their anchor month, never before next_renewal's month.
      if (sub.billing_cycle === "yearly" && (month < renewal.slice(0, 7) || month.slice(5) !== renewal.slice(5, 7))) continue;
      subscriptionsOre = checkedAdd(subscriptionsOre, sub.amount_ore);
      items.push({ source: "subscription", id: sub.id, name: sub.name, date: occurrenceInMonth(renewal, month), amountOre: sub.amount_ore });
    }
    input.debts.forEach((debt, debtIndex) => {
      const balance = balances[debtIndex]!;
      if (balance <= 0) return;
      const amountOre = Math.min(balance, debt.instalment_amount_ore);
      debtsOre = checkedAdd(debtsOre, amountOre);
      balances[debtIndex] = balance - amountOre;
      items.push({ source: "debt", id: debt.id, name: debt.creditor, date: debtDueDate(debt, month), amountOre });
    });
    const expenseOre = checkedAdd(checkedAdd(billsOre, subscriptionsOre), debtsOre);
    const savingsOre = checkedAdd(incomeOre, -expenseOre);
    cumulative = checkedAdd(cumulative, savingsOre);
    items.sort((a,b) => a.date.localeCompare(b.date) || a.source.localeCompare(b.source) || a.id.localeCompare(b.id));
    result.push({ month, incomeOre, expenseOre, savingsOre, cumulativeSavingsOre: cumulative, billsOre, subscriptionsOre, debtsOre, items });
  }
  return result;
}
