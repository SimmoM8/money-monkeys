import { describe, expect, it } from "vitest";
import type { Category, Subscription, Debt, Transaction } from "./database";
import { catalogDraft, parseCatalog, parseBalance, categoryLabel, subscriptionTotals, payoffMonths, debtTotals, debtDueDate, categoryTotals } from "./catalog";

const owner = { id: "synthetic-id", user_id: "synthetic-owner", created_at: "2026-01-01T00:00:00Z", updated_at: "2026-01-01T00:00:00Z" };
const category: Category = { ...owner, key: "old-key", name: "Old name", kind: "both" };
const subscription: Subscription = { ...owner, name: "Synthetic membership", amount_ore: 1200, billing_cycle: "monthly",
  next_renewal: "2026-12-01", category: "subscriptions", status: "active" };
const debt: Debt = { ...owner, creditor: "Synthetic creditor", original_amount_ore: 12000, remaining_balance_ore: 9500,
  instalment_amount_ore: 3000, due_day: 31, notes: null };
const tx: Transaction = { ...owner, description: "Synthetic transaction", direction: "expense", amount_ore: 200,
  transaction_date: "2026-11-30", category: "old-key", notes: null, bill_id: null, occurrence_date: null };

describe("managed categories", () => {
  it("uses a stable assignment key when renaming", () => {
    const draft = { ...catalogDraft("categories", "2026-11-28", category), name: "New name" };
    expect(parseCatalog("categories", draft, category)).toEqual({ section: "categories", input: { key: "old-key", name: "New name", kind: "both" } });
    expect(categoryLabel([{ ...category, name: "New name" }], "old-key")).toBe("New name");
  });
  it("normalizes new keys and validates category labels and kind", () => {
    expect(parseCatalog("categories", { name: "  Synthetic Category  ", kind: "income" })).toEqual({
      section: "categories", input: { key: "synthetic category", name: "Synthetic Category", kind: "income" },
    });
    expect(() => parseCatalog("categories", { name: " ", kind: "income" })).toThrow();
    expect(() => parseCatalog("categories", { name: "Synthetic", kind: "unknown" })).toThrow();
  });
  it("groups actual monthly spending and income by stable category key", () => {
    expect(categoryTotals([tx, { ...tx, id: "income", direction: "income", amount_ore: 500 },
      { ...tx, id: "previous", transaction_date: "2026-10-31" },
      { ...tx, id: "other", category: "other", amount_ore: 100 }], "2026-11")).toEqual([
        { key: "old-key", incomeOre: 500, expenseOre: 200 },
        { key: "other", incomeOre: 0, expenseOre: 100 },
      ]);
  });
});

describe("subscriptions", () => {
  it("validates money, cycle, renewal and status", () => {
    const draft = { ...catalogDraft("subscriptions", "2026-11-28"), name: "Synthetic", amount: "12,34" };
    expect(parseCatalog("subscriptions", draft)).toMatchObject({ input: { amount_ore: 1234, billing_cycle: "monthly", next_renewal: "2026-11-28" } });
    for (const [field, value] of [["amount", "0"], ["cycle", "weekly"], ["renewal", "2026-02-29"], ["status", "paused"]] as const) {
      expect(() => parseCatalog("subscriptions", { ...draft, [field]: value })).toThrow();
    }
  });
  it("annualizes active costs and rounds the monthly equivalent once", () => {
    const rows = [subscription, { ...subscription, id: "yearly", amount_ore: 1001, billing_cycle: "yearly" as const },
      { ...subscription, id: "cancelled", status: "cancelled" as const }];
    expect(subscriptionTotals(rows)).toEqual({ yearlyOre: 15401, monthlyOre: 1283 });
    expect(subscriptionTotals([])).toEqual({ yearlyOre: 0, monthlyOre: 0 });
  });
  it("rejects overflow rather than rounding an unsafe total", () => {
    expect(() => subscriptionTotals([{ ...subscription, amount_ore: Number.MAX_SAFE_INTEGER }])).toThrow();
  });
});

describe("debts", () => {
  it("accepts zero and growing balances but not negative balances", () => {
    const draft = { ...catalogDraft("debts", "2026-11-28", debt), remaining: "0,00" };
    expect(parseCatalog("debts", draft)).toMatchObject({ input: { remaining_balance_ore: 0 } });
    expect(parseBalance("0.0")).toBe(0);
    expect(() => parseBalance("-1")).toThrow();
    expect(parseCatalog("debts", { ...draft, remaining: "121" })).toMatchObject({input:{remaining_balance_ore:12100}});
    expect(() => parseCatalog("debts", { ...draft, instalment: "0" })).toThrow();
    expect(() => parseCatalog("debts", { ...draft, "due-day": "32" })).toThrow();
    expect(() => parseCatalog("debts", { ...draft, "due-day": "1.5" })).toThrow();
  });
  it("rounds payoff up, caps final instalment and excludes paid-off debts", () => {
    expect(payoffMonths(debt)).toBe(4);
    expect(debtTotals([debt, { ...debt, remaining_balance_ore: 500 }, { ...debt, remaining_balance_ore: 0 }]))
      .toEqual({ owedOre: 10000, monthlyOre: 3500, payoffMonths: 4 });
    expect(debtTotals([])).toEqual({ owedOre: 0, monthlyOre: 0, payoffMonths: 0 });
  });
  it("clamps due days without changing the anchor", () => {
    expect(debtDueDate(debt, "2024-02")).toBe("2024-02-29");
    expect(debtDueDate(debt, "2026-02")).toBe("2026-02-28");
    expect(debtDueDate(debt, "2026-03")).toBe("2026-03-31");
  });
});
