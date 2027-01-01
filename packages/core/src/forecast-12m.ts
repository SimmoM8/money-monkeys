import type { ForecastMonthlyPlan, ForecastMonthlySnapshot, MonthlyBudget } from "./database";
import type { FinanceSnapshot } from "./finance-repository";
import { shiftMonth } from "./dates";
import { checkedAdd } from "./money";
import { sumOre, workspaceSpending, type WorkspaceJudgements } from "./redesign-model";

export type RollingBalanceMonth = {
  yearMonth: string;
  recorded: boolean;
  startBalanceOre: number | null;
  expectedInOre: number | null;
  expectedOutOre: number | null;
  plannedSavingsOre: number;
  cumulativeSavingsOre?: number;
  endBalanceExcludingSavingsOre?: number | null;
  source: "budget" | "plan" | "missing";
  netOre: number | null;
  endBalanceOre: number | null;
  note: string | null;
  rationale: string | null;
  updatedAt: string | null;
};

export type Rolling12MonthBalance = {
  startMonth: string;
  months: RollingBalanceMonth[];
  recordedCount: number;
  missingCount: number;
  startBalanceOre: number | null;
  endBalanceOre: number | null;
  totalInOre: number;
  totalOutOre: number;
  totalNetOre: number;
  lowestEndBalanceOre: number | null;
  lowestMonth: string | null;
  negativeMonths: string[];
};

/**
 * Deterministic rolling 12-month balance model.
 * Uses explicit monthly budgets first, then recorded forecast plans. Planned savings
 * remain in the projected account balance and are reported separately as set aside.
 * Unrecorded months carry the previous balance forward.
 */
export function buildRolling12MonthBalance(input: {
  startMonth: string;
  startBalanceOre: number | null;
  plans: readonly ForecastMonthlyPlan[];
  budgets?: readonly MonthlyBudget[];
  rolloverOre?: number;
  monthCount?: number;
}): Rolling12MonthBalance {
  const count = Math.max(1, Math.min(24, input.monthCount ?? 12));
  const byMonth = new Map<string, ForecastMonthlyPlan>();
  for (const plan of input.plans) {
    byMonth.set(plan.year_month, plan);
  }
  const budgetByMonth = new Map<string, MonthlyBudget>();
  for (const b of input.budgets ?? []) {
    budgetByMonth.set(b.year_month, b);
  }
  const latestBudgetBefore = (ym: string): MonthlyBudget | null => {
    const exact = budgetByMonth.get(ym);
    if (exact) return exact;
    const prior = [...budgetByMonth.values()].filter((b) => b.year_month <= ym).sort((a, b) => b.year_month.localeCompare(a.year_month))[0];
    return prior ?? null;
  };

  const months: RollingBalanceMonth[] = [];
  let running = input.startBalanceOre !== null && input.rolloverOre ? checkedAdd(input.startBalanceOre, input.rolloverOre) : input.startBalanceOre;
  let recordedCount = 0;
  let totalInOre = 0;
  let totalOutOre = 0;
  let cumulativeSavingsOre = 0;
  let lowestEndBalanceOre: number | null = null;
  let lowestMonth: string | null = null;
  const negativeMonths: string[] = [];

  for (let i = 0; i < count; i++) {
    const yearMonth = shiftMonth(input.startMonth, i);
    const exactBudget = budgetByMonth.get(yearMonth);
    const plan = byMonth.get(yearMonth);
    const fallbackBudget = !exactBudget && !plan ? latestBudgetBefore(yearMonth) : null;
    const budget = exactBudget ?? fallbackBudget;
    const startBalanceOre = running;

    if (budget || plan) {
      recordedCount++;
      const useBudget = !!exactBudget || (!plan && !!fallbackBudget);
      const plannedSavingsOre = useBudget && budget ? budget.planned_savings_ore : 0;
      const expectedInOre = useBudget && budget ? budget.income_ore : plan!.expected_in_ore;
      const expectedOutOre = useBudget && budget
        ? checkedAdd(
            checkedAdd(checkedAdd(budget.rent_ore ?? 0, budget.fixed_bills_ore), checkedAdd(budget.debt_repayments_ore, budget.family_repayments_ore ?? 0)),
            budget.everyday_budget_ore,
          )
        : plan!.expected_out_ore;
      const source: "budget" | "plan" = useBudget ? "budget" : "plan";
      const noteVal = useBudget && budget ? budget.note : plan!.note;
      const ratVal = useBudget && budget ? budget.rationale : plan!.rationale;
      const updVal = useBudget && budget ? budget.updated_at : plan!.updated_at;
      const netOre = checkedAdd(expectedInOre, -expectedOutOre);
      const endBalanceOre = startBalanceOre !== null ? checkedAdd(startBalanceOre, netOre) : null;
      running = endBalanceOre;
      totalInOre = checkedAdd(totalInOre, expectedInOre);
      totalOutOre = checkedAdd(totalOutOre, expectedOutOre);
      cumulativeSavingsOre = checkedAdd(cumulativeSavingsOre, plannedSavingsOre);

      if (endBalanceOre !== null) {
        if (lowestEndBalanceOre === null || endBalanceOre < lowestEndBalanceOre) {
          lowestEndBalanceOre = endBalanceOre;
          lowestMonth = yearMonth;
        }
        if (endBalanceOre < 0) negativeMonths.push(yearMonth);
      }

      months.push({
        yearMonth,
        recorded: true,
        startBalanceOre,
        expectedInOre,
        expectedOutOre,
        plannedSavingsOre,
        cumulativeSavingsOre,
        endBalanceExcludingSavingsOre: endBalanceOre === null ? null : checkedAdd(endBalanceOre, -cumulativeSavingsOre),
        source,
        netOre,
        endBalanceOre,
        note: noteVal ?? null,
        rationale: ratVal,
        updatedAt: updVal,
      });
    } else {
      months.push({
        yearMonth,
        recorded: false,
        startBalanceOre,
        expectedInOre: null,
        expectedOutOre: null,
        plannedSavingsOre: 0,
        cumulativeSavingsOre,
        endBalanceExcludingSavingsOre: running === null ? null : checkedAdd(running, -cumulativeSavingsOre),
        source: "missing",
        netOre: null,
        endBalanceOre: running,
        note: null,
        rationale: null,
        updatedAt: null,
      });
    }
  }

  return {
    startMonth: input.startMonth,
    months,
    recordedCount,
    missingCount: count - recordedCount,
    startBalanceOre: input.startBalanceOre,
    endBalanceOre: running,
    totalInOre,
    totalOutOre,
    totalNetOre: checkedAdd(totalInOre, -totalOutOre),
    lowestEndBalanceOre,
    lowestMonth,
    negativeMonths,
  };
}

export type ExpectedVsActualMonth = {
  yearMonth: string;
  hasBaseline: boolean;
  expectedInOre: number | null;
  expectedOutOre: number | null;
  expectedNetOre: number | null;
  expectedEndBalanceOre: number | null;
  lockedAt: string | null;
  note: string | null;
  rationale: string | null;
  actualInOre: number;
  actualOutOre: number;
  actualNetOre: number;
  unresolvedCount: number;
  inVarianceOre: number | null;
  outVarianceOre: number | null;
  netVarianceOre: number | null;
};

export type ExpectedVsActualSummary = {
  months: ExpectedVsActualMonth[];
  lockedCount: number;
  missingBaselineCount: number;
  totalNetVarianceOre: number;
  surplusMonths: number;
  shortfallMonths: number;
  avgActualNetOre: number;
};

/**
 * Deterministic Expected vs. Actual comparison for completed months (< currentMonth).
 * Compares locked baseline snapshots against reviewed actual cash flow from workspaceSpending.
 * Months without a locked snapshot are marked hasBaseline: false and never fabricated.
 */
export function buildExpectedVsActual(input: {
  snapshot: FinanceSnapshot;
  judgements: WorkspaceJudgements;
  currentMonth: string;
  snapshots: readonly ForecastMonthlySnapshot[];
  monthCount?: number;
}): ExpectedVsActualSummary {
  const count = Math.max(1, Math.min(12, input.monthCount ?? 6));
  const byMonth = new Map<string, ForecastMonthlySnapshot>();
  for (const s of input.snapshots) {
    if (s.year_month < input.currentMonth) byMonth.set(s.year_month, s);
  }

  const baseMonths = Array.from({ length: count }, (_, i) => shiftMonth(input.currentMonth, -(count - i)));
  const extraLocked = [...byMonth.keys()].filter((ym) => !baseMonths.includes(ym));
  const allMonths = [...new Set([...extraLocked, ...baseMonths])].sort().slice(-12);

  let lockedCount = 0;
  let totalNetVarianceOre = 0;
  let surplusMonths = 0;
  let shortfallMonths = 0;

  const months: ExpectedVsActualMonth[] = allMonths.map((yearMonth) => {
    const actual = workspaceSpending(input.snapshot, yearMonth, input.judgements);
    const actualInOre = actual.inOre;
    const actualOutOre = actual.outOre;
    const actualNetOre = checkedAdd(actualInOre, -actualOutOre);
    const snap = byMonth.get(yearMonth);

    if (snap) {
      lockedCount++;
      const expectedInOre = snap.expected_in_ore;
      const expectedOutOre = snap.expected_out_ore;
      const expectedNetOre = snap.expected_net_ore;
      const inVarianceOre = checkedAdd(actualInOre, -expectedInOre);
      const outVarianceOre = checkedAdd(expectedOutOre, -actualOutOre);
      const netVarianceOre = checkedAdd(actualNetOre, -expectedNetOre);
      totalNetVarianceOre = checkedAdd(totalNetVarianceOre, netVarianceOre);
      if (netVarianceOre >= 0) surplusMonths++;
      else shortfallMonths++;

      return {
        yearMonth,
        hasBaseline: true,
        expectedInOre,
        expectedOutOre,
        expectedNetOre,
        expectedEndBalanceOre: snap.expected_end_balance_ore ?? null,
        lockedAt: snap.locked_at,
        note: snap.note ?? null,
        rationale: snap.rationale,
        actualInOre,
        actualOutOre,
        actualNetOre,
        unresolvedCount: actual.unresolvedCount,
        inVarianceOre,
        outVarianceOre,
        netVarianceOre,
      };
    }

    return {
      yearMonth,
      hasBaseline: false,
      expectedInOre: null,
      expectedOutOre: null,
      expectedNetOre: null,
      expectedEndBalanceOre: null,
      lockedAt: null,
      note: null,
      rationale: null,
      actualInOre,
      actualOutOre,
      actualNetOre,
      unresolvedCount: actual.unresolvedCount,
      inVarianceOre: null,
      outVarianceOre: null,
      netVarianceOre: null,
    };
  });

  const avgActualNetOre = months.length ? Math.round(sumOre(months.map((m) => m.actualNetOre)) / months.length) : 0;

  return {
    months,
    lockedCount,
    missingBaselineCount: months.length - lockedCount,
    totalNetVarianceOre,
    surplusMonths,
    shortfallMonths,
    avgActualNetOre,
  };
}
