import { describe, expect, it } from "vitest";
import type { Bill, Transaction } from "./database";
import { addDays, daysInMonth, isDateOnly, monthBounds, occurrenceInMonth, shiftMonth, swedenToday } from "./dates";
import { buildOccurrences, dueLabel, occurrenceDates, paymentForOccurrence } from "./bills";
import { monthlySummary, transactionsForMonth } from "./cash-flow";
import { linkedPaymentLimit, validatePaymentEdit } from "./payment-edit";
import { buildOverview } from "./overview";

const owner = { user_id: "synthetic-owner", category: "other", notes: null,
  created_at: "2026-01-01T00:00:00Z", updated_at: "2026-01-01T00:00:00Z" };
const bill = (overrides: Partial<Bill> = {}): Bill => ({
  ...owner, id: "bill", title: "Synthetic bill", amount_ore: 10000,
  due_date: "2026-01-31", recurrence: "monthly", status: "pending", ...overrides,
});
const tx = (overrides: Partial<Transaction> = {}): Transaction => ({
  ...owner, id: "tx", description: "Synthetic transaction", amount_ore: 3000,
  direction: "expense", transaction_date: "2026-03-01", bill_id: "bill",
  occurrence_date: "2026-02-28", ...overrides,
});
const occurrence = (payments: Transaction[] = []) =>
  buildOccurrences([bill()], payments, "2026-02-28", "2026-02-28")[0]!;

describe("Stockholm calendar release regressions", () => {
  it.each([
    ["2026-01-31T22:59:59Z", "2026-01-31"],
    ["2026-01-31T23:00:00Z", "2026-02-01"],
    ["2026-06-30T21:59:59Z", "2026-06-30"],
    ["2026-06-30T22:00:00Z", "2026-07-01"],
    ["2026-12-31T23:00:00Z", "2027-01-01"],
    ["2026-03-29T00:59:59Z", "2026-03-29"],
    ["2026-03-29T01:00:00Z", "2026-03-29"],
    ["2026-03-29T22:00:00Z", "2026-03-30"],
    ["2026-10-25T00:59:59Z", "2026-10-25"],
    ["2026-10-25T01:00:00Z", "2026-10-25"],
    ["2026-10-25T23:00:00Z", "2026-10-26"],
    ["2024-02-28T23:00:00Z", "2024-02-29"],
  ])("converts %s to Swedish date %s", (instant, expected) => {
    expect(swedenToday(new Date(instant))).toBe(expected);
  });
  it("adds calendar days across both DST transitions", () => {
    expect(addDays("2026-03-28", 2)).toBe("2026-03-30");
    expect(addDays("2026-10-24", 2)).toBe("2026-10-26");
    expect(addDays("2026-10-26", -2)).toBe("2026-10-24");
  });
  it("implements Gregorian century leap rules and leap-day rollover", () => {
    expect(daysInMonth(1900, 2)).toBe(28);
    expect(daysInMonth(2000, 2)).toBe(29);
    expect(isDateOnly("2100-02-29")).toBe(false);
    expect(monthBounds("2000-02").end).toBe("2000-02-29");
    expect(addDays("2024-02-28", 2)).toBe("2024-03-01");
    expect(shiftMonth("2026-12", 2)).toBe("2027-02");
  });
});

describe("recurrence release regressions", () => {
  it.each([
    ["2024-01-29", "2024-02-29", "2024-03-29"],
    ["2024-01-30", "2024-02-29", "2024-03-30"],
    ["2024-01-31", "2024-02-29", "2024-03-31"],
    ["2026-01-29", "2026-02-28", "2026-03-29"],
    ["2026-01-30", "2026-02-28", "2026-03-30"],
    ["2026-01-31", "2026-02-28", "2026-03-31"],
  ])("preserves anchor %s after February", (anchor, feb, mar) => {
    expect(occurrenceDates(bill({ due_date: anchor }), anchor, mar)).toEqual([anchor, feb, mar]);
  });
  it("includes exact endpoints but excludes occurrences outside range or before anchor", () => {
    expect(occurrenceDates(bill(), "2026-02-28", "2026-02-28")).toEqual(["2026-02-28"]);
    expect(occurrenceDates(bill(), "2026-02-01", "2026-02-27")).toEqual([]);
    expect(occurrenceDates(bill(), "2025-01-01", "2026-01-30")).toEqual([]);
    expect(occurrenceDates(bill(), "2026-03-31", "2026-03-01")).toEqual([]);
    expect(occurrenceDates(bill({ recurrence: "none" }), "2026-01-31", "2026-01-31")).toEqual(["2026-01-31"]);
  });
  it("crosses years and clamps leap-day anchors without changing the original day", () => {
    expect(occurrenceDates(bill({ due_date: "2026-12-31" }), "2026-12-01", "2027-02-28"))
      .toEqual(["2026-12-31", "2027-01-31", "2027-02-28"]);
    expect(occurrenceInMonth("2024-02-29", "2025-02")).toBe("2025-02-28");
    expect(occurrenceInMonth("2024-02-29", "2025-03")).toBe("2025-03-29");
  });
  it("classifies seven-day windows across DST and calendar boundaries", () => {
    const row = buildOccurrences([bill({ due_date: "2026-04-04", recurrence: "none" })], [],
      "2026-04-04", "2026-04-04")[0]!;
    expect(dueLabel(row, "2026-03-28")).toBe("Due soon");
    expect(dueLabel(row, "2026-03-27")).toBe("Upcoming");
    expect(dueLabel(row, "2026-04-04")).toBe("Due today");
    expect(dueLabel(row, "2026-04-05")).toBe("Overdue");
  });
});

describe("payment release regressions", () => {
  it.each([0, -1, 0.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1, 7001])(
    "rejects invalid or excessive payment %s", (amount) => {
      expect(() => paymentForOccurrence(occurrence([tx()]), amount, "2026-03-01")).toThrow();
    },
  );
  it("accepts exactly the outstanding balance but rejects a further payment", () => {
    expect(paymentForOccurrence(occurrence([tx()]), 7000, "2026-03-01")).toMatchObject({
      amount_ore: 7000, occurrence_date: "2026-02-28", transaction_date: "2026-03-01",
    });
    const paid = occurrence([tx(), tx({ id: "rest", amount_ore: 7000 })]);
    expect(paid).toMatchObject({ remainingOre: 0, status: "paid" });
    expect(() => paymentForOccurrence(paid, 1, "2026-03-01")).toThrow();
  });
  it("does not hide actual historical overpayment or show negative outstanding", () => {
    const payment = tx({ amount_ore: 11000 });
    expect(occurrence([payment])).toMatchObject({ paidOre: 11000, remainingOre: 0, status: "paid" });
    expect(monthlySummary([payment], "2026-03").expenseOre).toBe(11000);
  });
  it("ignores unrelated owners, months, income and unlinked expenses for settlement", () => {
    const payments = [tx(), tx({ id: "foreign", user_id: "another" }),
      tx({ id: "march", occurrence_date: "2026-03-31" }), tx({ id: "income", direction: "income" }),
      tx({ id: "manual", bill_id: null, occurrence_date: null })];
    expect(occurrence(payments)).toMatchObject({ paidOre: 3000, remainingOre: 7000 });
  });
  it("validates actual payment dates and the edit cap with multiple other payments", () => {
    const edited = tx();
    const others = [tx({ id: "a", amount_ore: 2000 }), tx({ id: "b", amount_ore: 4000 })];
    expect(linkedPaymentLimit(edited, [bill()], [edited, ...others])).toBe(4000);
    expect(() => validatePaymentEdit(4000, 4000)).not.toThrow();
    expect(() => validatePaymentEdit(4001, 4000)).toThrow();
    expect(() => paymentForOccurrence(occurrence(), 100, "2026-02-29")).toThrow();
  });
});

describe("monthly totals release regressions", () => {
  it("includes first and last date, excludes adjacent months, preserves actual dates and exact öre", () => {
    const rows = [
      tx({ id: "prev", transaction_date: "2026-01-31" }),
      tx({ id: "first", transaction_date: "2026-02-01", direction: "income", amount_ore: 101, bill_id: null, occurrence_date: null }),
      tx({ id: "last", transaction_date: "2026-02-28", amount_ore: 99 }),
      tx({ id: "next", transaction_date: "2026-03-01", amount_ore: 200 }),
    ];
    expect(transactionsForMonth(rows, "2026-02").map((row) => row.id)).toEqual(["last", "first"]);
    expect(monthlySummary(rows, "2026-02")).toEqual({ incomeOre: 101, expenseOre: 99, netOre: 2 });
    expect(monthlySummary(rows, "2026-03").expenseOre).toBe(200);
  });
  it("rejects totals that exceed safe integer precision", () => {
    expect(() => monthlySummary([tx({ amount_ore: Number.MAX_SAFE_INTEGER }), tx({ id: "extra", amount_ore: 1 })], "2026-03")).toThrow();
  });
  it("retains cancelled schedule payments in actual cash flow but not outstanding", () => {
    const overview = buildOverview([bill({ status: "cancelled" })], [tx()], "2026-03-01");
    expect(overview.summary.expenseOre).toBe(3000);
    expect(overview.stillToPayOre).toBe(0);
    expect(overview.overdue).toEqual([]);
    expect(overview.dueSoon).toEqual([]);
  });
});
