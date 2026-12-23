import type { ForecastAssumption } from "./assumptions";
import type { DebtPayment, DebtItem, BankAccount, BankConnection, CurrentBalance, IncomeSource, Transaction, IncomeOccurrenceOverride, InvoicePeriodResolution } from "./database";
import type { Obligation, ObligationSettlement } from "./obligations";
import { buildDocumentCompleteness, type CompletenessDocument } from "./source-documents";
import { monthBounds, occurrenceInMonth, requireDate, shiftMonth, swedenToday } from "./dates";
import { checkedAdd } from "./money";

export type PlanningEvidence={
  obligations:readonly Pick<Obligation,"id"|"kind"|"status"|"period_start"|"period_end"|"charge_date"|"total_ore"|"instalment_amount_ore">[];
  settlements:readonly Pick<ObligationSettlement,"obligation_id"|"transaction_id"|"amount_ore">[];
  documents:readonly CompletenessDocument[];
  invoicePeriodResolutions?:readonly Pick<InvoicePeriodResolution,"period_start"|"period_end"|"resolution">[];
  accounts:readonly Pick<BankAccount,"id"|"connection_id"|"active"|"include_balance"|"currency"|"last_balance_ore"|"balance_at"|"merged_into_account_id">[];
  connections:readonly Pick<BankConnection,"id"|"aspsp_name"|"aspsp_country"|"status"|"disconnected_at"|"valid_until">[];
};
export type PlanningInput={debtPayments?:readonly DebtPayment[];debtItems?:readonly DebtItem[];planning?:PlanningEvidence;transactions?:readonly Transaction[];assumptions?:readonly ForecastAssumption[];incomeOverrides?:readonly IncomeOccurrenceOverride[];invoicePeriodResolutions?:readonly InvoicePeriodResolution[];workspacePlans?:readonly Record<string,unknown>[]};
export type IncomeOccurrence={date:string;amountOre:number;maxOre:number;uncertain:boolean;note:string|null};
export type PlanningWarning={code:string;message:string;obligationId?:string;periodStart?:string;periodEnd?:string;unknownAmountDue?:true;remainingOre?:number};
export type PlannedObligationDue={source:"obligation";id:string;name:string;dueDate:string;amountOre:number;overdue:boolean;dueDateEstimated?:true};

function firstPaymentDate(source:IncomeSource):string|null {
  const first=source.first_payment_on??source.expected_date??null;
  if(first)requireDate(first);
  return first;
}
function overrideFor(source:IncomeSource,month:string,overrides:readonly IncomeOccurrenceOverride[]=[]){
  return overrides.find(row=>row.income_source_id===source.id&&row.occurrence_month===month)??null;
}
export function incomeOccurrenceForMonth(source:IncomeSource,month:string,overrides:readonly IncomeOccurrenceOverride[]=[]):IncomeOccurrence|null {
  if(!source.active)return null;
  const override=overrideFor(source,month,overrides);
  if(override?.skip)return null;
  const expected=firstPaymentDate(source);
  let date:string|null=null;
  if(source.frequency==="once")date=expected?.slice(0,7)===month?expected:null;
  else {
    if(expected&&month<expected.slice(0,7))date=null;
    else if(override?.occurrence_date)date=requireDate(override.occurrence_date);
    else if(expected&&month===expected.slice(0,7))date=expected;
    else {
      if(!Number.isInteger(source.pay_day)||source.pay_day<1||source.pay_day>31)throw new Error("Day must be 1–31.");
      date=month+"-"+String(Math.min(source.pay_day,Number(monthBounds(month).end.slice(8)))).padStart(2,"0");
    }
  }
  if(!date)return null;
  const amountOre=override?.amount_ore??source.amount_ore;
  const maxOre=override?.max_amount_ore??source.max_amount_ore??amountOre;
  if(!Number.isSafeInteger(amountOre)||amountOre<1||!Number.isSafeInteger(maxOre)||maxOre<amountOre)throw new Error("Invalid monetary amount.");
  return {date,amountOre,maxOre,uncertain:override?override.uncertain:!!source.uncertain,note:override?.note??null};
}
export function incomeDateForMonth(source:IncomeSource,month:string,overrides:readonly IncomeOccurrenceOverride[]=[]):string|null {
  return incomeOccurrenceForMonth(source,month,overrides)?.date??null;
}
export function nextIncomeOccurrence(source:IncomeSource,today:string,overrides:readonly IncomeOccurrenceOverride[]=[]):IncomeOccurrence|null {
  requireDate(today);
  if(!source.active)return null;
  if(source.frequency==="once"){
    const occurrence=incomeOccurrenceForMonth(source,(source.first_payment_on??source.expected_date??today).slice(0,7),overrides);
    return occurrence&&occurrence.date>=today?occurrence:null;
  }
  let month=today.slice(0,7);
  const first=firstPaymentDate(source);
  if(first&&first.slice(0,7)>month)month=first.slice(0,7);
  for(let i=0;i<24;i++){
    const occurrence=incomeOccurrenceForMonth(source,month,overrides);
    if(occurrence&&occurrence.date>=today)return occurrence;
    const next=shiftMonth(month,1);
    if(next===month)return null;
    month=next;
  }
  return null;
}
export function nextIncomeDate(source:IncomeSource,today:string,overrides:readonly IncomeOccurrenceOverride[]=[]):string|null {
  return nextIncomeOccurrence(source,today,overrides)?.date??null;
}
export function uncertainIncomeSources(income:readonly IncomeSource[],today:string,overrides:readonly IncomeOccurrenceOverride[]=[]){
  return income.filter(s=>s.active).flatMap(s=>{
    const next=nextIncomeOccurrence(s,today,overrides);
    if(!s.uncertain&&!next?.uncertain)return [];
    return [{id:s.id,name:s.name,amountOre:next?.amountOre??s.amount_ore,expectedDate:next?.date??s.expected_date??null}];
  }).sort((a,b)=>(a.expectedDate??"9999-12-31").localeCompare(b.expectedDate??"9999-12-31")||a.id.localeCompare(b.id));
}
export function missingInvoiceWarnings(input:PlanningInput,today:string):PlanningWarning[]{
  const p=input.planning;
  if(!p)return [];
  // The same pure completeness calculation used by the edge endpoint; no review writes.
  const report=buildDocumentCompleteness(p.documents,input.transactions??[],p.accounts,p.connections,today,{},{
    obligations:p.obligations,sources:[],settlements:p.settlements,resolutions:input.invoicePeriodResolutions??p.invoicePeriodResolutions??[]
  }).report;
  return report.expected_invoice_periods.filter(period=>period.status==="missing").map(period=>({
    code:"missing_invoice",message:"Missing Klarna invoice evidence: "+period.period_start+" – "+period.period_end+". Unknown amount due; verify before relying on available cash.",
    periodStart:period.period_start,periodEnd:period.period_end,unknownAmountDue:true
  }));
}
const monthIndex=(date:string)=>Number(date.slice(0,4))*12+Number(date.slice(5,7))-1;

/** Cash commitments, not economic spend. Never read lines or count a settlement as a new expense. */
export function plannedObligations(input:PlanningInput,today:string,through:string):{items:PlannedObligationDue[];warnings:PlanningWarning[]}{
  requireDate(today);requireDate(through);
  const items:PlannedObligationDue[]=[],warnings:PlanningWarning[]=[];
  const p=input.planning;
  if(!p)return {items,warnings};
  for(const o of [...p.obligations].sort((a,b)=>a.id.localeCompare(b.id))){
    if(o.status!=="open"&&o.status!=="partial")continue;
    const paid=p.settlements.filter(s=>s.obligation_id===o.id).reduce((sum,s)=>checkedAdd(sum,s.amount_ore),0);
    let remaining=checkedAdd(o.total_ore,-paid);
    if(remaining<=0)continue;
    const name=o.kind==="klarna_monthly_invoice"?"Klarna monthly invoice "+(o.period_end??"").slice(0,7):o.kind==="klarna_payment_plan"?"Klarna payment plan":"Klarna pay now";
    const add=(date:string,amountOre:number,estimated=false)=>items.push({source:"obligation",id:o.id,name,dueDate:date,amountOre,overdue:date<today,...(estimated?{dueDateEstimated:true as const}:{})});
    const anchor=o.charge_date;
    if(!anchor){
      warnings.push({code:"unknown_due_date",obligationId:o.id,remainingOre:remaining,unknownAmountDue:true,message:name+": remaining balance known, but due date unknown. Accountant must supply evidence or a dated assumption."});
      continue;
    }
    requireDate(anchor);
    if(o.kind==="klarna_payment_plan"&&o.instalment_amount_ore==null){
      if(anchor<=through)warnings.push({code:"unknown_instalment_schedule",obligationId:o.id,remainingOre:remaining,unknownAmountDue:true,message:name+": remaining balance known, but scheduled instalment amount unknown. Accountant must supply evidence or an assumption."});
      continue;
    }
    if(o.kind!=="klarna_payment_plan"){if(anchor<=through)add(anchor,remaining);continue;}
    const instalment=o.instalment_amount_ore;
    if(instalment==null||!Number.isSafeInteger(instalment)||instalment<=0)throw new Error("Invalid monetary amount.");
    if(anchor>through)continue;
    // Aggregate past scheduled instalments once; the stored anchor must be advanced after payment.
    const currentMonth=today.slice(0,7),startMonth=anchor.slice(0,7);
    let month=startMonth;
    if(anchor<today){
      const beforeCurrent=Math.max(0,monthIndex(today)-monthIndex(anchor));
      const elapsed=beforeCurrent+(occurrenceInMonth(anchor,currentMonth)<today?1:0);
      const n=BigInt(instalment)*BigInt(elapsed);
      const overdue=Number(n<BigInt(remaining)?n:BigInt(remaining));
      if(overdue>0){add(anchor,overdue);remaining-=overdue;}
      warnings.push({code:"overdue_plan_schedule",obligationId:o.id,message:name+": next unpaid instalment date has passed; verify the schedule and matched payments."});
      month=occurrenceInMonth(anchor,currentMonth)<today?shiftMonth(currentMonth,1):currentMonth;
    }
    for(;remaining>0&&month<=through.slice(0,7);){
      const date=occurrenceInMonth(anchor,month);
      if(date>=today&&date<=through&&date>=anchor){const amount=Math.min(instalment,remaining);add(date,amount);remaining-=amount;}
      const next=shiftMonth(month,1);if(next===month)break;month=next;
    }
  }
  return {items,warnings};
}

/** Prefer the latest selected SEK cash balances, not credit accounts or merged aliases.
 * Never publish a partial sum as cash. Preserve the last complete aggregate as stale if necessary.
 */
export function planningBalance(input:PlanningInput&{balance:CurrentBalance|null},today:string):CurrentBalance|null{
  const p=input.planning;
  if(!p)return input.balance;
  const selected=p.accounts.filter(a=>a.include_balance&&a.currency==="SEK"&&!a.merged_into_account_id&&!p.connections.find(c=>c.id===a.connection_id)?.disconnected_at);
  if(!selected.length)return input.balance?.balance_source==="bank"?{...input.balance,bank_balance_stale:true}:input.balance;
  if(selected.some(a=>a.last_balance_ore===null||!a.balance_at)){
    return input.balance?{...input.balance,bank_balance_stale:true}:null;
  }
  const amount=selected.reduce((sum,a)=>checkedAdd(sum,a.last_balance_ore!),0);
  const at=selected.map(a=>a.balance_at!).sort()[0]!;
  const stale=input.balance?.balance_source!=="bank"||input.balance.bank_balance_stale===true||input.balance.amount_ore!==amount||Date.parse(input.balance.bank_balance_at??"")!==Date.parse(at)
    ||selected.some(a=>{
      const c=p.connections.find(c=>c.id===a.connection_id);
      return !a.active||c?.status!=="active"||swedenToday(new Date(c.valid_until))<=today||swedenToday(new Date(a.balance_at!))!==today;
    });
  return {user_id:input.balance?.user_id??"",amount_ore:amount,as_of:at,bank_balance_at:at,balance_source:"bank",bank_balance_stale:stale};
}
