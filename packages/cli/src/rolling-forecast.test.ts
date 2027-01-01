import { describe, expect, it, vi } from "vitest";
import type { FinanceRepository, FinanceSnapshot, MoneyMonkeysClient } from "@money-monkeys/core";

const state = vi.hoisted(() => ({ snapshot: null as unknown }));
vi.mock("@money-monkeys/core", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@money-monkeys/core")>();
  return {
    ...actual,
    createFinanceRepository: (client: MoneyMonkeysClient, userId: string) =>
      client === mockClient ? { load: async () => state.snapshot } : actual.createFinanceRepository(client, userId),
    createDataAccess: (client: MoneyMonkeysClient, userId: string) =>
      client === mockClient
        ? { read: async (table: string) => table === "forecast_monthly_plans" ? (state.snapshot as FinanceSnapshot).forecastMonthlyPlans ?? [] : [] }
        : actual.createDataAccess(client, userId),
  };
});
const mockClient = vi.hoisted(() => ({}) as MoneyMonkeysClient);

import { buildWorkspaceRollingBalance, type Rolling12MonthBalance } from "@money-monkeys/core";
import { executeV2, parseV2 } from "./v2";
import { executeFinance } from "./commands";
import { renderResult } from "./output";

describe("CLI rolling forecast", () => {
  it("uses the same budget and keeps savings in the account as the shared page projection", async () => {
    const snapshot = {
      bills: [], transactions: [], obligationLines: [], categories: [], subscriptions: [], debts: [], income: [],
      balance: { user_id: "u", amount_ore: 4313548, as_of: "2027-01-01T00:00:00Z" },
      monthlyBudgets: [{ id: "b", year_month: "2027-01", income_ore: 3205700, rent_ore: 861900, fixed_bills_ore: 498916, debt_repayments_ore: 374841, family_repayments_ore: 500000, planned_savings_ore: 358537, everyday_budget_ore: 611506, note: null, rationale: "Budget" }],
      forecastMonthlyPlans: [{ id: "p", year_month: "2027-01", expected_in_ore: 3205700, expected_out_ore: 2844263 }],
      forecastMonthlySnapshots: [], savingsGoals: [], workspacePlans: [],
    } as unknown as FinanceSnapshot;
    state.snapshot = snapshot;
    const expected = buildWorkspaceRollingBalance(snapshot, "2027-01-01");
    const listed = await executeV2(parseV2(["forecast-plan", "list"])!, mockClient, "u", "2027-01-01") as { rolling: Rolling12MonthBalance };
    expect(listed.rolling).toEqual(expected);
    expect(listed.rolling.months[0]).toMatchObject({ source: "budget", expectedOutOre: 2847163, plannedSavingsOre: 358537, endBalanceOre: 4672085 });

    const repository = { load: async () => snapshot } as unknown as FinanceRepository;
    const forecast = await executeFinance({ kind: "forecast", months: 12 }, repository, "2027-01-01");
    expect(forecast.kind === "forecast" && forecast.data.rolling).toEqual(expected);
    expect(renderResult(forecast, false)).toContain("Savings set aside");
  });
});
