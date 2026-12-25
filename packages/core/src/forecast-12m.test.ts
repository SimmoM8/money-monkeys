import { describe, expect, it } from "vitest";
import type { ForecastMonthlyPlan, ForecastMonthlySnapshot } from "./database";
import type { FinanceSnapshot } from "./finance-repository";
import { EMPTY_WORKSPACE_EXTRAS, workspaceJudgements } from "./redesign-model";
import { buildExpectedVsActual, buildRolling12MonthBalance } from "./forecast-12m";

const meta = { user_id: "u1", created_at: "2026-12-25T00:00:00Z", updated_at: "2026-12-25T00:00:00Z", created_by: "grok" as const };
const plan = (ym: string, inOre: number, outOre: number, note: string | null = null): ForecastMonthlyPlan => ({
  ...meta,
  id: "p-" + ym,
  year_month: ym,
  expected_in_ore: inOre,
  expected_out_ore: outOre,
  breakdown: null,
  note,
  rationale: "Synthetic monthly plan",
});
const snap = (ym: string, inOre: number, outOre: number): ForecastMonthlySnapshot => ({
  ...meta,
  id: "s-" + ym,
  year_month: ym,
  expected_in_ore: inOre,
  expected_out_ore: outOre,
  expected_net_ore: inOre - outOre,
  expected_start_balance_ore: null,
  expected_end_balance_ore: null,
  locked_at: "2026-11-01T00:00:00Z",
  note: "Locked baseline",
  rationale: "Synthetic snapshot",
});

const emptySnapshot: FinanceSnapshot = {
  bills: [],
  transactions: [],
  obligationLines: [],
  categories: [{ id: "c1", user_id: "u1", created_at: meta.created_at, updated_at: meta.updated_at, key: "groceries", name: "Groceries", kind: "expense", metadata: null }],
  subscriptions: [],
  debts: [],
  income: [],
  balance: null,
};

describe("v2.13 rolling 12-month balance & Expected vs Actual", () => {
  it("rolls ending balance forward across months, handles negative carryover, and flags missing plans", () => {
    const result = buildRolling12MonthBalance({
      startMonth: "2027-01",
      startBalanceOre: 500000,
      plans: [
        plan("2027-01", 2000000, 2700000, "Heavy January bills"),
        plan("2027-02", 2500000, 1800000, "Recovery month"),
      ],
      monthCount: 4,
    });

    expect(result.recordedCount).toBe(2);
    expect(result.missingCount).toBe(2);
    expect(result.negativeMonths).toEqual(["2027-01"]);
    expect(result.lowestEndBalanceOre).toBe(-200000);
    expect(result.lowestMonth).toBe("2027-01");
    expect(result.months.map((m) => ({ ym: m.yearMonth, recorded: m.recorded, start: m.startBalanceOre, net: m.netOre, end: m.endBalanceOre }))).toEqual([
      { ym: "2027-01", recorded: true, start: 500000, net: -700000, end: -200000 },
      { ym: "2027-02", recorded: true, start: -200000, net: 700000, end: 500000 },
      { ym: "2027-03", recorded: false, start: 500000, net: null, end: 500000 },
      { ym: "2027-04", recorded: false, start: 500000, net: null, end: 500000 },
    ]);
    expect(result.endBalanceOre).toBe(500000);
    expect(result.totalNetOre).toBe(0);
  });

  it("compares locked baselines against actuals, computing surplus and shortfall without fabricating missing months", () => {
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
      counterparty: "Shop",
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
    const snapshot: FinanceSnapshot = {
      ...emptySnapshot,
      transactions: [
        // 2026-10: Actual In 20 000, Actual Out 15 000 -> Actual Net +5 000 vs Expected Net +2 000 -> Saved +3 000
        { ...txBase, id: "t1", description: "Salary", amount_ore: 2000000, direction: "income", category: "salary", transaction_date: "2026-10-25", accounting_role: "income" },
        { ...txBase, id: "t2", description: "Food", amount_ore: 1500000, direction: "expense", category: "groceries", transaction_date: "2026-10-12" },
        // 2026-11: Actual In 20 000, Actual Out 22 000 -> Actual Net -2 000 vs Expected Net +1 000 -> Shortfall -3 000
        { ...txBase, id: "t3", description: "Salary", amount_ore: 2000000, direction: "income", category: "salary", transaction_date: "2026-11-25", accounting_role: "income" },
        { ...txBase, id: "t4", description: "Food", amount_ore: 2200000, direction: "expense", category: "groceries", transaction_date: "2026-11-12" },
      ],
    };
    const judgements = workspaceJudgements({
      ...EMPTY_WORKSPACE_EXTRAS,
      plans: [{ id: "wp", period: "workspace", author: "grok", updated_at: meta.updated_at, version: 1, payload: { groups: { groceries: { group: "Everyday", rationale: "Food" } } } }],
    });

    const res = buildExpectedVsActual({
      snapshot,
      judgements,
      currentMonth: "2026-12",
      snapshots: [snap("2026-10", 2000000, 1800000), snap("2026-11", 2000000, 1900000)],
      monthCount: 3,
    });

    expect(res.lockedCount).toBe(2);
    expect(res.missingBaselineCount).toBe(1);
    expect(res.surplusMonths).toBe(1);
    expect(res.shortfallMonths).toBe(1);
    expect(res.totalNetVarianceOre).toBe(0);

    const sep = res.months.find((m) => m.yearMonth === "2026-09")!;
    expect(sep.hasBaseline).toBe(false);
    expect(sep.netVarianceOre).toBeNull();

    const oct = res.months.find((m) => m.yearMonth === "2026-10")!;
    expect(oct.actualNetOre).toBe(500000);
    expect(oct.expectedNetOre).toBe(200000);
    expect(oct.netVarianceOre).toBe(300000);

    const nov = res.months.find((m) => m.yearMonth === "2026-11")!;
    expect(nov.actualNetOre).toBe(-200000);
    expect(nov.expectedNetOre).toBe(100000);
    expect(nov.netVarianceOre).toBe(-300000);
  });
});
