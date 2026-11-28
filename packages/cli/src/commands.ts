import { randomUUID } from "node:crypto";
import { buildOverview, buildOccurrences, upcomingOccurrences, transactionsForMonth,
  type FinanceRepository, type Bill, type Transaction, type BillOccurrence, type FinanceOverview, catalogDraft, parseCatalog, subscriptionTotals, debtTotals, type CatalogSection, type CatalogRow, buildForecast, type ForecastMonth, buildDue, buildSafeToSpend, dueItemData, type DueSummary, type SafeToSpend, type CurrentBalance } from "@money-monkeys/core";
import type { Command } from "./args";

type FinanceCommand = Exclude<Command, { kind: "help" | "login" | "logout" | "whoami" }>;
type BalanceData = { amountOre: number; asOf: string } | null;
const balanceData = (row: CurrentBalance | null): BalanceData => row ? { amountOre: row.amount_ore, asOf: row.as_of } : null;
type DueData = Omit<DueSummary, "items"> & { items: ReturnType<typeof dueItemData>[] };
type SafeData = Omit<SafeToSpend, "items" | "balance"> & { balance: BalanceData; items: ReturnType<typeof dueItemData>[] };
export type Result =
  | { kind: "due"; data: DueData }
  | { kind: "safe-to-spend"; data: SafeData }
  | { kind: "balance-show" | "balance-set"; data: { balance: BalanceData } }
  | { kind: "catalog-list"; data: { section: CatalogSection; rows: CatalogRow[]; totals: ReturnType<typeof subscriptionTotals> | ReturnType<typeof debtTotals> | null } }
  | { kind: "catalog-add" | "catalog-update"; data: { id: string; section: CatalogSection } }
  | { kind: "forecast"; data: { months: ForecastMonth[] } }
  | { kind: "help"; data: { usage: string } }
  | { kind: "login" | "whoami"; data: { userId: string; email: string | null } }
  | { kind: "logout"; data: { signedOut: true } }
  | { kind: "overview"; data: FinanceOverview }
  | { kind: "bills-list"; data: { bills: Bill[]; occurrences: BillOccurrence[] } }
  | { kind: "tx-list"; data: Transaction[] }
  | { kind: "bills-add" | "bills-update" | "bills-delete" | "tx-add" | "tx-delete"; data: { id: string } };

export async function executeFinance(command: FinanceCommand, repository: FinanceRepository, today: string): Promise<Result> {
  switch (command.kind) {
    case "balance-show": return { kind: command.kind, data: { balance: balanceData(await repository.loadBalance()) } };
    case "balance-set": return { kind: command.kind, data: { balance: balanceData(await repository.setBalance(command.amountOre)) } };
    case "due": {
      const due = buildDue(await repository.load(), today, command.days);
      return { kind: command.kind, data: { ...due, items: due.items.map(dueItemData) } };
    }
    case "safe-to-spend": {
      const safe = buildSafeToSpend(await repository.load(), today);
      return { kind: command.kind, data: { ...safe, balance: balanceData(safe.balance), items: safe.items.map(dueItemData) } };
    }
    case "forecast": return { kind: command.kind, data: { months: buildForecast(await repository.load(), today, command.months) } };
    case "catalog-list": {
      const data = await repository.loadCatalog();
      return { kind: command.kind, data: { section: command.section, rows: data[command.section],
        totals: command.section === "subscriptions" ? subscriptionTotals(data.subscriptions) : command.section === "debts" ? debtTotals(data.debts) : null } };
    }
    case "catalog-add": case "catalog-update": {
      const data = await repository.loadCatalog();
      const existing = command.kind === "catalog-update" ? data[command.section].find((row) => row.id === command.id) : undefined;
      if (command.kind === "catalog-update" && !existing) throw new Error("Catalog record not found.");
      const write = parseCatalog(command.section, { ...catalogDraft(command.section, today, existing), ...command.draft }, existing);
      const id = await repository.saveCatalog(write, existing);
      return { kind: command.kind, data: { id, section: command.section } };
    }
    case "overview": {
      const data = await repository.load();
      return { kind: command.kind, data: buildOverview(data.bills, data.transactions, today) };
    }
    case "bills-list": {
      const data = await repository.load();
      return { kind: command.kind, data: {
        bills: [...data.bills].sort((a, b) => a.due_date.localeCompare(b.due_date) || a.id.localeCompare(b.id)),
        occurrences: upcomingOccurrences(data.bills, data.transactions, today),
      } };
    }
    case "tx-list": {
      const data = await repository.load();
      return { kind: command.kind, data: command.month
        ? transactionsForMonth(data.transactions, command.month)
        : [...data.transactions].sort((a, b) => b.transaction_date.localeCompare(a.transaction_date) || a.id.localeCompare(b.id)) };
    }
    case "bills-add": {
      const id = randomUUID();
      await repository.addBill({ ...command.input, id });
      return { kind: command.kind, data: { id } };
    }
    case "bills-update": case "bills-delete": {
      const data = await repository.load();
      const bill = data.bills.find((row) => row.id === command.id);
      if (!bill) throw new Error("Bill not found.");
      if (command.kind === "bills-delete") await repository.deleteBill(bill);
      else {
        const input = { ...command.input };
        if (bill.status === "paid" && input.recurrence === "monthly" && input.status === undefined) input.status = "pending";
        await repository.updateBill(bill, input);
      }
      return { kind: command.kind, data: { id: bill.id } };
    }
    case "tx-add": {
      const id = randomUUID();
      const input = command.input;
      if (input.bill_id && input.occurrence_date) {
        const data = await repository.load();
        const occurrence = buildOccurrences(data.bills.filter((bill) => bill.id === input.bill_id),
          data.transactions, input.occurrence_date, input.occurrence_date)[0];
        if (!occurrence) throw new Error("Active bill occurrence not found.");
        await repository.recordPayment(occurrence, input.amount_ore, input.transaction_date, {
          id, description: input.description, category: input.category ?? occurrence.bill.category,
          notes: input.notes ?? null,
        });
      } else {
        await repository.addTransaction({ ...input, id });
      }
      return { kind: command.kind, data: { id } };
    }
    case "tx-delete": {
      const data = await repository.load();
      const row = data.transactions.find((value) => value.id === command.id);
      if (!row) throw new Error("Transaction not found.");
      await repository.deleteTransaction(row);
      return { kind: command.kind, data: { id: row.id } };
    }
    default: throw new Error("Not a finance command.");
  }
}
