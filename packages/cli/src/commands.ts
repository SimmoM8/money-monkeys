import { randomUUID } from "node:crypto";
import { buildOverview, buildOccurrences, upcomingOccurrences, transactionsForMonth,
  type FinanceRepository, type Bill, type Transaction, type BillOccurrence, type FinanceOverview } from "@money-monkeys/core";
import type { Command } from "./args";

type FinanceCommand = Exclude<Command, { kind: "help" | "login" | "logout" | "whoami" }>;
// The grouped auth union also contains overview/bills-list; exclude auth at runtime.
export type Result =
  | { kind: "help"; data: { usage: string } }
  | { kind: "login" | "whoami"; data: { userId: string; email: string | null } }
  | { kind: "logout"; data: { signedOut: true } }
  | { kind: "overview"; data: FinanceOverview }
  | { kind: "bills-list"; data: { bills: Bill[]; occurrences: BillOccurrence[] } }
  | { kind: "tx-list"; data: Transaction[] }
  | { kind: "bills-add" | "bills-update" | "bills-delete" | "tx-add" | "tx-delete"; data: { id: string } };

export async function executeFinance(command: FinanceCommand, repository: FinanceRepository, today: string): Promise<Result> {
  switch (command.kind) {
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
        // Linked payments deliberately use the schedule's title/category; no custom notes.
        await repository.recordPayment(occurrence, input.amount_ore, input.transaction_date, id);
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
