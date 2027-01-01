import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { EMPTY_WORKSPACE_EXTRAS, type FinanceRepository, type FinanceSnapshot } from "@money-monkeys/core";
import { BudgetingPage, SavingsPage } from "./SavingsBudgetPages";

const meta = { user_id: "u1", created_at: "2027-01-01T00:00:00Z", updated_at: "2027-01-01T00:00:00Z", created_by: "grok" as const };

const snapshot: FinanceSnapshot = {
  bills: [],
  obligationLines: [],
  subscriptions: [],
  debts: [],
  income: [],
  balance: { user_id: "u1", amount_ore: 650000, balance_source: "bank", bank_balance_at: "2027-01-01T10:00:00Z", bank_balance_stale: false, as_of: meta.updated_at },
  categories: [{ id: "c1", user_id: "u1", created_at: meta.created_at, updated_at: meta.updated_at, key: "groceries", name: "Groceries", kind: "expense", metadata: null }],
  transactions: [],
  savingsGoals: [
    { ...meta, id: "g1", name: "Emergency buffer", kind: "goal", status: "active", target_ore: 1000000, saved_ore: 200000, priority: 0, target_date: null, wanted_date: "2027-06", wanted_precision: "month", monthly_share_ore: null, note: "First priority", rationale: null },
    { ...meta, id: "w1", name: "Noise-cancelling headphones", kind: "wishlist", status: "active", target_ore: 300000, saved_ore: 0, priority: 1, target_date: null, wanted_date: null, wanted_precision: "month", monthly_share_ore: null, note: null, rationale: null },
  ],
  monthlyBudgets: [
    { ...meta, id: "b1", year_month: "2027-01", income_ore: 2800000, rent_ore: 861900, fixed_bills_ore: 238100, debt_repayments_ore: 400000, family_repayments_ore: 100000, planned_savings_ore: 400000, everyday_budget_ore: 800000, note: "Jan budget", rationale: "Books" },
  ],
  budgetCategoryTargets: [
    { ...meta, id: "ct1", year_month: "2027-01", category_key: "groceries", target_ore: 350000, note: null, rationale: "Groceries" },
  ],
};

const repo = {} as FinanceRepository;

describe("v2.15 SavingsPage & BudgetingPage (unified, plain labels, no tables)", () => {
  it("renders Savings & Goals with funding order, two dates, % of income, ZERO <table> and ZERO baseline jargon", () => {
    const html = renderToStaticMarkup(
      <SavingsPage
        snapshot={snapshot}
        repository={repo}
        today="2027-01-01"
        extras={EMPTY_WORKSPACE_EXTRAS}
        busy={false}
        run={vi.fn(async () => true)}
        onNavigate={vi.fn()}
      />,
    );
    expect(html).not.toContain("<table");
    expect(html.toLowerCase()).not.toContain("baseline");
    expect(html).toContain("Emergency buffer");
    expect(html).toContain("Funding order");
    expect(html).toContain("Wanted by:");
    expect(html).toContain("Predicted:");
    expect(html).toContain("On track");
    expect(html).toContain("14.3% of income");
  });

  it("renders Budgeting with Rent, Family repayments, % of income, goal shares, ZERO <table> and ZERO baseline jargon", () => {
    const html = renderToStaticMarkup(
      <BudgetingPage
        snapshot={snapshot}
        repository={repo}
        today="2027-01-01"
        extras={EMPTY_WORKSPACE_EXTRAS}
        busy={false}
        run={vi.fn(async () => true)}
        onNavigate={vi.fn()}
      />,
    );
    expect(html).not.toContain("<table");
    expect(html.toLowerCase()).not.toContain("baseline");
    expect(html).toContain("Safe to spend this week");
    expect(html).toContain("Safe per day");
    expect(html).toContain("Rent");
    expect(html).toContain("30.8% of income");
    expect(html).toContain("Family repayments");
    expect(html).toContain("Emergency buffer");
    expect(html).toContain("Groceries");
  });
});
