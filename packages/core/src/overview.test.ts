import { describe, expect, it } from "vitest";
import type { Bill, Transaction } from "./database";
import { buildOverview, lastSixMonths } from "./overview";
import { linkedPaymentLimit, validatePaymentEdit } from "./payment-edit";

const owner = { user_id: "synthetic-owner", category: "other", notes: null,
  created_at: "2026-01-01T00:00:00Z", updated_at: "2026-01-01T00:00:00Z" };
const bill = (id: string, due: string, overrides: Partial<Bill> = {}): Bill => ({
  ...owner, id, title: id, amount_ore: 10000, due_date: due,
  recurrence: "none", status: "pending", ...overrides,
});
const tx = (id: string, date: string, overrides: Partial<Transaction> = {}): Transaction => ({
  ...owner, id, description: id, amount_ore: 1000, direction: "expense", transaction_date: date,
  bill_id: null, occurrence_date: null, ...overrides,
});
const payment = (id: string, billId: string, due: string, paid: string, amount: number) =>
  tx(id, paid, { bill_id: billId, occurrence_date: due, amount_ore: amount });

describe("overview", () => {
  it("uses actual transaction dates and counts linked expenses once", () => {
    const data = buildOverview([bill("a", "2026-10-31"), bill("b", "2026-11-30")], [
      payment("p", "a", "2026-10-31", "2026-11-01", 10000),
      tx("income", "2026-11-01", { direction: "income", amount_ore: 20000 }),
    ], "2026-11-28");
    expect(data.summary).toEqual({ incomeOre: 20000, expenseOre: 10000, netOre: 10000 });
    expect(data.stillToPayOre).toBe(10000);
    expect(data.overdue).toEqual([]);
  });

  it("separates overdue from today through day seven across months", () => {
    const bills = [
      bill("old", "2026-10-30"), bill("yesterday", "2026-11-27"),
      bill("today", "2026-11-28"), bill("day7", "2026-12-05"),
      bill("day8", "2026-12-06"), bill("cancelled", "2026-11-28", { status: "cancelled" }),
    ];
    const data = buildOverview(bills, [], "2026-11-28");
    expect(data.overdue.map((row) => row.bill.id)).toEqual(["old", "yesterday"]);
    expect(data.dueSoon.map((row) => row.bill.id)).toEqual(["today", "day7"]);
    expect(data.stillToPayOre).toBe(20000);
  });

  it("includes the rest of the month, not only the next seven days", () => {
    const data = buildOverview([bill("later", "2026-11-30")], [], "2026-11-01");
    expect(data.stillToPayOre).toBe(10000);
    expect(data.dueSoon).toEqual([]);
  });

  it("uses remaining amounts and preserves month-end recurrence", () => {
    const recurring = bill("monthly", "2026-01-31", { recurrence: "monthly" });
    const data = buildOverview([recurring], [
      payment("jan", "monthly", "2026-01-31", "2026-02-01", 10000),
      payment("feb", "monthly", "2026-02-28", "2026-02-10", 4000),
    ], "2026-02-25");
    expect(data.stillToPayOre).toBe(6000);
    expect(data.overdue).toEqual([]);
    expect(data.dueSoon[0]).toMatchObject({ dueDate: "2026-02-28", remainingOre: 6000, status: "partial" });
  });

  it("shows six chronological months including current and empty months", () => {
    const rows = lastSixMonths([tx("old", "2025-08-31"), tx("first", "2025-09-01"),
      tx("current", "2026-02-28", { direction: "income" }), tx("next", "2026-03-01")], "2026-02");
    expect(rows.map((row) => row.month)).toEqual(["2025-09", "2025-10", "2025-11", "2025-12", "2026-01", "2026-02"]);
    expect(rows.map((row) => row.expenseOre)).toEqual([1000, 0, 0, 0, 0, 0]);
    expect(rows[5]?.incomeOre).toBe(1000);
  });

  it("handles the lower bound of supported calendar months", () => {
    expect(lastSixMonths([], "0001-03").map((row) => row.month)).toEqual(["0001-01", "0001-02", "0001-03"]);
  });

  it("returns zero values for a new account", () => {
    const data = buildOverview([], [], "2026-11-28");
    expect(data.stillToPayOre).toBe(0);
    expect(data.summary.netOre).toBe(0);
    expect(data.overdue).toEqual([]);
    expect(data.dueSoon).toEqual([]);
    expect(data.history.every((row) => row.incomeOre === 0 && row.expenseOre === 0)).toBe(true);
  });
});

describe("linked payment edit limit", () => {
  const schedule = bill("monthly", "2026-01-31", { recurrence: "monthly" });
  const edited = payment("edited", "monthly", "2026-02-28", "2026-03-01", 4000);
  const other = payment("other", "monthly", "2026-02-28", "2026-02-28", 3000);

  it("excludes the payment being edited and ignores other occurrences and owners", () => {
    const limit = linkedPaymentLimit(edited, [schedule], [edited, other,
      payment("march", "monthly", "2026-03-31", "2026-03-31", 10000),
      { ...other, id: "foreign", user_id: "another-owner" }]);
    expect(limit).toBe(7000);
    expect(() => validatePaymentEdit(7000, limit)).not.toThrow();
    expect(() => validatePaymentEdit(7001, limit)).toThrow();
    expect(() => validatePaymentEdit(2000, limit)).not.toThrow();
  });

  it("allows unchanged full payment and handles cancelled schedules", () => {
    const full = { ...edited, amount_ore: 10000 };
    expect(linkedPaymentLimit(full, [{ ...schedule, status: "cancelled" }], [full])).toBe(10000);
    expect(() => validatePaymentEdit(10000, 10000)).not.toThrow();
  });

  it("rejects amounts when other payments already cover the bill", () => {
    const limit = linkedPaymentLimit(edited, [schedule], [edited, { ...other, amount_ore: 12000 }]);
    expect(limit).toBe(0);
    expect(() => validatePaymentEdit(1, limit)).toThrow();
  });

  it("fails closed for missing bills or invalid occurrence", () => {
    expect(() => linkedPaymentLimit(edited, [], [edited])).toThrow();
    expect(() => linkedPaymentLimit({ ...edited, occurrence_date: "2026-02-27" }, [schedule], [])).toThrow();
  });

  it("does not cap unlinked transactions but still validates positive integer amounts", () => {
    const limit = linkedPaymentLimit(tx("manual", "2026-02-01"), [], []);
    expect(limit).toBeNull();
    expect(() => validatePaymentEdit(20000, limit)).not.toThrow();
    expect(() => validatePaymentEdit(0, limit)).toThrow();
    expect(() => validatePaymentEdit(1.5, limit)).toThrow();
  });
});
