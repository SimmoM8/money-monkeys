import { createDataAccess } from "./data-access";
import type { ForecastAssumption, AccountantChange } from "./assumptions";
import type { PlanningEvidence } from "./planning";
import { loadObligationAccounting } from "./obligation-repository";
import type { DebtItem, DebtPayment, Bill, BillInsert, BillUpdate, Transaction, TransactionInsert, TransactionUpdate, CurrentBalance } from "./database";
import type { MoneyMonkeysClient } from "./supabase";
import { buildOccurrences, paymentForOccurrence, type BillOccurrence } from "./bills";
import { linkedPaymentLimit, validatePaymentEdit } from "./payment-edit";
import { createCatalogRepository } from "./catalog-repository";

export type DebtAudit = Pick<AccountantChange,"id"|"entity_id"|"rationale"|"evidence_ref"|"created_at">;
const PAGE_SIZE = 200;

export function createFinanceRepository(client: MoneyMonkeysClient, userId: string) {
  const catalog = createCatalogRepository(client, userId);
  async function listBills(): Promise<Bill[]> {
    const rows: Bill[] = [];
    for (let offset = 0; ; offset += PAGE_SIZE) {
      const { data, error } = await client.from("bills").select("*").eq("user_id", userId)
        .order("id").range(offset, offset + PAGE_SIZE - 1);
      if (error) throw new Error("Could not load bills.");
      rows.push(...data);
      if (data.length < PAGE_SIZE) return rows;
    }
  }

  async function addBill(input: BillInsert) {
    const { error } = await client.from("bills").insert({ ...input, user_id: userId });
    if (error) throw new Error("Could not add the bill.");
  }

  async function updateBill(bill: Bill, input: BillUpdate) {
    const { data, error } = await client.from("bills").update(input)
      .eq("user_id", userId).eq("id", bill.id).eq("updated_at", bill.updated_at).select("id");
    if (error) throw new Error("Could not edit bill. A schedule with payments cannot change its due date or recurrence.");
    if (data.length !== 1) throw new Error("Bill changed elsewhere. Refresh and retry.");
  }

  async function deleteBill(bill: Bill) {
    const { data, error } = await client.from("bills").delete()
      .eq("user_id", userId).eq("id", bill.id).eq("updated_at", bill.updated_at).select("id");
    if (error) throw new Error("Could not delete bill. Cancel a schedule with linked payments instead.");
    if (data.length !== 1) throw new Error("Bill changed elsewhere. Refresh and retry.");
  }

  async function addTransaction(input: TransactionInsert) {
    const { error } = await client.from("transactions").insert({ ...input, user_id: userId });
    if (error) throw new Error("Could not add transaction.");
  }

  async function updateTransaction(row: Transaction, input: TransactionUpdate) {
    if ((input.bill_id !== undefined && input.bill_id !== row.bill_id) ||
        (input.occurrence_date !== undefined && input.occurrence_date !== row.occurrence_date)) {
      throw new Error("Cannot change a transaction's bill occurrence link.");
    }
    if (row.bill_id && input.direction !== undefined && input.direction !== "expense") {
      throw new Error("A linked bill payment must remain an expense.");
    }
    if (input.amount_ore !== undefined) {
      if (row.bill_id) {
        const snapshot = await load();
        const current = snapshot.transactions.find((value) => value.id === row.id);
        if (!current || current.updated_at !== row.updated_at) {
          throw new Error("Transaction changed elsewhere. Refresh and retry.");
        }
        validatePaymentEdit(input.amount_ore, linkedPaymentLimit(current, snapshot.bills, snapshot.transactions));
      } else {
        validatePaymentEdit(input.amount_ore, null);
      }
    }
    const { data, error } = await client.from("transactions").update(input)
      .eq("user_id", userId).eq("id", row.id).eq("updated_at", row.updated_at).select("id");
    if (error) throw new Error("Could not edit transaction.");
    if (data.length !== 1) throw new Error("Transaction changed elsewhere. Refresh and retry.");
  }

  async function deleteTransaction(row: Transaction) {
    const { data, error } = await client.from("transactions").delete()
      .eq("user_id", userId).eq("id", row.id).eq("updated_at", row.updated_at).select("id");
    if (error) throw new Error("Could not delete transaction.");
    if (data.length !== 1) throw new Error("Transaction changed elsewhere. Refresh and retry.");
  }

  async function loadBalance(): Promise<CurrentBalance | null> {
    const { data, error } = await client.from("current_balances").select("*").eq("user_id", userId).maybeSingle();
    if (error) throw new Error("Could not load balance. Check the v1.3 migration.");
    return data;
  }

  async function setBalance(amountOre: number): Promise<CurrentBalance> {
    if (!Number.isSafeInteger(amountOre)) throw new Error("Invalid monetary amount.");
    const { data, error } = await client.from("current_balances").upsert({ user_id: userId, amount_ore: amountOre, balance_source: "manual", bank_balance_at: null, bank_balance_stale: false }, { onConflict: "user_id" }).select("*").single();
    if (error || !data) throw new Error("Could not save balance.");
    return data;
  }

  async function load() {
    const [bills, accounting, managed, balance, assumptions, debtPayments, debtItems, workspacePlans, debtAudits, incomeOverrides, invoicePeriodResolutions, forecastMonthlyPlans, forecastMonthlySnapshots] = await Promise.all([listBills(), loadObligationAccounting(client), catalog.loadCatalog(), loadBalance(), createDataAccess(client,userId).read("forecast_assumptions"), createDataAccess(client,userId).read("debt_payments").catch(()=>{throw new Error("Could not load debt payments. Apply the v2.10.0 migration.");}),createDataAccess(client,userId).read("debt_items").catch(()=>{throw new Error("Could not load debt items. Apply the v2.10.0 migration.");}),createDataAccess(client,userId).read("plans"),createDataAccess(client,userId).read("accountant_changes",{where:[{field:"entity_type",op:"eq",value:"debts"}],select:["id","entity_id","rationale","evidence_ref","created_at"]}),createDataAccess(client,userId).read("income_occurrence_overrides").catch(()=>{throw new Error("Could not load income overrides. Apply the v2.11.0 migration.");}),createDataAccess(client,userId).read("invoice_period_resolutions").catch(()=>{throw new Error("Could not load invoice period resolutions. Apply the v2.11.0 migration.");}),createDataAccess(client,userId).read("forecast_monthly_plans").catch(()=>[]),createDataAccess(client,userId).read("forecast_monthly_snapshots").catch(()=>[])]);
    if(!accounting.planning_evidence)throw new Error("Runway evidence unavailable. Apply the v2.6.0 migration.");
    const planning:PlanningEvidence|undefined=accounting.planning_evidence?{...accounting.planning_evidence,obligations:accounting.obligations,settlements:accounting.obligation_settlements}:undefined;
    return { bills, ...({debtPayments:debtPayments as unknown as DebtPayment[],debtItems:debtItems as unknown as DebtItem[],workspacePlans,debtAudits:debtAudits as unknown as DebtAudit[],incomeOverrides:incomeOverrides as unknown as import("./database").IncomeOccurrenceOverride[],invoicePeriodResolutions:invoicePeriodResolutions as unknown as import("./database").InvoicePeriodResolution[],forecastMonthlyPlans:forecastMonthlyPlans as unknown as import("./database").ForecastMonthlyPlan[],forecastMonthlySnapshots:forecastMonthlySnapshots as unknown as import("./database").ForecastMonthlySnapshot[]} as {debtAudits?:DebtAudit[];debtPayments?:DebtPayment[];debtItems?:DebtItem[];workspacePlans?:typeof workspacePlans;incomeOverrides?:import("./database").IncomeOccurrenceOverride[];invoicePeriodResolutions?:import("./database").InvoicePeriodResolution[];forecastMonthlyPlans?:import("./database").ForecastMonthlyPlan[];forecastMonthlySnapshots?:import("./database").ForecastMonthlySnapshot[]}), transactions:accounting.transactions, obligationLines:accounting.lines, ...({obligationRecords:{lines:accounting.obligation_lines,obligations:accounting.obligations}} as {obligationRecords?:{lines:typeof accounting.obligation_lines;obligations:typeof accounting.obligations}}), ...({undatedObligationLines:accounting.undated_lines??[]} as {undatedObligationLines?:NonNullable<typeof accounting.undated_lines>}), ...managed, balance, ...({planning,assumptions:assumptions as unknown as ForecastAssumption[]} as {planning?:PlanningEvidence;assumptions?:ForecastAssumption[]}) };
  }

  async function currentOccurrence(occurrence: BillOccurrence) {
    const snapshot = await load();
    const current = buildOccurrences(
      snapshot.bills.filter((bill) => bill.id === occurrence.bill.id),
      snapshot.transactions, occurrence.dueDate, occurrence.dueDate,
    )[0];
    if (!current || current.bill.updated_at !== occurrence.bill.updated_at ||
      current.paidOre !== occurrence.paidOre ||
      current.payments.length !== occurrence.payments.length ||
      current.payments.some((row) => !occurrence.payments.some((old) =>
        old.id === row.id && old.updated_at === row.updated_at))) {
      throw new Error("Bill or payments changed elsewhere. Refresh and retry.");
    }
    return current;
  }

  async function recordPayment(occurrence: BillOccurrence, amountOre: number, paidOn: string, metadata: Partial<Pick<TransactionInsert, "id" | "description" | "category" | "notes">> = {}) {
    const current = await currentOccurrence(occurrence);
    const payment = paymentForOccurrence(current, amountOre, paidOn);
    await addTransaction({
      ...payment,
      ...(metadata.id !== undefined ? { id: metadata.id } : {}),
      ...(metadata.description !== undefined ? { description: metadata.description } : {}),
      ...(metadata.category !== undefined ? { category: metadata.category } : {}),
      ...(metadata.notes !== undefined ? { notes: metadata.notes } : {}),
    });
  }

  /** Correction only: removes the selected occurrence's existing payment records. */
  async function markUnpaid(occurrence: BillOccurrence) {
    const current = await currentOccurrence(occurrence);
    if (!current.payments.length) return;
    // Keep the delete a single statement; constrain it to the reviewed payment IDs.
    const { data, error } = await client.from("transactions").delete()
      .eq("user_id", userId).eq("bill_id", current.bill.id)
      .eq("occurrence_date", current.dueDate)
      .in("id", current.payments.map((row) => row.id)).select("id");
    if (error) throw new Error("Could not remove payment records.");
    if (data.length !== current.payments.length) throw new Error("Payments changed elsewhere. Refresh to see the current balance.");
  }

  return { ...catalog, load, loadBalance, setBalance, addBill, updateBill, deleteBill, addTransaction, updateTransaction, deleteTransaction, recordPayment, markUnpaid };
}

export type FinanceRepository = ReturnType<typeof createFinanceRepository>;
export type FinanceSnapshot = Awaited<ReturnType<FinanceRepository["load"]>>;
