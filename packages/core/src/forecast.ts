import { assumptionPlan, scenarioBalances, type AssumptionItem } from "./assumptions";
import type { Bill, Subscription, Debt, IncomeSource } from "./database";
import { occurrenceDates } from "./bills";
import { requireDate, monthBounds, occurrenceInMonth, shiftMonth } from "./dates";
import { checkedAdd } from "./money";
import { debtSchedule,debtScheduleWarnings,debtSourceReplaced } from "./debt-schedule";
import { incomeOccurrenceForMonth, missingInvoiceWarnings, plannedObligations, uncertainIncomeSources, type PlanningInput, type PlanningWarning } from "./planning";

export const DEFAULT_FORECAST_MONTHS = 12;
export const MAX_FORECAST_MONTHS = 120;

export type ForecastInput = PlanningInput & {
  bills: readonly Bill[];
  subscriptions: readonly Subscription[];
  debts: readonly Debt[];
  income: readonly IncomeSource[];
};
export type ForecastItem = {
  source: "bill" | "subscription" | "debt" | "income" | "obligation";
  uncertain?: boolean;
  dueDateEstimated?: true;
  id: string;
  name: string;
  date: string;
  amountOre: number;
};
export type ForecastMonth = {
  month: string;
  incomeOre: number;
  expenseOre: number;
  savingsOre: number;
  cumulativeSavingsOre: number;
  billsOre: number;
  subscriptionsOre: number;
  debtsOre: number;
  obligationsOre: number;
  uncertainIncomeOre: number;
  incomeUpsideOre: number;
  warnings: PlanningWarning[];
  assumptions:AssumptionItem[];
  assumptionScenarios:ReturnType<typeof scenarioBalances>;
  cumulativeAssumptionScenarios:ReturnType<typeof scenarioBalances>;
  items: ForecastItem[];
};

export function requireForecastMonths(months: number): number {
  if (!Number.isInteger(months) || months < 1 || months > MAX_FORECAST_MONTHS) {
    throw new Error("Forecast months must be an integer from 1 to 120.");
  }
  return months;
}

/** Full calendar month projections, not actual transactions or remaining-to-pay.
 * Start with the month containing today, including dates before today in that month.
 */
export function buildForecast(input: ForecastInput, today: string, months = DEFAULT_FORECAST_MONTHS): ForecastMonth[] {
  const start = requireDate(today).slice(0, 7);
  requireForecastMonths(months);
  const finalMonth=shiftMonth(start,months-1);
  if(months>1&&finalMonth===start)throw new Error("Forecast exceeds the supported calendar range.");
  const commitments=plannedObligations(input,today,monthBounds(finalMonth).end);
  const plan=assumptionPlan(input,today);
  const missing=[...missingInvoiceWarnings(input,today),...debtScheduleWarnings(input.debts),...plan.warnings];
  const undatedIncome=uncertainIncomeSources(input.income,today,input.incomeOverrides??[]).filter(row=>!row.expectedDate);
  const scheduled=input.debts.filter(d=>!debtSourceReplaced(input,"debt",d.id)).flatMap(debt=>debtSchedule(debt,monthBounds(finalMonth).end,today,input.debtPayments??[],true));
  const result: ForecastMonth[] = [];
  let cumulative = 0;
  let month = start;
  for (let index = 0; index < months; index++) {
    if (index > 0) {
      const next = shiftMonth(month, 1);
      if (next === month) throw new Error("Forecast exceeds the supported calendar range.");
      month = next;
    }
    const bounds = monthBounds(month);
    const items: ForecastItem[] = [];
    let incomeOre = 0, billsOre = 0, subscriptionsOre = 0, debtsOre = 0, obligationsOre=0, uncertainIncomeOre=0, incomeUpsideOre=0;
    for (const source of input.income) {
      const occurrence=incomeOccurrenceForMonth(source,month,input.incomeOverrides??[]);
      if(!occurrence)continue;
      if(occurrence.uncertain)uncertainIncomeOre=checkedAdd(uncertainIncomeOre,occurrence.amountOre);
      else {
        incomeOre=checkedAdd(incomeOre,occurrence.amountOre);
        incomeUpsideOre=checkedAdd(incomeUpsideOre,occurrence.maxOre-occurrence.amountOre);
      }
      items.push({source:"income",id:source.id,name:source.name,date:occurrence.date,amountOre:occurrence.amountOre,...(occurrence.uncertain?{uncertain:true}:{})});
    }
    for (const bill of input.bills) {
      if (bill.status === "cancelled" || bill.recurrence !== "monthly" || debtSourceReplaced(input,"bill",bill.id)) continue;
      for (const date of occurrenceDates(bill, bounds.start, bounds.end)) {
        billsOre = checkedAdd(billsOre, bill.amount_ore);
        items.push({ source: "bill", id: bill.id, name: bill.title, date, amountOre: bill.amount_ore });
      }
    }
    for (const sub of input.subscriptions) {
      if (sub.status !== "active") continue;
      const renewal = requireDate(sub.next_renewal);
      // Monthly subscriptions are assumed active for every projected month.
      // Yearly renewals repeat in their anchor month, never before next_renewal's month.
      if (sub.billing_cycle === "yearly" && (month < renewal.slice(0, 7) || month.slice(5) !== renewal.slice(5, 7))) continue;
      subscriptionsOre = checkedAdd(subscriptionsOre, sub.amount_ore);
      items.push({ source: "subscription", id: sub.id, name: sub.name, date: occurrenceInMonth(renewal, month), amountOre: sub.amount_ore });
    }
    for(const item of scheduled){
      const bucket=item.dueDate<monthBounds(start).start?start:item.dueDate.slice(0,7);
      if(bucket!==month)continue;
      debtsOre=checkedAdd(debtsOre,item.amountOre);
      items.push({source:"debt",id:item.id,name:item.name,date:item.dueDate,amountOre:item.amountOre});
    }
    for(const item of commitments.items){
      if(debtSourceReplaced(input,"obligation",item.id))continue;
      const bucket=item.overdue?start:item.dueDate.slice(0,7);
      if(bucket!==month)continue;
      obligationsOre=checkedAdd(obligationsOre,item.amountOre);
      items.push({source:"obligation",id:item.id,name:item.name,date:item.dueDate,amountOre:item.amountOre,...(item.dueDateEstimated?{dueDateEstimated:true}:{})});
    }
    const warnings:PlanningWarning[]=[...missing];
    if(index===0){
      warnings.push(...commitments.warnings);
      if(undatedIncome.length)warnings.push({code:"undated_income",message:"Undated uncertain income is excluded from monthly cash projections."});
    }
    if(input.planning)warnings.push({code:"future_invoice_unknown",message:"Future Klarna invoices without source evidence are not estimated; projected outflows may be incomplete."});
    const expenseOre = checkedAdd(checkedAdd(checkedAdd(billsOre, subscriptionsOre), debtsOre),obligationsOre);
    const savingsOre = checkedAdd(incomeOre, -expenseOre);
    cumulative = checkedAdd(cumulative, savingsOre);
    items.sort((a,b) => a.date.localeCompare(b.date) || a.source.localeCompare(b.source) || a.id.localeCompare(b.id));
    const assumptions=plan.rows.filter(a=>a.expected_date.slice(0,7)===month);
    result.push({ month, incomeOre, expenseOre, savingsOre, cumulativeSavingsOre: cumulative, billsOre, subscriptionsOre, debtsOre, obligationsOre, uncertainIncomeOre, incomeUpsideOre, warnings, items, assumptions,
      assumptionScenarios:scenarioBalances(assumptions,savingsOre),
      cumulativeAssumptionScenarios:scenarioBalances(plan.rows.filter(a=>a.expected_date.slice(0,7)<=month),cumulative) });
  }
  return result;
}
