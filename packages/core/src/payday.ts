import type { CurrentBalance, IncomeSource, Transaction, Subscription, Debt, Bill } from "./database";
import { buildOccurrences, type BillOccurrence } from "./bills";
import { addDays, monthBounds, occurrenceInMonth, requireDate, shiftMonth, swedenToday } from "./dates";
import { debtDueDate, parseBalance } from "./catalog";
import { checkedAdd, sekInput } from "./money";

export const DEFAULT_DUE_DAYS = 3;
export const MAX_DUE_DAYS = 366;
export type PaydayInput = {
  bills: readonly Bill[]; transactions: readonly Transaction[];
  subscriptions: readonly Subscription[]; debts: readonly Debt[];
  income: readonly IncomeSource[]; balance: CurrentBalance | null;
};
type DueBase = { id: string; name: string; dueDate: string; amountOre: number; overdue: boolean };
export type DueItem = (DueBase & { source: "bill"; occurrence: BillOccurrence }) |
  (DueBase & { source: "subscription" | "debt" });
export type DueSummary = { today: string; through: string; days: number; totalOre: number; items: DueItem[] };
export type SafeToSpend = {
  today: string; payday: string | null; daysUntilPayday: number | null;
  balance: CurrentBalance | null; balanceNeedsReview: boolean; dueOre: number | null; safeToSpendOre: number | null;
  perDayOre: number | null; items: DueItem[];
};

export function parseCurrentBalance(input: string): number {
  const clean = input.trim();
  return clean.startsWith("-") ? -parseBalance(clean.slice(1)) || 0 : parseBalance(clean);
}
export function balanceInput(ore: number): string {
  return (ore < 0 ? "-" : "") + sekInput(Math.abs(ore));
}
export function requireDueDays(days: number): number {
  if (!Number.isInteger(days) || days < 0 || days > MAX_DUE_DAYS) throw new Error("Due days must be an integer from 0 to 366.");
  return days;
}

function monthlyDate(day: number, month: string): string {
  if (!Number.isInteger(day) || day < 1 || day > 31) throw new Error("Day must be 1–31.");
  return month + "-" + String(Math.min(day, Number(monthBounds(month).end.slice(8)))).padStart(2, "0");
}

export function nextPayday(income: readonly IncomeSource[], today: string): string | null {
  requireDate(today);
  let earliest: string | null = null;
  for (const source of income) {
    if (!source.active) continue;
    const month = today.slice(0, 7);
    let date = monthlyDate(source.pay_day, month);
    if (date < today) {
      const next = shiftMonth(month, 1);
      if (next === month) throw new Error("Payday exceeds the supported calendar range.");
      date = monthlyDate(source.pay_day, next);
    }
    if (earliest === null || date < earliest) earliest = date;
  }
  return earliest;
}

/** All unsettled bill occurrences, plus planned subscription and debt commitments.
 * The stored subscription renewal is the next unpaid renewal; include it once if overdue.
 * Debt has no settlement dates, so only project instalments from today onward.
 */
export function dueThrough(input: PaydayInput, today: string, through: string): DueItem[] {
  requireDate(today); requireDate(through);
  const items: DueItem[] = [];
  const start = input.bills.reduce((first, bill) => bill.due_date < first ? bill.due_date : first, today);
  for (const occurrence of buildOccurrences(input.bills, input.transactions, start, through)) {
    if (occurrence.remainingOre > 0) items.push({ source: "bill", id: occurrence.bill.id,
      name: occurrence.bill.title, dueDate: occurrence.dueDate, amountOre: occurrence.remainingOre,
      overdue: occurrence.dueDate < today, occurrence });
  }
  for (const sub of input.subscriptions) {
    if (sub.status !== "active") continue;
    const anchor = requireDate(sub.next_renewal);
    const add = (date: string) => items.push({ source: "subscription", id: sub.id, name: sub.name,
      dueDate: date, amountOre: sub.amount_ore, overdue: date < today });
    if (anchor < today && anchor <= through) add(anchor);
    for (let month = today.slice(0, 7); month <= through.slice(0, 7);) {
      const date = occurrenceInMonth(anchor, month);
      if (date >= today && date >= anchor && date <= through &&
        (sub.billing_cycle === "monthly" || month.slice(5) === anchor.slice(5, 7))) add(date);
      const next = shiftMonth(month, 1);
      if (next === month) break;
      month = next;
    }
  }
  for (const debt of input.debts) {
    let remaining = debt.remaining_balance_ore;
    for (let month = today.slice(0, 7); remaining > 0 && month <= through.slice(0, 7);) {
      const date = debtDueDate(debt, month);
      if (date >= today && date <= through) {
        const amountOre = Math.min(remaining, debt.instalment_amount_ore);
        items.push({ source: "debt", id: debt.id, name: debt.creditor, dueDate: date, amountOre, overdue: false });
        remaining -= amountOre;
      }
      const next = shiftMonth(month, 1);
      if (next === month) break;
      month = next;
    }
  }
  return items.sort((a,b) => a.dueDate.localeCompare(b.dueDate) || a.source.localeCompare(b.source) || a.id.localeCompare(b.id));
}

const totalDue = (items: readonly DueItem[]) => items.reduce((sum, item) => checkedAdd(sum, item.amountOre), 0);
export function buildDue(input: PaydayInput, today: string, days = DEFAULT_DUE_DAYS): DueSummary {
  requireDueDays(days);
  const through = addDays(today, days);
  const items = dueThrough(input, today, through);
  return { today, through, days, totalOre: totalDue(items), items };
}

export function buildSafeToSpend(input: PaydayInput, today: string): SafeToSpend {
  const payday = nextPayday(input.income, today);
  // A manual snapshot can be outdated even on the same day after recording a payment.
  const balanceDate = input.balance?.bank_balance_at ?? input.balance?.as_of;
  const balanceNeedsReview = input.balance !== null && (
    input.balance.bank_balance_stale === true ||
    swedenToday(new Date(balanceDate!)) !== today ||
    input.transactions.some((row) => (input.balance!.balance_source !== "bank" || !row.bank_account_id) &&
      (Date.parse(row.updated_at) > Date.parse(balanceDate!) || Date.parse(row.created_at) > Date.parse(balanceDate!)))
  );
  if (!payday) return { today, payday: null, daysUntilPayday: null, balance: input.balance, balanceNeedsReview,
    dueOre: null, safeToSpendOre: null, perDayOre: null, items: [] };
  const daysUntilPayday = (Date.parse(payday + "T00:00:00Z") - Date.parse(today + "T00:00:00Z")) / 86_400_000;
  // Payday itself is excluded, even when payday is today. Earlier unpaid obligations still count.
  const items = dueThrough(input, today, addDays(payday, -1));
  const dueOre = totalDue(items);
  const safeToSpendOre = input.balance === null ? null : checkedAdd(input.balance.amount_ore, -dueOre);
  const perDayOre = safeToSpendOre === null || daysUntilPayday === 0 ? null : Number(BigInt(Math.max(0, safeToSpendOre)) / BigInt(daysUntilPayday));
  return { today, payday, daysUntilPayday, balance: input.balance, balanceNeedsReview, dueOre, safeToSpendOre, perDayOre, items };
}

/** Reminder DTO deliberately excludes nested payment records and user identifiers. */
export function dueItemData(item: DueItem) {
  return { source: item.source, id: item.id, name: item.name, dueDate: item.dueDate, amountOre: item.amountOre,
    overdue: item.overdue, canMarkPaid: item.source === "bill" };
}
