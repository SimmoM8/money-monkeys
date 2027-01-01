import type { BudgetCategoryTarget, Category, Debt, MonthlyBudget, SavingsGoal, WantedDatePrecision } from "./database";
import { daysInMonth, shiftMonth } from "./dates";
import { buildExpectedVsActual, buildRolling12MonthBalance, type ExpectedVsActualSummary, type Rolling12MonthBalance } from "./forecast-12m";
import type { FinanceSnapshot } from "./finance-repository";
import { planningBalance } from "./planning";
import { EMPTY_WORKSPACE_EXTRAS, workspaceJudgements, type WorkspaceExtras } from "./redesign-model";
import { checkedAdd } from "./money";
import { sumOre, type workspaceSpending } from "./redesign-model";

export const GOAL_FUNDING_ORDER_RULE =
  "Active goals are funded one after another by priority (earliest added first when priority is tied).";

/** Returns percentage of monthly income rounded to 1 decimal, or null when income is 0. */
export function pctOfIncome(amountOre: number, incomeOre: number): number | null {
  if (incomeOre <= 0) return null;
  return Math.round((amountOre / incomeOre) * 1000) / 10;
}

/** Converts YYYY-MM, YYYY-MM-DD, or ISO week YYYY-Www to YYYY-MM for deterministic on-track checks. */
export function wantedDateToMonth(wantedDate: string | null | undefined): string | null {
  if (!wantedDate) return null;
  const trimmed = wantedDate.trim();
  if (/^\d{4}-(0[1-9]|1[0-2])(-\d{2})?$/.test(trimmed)) {
    return trimmed.slice(0, 7);
  }
  const wk = /^(\d{4})-W(0[1-9]|[1-4]\d|5[0-3])$/.exec(trimmed);
  if (wk) {
    const year = Number(wk[1]);
    const week = Number(wk[2]);
    // ISO week 1 always contains Jan 4; compute Monday of ISO week and take its YYYY-MM
    const jan4 = new Date(Date.UTC(year, 0, 4));
    const dayOfWeek = jan4.getUTCDay() || 7;
    const week1Mon = new Date(jan4.getTime() - (dayOfWeek - 1) * 86400000);
    const targetDate = new Date(week1Mon.getTime() + (week - 1) * 7 * 86400000);
    const y = targetDate.getUTCFullYear();
    const m = String(targetDate.getUTCMonth() + 1).padStart(2, "0");
    return `${y}-${m}`;
  }
  return null;
}

/** Plain human-readable wanted date label supporting month, week, and day precision. */
export function formatWantedDate(wantedDate: string | null | undefined, precision?: WantedDatePrecision): string | null {
  if (!wantedDate) return null;
  const trimmed = wantedDate.trim();
  const wk = /^(\d{4})-W(0[1-9]|[1-4]\d|5[0-3])$/.exec(trimmed);
  if (wk) return `Week ${Number(wk[2])}, ${wk[1]}`;
  if (/^\d{4}-(0[1-9]|1[0-2])-\d{2}$/.test(trimmed) && precision !== "month") {
    return new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(
      new Date(trimmed + "T00:00:00Z"),
    );
  }
  if (/^\d{4}-(0[1-9]|1[0-2])/.test(trimmed)) {
    return new Intl.DateTimeFormat("en-GB", { month: "short", year: "numeric", timeZone: "UTC" }).format(
      new Date(trimmed.slice(0, 7) + "-01T00:00:00Z"),
    );
  }
  return trimmed;
}

export type MonthlySavingsRate = {
  hasBudget: boolean;
  yearMonth: string | null;
  incomeOre: number;
  rentOre: number;
  fixedBillsOre: number;
  debtRepaymentsOre: number;
  familyRepaymentsOre: number;
  everydayBudgetOre: number;
  plannedSavingsOre: number;
  surplusOre: number;
  effectiveRateOre: number;
  pctOfIncome: number | null;
};

/**
 * Deterministic monthly savings from the recorded monthly budget.
 * Uses Income − Rent − Fixed bills − Scheduled debts − Family repayments − Everyday spending.
 * Never fabricates a number when no monthly budget is recorded.
 */
export function calculateMonthlySavingsRate(budget: MonthlyBudget | null): MonthlySavingsRate {
  if (!budget) {
    return {
      hasBudget: false,
      yearMonth: null,
      incomeOre: 0,
      rentOre: 0,
      fixedBillsOre: 0,
      debtRepaymentsOre: 0,
      familyRepaymentsOre: 0,
      everydayBudgetOre: 0,
      plannedSavingsOre: 0,
      surplusOre: 0,
      effectiveRateOre: 0,
      pctOfIncome: null,
    };
  }
  const rentOre = budget.rent_ore ?? 0;
  const familyRepaymentsOre = budget.family_repayments_ore ?? 0;
  const nonSavingsOut = checkedAdd(
    checkedAdd(checkedAdd(rentOre, budget.fixed_bills_ore), checkedAdd(budget.debt_repayments_ore, familyRepaymentsOre)),
    budget.everyday_budget_ore,
  );
  const surplusOre = checkedAdd(budget.income_ore, -nonSavingsOut);
  // Planned savings is the explicit budget share; if 0 and there is positive unallocated surplus, keep planned_savings_ore transparent while letting effectiveRateOre reflect planned_savings_ore > 0 ? planned_savings_ore : Math.max(0, surplusOre)
  const effectiveRateOre = budget.planned_savings_ore > 0 ? budget.planned_savings_ore : Math.max(0, surplusOre);
  return {
    hasBudget: true,
    yearMonth: budget.year_month,
    incomeOre: budget.income_ore,
    rentOre,
    fixedBillsOre: budget.fixed_bills_ore,
    debtRepaymentsOre: budget.debt_repayments_ore,
    familyRepaymentsOre,
    everydayBudgetOre: budget.everyday_budget_ore,
    plannedSavingsOre: budget.planned_savings_ore,
    surplusOre,
    effectiveRateOre,
    pctOfIncome: pctOfIncome(effectiveRateOre, budget.income_ore),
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

export type RolloverSuggestion = {
  kind: "goal" | "debt";
  id: string;
  label: string;
  remainingOre: number;
  reason: string;
};

export type MonthlyRolloverView = {
  hasSourceMonth: boolean;
  sourceMonth: string | null;
  expectedNetOre: number | null;
  actualNetOre: number | null;
  rolloverOre: number;
  status: "surplus" | "shortfall" | "on_target" | "none";
  sourceLine: string;
  suggestions: RolloverSuggestion[];
};

/**
 * Computes rollover from the latest closed month that has both a saved forecast and reviewed actuals.
 * Positive rollover (actual net > forecast net) carries into next month as extra savings with
 * non-binding suggestions (never auto-applied). Negative rollover is shown honestly as a shortfall.
 */
export function computeMonthlyRollover(input: {
  expectedVsActual: ExpectedVsActualSummary;
  currentMonth: string;
  activeGoals: readonly SavingsGoal[];
  debts?: readonly Debt[];
}): MonthlyRolloverView {
  const closedWithForecast = input.expectedVsActual.months
    .filter((m) => m.yearMonth < input.currentMonth && m.hasBaseline && m.netVarianceOre !== null)
    .sort((a, b) => b.yearMonth.localeCompare(a.yearMonth));

  const latest = closedWithForecast[0];
  if (!latest || latest.netVarianceOre === null) {
    return {
      hasSourceMonth: false,
      sourceMonth: null,
      expectedNetOre: null,
      actualNetOre: null,
      rolloverOre: 0,
      status: "none",
      sourceLine: "No closed month with a saved forecast to roll over yet.",
      suggestions: [],
    };
  }

  const rolloverOre = latest.netVarianceOre;
  const status: MonthlyRolloverView["status"] =
    rolloverOre > 0 ? "surplus" : rolloverOre < 0 ? "shortfall" : "on_target";

  const suggestions: RolloverSuggestion[] = [];
  if (rolloverOre > 0) {
    const nextGoal = [...input.activeGoals]
      .filter((g) => g.kind !== "wishlist" && g.status === "active" && g.saved_ore < g.target_ore)
      .sort((a, b) => a.priority - b.priority || a.created_at.localeCompare(b.created_at))[0];
    if (nextGoal) {
      suggestions.push({
        kind: "goal",
        id: nextGoal.id,
        label: `Put toward "${nextGoal.name}"`,
        remainingOre: checkedAdd(nextGoal.target_ore, -nextGoal.saved_ore),
        reason: "Next active goal in your funding order",
      });
    }
    const topDebt = [...(input.debts ?? [])]
      .filter((d) => d.remaining_balance_ore > 0)
      .sort((a, b) => b.remaining_balance_ore - a.remaining_balance_ore)[0];
    if (topDebt) {
      suggestions.push({
        kind: "debt",
        id: topDebt.id,
        label: `Extra payment on ${topDebt.creditor}`,
        remainingOre: topDebt.remaining_balance_ore,
        reason: "Reduces remaining debt balance faster",
      });
    }
  }

  const sourceLine =
    status === "surplus"
      ? `Actual net in ${latest.yearMonth} beat the saved forecast; surplus carries into this month.`
      : status === "shortfall"
        ? `Actual net in ${latest.yearMonth} came in below the saved forecast.`
        : `Actual net in ${latest.yearMonth} matched the saved forecast.`;

  return {
    hasSourceMonth: true,
    sourceMonth: latest.yearMonth,
    expectedNetOre: latest.expectedNetOre,
    actualNetOre: latest.actualNetOre,
    rolloverOre,
    status,
    sourceLine,
    suggestions,
  };
}

export type GoalScheduleStatus = "funded" | "on_track" | "late" | "no_wanted_date" | "needs_savings_plan";

export type GoalForecastItem = {
  goal: SavingsGoal;
  fundingOrderIndex: number;
  remainingOre: number;
  pct: number;
  monthlyShareOre: number;
  monthlySharePctOfIncome: number | null;
  wantedDate: string | null;
  wantedDateLabel: string | null;
  wantedMonth: string | null;
  forecastHitMonth: string | null;
  monthsToHit: number | null;
  scheduleStatus: GoalScheduleStatus;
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
  incomeOre: number;
  rolloverOre: number;
  fundingOrderRule: string;
  trajectory: SavingsTrajectoryPoint[];
};

/**
 * Deterministic waterfall forecast by priority order (then creation date).
 * Incorporates positive rollover from the last closed month into Month 0,
 * calculates each goal's monthly share (kr & % of income), predicted achieve date,
 * and on-track / late status against the goal's wanted date.
 */
export function buildSavingsForecast(input: {
  goals: readonly SavingsGoal[];
  monthlyRateOre: number | null;
  incomeOre?: number;
  rolloverOre?: number;
  currentMonth: string;
  cashBalanceOre: number | null;
  horizonMonths?: number;
}): SavingsForecastView {
  const horizon = Math.max(6, Math.min(24, input.horizonMonths ?? 12));
  const incomeOre = input.incomeOre ?? 0;
  const rolloverOre = input.rolloverOre ?? 0;
  const positiveRollover = Math.max(0, rolloverOre);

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

  // Calculate deterministic monthly share per active goal (explicit monthly_share_ore first, else waterfall share from rate)
  const shareByGoalId = new Map<string, number>();
  let remainingPool = rate;
  for (const g of activeRaw) {
    if (g.status !== "active" || g.saved_ore >= g.target_ore) {
      shareByGoalId.set(g.id, 0);
      continue;
    }
    if (g.monthly_share_ore !== undefined && g.monthly_share_ore !== null) {
      const share = Math.min(g.monthly_share_ore, Math.max(0, checkedAdd(g.target_ore, -g.saved_ore)));
      shareByGoalId.set(g.id, share);
      remainingPool = Math.max(0, checkedAdd(remainingPool, -share));
    }
  }
  for (const g of activeRaw) {
    if (shareByGoalId.has(g.id)) continue;
    const needed = Math.max(0, checkedAdd(g.target_ore, -g.saved_ore));
    const share = Math.min(remainingPool, needed);
    shareByGoalId.set(g.id, share);
    remainingPool = Math.max(0, checkedAdd(remainingPool, -share));
  }

  // Waterfall simulation with Month-0 rollover boost + monthly rate
  const queue = activeRaw
    .filter((g) => g.status === "active" && g.saved_ore < g.target_ore)
    .map((g) => ({ id: g.id, remaining: checkedAdd(g.target_ore, -g.saved_ore) }));

  let qIdx = 0;
  if (positiveRollover > 0 && queue.length > 0) {
    let avail = positiveRollover;
    while (avail > 0 && qIdx < queue.length) {
      const cur = queue[qIdx]!;
      if (avail >= cur.remaining) {
        avail = checkedAdd(avail, -cur.remaining);
        cur.remaining = 0;
        hitByGoalId.set(cur.id, { month: input.currentMonth, months: 0 });
        qIdx++;
      } else {
        cur.remaining = checkedAdd(cur.remaining, -avail);
        avail = 0;
      }
    }
  }

  if (rate > 0) {
    for (let m = 0; m < 120 && qIdx < queue.length; m++) {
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

  const activeGoals: GoalForecastItem[] = activeRaw.map((goal, idx) => {
    const remainingOre = Math.max(0, checkedAdd(goal.target_ore, -goal.saved_ore));
    const pct = goal.target_ore > 0 ? Math.min(100, Math.round((goal.saved_ore / goal.target_ore) * 100)) : 0;
    const wantedDate = goal.wanted_date ?? goal.target_date ?? null;
    const wantedDateLabel = formatWantedDate(wantedDate, goal.wanted_precision);
    const wantedMonth = wantedDateToMonth(wantedDate);
    const monthlyShareOre = shareByGoalId.get(goal.id) ?? 0;
    const monthlySharePctOfIncome = pctOfIncome(monthlyShareOre, incomeOre);

    if (remainingOre === 0 || goal.status === "completed") {
      return {
        goal,
        fundingOrderIndex: idx + 1,
        remainingOre: 0,
        pct: 100,
        monthlyShareOre: 0,
        monthlySharePctOfIncome: pctOfIncome(0, incomeOre),
        wantedDate,
        wantedDateLabel,
        wantedMonth,
        forecastHitMonth: input.currentMonth,
        monthsToHit: 0,
        scheduleStatus: "funded",
      };
    }

    const hit = hitByGoalId.get(goal.id);
    const forecastHitMonth = hit?.month ?? null;
    const monthsToHit = hit?.months ?? null;
    let scheduleStatus: GoalScheduleStatus = "no_wanted_date";
    if (!forecastHitMonth) {
      scheduleStatus = "needs_savings_plan";
    } else if (wantedMonth) {
      scheduleStatus = forecastHitMonth <= wantedMonth ? "on_track" : "late";
    }

    return {
      goal,
      fundingOrderIndex: idx + 1,
      remainingOre,
      pct,
      monthlyShareOre,
      monthlySharePctOfIncome,
      wantedDate,
      wantedDateLabel,
      wantedMonth,
      forecastHitMonth,
      monthsToHit,
      scheduleStatus,
    };
  });

  const trajectory: SavingsTrajectoryPoint[] = [];
  for (let i = 0; i <= horizon; i++) {
    const ym = shiftMonth(input.currentMonth, i);
    // Each point is the projected end of that month, including the current month's savings.
    const cumulativeSavedOre = checkedAdd(checkedAdd(totalSavedOre, positiveRollover), (i + 1) * rate);
    const milestones = activeGoals
      .filter((item) => hitByGoalId.get(item.goal.id)?.months === i)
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
    incomeOre,
    rolloverOre,
    fundingOrderRule: GOAL_FUNDING_ORDER_RULE,
    trajectory,
  };
}

export type BudgetPart = {
  key: "income" | "rent" | "fixed" | "debt" | "family" | "everyday" | "savings";
  label: string;
  amountOre: number;
  pctOfIncome: number | null;
  source: string;
};

export type BudgetCategoryProgress = {
  categoryKey: string;
  label: string;
  budgetedOre: number;
  pctOfIncome: number | null;
  spentOre: number;
  remainingOre: number;
  pct: number;
  status: "ok" | "close" | "over" | "unbudgeted";
  note: string | null;
};

export type MonthlyBudgetView = {
  month: string;
  hasBudget: boolean;
  /** @deprecated alias kept for backwards compatibility with earlier callers */
  hasBaseline: boolean;
  budgetMonth: string | null;
  isExactMonth: boolean;
  incomeOre: number;
  rentOre: number;
  fixedBillsOre: number;
  debtRepaymentsOre: number;
  familyRepaymentsOre: number;
  plannedSavingsOre: number;
  everydayBudgetOre: number;
  totalPlannedOutOre: number;
  unallocatedOre: number;
  parts: BudgetPart[];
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
 * Single source of truth for the monthly budget, everyday safe-to-spend,
 * % of income per bucket, plain-language source lines, and live Spending actuals.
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
  const budget = selectBudgetForMonth(input.budgets, input.month);
  const currentMonth = input.today.slice(0, 7);
  const isCurrentMonth = input.month === currentMonth;
  const isPastMonth = input.month < currentMonth;
  const totalDays = daysInMonth(Number(input.month.slice(0, 4)), Number(input.month.slice(5, 7)));
  const elapsedDays = isCurrentMonth ? Number(input.today.slice(8)) : isPastMonth ? totalDays : 0;
  const remainingDays = isCurrentMonth ? Math.max(1, totalDays - elapsedDays + 1) : isPastMonth ? 0 : totalDays;

  const extraSavings = input.extraSavingsOre ?? 0;
  const extraDebt = input.extraDebtOre ?? 0;

  const incomeOre = budget?.income_ore ?? 0;
  const rentOre = budget?.rent_ore ?? 0;
  const fixedBillsOre = budget?.fixed_bills_ore ?? 0;
  const debtRepaymentsOre = checkedAdd(budget?.debt_repayments_ore ?? 0, extraDebt);
  const familyRepaymentsOre = budget?.family_repayments_ore ?? 0;
  const plannedSavingsOre = checkedAdd(budget?.planned_savings_ore ?? 0, extraSavings);
  const everydayBudgetOre = budget
    ? Math.max(0, checkedAdd(budget.everyday_budget_ore, -(extraSavings + extraDebt)))
    : 0;

  const totalPlannedOutOre = checkedAdd(
    checkedAdd(checkedAdd(rentOre, fixedBillsOre), checkedAdd(debtRepaymentsOre, familyRepaymentsOre)),
    checkedAdd(plannedSavingsOre, everydayBudgetOre),
  );
  const unallocatedOre = checkedAdd(incomeOre, -totalPlannedOutOre);

  const spentEverydayOre = input.spending.groups.find((g) => g.name === "Everyday")?.amountOre ?? 0;
  const remainingEverydayOre = checkedAdd(everydayBudgetOre, -spentEverydayOre);

  const safePerDayOre = remainingDays > 0 ? Math.round(remainingEverydayOre / remainingDays) : 0;
  const daysThisWeek = Math.min(7, remainingDays);
  const safeThisWeekOre = remainingDays > 0 ? Math.round((remainingEverydayOre / remainingDays) * daysThisWeek) : 0;

  const originTag = budget ? (budget.year_month === input.month ? `From ${input.month} budget` : `Carried from ${budget.year_month} budget`) : "Not recorded yet";

  const parts: BudgetPart[] = [
    { key: "income", label: "Income", amountOre: incomeOre, pctOfIncome: incomeOre > 0 ? 100 : null, source: originTag },
    { key: "rent", label: "Rent", amountOre: rentOre, pctOfIncome: pctOfIncome(rentOre, incomeOre), source: "Recorded monthly rent" },
    { key: "fixed", label: "Fixed bills", amountOre: fixedBillsOre, pctOfIncome: pctOfIncome(fixedBillsOre, incomeOre), source: "Recurring bills & subscriptions" },
    { key: "debt", label: "Scheduled debts", amountOre: debtRepaymentsOre, pctOfIncome: pctOfIncome(debtRepaymentsOre, incomeOre), source: extraDebt !== 0 ? "Monthly debt plan + your adjustment" : "Monthly debt plan" },
    { key: "family", label: "Family repayments", amountOre: familyRepaymentsOre, pctOfIncome: pctOfIncome(familyRepaymentsOre, incomeOre), source: "Planned family loan repayments" },
    { key: "everyday", label: "Everyday spending", amountOre: everydayBudgetOre, pctOfIncome: pctOfIncome(everydayBudgetOre, incomeOre), source: "Everyday spending only, excludes savings set aside · live reviewed Spending" },
    { key: "savings", label: "Savings", amountOre: plannedSavingsOre, pctOfIncome: pctOfIncome(plannedSavingsOre, incomeOre), source: extraSavings !== 0 ? "Set aside; stays in your account · includes your adjustment" : "Set aside; stays in your account" },
  ];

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
      pctOfIncome: pctOfIncome(target.target_ore, incomeOre),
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
      pctOfIncome: null,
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
    hasBudget: !!budget,
    hasBaseline: !!budget,
    budgetMonth: budget?.year_month ?? null,
    isExactMonth: budget?.year_month === input.month,
    incomeOre,
    rentOre,
    fixedBillsOre,
    debtRepaymentsOre,
    familyRepaymentsOre,
    plannedSavingsOre,
    everydayBudgetOre,
    totalPlannedOutOre,
    unallocatedOre,
    parts,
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
    note: budget?.note ?? null,
    rationale: budget?.rationale ?? null,
  };
}

/** One rolling projection shared by Home, both Forecast views and the CLI. */
export function buildWorkspaceRollingBalance(
  snapshot: FinanceSnapshot,
  today: string,
  extras?: WorkspaceExtras,
  monthCount = 12,
): Rolling12MonthBalance {
  const currentMonth = today.slice(0, 7);
  const judgements = workspaceJudgements(extras ?? { ...EMPTY_WORKSPACE_EXTRAS, plans: snapshot.workspacePlans ?? [] }, currentMonth);
  const expectedVsActual = buildExpectedVsActual({
    snapshot, judgements, currentMonth,
    snapshots: snapshot.forecastMonthlySnapshots ?? [],
    monthCount: 6,
  });
  const rollover = computeMonthlyRollover({
    expectedVsActual, currentMonth,
    activeGoals: snapshot.savingsGoals ?? [],
    debts: snapshot.debts,
  });
  return buildRolling12MonthBalance({
    startMonth: currentMonth,
    startBalanceOre: planningBalance(snapshot, today)?.amount_ore ?? null,
    plans: snapshot.forecastMonthlyPlans ?? [],
    budgets: snapshot.monthlyBudgets ?? [],
    rolloverOre: rollover.rolloverOre,
    monthCount,
  });
}
