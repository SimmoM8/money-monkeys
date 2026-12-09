import type { ForecastAssumption } from "./assumptions";
import type { DebtPayment, DebtItem, BankAccount, BankConnection, CurrentBalance, IncomeSource, Transaction } from "./database";
import type { Obligation, ObligationSettlement } from "./obligations";
import { buildDocumentCompleteness, type CompletenessDocument } from "./source-documents";
import { monthBounds, occurrenceInMonth, requireDate, shiftMonth, swedenToday } from "./dates";
import { checkedAdd } from "./money";

export type PlanningEvidence={
  obligations:readonly Pick<Obligation,"id"|"kind"|"status"|"period_start"|"period_end"|"charge_date"|"total_ore"|"instalment_amount_ore">[];
  settlements:readonly Pick<ObligationSettlement,"obligation_id"|"transaction_id"|"amount_ore">[];
  documents:readonly CompletenessDocument[];
  accounts:readonly Pick<BankAccount,"id"|"connection_id"|"active"|"include_balance"|"currency"|"last_balance_ore"|"balance_at"|"merged_into_account_id">[];
  connections:readonly Pick<BankConnection,"id"|"aspsp_name"|"aspsp_country"|"status"|"disconnected_at"|"valid_until">[];
};
export type PlanningInput={debtPayments?:readonly DebtPayment[];debtItems?:readonly DebtItem[];planning?:PlanningEvidence;transactions?:readonly Transaction[];assumptions?:readonly ForecastAssumption[]};
export type PlanningWarning={code:string;message:string;obligationId?:string;periodStart?:string;periodEnd?:string;unknownAmountDue?:true;remainingOre?:number};
export type PlannedObligationDue={source:"obligation";id:string;name:string;dueDate:string;amountOre:number;overdue:boolean;dueDateEstimated?:true};

export function incomeDateForMonth(source:IncomeSource,month:string):string|null {
  if(!source.active)return null;
  const expected=source.expected_date??null;
  if(expected)requireDate(expected);
  if(source.frequency==="once")return expected?.slice(0,7)===month?expected:null;
  if(expected&&month<expected.slice(0,7))return null;
  if(expected&&month===expected.slice(0,7))return expected;
  if(!Number.isInteger(source.pay_day)||source.pay_day<1||source.pay_day>31)throw new Error("Day must be 1–31.");
  return month+"-"+String(Math.min(source.pay_day,Number(monthBounds(month).end.slice(8)))).padStart(2,"0");
}
export function nextIncomeDate(source:IncomeSource,today:string):string|null {
  requireDate(today);
  if(!source.active)return null;
  if(source.frequency==="once")return source.expected_date&&source.expected_date>=today?requireDate(source.expected_date):null;
  let month=today.slice(0,7);
  if(source.expected_date&&source.expected_date.slice(0,7)>month)month=source.expected_date.slice(0,7);
  const date=incomeDateForMonth(source,month);
  if(date&&date>=today)return date;
  const next=shiftMonth(month,1);
  if(next===month)return null;
  return incomeDateForMonth(source,next);
}
export function uncertainIncomeSources(income:readonly IncomeSource[],today:string){
  return income.filter(s=>s.active&&s.uncertain).map(s=>({id:s.id,name:s.name,amountOre:s.amount_ore,expectedDate:nextIncomeDate(s,today)??s.expected_date??null}))
    .sort((a,b)=>(a.expectedDate??"9999-12-31").localeCompare(b.expectedDate??"9999-12-31")||a.id.localeCompare(b.id));
}
export function missingInvoiceWarnings(input:PlanningInput,today:string):PlanningWarning[]{
  const p=input.planning;
  if(!p)return [];
  // The same pure completeness calculation used by the edge endpoint; no review writes.
  const report=buildDocumentCompleteness(p.documents,input.transactions??[],p.accounts,p.connections,today,{},{
    obligations:p.obligations,sources:[],settlements:p.settlements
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
