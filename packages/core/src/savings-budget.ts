import type { BudgetCategoryTarget, Category, MonthlyBudget, SavingsGoal } from "./database";
import { daysInMonth, shiftMonth } from "./dates";
import { checkedAdd } from "./money";
import { sumOre, type workspaceSpending } from "./redesign-model";

export type MonthlySavingsRate = {
  hasBaseline: boolean;
  yearMonth: string | null;
  incomeOre: number;
  fixedBillsOre: number;
  debtRepaymentsOre: number;
  everydayBudgetOre: number;
  plannedSavingsOre: number;
  surplusOre: number;
  effectiveRateOre: number;
};

/**
 * Auto-calculates monthly savings rate strictly from the accountant-maintained monthly budget
 * baseline (Income − Fixed bills − Debt repayments − Everyday baseline). Never fabricates a rate
 * when no monthly budget baseline is recorded.
 */
export function calculateMonthlySavingsRate(budget: MonthlyBudget | null): MonthlySavingsRate {
  if (!budget) {
    return {
      hasBaseline: false,
      yearMonth: null,
      incomeOre: 0,
      fixedBillsOre: 0,
      debtRepaymentsOre: 0,
      everydayBudgetOre: 0,
      plannedSavingsOre: 0,
      surplusOre: 0,
      effectiveRateOre: 0,
    };
  }
  const outflows = checkedAdd(checkedAdd(budget.fixed_bills_ore, budget.debt_repayments_ore), budget.everyday_budget_ore);
  const surplusOre = checkedAdd(budget.income_ore, -outflows);
  const effectiveRateOre = Math.max(0, surplusOre);
  return {
    hasBaseline: true,
    yearMonth: budget.year_month,
    incomeOre: budget.income_ore,
    fixedBillsOre: budget.fixed_bills_ore,
    debtRepaymentsOre: budget.debt_repayments_ore,
    everydayBudgetOre: budget.everyday_budget_ore,
    plannedSavingsOre: budget.planned_savings_ore,
    surplusOre,
    effectiveRateOre,
  };
}

export function selectBudgetForMonth(budgets: readonly MonthlyBudget[], month: string): MonthlyBudget | null {
  const exact = budgets.find((b) => b.year_month === month);
  if (exact) return exact;
  const prior = budgets
    .filter((b) => b.year_month <= month)
    .sort((a, b) => b.year_month.localeCompare(a.year_month))[0];
  return prior ?? null;
}

export type GoalForecastItem = {
  goal: SavingsGoal;
  remainingOre: number;
  pct: number;
  forecastHitMonth: string | null;
  monthsToHit: number | null;
};

export type SavingsTrajectoryPoint = {
  yearMonth: string;
  cumulativeSavedOre: number;
  milestones: { id: string; name: string }[];
};

export type SavingsForecastView = {
  activeGoals: GoalForecastItem[];
  wishlist: SavingsGoal[];
  totalSavedOre: number;
  totalTargetOre: number;
  totalRemainingOre: number;
  overallPct: number;
  cashBalanceOre: number | null;
  unallocatedCashOre: number | null;
  monthlyRateOre: number | null;
  trajectory: SavingsTrajectoryPoint[];
};

/**
 * Deterministic waterfall forecast by priority order.
 * Applies monthlyRateOre sequentially to active goals to compute exact hit months
 * and a cumulative savings trajectory curve.
 */
export function buildSavingsForecast(input: {
  goals: readonly SavingsGoal[];
  monthlyRateOre: number | null;
  currentMonth: string;
  cashBalanceOre: number | null;
  horizonMonths?: number;
}): SavingsForecastView {
  const horizon = Math.max(6, Math.min(24, input.horizonMonths ?? 12));
  const sorted = [...input.goals]
    .filter((g) => g.status !== "archived")
    .sort((a, b) => a.priority - b.priority || a.created_at.localeCompare(b.created_at));

  const activeRaw = sorted.filter((g) => g.kind !== "wishlist");
  const wishlist = sorted.filter((g) => g.kind === "wishlist");

  const totalSavedOre = sumOre(activeRaw.map((g) => g.saved_ore));
  const totalTargetOre = sumOre(activeRaw.map((g) => g.target_ore));
  const totalRemainingOre = sumOre(activeRaw.map((g) => Math.max(0, checkedAdd(g.target_ore, -g.saved_ore))));
  const overallPct = totalTargetOre > 0 ? Math.min(100, Math.round((totalSavedOre / totalTargetOre) * 100)) : 0;

  const rate = input.monthlyRateOre !== null && input.monthlyRateOre > 0 ? input.monthlyRateOre : 0;
  const hitByGoalId = new Map<string, { month: string; months: number }>();

  if (rate > 0) {
    const queue = activeRaw
      .filter((g) => g.status === "active" && g.saved_ore < g.target_ore)
      .map((g) => ({ id: g.id, remaining: checkedAdd(g.target_ore, -g.saved_ore) }));

    let qIdx = 0;
    for (let m = 1; m <= 120 && qIdx < queue.length; m++) {
      let avail = rate;
      const ym = shiftMonth(input.currentMonth, m);
      while (avail > 0 && qIdx < queue.length) {
        const cur = queue[qIdx]!;
        if (avail >= cur.remaining) {
          avail = checkedAdd(avail, -cur.remaining);
          cur.remaining = 0;
          hitByGoalId.set(cur.id, { month: ym, months: m });
          qIdx++;
        } else {
          cur.remaining = checkedAdd(cur.remaining, -avail);
          avail = 0;
        }
      }
    }
  }

  const activeGoals: GoalForecastItem[] = activeRaw.map((goal) => {
    const remainingOre = Math.max(0, checkedAdd(goal.target_ore, -goal.saved_ore));
    const pct = goal.target_ore > 0 ? Math.min(100, Math.round((goal.saved_ore / goal.target_ore) * 100)) : 0;
    if (remainingOre === 0 || goal.status === "completed") {
      return { goal, remainingOre: 0, pct: 100, forecastHitMonth: input.currentMonth, monthsToHit: 0 };
    }
    const hit = hitByGoalId.get(goal.id);
    return {
      goal,
      remainingOre,
      pct,
      forecastHitMonth: hit?.month ?? null,
      monthsToHit: hit?.months ?? null,
    };
  });

  const trajectory: SavingsTrajectoryPoint[] = [];
  for (let i = 0; i <= horizon; i++) {
    const ym = shiftMonth(input.currentMonth, i);
    const cumulativeSavedOre = checkedAdd(totalSavedOre, i * rate);
    const milestones = activeGoals
      .filter((item) => item.monthsToHit === i && i > 0)
      .map((item) => ({ id: item.goal.id, name: item.goal.name }));
    trajectory.push({ yearMonth: ym, cumulativeSavedOre, milestones });
  }

  return {
    activeGoals,
    wishlist,
    totalSavedOre,
    totalTargetOre,
    totalRemainingOre,
    overallPct,
    cashBalanceOre: input.cashBalanceOre,
    unallocatedCashOre: input.cashBalanceOre !== null ? checkedAdd(input.cashBalanceOre, -totalSavedOre) : null,
    monthlyRateOre: input.monthlyRateOre,
    trajectory,
  };
}

export type BudgetCategoryProgress = {
  categoryKey: string;
  label: string;
  budgetedOre: number;
  spentOre: number;
  remainingOre: number;
  pct: number;
  status: "ok" | "close" | "over" | "unbudgeted";
  note: string | null;
};

export type MonthlyBudgetView = {
  month: string;
  hasBaseline: boolean;
  baselineMonth: string | null;
  isExactMonth: boolean;
  incomeOre: number;
  fixedBillsOre: number;
  debtRepaymentsOre: number;
  plannedSavingsOre: number;
  everydayBudgetOre: number;
  unallocatedOre: number;
  spentEverydayOre: number;
  remainingEverydayOre: number;
  totalDays: number;
  elapsedDays: number;
  remainingDays: number;
  safePerDayOre: number;
  safeThisWeekOre: number;
  isCurrentMonth: boolean;
  isPastMonth: boolean;
  categories: BudgetCategoryProgress[];
  note: string | null;
  rationale: string | null;
};

/**
 * Combines accountant-recorded monthly budget baseline + category targets with live reviewed
 * actuals from workspaceSpending and optional interactive what-if tweaks.
 */
export function buildMonthlyBudgetView(input: {
  month: string;
  today: string;
  budgets: readonly MonthlyBudget[];
  targets: readonly BudgetCategoryTarget[];
  spending: ReturnType<typeof workspaceSpending>;
  categories: readonly Category[];
  extraSavingsOre?: number;
  extraDebtOre?: number;
}): MonthlyBudgetView {
  const baseline = selectBudgetForMonth(input.budgets, input.month);
  const currentMonth = input.today.slice(0, 7);
  const isCurrentMonth = input.month === currentMonth;
  const isPastMonth = input.month < currentMonth;
  const totalDays = daysInMonth(Number(input.month.slice(0, 4)), Number(input.month.slice(5, 7)));
  const elapsedDays = isCurrentMonth ? Number(input.today.slice(8)) : isPastMonth ? totalDays : 0;
  const remainingDays = isCurrentMonth ? Math.max(1, totalDays - elapsedDays + 1) : isPastMonth ? 0 : totalDays;

  const extraSavings = input.extraSavingsOre ?? 0;
  const extraDebt = input.extraDebtOre ?? 0;

  const incomeOre = baseline?.income_ore ?? 0;
  const fixedBillsOre = baseline?.fixed_bills_ore ?? 0;
  const debtRepaymentsOre = checkedAdd(baseline?.debt_repayments_ore ?? 0, extraDebt);
  const plannedSavingsOre = checkedAdd(baseline?.planned_savings_ore ?? 0, extraSavings);
  const everydayBudgetOre = baseline
    ? Math.max(0, checkedAdd(baseline.everyday_budget_ore, -(extraSavings + extraDebt)))
    : 0;
  const allocated = checkedAdd(checkedAdd(fixedBillsOre, debtRepaymentsOre), checkedAdd(plannedSavingsOre, everydayBudgetOre));
  const unallocatedOre = checkedAdd(incomeOre, -allocated);

  const spentEverydayOre = input.spending.groups.find((g) => g.name === "Everyday")?.amountOre ?? 0;
  const remainingEverydayOre = checkedAdd(everydayBudgetOre, -spentEverydayOre);

  const safePerDayOre = remainingDays > 0 ? Math.round(remainingEverydayOre / remainingDays) : 0;
  const daysThisWeek = Math.min(7, remainingDays);
  const safeThisWeekOre = remainingDays > 0 ? Math.round((remainingEverydayOre / remainingDays) * daysThisWeek) : 0;

  const catName = new Map(input.categories.map((c) => [c.key, c.name]));
  const monthTargets = input.targets.filter((t) => t.year_month === input.month);
  const actualEverydayByKey = new Map(
    input.spending.cats.filter((c) => c.group === "Everyday").map((c) => [c.key, c]),
  );

  const seen = new Set<string>();
  const rows: BudgetCategoryProgress[] = [];

  for (const target of monthTargets) {
    seen.add(target.category_key);
    const actual = actualEverydayByKey.get(target.category_key);
    const spentOre = actual?.amountOre ?? 0;
    const remainingOre = checkedAdd(target.target_ore, -spentOre);
    const pct = target.target_ore > 0 ? Math.round((spentOre / target.target_ore) * 100) : spentOre > 0 ? 100 : 0;
    const status: BudgetCategoryProgress["status"] =
      spentOre > target.target_ore ? "over" : pct >= 85 ? "close" : "ok";
    rows.push({
      categoryKey: target.category_key,
      label: actual?.label ?? catName.get(target.category_key) ?? target.category_key,
      budgetedOre: target.target_ore,
      spentOre,
      remainingOre,
      pct,
      status,
      note: target.note ?? null,
    });
  }

  for (const [key, actual] of actualEverydayByKey.entries()) {
    if (seen.has(key)) continue;
    rows.push({
      categoryKey: key,
      label: actual.label,
      budgetedOre: 0,
      spentOre: actual.amountOre,
      remainingOre: -actual.amountOre,
      pct: 100,
      status: "unbudgeted",
      note: null,
    });
  }

  rows.sort((a, b) => b.spentOre - a.spentOre || b.budgetedOre - a.budgetedOre || a.categoryKey.localeCompare(b.categoryKey));

  return {
    month: input.month,
    hasBaseline: !!baseline,
    baselineMonth: baseline?.year_month ?? null,
    isExactMonth: baseline?.year_month === input.month,
    incomeOre,
    fixedBillsOre,
    debtRepaymentsOre,
    plannedSavingsOre,
    everydayBudgetOre,
    unallocatedOre,
    spentEverydayOre,
    remainingEverydayOre,
    totalDays,
    elapsedDays,
    remainingDays,
    safePerDayOre,
    safeThisWeekOre,
    isCurrentMonth,
    isPastMonth,
    categories: rows,
    note: baseline?.note ?? null,
    rationale: baseline?.rationale ?? null,
  };
}
