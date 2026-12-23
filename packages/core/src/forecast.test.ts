import { describe, expect, it } from "vitest";
import { buildForecast, requireForecastMonths, type ForecastInput } from "./forecast";
import { catalogDraft, parseCatalog } from "./catalog";
import type { Bill, Debt, IncomeSource, Subscription } from "./database";

const owner = { id: "synthetic", user_id: "synthetic-owner", created_at: "2026-01-01T00:00:00Z", updated_at: "2026-01-01T00:00:00Z" };
const bill: Bill = { ...owner, title: "Synthetic bill", amount_ore: 1200, due_date: "2026-01-31", recurrence: "monthly", status: "pending", category: "other", notes: null };
const sub: Subscription = { ...owner, name: "Synthetic subscription", amount_ore: 2400, billing_cycle: "yearly", next_renewal: "2024-02-29", category: "subscriptions", status: "active" };
const debt: Debt = { ...owner, creditor: "Synthetic creditor", original_amount_ore: 5000, remaining_balance_ore: 2500, instalment_amount_ore: 1000, due_day: 31, notes: null };
const income: IncomeSource = { ...owner, name: "Synthetic income", amount_ore: 5000, pay_day: 31, category: "other-income", active: true };
const empty: ForecastInput = { bills: [], subscriptions: [], debts: [], income: [] };

describe("forecast months and income", () => {
  it("defaults to 12 full calendar months, starting this month across years", () => {
    const rows = buildForecast(empty, "2026-11-28");
    expect(rows).toHaveLength(12);
    expect(rows[0]?.month).toBe("2026-11");
    expect(rows.at(-1)?.month).toBe("2027-10");
    expect(rows.every((row) => row.cumulativeSavingsOre === 0)).toBe(true);
  });
  it("counts active sources even when pay day already passed this month", () => {
    const rows = buildForecast({ ...empty, income: [income, { ...income, id: "second", pay_day: 1, amount_ore: 100 }, { ...income, id: "disabled", active: false }] }, "2026-02-27", 2);
    expect(rows.map((row) => row.incomeOre)).toEqual([5100, 5100]);
    expect(rows[0]?.items.map((item) => item.date)).toEqual(["2026-02-01", "2026-02-28"]);
    expect(rows[1]?.items.map((item) => item.date)).toEqual(["2026-03-01", "2026-03-31"]);
  });
  it.each([0, -1, 1.5, 121, NaN, Infinity])("rejects invalid horizon %s", (months) => {
    expect(() => requireForecastMonths(months)).toThrow();
  });
  it("rejects invalid calendar bounds and horizon overflow", () => {
    expect(() => buildForecast(empty, "2026-02-29")).toThrow();
    expect(() => buildForecast(empty, "9999-12-01", 2)).toThrow();
  });
});

describe("forecast expenses", () => {
  it("preserves recurring anchors across February and excludes one-offs and cancelled bills", () => {
    const rows = buildForecast({ ...empty, bills: [bill, { ...bill, id: "future", due_date: "2026-03-15" },
      { ...bill, id: "cancelled", status: "cancelled" }, { ...bill, id: "one-off", recurrence: "none" }] }, "2026-02-28", 2);
    expect(rows.map((row) => row.billsOre)).toEqual([1200, 2400]);
    expect(rows[0]?.items.map((item) => item.date)).toEqual(["2026-02-28"]);
    expect(rows[1]?.items.map((item) => item.date)).toEqual(["2026-03-15", "2026-03-31"]);
  });
  it("clamps all anchors in leap years and restores March days", () => {
    const rows = buildForecast({ bills: [{ ...bill, due_date: "2024-01-31" }], subscriptions: [{ ...sub, billing_cycle: "monthly", next_renewal: "2024-01-31" }], debts: [debt], income: [income] }, "2024-02-01", 2);
    expect(rows[0]?.items.every((item) => item.date === "2024-02-29")).toBe(true);
    expect(rows[1]?.items.every((item) => item.date === "2024-03-31")).toBe(true);
  });
  it("rolls past annual renewal forward, respects future annual anchors, excludes cancelled", () => {
    const rows = buildForecast({ ...empty, subscriptions: [sub, { ...sub, id: "future", next_renewal: "2027-03-31" },
      { ...sub, id: "cancelled", status: "cancelled" }, { ...sub, id: "monthly", amount_ore: 100, billing_cycle: "monthly", next_renewal: "2026-01-31" }] }, "2026-02-01", 15);
    expect(rows[0]?.subscriptionsOre).toBe(2500);
    expect(rows[1]?.subscriptionsOre).toBe(100);
    expect(rows[12]?.subscriptionsOre).toBe(2500);
    expect(rows[13]?.subscriptionsOre).toBe(2500);
    expect(rows[0]?.items.find((item) => item.id === sub.id)?.date).toBe("2026-02-28");
  });
  it("charges monthly subscriptions every month, even if next renewal is in a later month", () => {
    expect(buildForecast({ ...empty, subscriptions: [{ ...sub, billing_cycle: "monthly", next_renewal: "2026-04-30" }] }, "2026-02-01", 2).map((row) => row.subscriptionsOre)).toEqual([2400, 2400]);
  });
  it("caps debt instalments at remaining balance, then stops, without mutating input", () => {
    const input = { ...empty, debts: [Object.freeze(debt), { ...debt, id: "paid", remaining_balance_ore: 0 }] };
    const rows = buildForecast(input, "2026-01-28", 4);
    expect(rows.map((row) => row.debtsOre)).toEqual([1000, 1000, 500, 0]);
    expect(rows[1]?.items[0]?.date).toBe("2026-02-28");
    expect(rows[2]?.items[0]?.date).toBe("2026-03-31");
    expect(debt.remaining_balance_ore).toBe(2500);
    expect(buildForecast(input, "2026-01-28", 4)).toEqual(rows);
  });
  it("counts independent obligations separately and accumulates signed savings", () => {
    const input = { bills: [bill], subscriptions: [sub], debts: [debt], income: [{ ...income, amount_ore: 2000 }] };
    const rows = buildForecast(input, "2026-02-01", 4);
    expect(rows.map((row) => row.expenseOre)).toEqual([4600, 2200, 1700, 1200]);
    expect(rows.map((row) => row.savingsOre)).toEqual([-2600, -200, 300, 800]);
    expect(rows.map((row) => row.cumulativeSavingsOre)).toEqual([-2600, -2800, -2500, -1700]);
  });
  it("fails safely if monthly or cumulative sums exceed safe integer range", () => {
    const source = { ...income, amount_ore: Number.MAX_SAFE_INTEGER };
    expect(() => buildForecast({ ...empty, income: [source, income] }, "2026-01-01", 1)).toThrow();
    expect(() => buildForecast({ ...empty, income: [source] }, "2026-01-01", 2)).toThrow();
  });
});

describe("income source validation", () => {
  it("parses exact öre and defaults, preserving active false on edit", () => {
    const draft = { ...catalogDraft("income", "2026-01-01"), name: " Synthetic ", amount: "12,34", "pay-day": "31" };
    expect(parseCatalog("income", draft)).toEqual({ section: "income", input: { name: "Synthetic", amount_ore: 1234, pay_day: 31, category: "other-income", active: true, frequency:"monthly",expected_date:null,uncertain:false,max_amount_ore:null,first_payment_on:null } });
    expect(parseCatalog("income", catalogDraft("income", "2026-01-01", { ...income, active: false }))).toMatchObject({ input: { active: false, pay_day: 31 } });
  });
  it.each([["amount", "0"], ["amount", "1.001"], ["name", ""], ["pay-day", "0"], ["pay-day", "32"], ["pay-day", "1.5"], ["active", "yes"], ["category", ""]])("rejects invalid %s", (field, value) => {
    expect(() => parseCatalog("income", { ...catalogDraft("income", "2026-01-01", income), [field]: value })).toThrow();
  });
});
