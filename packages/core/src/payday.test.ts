import { describe, expect, it } from "vitest";
import { buildDue, buildSafeToSpend, nextPayday, parseCurrentBalance, balanceInput, dueItemData, type PaydayInput } from "./payday";
import type { Bill, Transaction, Subscription, Debt, IncomeSource, CurrentBalance } from "./database";

const owner = { id: "synthetic", user_id: "synthetic-owner", created_at: "2026-01-01T00:00:00Z", updated_at: "2026-01-01T00:00:00Z" };
const bill: Bill = { ...owner, title: "Synthetic bill", amount_ore: 1200, due_date: "2026-02-28", recurrence: "none", status: "pending", category: "other", notes: null };
const sub: Subscription = { ...owner, name: "Synthetic subscription", amount_ore: 500, billing_cycle: "monthly", next_renewal: "2026-02-28", category: "subscriptions", status: "active" };
const debt: Debt = { ...owner, creditor: "Synthetic creditor", original_amount_ore: 5000, remaining_balance_ore: 1500, instalment_amount_ore: 1000, due_day: 31, notes: null };
const income: IncomeSource = { ...owner, name: "Synthetic income", amount_ore: 5000, pay_day: 2, category: "other-income", active: true };
const balance: CurrentBalance = { user_id: owner.user_id, amount_ore: 5000, as_of: "2026-02-27T09:00:00Z" };
const empty: PaydayInput = { bills: [], transactions: [], subscriptions: [], debts: [], income: [], balance: null };
const payment = (amount_ore: number, overrides: Partial<Transaction> = {}): Transaction => ({
  ...owner, id: "payment", description: "Synthetic payment", direction: "expense", amount_ore,
  transaction_date: "2026-02-27", bill_id: bill.id, occurrence_date: bill.due_date, category: "other", notes: null, ...overrides,
});

describe("next payday", () => {
  it("returns null for no active sources", () => {
    expect(nextPayday([], "2026-02-28")).toBeNull();
    expect(nextPayday([{ ...income, active: false }], "2026-02-28")).toBeNull();
    expect(buildSafeToSpend({ ...empty, balance }, "2026-02-28")).toMatchObject({
      payday: null, daysUntilPayday: null, dueOre: null, safeToSpendOre: null, perDayOre: null, items: [],
    });
  });
  it("finds earliest active source across months, including today", () => {
    const sources = [income, { ...income, id: "later", pay_day: 31 }, { ...income, id: "inactive", pay_day: 27, active: false }];
    expect(nextPayday(sources, "2026-02-27")).toBe("2026-02-28");
    expect(nextPayday(sources, "2026-02-28")).toBe("2026-02-28");
    expect(nextPayday([income], "2026-12-31")).toBe("2027-01-02");
  });
  it.each([["2024-02-28", "2024-02-29"], ["2026-02-27", "2026-02-28"], ["2026-04-29", "2026-04-30"]])("clamps pay day 31 on %s", (today, expected) => {
    expect(nextPayday([{ ...income, pay_day: 31 }], today)).toBe(expected);
  });
});

describe("due items", () => {
  it("includes overdue and today through the inclusive end date; excludes day after and cancelled", () => {
    const input = { ...empty, bills: [bill, { ...bill, id: "overdue", due_date: "2026-02-26" },
      { ...bill, id: "today", due_date: "2026-02-27" }, { ...bill, id: "end", due_date: "2026-03-02" },
      { ...bill, id: "outside", due_date: "2026-03-03" }, { ...bill, id: "cancelled", status: "cancelled" as const }] };
    const due = buildDue(input, "2026-02-27");
    expect(due.through).toBe("2026-03-02");
    expect(due.items.map((row) => [row.id, row.overdue])).toEqual([["overdue", true], ["today", false], [bill.id, false], ["end", false]]);
    expect(due.totalOre).toBe(4800);
    expect(buildDue(input, "2026-02-27", 0).items.map((row) => row.id)).toEqual(["overdue", "today"]);
  });
  it("counts only outstanding amounts and distinguishes recurring occurrences", () => {
    const recurring = { ...bill, due_date: "2026-01-31", recurrence: "monthly" as const };
    const transactions = [payment(1200, { occurrence_date: "2026-01-31" }), payment(200, { id: "partial" })];
    const due = buildDue({ ...empty, bills: [recurring], transactions }, "2026-03-01", 31);
    expect(due.items.map((row) => [row.dueDate, row.amountOre, row.overdue])).toEqual([["2026-02-28", 1000, true], ["2026-03-31", 1200, false]]);
    expect(dueItemData(due.items[0]!)).toEqual({ source: "bill", id: bill.id, name: bill.title, dueDate: "2026-02-28", amountOre: 1000, overdue: true, canMarkPaid: true });
    expect(buildDue({ ...empty, bills: [bill], transactions: [payment(1200)] }, "2026-02-27").items).toEqual([]);
  });
  it("includes overdue stored renewal once and rolls future dates without inventing arrears", () => {
    const input = { ...empty, subscriptions: [{ ...sub, next_renewal: "2026-01-31" }, { ...sub, id: "yearly", billing_cycle: "yearly" as const, next_renewal: "2024-02-29" },
      { ...sub, id: "cancelled", status: "cancelled" as const }, { ...sub, id: "future", next_renewal: "2026-04-30" }] };
    const due = buildDue(input, "2026-02-27", 33);
    expect(due.items.map((row) => [row.id, row.dueDate, row.overdue])).toEqual([
      ["yearly", "2024-02-29", true], [sub.id, "2026-01-31", true], [sub.id, "2026-02-28", false], ["yearly", "2026-02-28", false], [sub.id, "2026-03-31", false],
    ]);
    expect(due.items.every((row) => !dueItemData(row).canMarkPaid)).toBe(true);
  });
  it("caps debt instalments, skips elapsed due days and paid-off balances", () => {
    const input = { ...empty, debts: [debt, { ...debt, id: "paid", remaining_balance_ore: 0 }, { ...debt, id: "past", due_day: 1 }] };
    const due = buildDue(input, "2026-02-27", 70);
    expect(due.items.filter((row) => row.id === debt.id).map((row) => [row.dueDate, row.amountOre])).toEqual([["2026-02-28", 1000], ["2026-03-31", 500]]);
    expect(due.items.filter((row) => row.id === "past").map((row) => [row.dueDate, row.amountOre])).toEqual([["2026-03-01", 1000], ["2026-04-01", 500]]);
    expect(due.items.every((row) => !row.overdue)).toBe(true);
    expect(debt.remaining_balance_ore).toBe(1500);
  });
  it.each([-1, 1.5, 367, NaN, Infinity])("rejects invalid reminder horizon %s", (days) => {
    expect(() => buildDue(empty, "2026-02-27", days)).toThrow();
  });
});

describe("safe to spend", () => {
  it("reserves unpaid bills, renewals and debt before but not on payday", () => {
    const input = { ...empty, balance, income: [income], bills: [bill, { ...bill, id: "overdue", due_date: "2026-02-26" },
      { ...bill, id: "on-payday", due_date: "2026-03-02" }], transactions: [payment(200)], subscriptions: [sub], debts: [debt] };
    const safe = buildSafeToSpend(input, "2026-02-27");
    expect(safe).toMatchObject({ payday: "2026-03-02", daysUntilPayday: 3, dueOre: 3700, safeToSpendOre: 100, perDayOre: 33, sameDayDueOre:1200 });
    expect(safe.items.some((row) => row.id === "on-payday")).toBe(false);
  });
  it("payday today includes only overdue obligations and no daily allowance", () => {
    const safe = buildSafeToSpend({ ...empty, balance, income: [{ ...income, pay_day: 28 }],
      bills: [bill, { ...bill, id: "overdue", due_date: "2026-02-27" }], subscriptions: [sub], debts: [debt] }, "2026-02-28");
    expect(safe).toMatchObject({ daysUntilPayday: 0, dueOre: 1200, safeToSpendOre: 1100, perDayOre: null, sameDayDueOre:2700 });
    expect(safe.items.map((row) => row.id)).toEqual(["overdue"]);
  });
  it("does not invent a missing balance; preserves signed shortfall and zero daily allowance", () => {
    const input = { ...empty, income: [income], bills: [bill] };
    expect(buildSafeToSpend(input, "2026-02-27")).toMatchObject({ dueOre: 1200, safeToSpendOre: null, perDayOre: null });
    expect(buildSafeToSpend({ ...input, balance: { ...balance, amount_ore: 0 } }, "2026-02-27")).toMatchObject({ safeToSpendOre: -1200, perDayOre: 0 });
    expect(buildSafeToSpend({ ...input, balance: { ...balance, amount_ore: -100 } }, "2026-02-27")).toMatchObject({ safeToSpendOre: -1300, perDayOre: 0 });
  });
  it("flags older snapshots and transactions recorded after the snapshot", () => {
    const input = { ...empty, balance, income: [income] };
    expect(buildSafeToSpend(input, "2026-02-27").balanceNeedsReview).toBe(false);
    expect(buildSafeToSpend(input, "2026-02-28").balanceNeedsReview).toBe(true);
    expect(buildSafeToSpend({ ...input, transactions: [payment(100, { updated_at: "2026-02-27T10:00:00Z" })] }, "2026-02-27").balanceNeedsReview).toBe(true);
  });
  it("counts calendar days across Stockholm DST, not elapsed local hours", () => {
    expect(buildSafeToSpend({ ...empty, balance, income: [{ ...income, pay_day: 30 }] }, "2026-03-28").daysUntilPayday).toBe(2);
  });
  it("rejects unsafe integer sums", () => {
    expect(() => buildSafeToSpend({ ...empty, income: [income], balance: { ...balance, amount_ore: -Number.MAX_SAFE_INTEGER }, bills: [bill] }, "2026-02-27")).toThrow();
  });
});

describe("balance parsing", () => {
  it.each([["0", 0], ["0,00", 0], ["12,34", 1234], ["-12.34", -1234], ["-0", 0], ["90071992547409.91", Number.MAX_SAFE_INTEGER]])("parses %s exactly", (value, ore) => {
    expect(parseCurrentBalance(value)).toBe(ore);
    expect(parseCurrentBalance(balanceInput(ore))).toBe(ore);
  });
  it.each(["", "1.001", "1e2", "NaN", "--1", "90071992547409.92"])("rejects invalid balance %s", (value) => {
    expect(() => parseCurrentBalance(value)).toThrow();
  });
});
