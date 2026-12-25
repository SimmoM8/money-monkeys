import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { EMPTY_WORKSPACE_EXTRAS, type FinanceRepository, type FinanceSnapshot } from "@money-monkeys/core";
import { BudgetingPage, SavingsPage } from "./SavingsBudgetPages";

const meta = { user_id: "u1", created_at: "2026-12-25T00:00:00Z", updated_at: "2026-12-25T00:00:00Z", created_by: "grok" as const };

const snapshot: FinanceSnapshot = {
  bills: [],
  obligationLines: [],
  subscriptions: [],
  debts: [],
  income: [],
  balance: { user_id: "u1", amount_ore: 650000, balance_source: "bank", bank_balance_at: "2026-12-25T10:00:00Z", bank_balance_stale: false, as_of: meta.updated_at },
  categories: [{ id: "c1", user_id: "u1", created_at: meta.created_at, updated_at: meta.updated_at, key: "groceries", name: "Groceries", kind: "expense", metadata: null }],
  transactions: [],
  savingsGoals: [
    { ...meta, id: "g1", name: "Emergency buffer", kind: "goal", status: "active", target_ore: 1000000, saved_ore: 200000, priority: 0, target_date: null, note: "First priority", rationale: null },
    { ...meta, id: "w1", name: "Noise-cancelling headphones", kind: "wishlist", status: "active", target_ore: 300000, saved_ore: 0, priority: 1, target_date: null, note: null, rationale: null },
  ],
  monthlyBudgets: [
    { ...meta, id: "b1", year_month: "2026-12", income_ore: 2600000, fixed_bills_ore: 900000, debt_repayments_ore: 400000, planned_savings_ore: 500000, everyday_budget_ore: 800000, note: "Dec baseline", rationale: "Books" },
  ],
  budgetCategoryTargets: [
    { ...meta, id: "ct1", year_month: "2026-12", category_key: "groceries", target_ore: 350000, note: null, rationale: "Groceries" },
  ],
};

const repo = {} as FinanceRepository;

describe("v2.14 SavingsPage & BudgetingPage", () => {
  it("renders Savings & Goals with auto-calculated savings rate, trajectory SVG, and ZERO <table> elements", () => {
    const html = renderToStaticMarkup(
      <SavingsPage
        snapshot={snapshot}
        repository={repo}
        today="2026-12-25"
        extras={EMPTY_WORKSPACE_EXTRAS}
        busy={false}
        run={vi.fn(async () => true)}
        onNavigate={vi.fn()}
      />,
    );
    expect(html).not.toContain("<table");
    expect(html).toContain("Emergency buffer");
    expect(html).toContain("Auto-calculated monthly savings rate");
    expect(html).toContain("Projected savings trajectory");
    expect(html).toContain("Wishlist (1)");
  });

  it("renders Budgeting with Safe-to-spend hero, monthly money map, category progress bars, and ZERO <table> elements", () => {
    const html = renderToStaticMarkup(
      <BudgetingPage
        snapshot={snapshot}
        repository={repo}
        today="2026-12-25"
        extras={EMPTY_WORKSPACE_EXTRAS}
        busy={false}
        run={vi.fn(async () => true)}
        onNavigate={vi.fn()}
      />,
    );
    expect(html).not.toContain("<table");
    expect(html).toContain("Safe-to-spend this week");
    expect(html).toContain("Safe per day");
    expect(html).toContain("Monthly money map");
    expect(html).toContain("What-if / Adjust this month");
    expect(html).toContain("Groceries");
  });
});
