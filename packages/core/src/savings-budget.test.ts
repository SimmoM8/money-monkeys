import { describe, expect, it } from "vitest";
import type { BudgetCategoryTarget, MonthlyBudget, SavingsGoal } from "./database";
import type { FinanceSnapshot } from "./finance-repository";
import { EMPTY_WORKSPACE_EXTRAS, workspaceJudgements, workspaceSpending } from "./redesign-model";
import { buildMonthlyBudgetView, buildSavingsForecast, calculateMonthlySavingsRate } from "./savings-budget";

const meta = { user_id: "u1", created_at: "2026-12-25T00:00:00Z", updated_at: "2026-12-25T00:00:00Z", created_by: "grok" as const };

const budgetRow: MonthlyBudget = {
  ...meta,
  id: "b1",
  year_month: "2026-12",
  income_ore: 2600000,
  fixed_bills_ore: 900000,
  debt_repayments_ore: 400000,
  planned_savings_ore: 500000,
  everyday_budget_ore: 800000,
  note: "Dec realistic baseline",
  rationale: "Reconciled with books",
};

const goal = (id: string, name: string, kind: SavingsGoal["kind"], target: number, saved: number, priority: number): SavingsGoal => ({
  ...meta,
  id,
  name,
  kind,
  status: "active",
  target_ore: target,
  saved_ore: saved,
  priority,
  target_date: null,
  note: null,
  rationale: null,
});

describe("v2.14 Savings & Goals and Budgeting", () => {
  it("auto-calculates monthly savings rate from recorded budget baseline and flags missing baseline", () => {
    expect(calculateMonthlySavingsRate(null).hasBaseline).toBe(false);
    expect(calculateMonthlySavingsRate(null).effectiveRateOre).toBe(0);

    const rate = calculateMonthlySavingsRate(budgetRow);
    expect(rate).toMatchObject({
      hasBaseline: true,
      surplusOre: 500000,
      effectiveRateOre: 500000,
      plannedSavingsOre: 500000,
    });
  });

  it("forecasts goal hit months deterministically in waterfall priority order and separates wishlist", () => {
    const view = buildSavingsForecast({
      goals: [
        goal("g1", "Emergency buffer", "goal", 1000000, 200000, 0),
        goal("g2", "Sydney trip", "mission", 700000, 0, 1),
        goal("w1", "Desk lamp", "wishlist", 150000, 0, 2),
      ],
      monthlyRateOre: 500000,
      currentMonth: "2026-12",
      cashBalanceOre: 350000,
      horizonMonths: 6,
    });

    expect(view.wishlist.map((w) => w.id)).toEqual(["w1"]);
    expect(view.activeGoals.map((g) => ({ id: g.goal.id, hit: g.forecastHitMonth, months: g.monthsToHit }))).toEqual([
      { id: "g1", hit: "2027-02", months: 2 },
      { id: "g2", hit: "2027-03", months: 3 },
    ]);
    expect(view.unallocatedCashOre).toBe(150000);
    expect(view.trajectory[2]?.milestones.map((m) => m.id)).toEqual(["g1"]);
    expect(view.trajectory[3]?.milestones.map((m) => m.id)).toEqual(["g2"]);
  });

  it("computes safe-to-spend weekly/daily, live category progress, unbudgeted spend, and interactive tweaks", () => {
    const txBase = {
      user_id: "u1",
      created_at: meta.created_at,
      updated_at: meta.updated_at,
      bill_id: null,
      occurrence_date: null,
      notes: null,
      bank_account_id: null,
      external_id: null,
      booking_status: "BOOK" as const,
      counterparty: "ICA",
      raw_description: null,
      category_source: null,
      needs_review: false,
      metadata: null,
      accounting_role: "spend" as const,
      accounting_role_source: "user" as const,
      reconciliation_pending: false,
      reconciliation_link_id: null,
      liability_account_id: null,
    };
    const snap: FinanceSnapshot = {
      bills: [],
      obligationLines: [],
      subscriptions: [],
      debts: [],
      income: [],
      balance: null,
      forecastMonthlyPlans: [],
      forecastMonthlySnapshots: [],
      savingsGoals: [],
      monthlyBudgets: [],
      budgetCategoryTargets: [],
      categories: [
        { id: "c1", user_id: "u1", created_at: meta.created_at, updated_at: meta.updated_at, key: "groceries", name: "Groceries", kind: "expense", metadata: null },
        { id: "c2", user_id: "u1", created_at: meta.created_at, updated_at: meta.updated_at, key: "eating-out", name: "Eating out", kind: "expense", metadata: null },
      ],
      transactions: [
        { ...txBase, id: "t1", description: "ICA", amount_ore: 300000, direction: "expense", category: "groceries", transaction_date: "2026-12-10" },
        { ...txBase, id: "t2", description: "Café", amount_ore: 100000, direction: "expense", category: "eating-out", transaction_date: "2026-12-12" },
      ],
    };
    const judgements = workspaceJudgements({
      ...EMPTY_WORKSPACE_EXTRAS,
      plans: [{ id: "wp", period: "workspace", author: "grok", updated_at: meta.updated_at, version: 1, payload: { groups: { groceries: { group: "Everyday", rationale: "Food" }, "eating-out": { group: "Everyday", rationale: "Café" } } } }],
    });
    const spending = workspaceSpending(snap, "2026-12", judgements);
    const targets: BudgetCategoryTarget[] = [
      { ...meta, id: "ct1", year_month: "2026-12", category_key: "groceries", target_ore: 350000, note: null, rationale: "Groceries" },
    ];

    const base = buildMonthlyBudgetView({
      month: "2026-12",
      today: "2026-12-25",
      budgets: [budgetRow],
      targets,
      spending,
      categories: snap.categories,
    });
    expect(base.remainingDays).toBe(7);
    expect(base.remainingEverydayOre).toBe(400000);
    expect(base.safeThisWeekOre).toBe(400000);
    expect(base.safePerDayOre).toBe(Math.round(400000 / 7));
    expect(base.categories.find((c) => c.categoryKey === "groceries")?.status).toBe("close");
    expect(base.categories.find((c) => c.categoryKey === "eating-out")?.status).toBe("unbudgeted");

    const tweaked = buildMonthlyBudgetView({
      month: "2026-12",
      today: "2026-12-25",
      budgets: [budgetRow],
      targets,
      spending,
      categories: snap.categories,
      extraSavingsOre: 100000,
    });
    expect(tweaked.plannedSavingsOre).toBe(600000);
    expect(tweaked.remainingEverydayOre).toBe(300000);
    expect(tweaked.safeThisWeekOre).toBe(300000);
  });
});
