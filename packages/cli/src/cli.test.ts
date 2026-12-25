import { describe, expect, it, vi } from "vitest";
import type { Bill, Transaction, FinanceRepository } from "@money-monkeys/core";
import { parseArgs } from "./args";
import { executeFinance } from "./commands";
import { renderResult, renderError, table } from "./output";

const billId = "00000000-0000-4000-8000-000000000001";
const transactionId = "00000000-0000-4000-8000-000000000002";
const base = {
  user_id: "synthetic-owner", category: "other", notes: null,
  created_at: "2026-01-01T00:00:00Z", updated_at: "2026-01-01T00:00:00Z",
};
const bill: Bill = { ...base, id: billId, title: "Synthetic bill", amount_ore: 12000,
  due_date: "2026-02-28", recurrence: "none", status: "pending" };
const tx: Transaction = { ...base, id: transactionId, description: "Synthetic income", amount_ore: 30000,
  direction: "income", transaction_date: "2026-02-02", bill_id: null, occurrence_date: null };

function mockRepository(bills: Bill[] = [bill], transactions: Transaction[] = [tx]) {
  return {
    load: vi.fn<FinanceRepository["load"]>().mockResolvedValue({ bills, transactions, obligationLines:[], categories: [], subscriptions: [], debts: [], income: [], balance: null }),
    loadBalance: vi.fn<FinanceRepository["loadBalance"]>().mockResolvedValue(null),
    setBalance: vi.fn<FinanceRepository["setBalance"]>().mockImplementation(async (amount_ore) => ({ user_id: "synthetic-owner", amount_ore, as_of: "2026-02-25T10:00:00Z" })),
    loadCatalog: vi.fn<FinanceRepository["loadCatalog"]>().mockResolvedValue({ categories: [], subscriptions: [], debts: [], income: [] }),
    saveCatalog: vi.fn<FinanceRepository["saveCatalog"]>().mockResolvedValue(billId),
    deleteCatalog: vi.fn<FinanceRepository["deleteCatalog"]>().mockResolvedValue(undefined),
    addBill: vi.fn<FinanceRepository["addBill"]>().mockResolvedValue(undefined),
    updateBill: vi.fn<FinanceRepository["updateBill"]>().mockResolvedValue(undefined),
    deleteBill: vi.fn<FinanceRepository["deleteBill"]>().mockResolvedValue(undefined),
    addTransaction: vi.fn<FinanceRepository["addTransaction"]>().mockResolvedValue(undefined),
    updateTransaction: vi.fn<FinanceRepository["updateTransaction"]>().mockResolvedValue(undefined),
    deleteTransaction: vi.fn<FinanceRepository["deleteTransaction"]>().mockResolvedValue(undefined),
    recordPayment: vi.fn<FinanceRepository["recordPayment"]>().mockResolvedValue(undefined),
    markUnpaid: vi.fn<FinanceRepository["markUnpaid"]>().mockResolvedValue(undefined),
    saveSavingsGoal: vi.fn<FinanceRepository["saveSavingsGoal"]>().mockResolvedValue({}),
    deleteSavingsGoal: vi.fn<FinanceRepository["deleteSavingsGoal"]>().mockResolvedValue({}),
    reorderSavingsGoals: vi.fn<FinanceRepository["reorderSavingsGoals"]>().mockResolvedValue({}),
    saveMonthlyBudget: vi.fn<FinanceRepository["saveMonthlyBudget"]>().mockResolvedValue({}),
    saveBudgetCategoryTarget: vi.fn<FinanceRepository["saveBudgetCategoryTarget"]>().mockResolvedValue({}),
  } satisfies FinanceRepository;
}

describe("CLI arguments", () => {
  it("allows JSON before or after a command", () => {
    expect(parseArgs(["--json", "overview"])).toEqual(parseArgs(["overview", "--json"]));
    expect(parseArgs([]).command.kind).toBe("help");
  });
  it("parses SEK and dates into the schema format", () => {
    expect(parseArgs(["bills", "add", "--title", "Synthetic", "--amount", "12,34", "--due", "2026-02-28"]).command)
      .toMatchObject({ kind: "bills-add", input: { title: "Synthetic", amount_ore: 1234, due_date: "2026-02-28", recurrence: "none" } });
  });
  it("accepts explicitly requested stdin/env refresh-token mode but never a token value", () => {
    expect(parseArgs(["login", "--refresh-token"]).command).toEqual({ kind: "login", refreshToken: true });
    expect(() => parseArgs(["login", "--refresh-token", "synthetic-token"])).toThrow();
    expect(() => parseArgs(["login", "--refresh-token=synthetic-token"])).toThrow();
    expect(() => parseArgs(["login", "--password", "synthetic-password"])).toThrow();
  });
  it.each([
    ["bills", "add", "--title", "Synthetic", "--amount", "1.001", "--due", "2026-02-28"],
    ["bills", "add", "--title", "Synthetic", "--amount", "1", "--due", "2026-02-30"],
    ["bills", "update", "--id", billId, "--status", "paid"],
    ["bills", "update", "--id", billId],
    ["bills", "update", "--id", "invalid", "--title", "Synthetic"],
    ["bills", "delete", "--id", billId],
    ["tx", "list", "--month", "2026-13"],
    ["overview", "--sql", "select 1"],
    ["overview", "--json", "--json"],
    ["tx", "list", "--month", "2026-02", "--month", "2026-03"],
  ])("rejects invalid input %j", (...argv) => {
    expect(() => parseArgs(argv)).toThrow();
  });
  it("requires a complete linked expense", () => {
    const input = ["tx", "add", "--description", "Synthetic", "--amount", "1", "--date", "2026-02-28"];
    expect(() => parseArgs([...input, "--direction", "expense", "--bill-id", billId])).toThrow();
    expect(() => parseArgs([...input, "--direction", "income", "--bill-id", billId, "--occurrence-date", "2026-02-28"])).toThrow();
    expect(parseArgs([...input, "--direction", "expense", "--bill-id", billId, "--occurrence-date", "2026-02-28"]).command)
      .toMatchObject({ kind: "tx-add", input: { bill_id: billId, occurrence_date: "2026-02-28" } });
  });
});

describe("finance dispatch and output (mock repository)", () => {
  it("formats the real shared overview as JSON and human-readable text", async () => {
    const repo = mockRepository();
    const result = await executeFinance({ kind: "overview" }, repo, "2026-02-25");
    expect(JSON.parse(renderResult(result, true))).toMatchObject({
      ok: true, command: "overview", data: { month: "2026-02", stillToPayOre: 12000,
        summary: { incomeOre: 30000, expenseOre: 0, netOre: 30000 } },
    });
    expect(renderResult(result, false)).toContain("300,00 kr");
    expect(renderResult(result, false)).toContain("Synthetic bill");
  });
  it("lists schedules and actual monthly transactions", async () => {
    const repo = mockRepository();
    const bills = await executeFinance({ kind: "bills-list" }, repo, "2026-02-25");
    expect(renderResult(bills, false)).toContain("Bill schedules");
    expect(JSON.parse(renderResult(bills, true)).data.bills[0].id).toBe(billId);
    const rows = await executeFinance({ kind: "tx-list", month: "2026-03" }, repo, "2026-02-25");
    expect(renderResult(rows, false)).toBe("No transactions.");
    expect(JSON.parse(renderResult(rows, true)).data).toEqual([]);
  });
  it("adds records with explicit IDs for safe acceptance cleanup", async () => {
    const repo = mockRepository();
    const result = await executeFinance({ kind: "bills-add", input: { title: "Synthetic", amount_ore: 100, due_date: "2026-02-28" } }, repo, "2026-02-25");
    expect(repo.addBill).toHaveBeenCalledWith({ id: result.data && "id" in result.data ? result.data.id : "", title: "Synthetic", amount_ore: 100, due_date: "2026-02-28" });
    const added = await executeFinance({ kind: "tx-add", input: { description: "Synthetic", amount_ore: 100, direction: "income", transaction_date: "2026-02-25" } }, repo, "2026-02-25");
    expect(repo.addTransaction).toHaveBeenCalledWith(expect.objectContaining({ id: expect.any(String), direction: "income" }));
    expect(JSON.parse(renderResult(added, true)).data.id).toBeTruthy();
  });
  it("updates owned records and rejects core deletes", async () => {
    const repo = mockRepository();
    await executeFinance({ kind: "bills-update", id: billId, input: { title: "Changed" } }, repo, "2026-02-25");
    expect(repo.updateBill).toHaveBeenCalledWith(bill, { title: "Changed" });
    await expect(executeFinance({ kind: "tx-delete", id: transactionId }, repo, "2026-02-25")).rejects.toThrow("Core finance deletion");
    await expect(executeFinance({ kind: "bills-delete", id: billId }, repo, "2026-02-25")).rejects.toThrow("Core finance deletion");
    expect(() => parseArgs(["bills","delete","--id",billId,"--yes"])).toThrow("Core finance deletion");
    expect(repo.deleteTransaction).not.toHaveBeenCalled();
    expect(repo.deleteBill).not.toHaveBeenCalled();
  });
  it("routes linked expenses through occurrence-aware payment recording", async () => {
    const repo = mockRepository();
    const result = await executeFinance({ kind: "tx-add", input: {
      description: "Synthetic payment", amount_ore: 100, direction: "expense", transaction_date: "2026-03-01",
      bill_id: billId, occurrence_date: "2026-02-28",
    } }, repo, "2026-02-25");
    expect(repo.recordPayment).toHaveBeenCalledWith(expect.objectContaining({ dueDate: "2026-02-28" }), 100, "2026-03-01",
      expect.objectContaining({ id: expect.any(String), description: "Synthetic payment" }));
    expect(repo.addTransaction).not.toHaveBeenCalled();
    expect(JSON.parse(renderResult(result, true)).data.id).toBeTruthy();
  });
  it("neutralises control characters in terminal output and formats errors", () => {
    expect(table(["Title"], [["x\u001b[31m\n"]])).not.toContain("\u001b");
    expect(JSON.parse(renderError("Invalid input.", true))).toEqual({ ok: false, error: "Invalid input." });
    expect(renderError("Invalid input.", false)).toBe("Error: Invalid input.");
  });
});


describe("v1.1 catalog commands", () => {
  it("parses all catalog command families and rejects bad inputs", () => {
    expect(parseArgs(["categories", "list", "--json"]).command).toEqual({ kind: "catalog-list", section: "categories" });
    expect(parseArgs(["subscriptions", "add", "--name", "Synthetic", "--amount", "10.25", "--renewal", "2026-12-01"]).command)
      .toMatchObject({ kind: "catalog-add", section: "subscriptions" });
    expect(parseArgs(["debts", "update", "--id", billId, "--remaining", "0"]).command)
      .toMatchObject({ kind: "catalog-update", section: "debts", id: billId, draft: { remaining: "0" } });
    expect(() => parseArgs(["subscriptions", "add", "--name", "Synthetic", "--amount", "-10", "--renewal", "2026-12-01"])).toThrow();
    expect(() => parseArgs(["debts", "update", "--id", billId])).toThrow();
    expect(() => parseArgs(["categories", "add", "--name", "Synthetic", "--user-id", billId])).toThrow();
  });
  it("validates and merges partial updates against the loaded owned record", async () => {
    const repo = mockRepository();
    const category = { ...base, id: billId, key: "synthetic", name: "Synthetic", kind: "both" as const };
    repo.loadCatalog.mockResolvedValue({ categories: [category], subscriptions: [], debts: [], income: [] });
    const parsed = parseArgs(["categories", "update", "--id", billId, "--name", "Renamed"]);
    if (parsed.command.kind !== "catalog-update") throw new Error("Wrong command");
    const result = await executeFinance(parsed.command, repo, "2026-11-28");
    expect(repo.saveCatalog).toHaveBeenCalledWith({ section: "categories", input: { key: "synthetic", name: "Renamed", kind: "both" } }, category);
    expect(JSON.parse(renderResult(result, true))).toMatchObject({ command: "categories-update", data: { id: billId } });
    await expect(executeFinance({ ...parsed.command, id: transactionId }, repo, "2026-11-28")).rejects.toThrow("Catalog record not found.");
  });
  it("returns annual and monthly totals in JSON and readable tables", async () => {
    const repo = mockRepository();
    repo.loadCatalog.mockResolvedValue({ categories: [], debts: [], income: [], subscriptions: [{
      ...base, id: billId, name: "Synthetic membership", billing_cycle: "yearly", next_renewal: "2026-12-01", amount_ore: 12000, status: "active",
    }] });
    const result = await executeFinance({ kind: "catalog-list", section: "subscriptions" }, repo, "2026-11-28");
    expect(JSON.parse(renderResult(result, true))).toMatchObject({ command: "subscriptions-list", data: { totals: { monthlyOre: 1000, yearlyOre: 12000 } } });
    expect(renderResult(result, false)).toContain("Monthly equivalent");
  });
  it("allows a growing claim and rejects a negative balance", async () => {
    const repo = mockRepository();
    repo.loadCatalog.mockResolvedValue({ categories: [], subscriptions: [], income: [], debts: [{
      ...base, id: billId, creditor: "Synthetic", original_amount_ore: 10000, remaining_balance_ore: 5000,
      instalment_amount_ore: 1000, due_day: 31,
    }] });
    await expect(executeFinance({ kind: "catalog-update", section: "debts", id: billId, draft: { remaining: "101" } }, repo, "2026-11-28")).resolves.toMatchObject({kind:"catalog-update"});
    expect(repo.saveCatalog).toHaveBeenCalledTimes(1);
    await expect(executeFinance({ kind: "catalog-update", section: "debts", id: billId, draft: { remaining: "-1" } }, repo, "2026-11-28")).rejects.toThrow();
    expect(repo.saveCatalog).toHaveBeenCalledTimes(1);
  });
});

describe("v1.2 CLI forecast and income", () => {
  it("defaults forecast to twelve months and validates horizons", () => {
    expect(parseArgs(["forecast", "--json"]).command).toEqual({ kind: "forecast", months: 12 });
    expect(parseArgs(["forecast", "--months", "3"]).command).toEqual({ kind: "forecast", months: 3 });
    for (const value of ["0", "121", "1.5", "1e1", "abc"]) expect(() => parseArgs(["forecast", "--months", value])).toThrow();
  });
  it("parses income add and rejects missing or invalid fields", () => {
    expect(parseArgs(["income", "list"]).command).toEqual({ kind: "catalog-list", section: "income" });
    expect(parseArgs(["income", "add", "--name", "Synthetic", "--amount", "10.25", "--pay-day", "31"]).command)
      .toMatchObject({ kind: "catalog-add", section: "income" });
    expect(() => parseArgs(["income", "add", "--name", "Synthetic", "--amount", "10"])).toThrow();
    expect(() => parseArgs(["income", "add", "--name", "Synthetic", "--amount", "10", "--pay-day", "32"])).toThrow();
  });
  it("returns forecast amounts and dates in JSON and readable tables", async () => {
    const repo = mockRepository([], []);
    repo.load.mockResolvedValue({ obligationLines:[], bills: [], transactions: [], categories: [], subscriptions: [], debts: [], balance: null, income: [{
      ...base, id: billId, name: "Synthetic income", amount_ore: 1200, pay_day: 31, active: true,
    }] });
    const result = await executeFinance({ kind: "forecast", months: 2 }, repo, "2026-02-28");
    expect(JSON.parse(renderResult(result, true))).toMatchObject({ command: "forecast", data: { months: [
      { month: "2026-02", incomeOre: 1200, savingsOre: 1200, cumulativeSavingsOre: 1200, items: [{ date: "2026-02-28" }] },
      { month: "2026-03", cumulativeSavingsOre: 2400, items: [{ date: "2026-03-31" }] },
    ] } });
    expect(renderResult(result, false)).toContain("Cumulative");
  });
  it("merges income update, preserving original category and amount", async () => {
    const repo = mockRepository();
    const source = { ...base, id: billId, name: "Synthetic income", amount_ore: 1200, pay_day: 25, active: true };
    repo.loadCatalog.mockResolvedValue({ categories: [], subscriptions: [], debts: [], income: [source] });
    const command = parseArgs(["income", "update", "--id", billId, "--active", "false"]).command;
    if (command.kind !== "catalog-update") throw new Error("Wrong command");
    const result = await executeFinance(command, repo, "2026-02-28");
    expect(repo.saveCatalog).toHaveBeenCalledWith({ section: "income", input: { name: source.name, amount_ore: 1200, pay_day: 25, category: "other", active: false,frequency:"monthly",expected_date:null,uncertain:false,max_amount_ore:null,first_payment_on:null } }, source);
    expect(JSON.parse(renderResult(result, true))).toMatchObject({ command: "income-update", data: { id: billId } });
  });
});

describe("v1.3 payday commands", () => {
  it("parses due horizons and balance commands strictly", () => {
    expect(parseArgs(["due", "--json"]).command).toEqual({ kind: "due", days: 3 });
    expect(parseArgs(["due", "--days", "0"]).command).toEqual({ kind: "due", days: 0 });
    expect(parseArgs(["safe-to-spend"]).command).toEqual({ kind: "safe-to-spend" });
    expect(parseArgs(["balance", "show"]).command).toEqual({ kind: "balance-show" });
    expect(parseArgs(["balance", "set", "-12,34", "--json"]).command).toEqual({ kind: "balance-set", amountOre: -1234 });
    for (const value of ["-1", "367", "1.5", "1e1", "abc"]) expect(() => parseArgs(["due", "--days", value])).toThrow();
    expect(() => parseArgs(["balance", "set", "1.001"])).toThrow();
    expect(() => parseArgs(["balance", "show", "extra"])).toThrow();
  });
  it("returns stable due item DTOs without nested owner/payment data", async () => {
    const repo = mockRepository([bill], []);
    const result = await executeFinance({ kind: "due", days: 3 }, repo, "2026-02-25");
    expect(JSON.parse(renderResult(result, true))).toEqual({ ok: true, command: "due", data: {
      today: "2026-02-25", through: "2026-02-28", days: 3, totalOre: 12000,warnings:[],
      items: [{ source: "bill", id: billId, name: bill.title, dueDate: "2026-02-28", amountOre: 12000, overdue: false, canMarkPaid: true }],
    } });
    expect(renderResult(result, false)).toContain("Due through");
  });
  it("shows unset balance and returns server-stamped updates without user IDs", async () => {
    const repo = mockRepository([], []);
    expect(JSON.parse(renderResult(await executeFinance({ kind: "balance-show" }, repo, "2026-02-25"), true)))
      .toEqual({ ok: true, command: "balance-show", data: { balance: null } });
    const result = await executeFinance({ kind: "balance-set", amountOre: -1234 }, repo, "2026-02-25");
    expect(repo.setBalance).toHaveBeenCalledWith(-1234);
    expect(JSON.parse(renderResult(result, true))).toEqual({ ok: true, command: "balance-set", data: {
      balance: { amountOre: -1234, asOf: "2026-02-25T10:00:00Z" },
    } });
  });
  it("returns nullable safe-to-spend fields without income and computes exact allowance with income", async () => {
    const repo = mockRepository([bill], []);
    const missing = await executeFinance({ kind: "safe-to-spend" }, repo, "2026-02-25");
    expect(JSON.parse(renderResult(missing, true))).toMatchObject({ command: "safe-to-spend", data: {
      payday: null, daysUntilPayday: null, balance: null, dueOre: null, safeToSpendOre: null, perDayOre: null,fallbackDueOre:12000,fallbackThrough:"2026-03-27",items:[{source:"bill",amountOre:12000}],
    } });
    repo.load.mockResolvedValue({ obligationLines:[], bills: [bill], transactions: [], categories: [], subscriptions: [], debts: [],
      balance: { user_id: "synthetic-owner", amount_ore: 15000, as_of: "2026-02-25T10:00:00Z" },
      income: [{ ...base, id: billId, name: "Synthetic income", amount_ore: 10000, pay_day: 1, active: true }],
    });
    const result = await executeFinance({ kind: "safe-to-spend" }, repo, "2026-02-25");
    expect(JSON.parse(renderResult(result, true))).toMatchObject({ command: "safe-to-spend", data: {
      today: "2026-02-25", payday: "2026-03-01", daysUntilPayday: 4, dueOre: 12000, safeToSpendOre: 3000, perDayOre: 750,
      balance: { amountOre: 15000, asOf: "2026-02-25T10:00:00Z" },
    } });
    expect(renderResult(result, false)).toContain("Safe to spend");
  });
});

describe("v2.6.0 obligation runway CLI",()=>{
 it("parses next-income mode and dated/uncertain income",()=>{
   expect(parseArgs(["forecast","--until","next-income","--json"]).command).toEqual({kind:"forecast-runway"});
   expect(()=>parseArgs(["forecast","--until","next-income","--months","2"])).toThrow();
   expect(()=>parseArgs(["forecast","--until","tomorrow"])).toThrow();
   expect(parseArgs(["income","add","--name","Synthetic backpay","--amount","100","--frequency","once","--uncertain","true"]).command).toMatchObject({kind:"catalog-add",draft:{frequency:"once",uncertain:"true"}});
   expect(()=>parseArgs(["income","add","--name","Synthetic one-off","--amount","100","--frequency","once"])).toThrow();
 });
 it("returns known commitments, unknown evidence and excluded income in JSON and human output",async()=>{
   const repo=mockRepository([],[]);
   repo.load.mockResolvedValue({bills:[],transactions:[],obligationLines:[],categories:[],subscriptions:[],debts:[],balance:{user_id:"synthetic-owner",amount_ore:10000,as_of:"2026-08-20T09:00:00Z"},income:[
     {...base,id:billId,name:"Synthetic expected",amount_ore:20000,pay_day:25,active:true},
     {...base,id:transactionId,name:"Synthetic pending",amount_ore:30000,pay_day:21,active:true,frequency:"once",expected_date:"2026-08-21",uncertain:true}
   ],planning:{documents:[],accounts:[],connections:[],obligations:[{id:billId,kind:"klarna_payment_plan",status:"partial",period_start:null,period_end:null,charge_date:"2026-08-22",total_ore:5000,instalment_amount_ore:2000}],settlements:[{obligation_id:billId,transaction_id:transactionId,amount_ore:1000}]}});
   const result=await executeFinance({kind:"forecast-runway"},repo,"2026-08-20");
   expect(JSON.parse(renderResult(result,true))).toMatchObject({command:"forecast",data:{until:"next-income",payday:"2026-08-25",dueOre:2000,knownCashAfterCommitmentsOre:8000,safeToSpendOre:null,status:"uncertain",uncertainIncome:[{id:transactionId,amountOre:30000}],items:[{source:"obligation",amountOre:2000}]}});
   expect(renderResult(result,false)).toContain("Unknown amount due");
   expect(renderResult(result,false)).toContain("Excluded uncertain income");
   const due=await executeFinance({kind:"due",days:30},repo,"2026-08-20");
   expect(JSON.parse(renderResult(due,true))).toMatchObject({data:{totalOre:2000,items:[{source:"obligation",amountOre:2000}],warnings:[{code:"missing_invoice",unknownAmountDue:true}]}});
   expect(repo.saveCatalog).not.toHaveBeenCalled();expect(repo.addTransaction).not.toHaveBeenCalled();
 });
});
