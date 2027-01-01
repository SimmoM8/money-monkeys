import { describe, expect, it } from "vitest";
import type { BudgetCategoryTarget, MonthlyBudget, SavingsGoal } from "./database";
import type { FinanceSnapshot } from "./finance-repository";
import { buildRolling12MonthBalance, type ExpectedVsActualSummary } from "./forecast-12m";
import { parseNonNegativeSek } from "./money";
import { EMPTY_WORKSPACE_EXTRAS, workspaceJudgements, workspaceSpending } from "./redesign-model";
import {
  buildMonthlyBudgetView,
  buildSavingsForecast,
  calculateMonthlySavingsRate,
  buildWorkspaceRollingBalance,
  computeMonthlyRollover,
  formatWantedDate,
  pctOfIncome,
  wantedDateToMonth,
} from "./savings-budget";

const meta = { user_id: "u1", created_at: "2027-01-01T00:00:00Z", updated_at: "2027-01-01T00:00:00Z", created_by: "grok" as const };

const budgetRow: MonthlyBudget = {
  ...meta,
  id: "b1",
  year_month: "2027-01",
  income_ore: 2800000,
  rent_ore: 861900,
  fixed_bills_ore: 238100,
  debt_repayments_ore: 400000,
  family_repayments_ore: 100000,
  planned_savings_ore: 400000,
  everyday_budget_ore: 800000,
  note: "Jan unified budget",
  rationale: "Reconciled with books",
};

const goal = (
  id: string,
  name: string,
  kind: SavingsGoal["kind"],
  target: number,
  saved: number,
  priority: number,
  extra?: Partial<SavingsGoal>,
): SavingsGoal => ({
  ...meta,
  id,
  name,
  kind,
  status: "active",
  target_ore: target,
  saved_ore: saved,
  priority,
  target_date: null,
  wanted_date: null,
  wanted_precision: "month",
  monthly_share_ore: null,
  note: null,
  rationale: null,
  ...extra,
});

describe("v2.15 Unified Budget, Savings Goals, Rollover & Forecast", () => {
  it("parses 0 kr cleanly with parseNonNegativeSek", () => {
    expect(parseNonNegativeSek("0")).toBe(0);
    expect(parseNonNegativeSek("0,00")).toBe(0);
    expect(parseNonNegativeSek("8619")).toBe(861900);
    expect(() => parseNonNegativeSek("-10")).toThrow();
  });

  it("computes % of income and formats month/week wanted dates cleanly", () => {
    expect(pctOfIncome(861900, 2800000)).toBe(30.8);
    expect(pctOfIncome(100, 0)).toBeNull();
    expect(wantedDateToMonth("2027-06")).toBe("2027-06");
    expect(wantedDateToMonth("2027-W24")).toBe("2027-06");
    expect(formatWantedDate("2027-W24", "week")).toBe("Week 24, 2027");
    expect(formatWantedDate("2027-06", "month")).toBe("Jun 2027");
  });

  it("calculates monthly savings rate including rent and family repayments and flags missing budget", () => {
    expect(calculateMonthlySavingsRate(null).hasBudget).toBe(false);
    const rate = calculateMonthlySavingsRate(budgetRow);
    expect(rate).toMatchObject({
      hasBudget: true,
      rentOre: 861900,
      familyRepaymentsOre: 100000,
      surplusOre: 400000,
      effectiveRateOre: 400000,
      pctOfIncome: 14.3,
    });
  });

  it("computes rollover surplus/shortfall with non-binding suggestions and feeds goal predicted dates", () => {
    const eva: ExpectedVsActualSummary = {
      months: [
        {
          yearMonth: "2026-12",
          hasBaseline: true,
          expectedInOre: 2500000,
          expectedOutOre: 2200000,
          expectedNetOre: 300000,
          actualInOre: 2600000,
          actualOutOre: 2000000,
          actualNetOre: 600000,
          inVarianceOre: 100000,
          outVarianceOre: -200000,
          netVarianceOre: 300000,
          lockedAt: meta.created_at,
          note: null,
          expectedEndBalanceOre: null,
          unresolvedCount: 0,
          rationale: "Dec forecast",
        },
      ],
      lockedCount: 1,
      missingBaselineCount: 0,
      totalNetVarianceOre: 300000,
      surplusMonths: 1,
      shortfallMonths: 0,
      avgActualNetOre: 600000,
    };

    const g1 = goal("g1", "Emergency buffer", "goal", 1000000, 300000, 0, { wanted_date: "2027-03", wanted_precision: "month" });
    const g2 = goal("g2", "Sydney trip", "mission", 800000, 0, 1, { wanted_date: "2027-03", wanted_precision: "month" });

    const rollover = computeMonthlyRollover({
      expectedVsActual: eva,
      currentMonth: "2027-01",
      activeGoals: [g1, g2],
      debts: [{ id: "d1", user_id: "u1", created_at: meta.created_at, updated_at: meta.updated_at, creditor: "Klarna", original_amount_ore: 500000, remaining_balance_ore: 300000, notes: null, metadata: null } as unknown as import("./database").Debt],
    });
    expect(rollover.status).toBe("surplus");
    expect(rollover.rolloverOre).toBe(300000);
    expect(rollover.suggestions.map((s) => s.kind)).toEqual(["goal", "debt"]);

    // g1 needs 7 000 kr; rollover 3 000 kr leaves 4 000 kr -> hit during January -> on_track for 2027-03!
    // g2 needs 8 000 kr -> February and March (2027-03) -> on_track for 2027-03!
    const view = buildSavingsForecast({
      goals: [g1, g2],
      monthlyRateOre: 400000,
      incomeOre: 2800000,
      rolloverOre: rollover.rolloverOre,
      currentMonth: "2027-01",
      cashBalanceOre: 650000,
      horizonMonths: 6,
    });
    expect(view.activeGoals[0]).toMatchObject({
      fundingOrderIndex: 1,
      forecastHitMonth: "2027-01",
      scheduleStatus: "on_track",
      monthlyShareOre: 400000,
      monthlySharePctOfIncome: 14.3,
    });
    expect(view.activeGoals[1]).toMatchObject({
      fundingOrderIndex: 2,
      forecastHitMonth: "2027-03",
      scheduleStatus: "on_track",
    });
    expect(view.trajectory[0]!.milestones.map((m) => m.id)).toEqual(["g1"]);
    expect(view.trajectory[0]!.cumulativeSavedOre).toBe(1000000);
  });

  it("drives rolling 12-month forecast from the monthly budget and keeps savings in the account", () => {
    const rolling = buildRolling12MonthBalance({
      startMonth: "2027-01",
      startBalanceOre: 500000,
      plans: [],
      budgets: [budgetRow],
      rolloverOre: 100000,
      monthCount: 3,
    });
    expect(rolling.recordedCount).toBe(3);
    expect(rolling.months[0]).toMatchObject({
      yearMonth: "2027-01",
      source: "budget",
      startBalanceOre: 600000,
      expectedInOre: 2800000,
      expectedOutOre: 2400000,
      plannedSavingsOre: 400000,
      cumulativeSavingsOre: 400000,
      netOre: 400000,
      endBalanceOre: 1000000,
      endBalanceExcludingSavingsOre: 600000,
    });
    expect(rolling.months[1]).toMatchObject({
      startBalanceOre: 1000000,
      cumulativeSavingsOre: 800000,
      endBalanceOre: 1400000,
      endBalanceExcludingSavingsOre: 600000,
    });
  });

  it("starts with January savings and advances every later goal in funding order", () => {
    const goals = [
      goal("licence", "Driving licence", "goal", 279000, 0, 1),
      goal("wardrobe", "Wardrobe upgrade", "goal", 500000, 0, 1, { created_at: "2027-01-01T00:00:01Z" }),
      goal("late", "Later goal", "goal", 1000000, 0, 2, { wanted_date: "2027-02", wanted_precision: "month" }),
      goal("car", "Secondhand car", "goal", 3000000, 0, 3),
    ];
    const view = buildSavingsForecast({ goals, monthlyRateOre: 358537, currentMonth: "2027-01", cashBalanceOre: 4313548, horizonMonths: 12 });
    expect(view.activeGoals.map((g) => [g.goal.id, g.forecastHitMonth, g.monthsToHit])).toEqual([
      ["licence", "2027-01", 0],
      ["wardrobe", "2027-03", 2],
      ["late", "2027-05", 4],
      ["car", "2028-02", 13],
    ]);
    expect(view.activeGoals[2]!.scheduleStatus).toBe("late");
    expect(view.trajectory[0]).toMatchObject({ yearMonth: "2027-01", cumulativeSavedOre: 358537, milestones: [{ id: "licence", name: "Driving licence" }] });
    expect(view.trajectory[2]!.milestones.map((m) => m.id)).toEqual(["wardrobe"]);
  });

  it("uses budget spending rather than an older plan and retains planned savings", () => {
    const january = { ...budgetRow, income_ore: 3205700, rent_ore: 861900, fixed_bills_ore: 498916, debt_repayments_ore: 374841, family_repayments_ore: 500000, everyday_budget_ore: 611506, planned_savings_ore: 358537 };
    const plan = { ...meta, id: "p1", year_month: "2027-01", expected_in_ore: 3205700, expected_out_ore: 2844263, breakdown: null, note: null, rationale: "Older plan" };
    const snap = {
      bills: [], obligationLines: [], subscriptions: [], debts: [], income: [], categories: [], transactions: [],
      balance: { user_id: "u1", amount_ore: 4313548, as_of: "2027-01-01T03:00:00Z" },
      monthlyBudgets: [january], forecastMonthlyPlans: [plan, { ...plan, id: "p2", year_month: "2027-02", expected_in_ore: 100000, expected_out_ore: 50000 }],
    } as unknown as FinanceSnapshot;
    const rolling = buildWorkspaceRollingBalance(snap, "2027-01-01", undefined, 2);
    expect(rolling.months[0]).toMatchObject({
      source: "budget", expectedInOre: 3205700, expectedOutOre: 2847163,
      plannedSavingsOre: 358537, netOre: 358537, endBalanceOre: 4672085,
      endBalanceExcludingSavingsOre: 4313548,
    });
    expect(rolling.months[1]).toMatchObject({
      source: "plan", expectedOutOre: 50000, startBalanceOre: 4672085, endBalanceOre: 4722085,
      cumulativeSavingsOre: 358537,
    });
  });

  it("exposes all budget parts with kr, % of income, and plain source lines", () => {
    const snap: FinanceSnapshot = {
      bills: [],
      obligationLines: [],
      subscriptions: [],
      debts: [],
      income: [],
      balance: null,
      categories: [],
      transactions: [],
      forecastMonthlyPlans: [],
      forecastMonthlySnapshots: [],
      savingsGoals: [],
      monthlyBudgets: [budgetRow],
      budgetCategoryTargets: [],
    };
    const spending = workspaceSpending(snap, "2027-01", workspaceJudgements(EMPTY_WORKSPACE_EXTRAS));
    const view = buildMonthlyBudgetView({
      month: "2027-01",
      today: "2027-01-01",
      budgets: [budgetRow],
      targets: [] as BudgetCategoryTarget[],
      spending,
      categories: [],
    });
    expect(view.parts.find((p) => p.key === "rent")).toMatchObject({ amountOre: 861900, pctOfIncome: 30.8 });
    expect(view.parts.find((p) => p.key === "family")).toMatchObject({ amountOre: 100000, pctOfIncome: 3.6 });
    expect(view.totalPlannedOutOre).toBe(2800000);
  });
});
