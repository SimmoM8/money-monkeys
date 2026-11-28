import { describe, expect, it } from "vitest";
import type { Bill, Transaction } from "./database";
import { parseSek, formatSek, sekInput, checkedAdd } from "./money";
import { addDays, isDateOnly, monthBounds, swedenToday, shiftMonth } from "./dates";
import { buildOccurrences, dueLabel, occurrenceDates, paymentForOccurrence, upcomingOccurrences } from "./bills";
import { monthlySummary, transactionsForMonth } from "./cash-flow";

const owned = { user_id: "synthetic-owner", category: "other", notes: null,
  created_at: "2026-01-01T00:00:00Z", updated_at: "2026-01-01T00:00:00Z" };
const bill = (overrides: Partial<Bill> = {}): Bill => ({
  ...owned, id: "bill-1", title: "Synthetic bill", amount_ore: 10000,
  due_date: "2026-01-31", recurrence: "monthly", status: "pending", ...overrides,
});
const tx = (overrides: Partial<Transaction> = {}): Transaction => ({
  ...owned, id: "tx-1", description: "Synthetic expense", amount_ore: 5000,
  direction: "expense", transaction_date: "2026-03-02", bill_id: "bill-1",
  occurrence_date: "2026-02-28", ...overrides,
});

describe("money", () => {
  it("parses both decimal separators exactly", () => {
    expect(parseSek("12,34")).toBe(1234);
    expect(parseSek("0.01")).toBe(1);
    expect(parseSek(" 12.3 ")).toBe(1230);
    expect(sekInput(1234)).toBe("12.34");
    expect(formatSek(-1234)).toBe("−12,34 kr");
  });
  it.each(["", "0", "-1", "1.001", "1e2", "NaN", "90071992547409.92"])("rejects %s", (value) => {
    expect(() => parseSek(value)).toThrow();
  });
  it("supports the safe integer limit without rounding", () => {
    expect(parseSek("90071992547409.91")).toBe(Number.MAX_SAFE_INTEGER);
    expect(sekInput(Number.MAX_SAFE_INTEGER)).toBe("90071992547409.91");
    expect(() => checkedAdd(Number.MAX_SAFE_INTEGER, 1)).toThrow();
  });
});

describe("dates", () => {
  it("validates real date-only values", () => {
    expect(isDateOnly("2024-02-29")).toBe(true);
    expect(isDateOnly("2026-02-29")).toBe(false);
    expect(isDateOnly("2026-04-31")).toBe(false);
    expect(isDateOnly("2026-1-01")).toBe(false);
    expect(monthBounds("2024-02")).toEqual({ start: "2024-02-01", end: "2024-02-29" });
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
  });
  it("navigates months across year boundaries", () => {
    expect(shiftMonth("2026-12", 1)).toBe("2027-01");
    expect(shiftMonth("2026-01", -1)).toBe("2025-12");
    expect(shiftMonth("0001-01", -1)).toBe("0001-01");
  });
  it("uses Sweden's calendar even before UTC midnight", () => {
    expect(swedenToday(new Date("2026-07-01T22:30:00Z"))).toBe("2026-07-02");
  });
});

describe("bills", () => {
  it("clamps short months without drifting and respects the anchor", () => {
    expect(occurrenceDates(bill(), "2025-12-01", "2026-04-30"))
      .toEqual(["2026-01-31", "2026-02-28", "2026-03-31", "2026-04-30"]);
    expect(occurrenceDates(bill({ due_date: "2024-01-31" }), "2024-02-01", "2024-02-29"))
      .toEqual(["2024-02-29"]);
    expect(occurrenceDates(bill({ recurrence: "none" }), "2026-02-01", "2026-03-31")).toEqual([]);
  });
  it("attributes partial and late payments to the occurrence, not payment month", () => {
    const rows = buildOccurrences([bill()], [tx()], "2026-02-01", "2026-03-31");
    expect(rows[0]).toMatchObject({ dueDate: "2026-02-28", paidOre: 5000, remainingOre: 5000, status: "partial" });
    expect(rows[1]).toMatchObject({ dueDate: "2026-03-31", paidOre: 0, status: "pending" });
    const payment = paymentForOccurrence(rows[0]!, 5000, "2026-03-10");
    expect(payment).toMatchObject({ occurrence_date: "2026-02-28", transaction_date: "2026-03-10", direction: "expense" });
    expect(() => paymentForOccurrence(rows[0]!, 5001, "2026-03-10")).toThrow();
  });
  it("settles only the selected occurrence and reopens it after payment deletion", () => {
    const payments = [tx(), tx({ id: "tx-2" })];
    const rows = buildOccurrences([bill()], payments, "2026-02-01", "2026-03-31");
    expect(rows.map((row) => [row.dueDate, row.status])).toEqual([["2026-03-31", "pending"], ["2026-02-28", "paid"]]);
    expect(buildOccurrences([bill()], [], "2026-02-01", "2026-02-28")[0]?.status).toBe("pending");
    expect(buildOccurrences([bill({ status: "cancelled" })], payments, "2026-02-01", "2026-03-31")).toEqual([]);
  });
  it("keeps overdue obligations and includes next 30 days, sorting paid last", () => {
    const rows = upcomingOccurrences([bill(), bill({ id: "bill-2", recurrence: "none", due_date: "2026-03-05" })],
      [tx({ amount_ore: 10000 })], "2026-03-01");
    expect(rows.map((row) => row.dueDate)).toEqual(["2026-01-31", "2026-03-05", "2026-03-31"]);
    expect(rows.map((row) => dueLabel(row, "2026-03-01"))).toEqual(["Overdue", "Due soon", "Upcoming"]);
  });
  it("does not mistake a stored one-off paid flag for actual cash movement", () => {
    expect(buildOccurrences([bill({ recurrence: "none", status: "paid" })], [], "2026-01-01", "2026-01-31")[0]?.status).toBe("pending");
  });
});

describe("cash flow", () => {
  it("counts actual transactions once in the month they moved", () => {
    const rows = [tx(), tx({ id: "income", direction: "income", amount_ore: 20000,
      bill_id: null, occurrence_date: null, transaction_date: "2026-03-01" }),
      tx({ id: "next", transaction_date: "2026-04-01" })];
    expect(monthlySummary(rows, "2026-02")).toEqual({ incomeOre: 0, expenseOre: 0, netOre: 0 });
    expect(monthlySummary(rows, "2026-03")).toEqual({ incomeOre: 20000, expenseOre: 5000, netOre: 15000 });
    expect(transactionsForMonth(rows, "2026-03").map((row) => row.id)).toEqual(["tx-1", "income"]);
  });
  it("supports negative and empty net totals", () => {
    expect(monthlySummary([tx()], "2026-03").netOre).toBe(-5000);
    expect(monthlySummary([], "2026-03").netOre).toBe(0);
  });
});
