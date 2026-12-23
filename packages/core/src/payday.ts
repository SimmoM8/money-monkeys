import { assumptionPlan, scenarioBalances, assumptionScenarios, type AssumptionItem } from "./assumptions";
import type { CurrentBalance, IncomeSource, Transaction, Subscription, Debt, Bill } from "./database";
import { buildOccurrences, type BillOccurrence } from "./bills";
import { addDays, occurrenceInMonth, requireDate, shiftMonth, swedenToday } from "./dates";
import { parseBalance } from "./catalog";
import { debtSchedule,debtScheduleWarnings,debtSourceReplaced } from "./debt-schedule";
import { checkedAdd, sekInput } from "./money";
import { missingInvoiceWarnings, nextIncomeDate, nextIncomeOccurrence, plannedObligations, planningBalance, uncertainIncomeSources, type PlanningInput, type PlanningWarning } from "./planning";
import { overlapWarning } from "./commitment-overlap";

export const DEFAULT_DUE_DAYS = 3;
export const MAX_DUE_DAYS = 366;
export type PaydayInput = PlanningInput & {
  bills: readonly Bill[]; transactions: readonly Transaction[];
  subscriptions: readonly Subscription[]; debts: readonly Debt[];
  income: readonly IncomeSource[]; balance: CurrentBalance | null;
};
type DueBase = { id: string; name: string; dueDate: string; amountOre: number; overdue: boolean };
export type DueItem = (DueBase & { source: "bill"; occurrence: BillOccurrence }) |
  (DueBase & { source: "subscription" | "debt" | "obligation"; dueDateEstimated?:true });
export type DueSummary = { today: string; through: string; days: number; totalOre: number; items: DueItem[]; warnings: PlanningWarning[]; assumptions?:AssumptionItem[]; assumptionScenarios?:ReturnType<typeof assumptionScenarios> };
export type SafeToSpend = {
  today: string; payday: string | null; daysUntilPayday: number | null;
  balance: CurrentBalance | null; balanceNeedsReview: boolean; dueOre: number | null; safeToSpendOre: number | null;
  perDayOre: number | null; items: DueItem[];
  warnings: PlanningWarning[]; knownCashAfterCommitmentsOre: number | null;
  sameDayDueOre: number | null; uncertainIncome: ReturnType<typeof uncertainIncomeSources>;
  nextCertainIncomeOre: number | null; status: "covered" | "shortfall" | "uncertain";
  fallbackThrough?: string; fallbackDueOre?: number;
  assumptions:AssumptionItem[]; assumptionScenarios:ReturnType<typeof scenarioBalances>; nextCertainIncomeMaxOre:number|null; scenarioThrough:string;
};

export function parseCurrentBalance(input: string): number {
  const clean = input.trim();
  return clean.startsWith("-") ? -parseBalance(clean.slice(1)) || 0 : parseBalance(clean);
}
export function balanceInput(ore: number): string {
  return (ore < 0 ? "-" : "") + sekInput(Math.abs(ore));
}
export function requireDueDays(days: number): number {
  if (!Number.isInteger(days) || days < 0 || days > MAX_DUE_DAYS) throw new Error("Due days must be an integer from 0 to 366.");
  return days;
}

export function nextPayday(income: readonly IncomeSource[], today: string, overrides: readonly import("./database").IncomeOccurrenceOverride[] = []): string | null {
  requireDate(today);
  let earliest: string | null = null;
  for (const source of income) {
    const next=nextIncomeOccurrence(source,today,overrides);
    if(!next||next.uncertain)continue;
    if(earliest===null||next.date<earliest)earliest=next.date;
  }
  return earliest;
}

/** All unsettled bill occurrences, plus planned subscription and debt commitments.
 * The stored subscription renewal is the next unpaid renewal; include it once if overdue.
 * Explicit debt payment dates can be overdue; legacy schedules start today.
 */
export function dueThrough(input: PaydayInput, today: string, through: string): DueItem[] {
  requireDate(today); requireDate(through);
  const items: DueItem[] = [];
  const start = input.bills.reduce((first, bill) => bill.due_date < first ? bill.due_date : first, today);
  for (const occurrence of buildOccurrences(input.bills, input.transactions, start, through)) {
    if (occurrence.remainingOre > 0 && !debtSourceReplaced(input,"bill",occurrence.bill.id)) items.push({ source: "bill", id: occurrence.bill.id,
      name: occurrence.bill.title, dueDate: occurrence.dueDate, amountOre: occurrence.remainingOre,
      overdue: occurrence.dueDate < today, occurrence });
  }
  for (const sub of input.subscriptions) {
    if (sub.status !== "active") continue;
    const anchor = requireDate(sub.next_renewal);
    const add = (date: string) => items.push({ source: "subscription", id: sub.id, name: sub.name,
      dueDate: date, amountOre: sub.amount_ore, overdue: date < today });
    if (anchor < today && anchor <= through) add(anchor);
    for (let month = today.slice(0, 7); month <= through.slice(0, 7);) {
      const date = occurrenceInMonth(anchor, month);
      if (date >= today && date >= anchor && date <= through &&
        (sub.billing_cycle === "monthly" || month.slice(5) === anchor.slice(5, 7))) add(date);
      const next = shiftMonth(month, 1);
      if (next === month) break;
      month = next;
    }
  }
  for (const debt of input.debts) if(!debtSourceReplaced(input,"debt",debt.id))items.push(...debtSchedule(debt,through,today,input.debtPayments??[]).map(item=>({...item,source:"debt" as const})));
  items.push(...plannedObligations(input,today,through).items.filter(o=>!debtSourceReplaced(input,"obligation",o.id)));
  return items.sort((a,b) => a.dueDate.localeCompare(b.dueDate) || a.source.localeCompare(b.source) || a.id.localeCompare(b.id));
}

const totalDue = (items: readonly DueItem[]) => items.reduce((sum, item) => checkedAdd(sum, item.amountOre), 0);
export function buildDue(input: PaydayInput, today: string, days = DEFAULT_DUE_DAYS): DueSummary {
  requireDueDays(days);
  const through = addDays(today, days);
  const items = dueThrough(input, today, through);
  const plan=assumptionPlan(input,today);
  const assumptions=plan.rows.filter(a=>a.direction==="outflow"&&a.expected_date<=through);
  return { today, through, days, totalOre: totalDue(items), items, warnings:[...missingInvoiceWarnings(input,today),...debtScheduleWarnings(input.debts),...plannedObligations(input,today,through).warnings,...plan.warnings],...(input.assumptions?{assumptions,assumptionScenarios:assumptionScenarios(assumptions)}:{}) };
}

export function buildSafeToSpend(input: PaydayInput, today: string): SafeToSpend {
  const plan=assumptionPlan(input,today);
  const certainAssumptions=plan.rows.filter(a=>a.direction==="inflow"&&a.confidence==="certain"&&a.min_amount_ore>0);
  const payday=[nextPayday(input.income,today,input.incomeOverrides??[]),...certainAssumptions.map(a=>a.expected_date)].filter((d):d is string=>d!==null).sort()[0]??null;
  const balance=planningBalance(input,today);
  const balanceDate=balance?.bank_balance_at??balance?.as_of;
  const balanceNeedsReview=balance!==null&&(
    balance.bank_balance_stale===true||swedenToday(new Date(balanceDate!))!==today||
    input.transactions.some(row=>(balance.balance_source!=="bank"||!row.bank_account_id)&&
      (Date.parse(row.updated_at)>Date.parse(balanceDate!)||Date.parse(row.created_at)>Date.parse(balanceDate!)))
  );
  const uncertainIncome=uncertainIncomeSources(input.income,today,input.incomeOverrides??[]);
  const warnings=[...missingInvoiceWarnings(input,today),...debtScheduleWarnings(input.debts),...plan.warnings];
  const overlap=overlapWarning(input);
  if(overlap)warnings.push(overlap);
  if(!balance)warnings.push({code:"missing_balance",message:"No complete cash balance is available; sync selected bank accounts."});
  else if(balanceNeedsReview)warnings.push({code:"stale_balance",message:"Cash balance may be stale or incomplete; sync selected banks before relying on it."});
  if(balance&&balance.balance_source!=="bank"&&input.planning)warnings.push({code:"manual_balance",message:"Cash is a manual snapshot, not a verified bank aggregate."});
  if(uncertainIncome.length)warnings.push({code:"uncertain_income",message:"Uncertain income is excluded from the next certain payday and available cash."});
  if(!payday){
    warnings.push({code:"no_certain_income",message:"No future certain income date. Showing 30-day commitments instead; runway and safe-to-spend are unavailable."});
    const fallbackThrough=addDays(today,30);
    const items=dueThrough(input,today,fallbackThrough);
    warnings.push(...plannedObligations(input,today,fallbackThrough).warnings);
    const assumptions=plan.rows.filter(a=>a.expected_date<=fallbackThrough);
    const baseline=balance===null?null:checkedAdd(balance.amount_ore,-totalDue(items));
    return {today,payday:null,daysUntilPayday:null,balance,balanceNeedsReview,dueOre:null,safeToSpendOre:null,perDayOre:null,items,
      warnings,knownCashAfterCommitmentsOre:null,sameDayDueOre:null,uncertainIncome,nextCertainIncomeOre:null,nextCertainIncomeMaxOre:null,status:"uncertain",fallbackThrough,fallbackDueOre:totalDue(items),assumptions,assumptionScenarios:scenarioBalances(assumptions,baseline),scenarioThrough:fallbackThrough};
  }
  const daysUntilPayday=(Date.parse(payday+"T00:00:00Z")-Date.parse(today+"T00:00:00Z"))/86_400_000;
  // Retain the strict before-payday horizon. Show same-day commitments separately because
  // bank receipt and payment ordering is unknown. A runway with insufficient same-day cash is provisional.
  const through=addDays(payday,-1);
  const items=dueThrough(input,today,through);
  const sameDay=dueThrough(input,today,payday).filter(row=>row.dueDate===payday);
  const sameDayDueOre=totalDue(sameDay);
  warnings.push(...plannedObligations(input,today,payday).warnings);
  if(sameDayDueOre>0)warnings.push({code:"same_day_commitments",message:"Payments due on payday are shown separately and reserved for safe-to-spend; verify that income arrives before they are debited."});
  const dueOre=totalDue(items);
  const knownCashAfterCommitmentsOre=balance===null?null:checkedAdd(balance.amount_ore,-dueOre);
  const scheduledIncome=input.income.reduce((sum,s)=>{
    const next=nextIncomeOccurrence(s,today,input.incomeOverrides??[]);
    return next&&!next.uncertain&&next.date===payday?checkedAdd(sum,next.amountOre):sum;
  },0);
  const scheduledIncomeMax=input.income.reduce((sum,s)=>{
    const next=nextIncomeOccurrence(s,today,input.incomeOverrides??[]);
    return next&&!next.uncertain&&next.date===payday?checkedAdd(sum,next.maxOre):sum;
  },0);
  const nextCertainIncomeOre=certainAssumptions.filter(a=>a.expected_date===payday).reduce((sum,a)=>checkedAdd(sum,a.min_amount_ore),scheduledIncome);
  const nextCertainIncomeMaxOre=certainAssumptions.filter(a=>a.expected_date===payday).reduce((sum,a)=>checkedAdd(sum,a.max_amount_ore),scheduledIncomeMax);
  const assumptions=plan.rows.filter(a=>a.expected_date<=payday);
  // Payday inflows are not yet cash; include them in the payday disclosure but not the pre-receipt scenarios.
  const beforeReceipt=assumptions.filter(a=>a.direction==="outflow"||a.expected_date<payday);
  const baseline=knownCashAfterCommitmentsOre===null?null:checkedAdd(knownCashAfterCommitmentsOre,-sameDayDueOre);
  const scenarios=scenarioBalances(beforeReceipt,baseline);
  const certainReserve=assumptionScenarios(beforeReceipt)[0]!.maxOutflowOre;
  if(assumptions.some(a=>a.confidence!=="certain"))warnings.push({code:"scenario_only",message:"Likely and uncertain assumptions are scenario inputs, not confirmed cash or commitments. The conditional spending allowance reserves only certain outflows; inspect the scenario ranges."});
  const unknown=warnings.some(w=>w.unknownAmountDue);
  const unreliable=unknown||!!input.planning&&balanceNeedsReview;
  // An unknown invoice amount or stale bank snapshot cannot justify a positive safe-to-spend figure.
  const safeToSpendOre=unreliable||baseline===null?null:checkedAdd(baseline,-certainReserve);
  const status=knownCashAfterCommitmentsOre===null||balanceNeedsReview?"uncertain":
    knownCashAfterCommitmentsOre<0?"shortfall":unknown||knownCashAfterCommitmentsOre<checkedAdd(sameDayDueOre,certainReserve)?"uncertain":"covered";
  const perDayOre=safeToSpendOre===null||daysUntilPayday===0?null:Number(BigInt(Math.max(0,safeToSpendOre))/BigInt(daysUntilPayday));
  return {today,payday,daysUntilPayday,balance,balanceNeedsReview,dueOre,safeToSpendOre,perDayOre,items,warnings,
    knownCashAfterCommitmentsOre,sameDayDueOre,uncertainIncome,nextCertainIncomeOre,nextCertainIncomeMaxOre,status,assumptions,assumptionScenarios:scenarios,scenarioThrough:payday};
}

/** Reminder DTO deliberately excludes nested payment records and user identifiers. */
export function dueItemData(item: DueItem) {
  return { source: item.source, id: item.id, name: item.name, dueDate: item.dueDate, amountOre: item.amountOre,
    overdue: item.overdue, canMarkPaid: item.source === "bill",...(item.source!=="bill"&&item.dueDateEstimated?{dueDateEstimated:true}:{}) };
}
