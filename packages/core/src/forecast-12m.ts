import type { ForecastMonthlyPlan, ForecastMonthlySnapshot } from "./database";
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
 * Uses only explicit accountant-recorded monthly plans; unrecorded months carry
 * the previous balance forward without inventing figures and are clearly flagged.
 */
export function buildRolling12MonthBalance(input: {
  startMonth: string;
  startBalanceOre: number | null;
  plans: readonly ForecastMonthlyPlan[];
  monthCount?: number;
}): Rolling12MonthBalance {
  const count = Math.max(1, Math.min(24, input.monthCount ?? 12));
  const byMonth = new Map<string, ForecastMonthlyPlan>();
  for (const plan of input.plans) {
    byMonth.set(plan.year_month, plan);
  }

  const months: RollingBalanceMonth[] = [];
  let running = input.startBalanceOre;
  let recordedCount = 0;
  let totalInOre = 0;
  let totalOutOre = 0;
  let lowestEndBalanceOre: number | null = null;
  let lowestMonth: string | null = null;
  const negativeMonths: string[] = [];

  for (let i = 0; i < count; i++) {
    const yearMonth = shiftMonth(input.startMonth, i);
    const plan = byMonth.get(yearMonth);
    const startBalanceOre = running;

    if (plan) {
      recordedCount++;
      const expectedInOre = plan.expected_in_ore;
      const expectedOutOre = plan.expected_out_ore;
      const netOre = checkedAdd(expectedInOre, -expectedOutOre);
      const endBalanceOre = startBalanceOre !== null ? checkedAdd(startBalanceOre, netOre) : null;
      running = endBalanceOre;
      totalInOre = checkedAdd(totalInOre, expectedInOre);
      totalOutOre = checkedAdd(totalOutOre, expectedOutOre);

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
        netOre,
        endBalanceOre,
        note: plan.note ?? null,
        rationale: plan.rationale,
        updatedAt: plan.updated_at,
      });
    } else {
      months.push({
        yearMonth,
        recorded: false,
        startBalanceOre,
        expectedInOre: null,
        expectedOutOre: null,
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
