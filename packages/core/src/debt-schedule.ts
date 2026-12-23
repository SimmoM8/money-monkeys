import type { Debt, DebtPayment } from "./database";
import { debtDueDate } from "./catalog";
import { occurrenceInMonth, requireDate, shiftMonth } from "./dates";
import type { PlanningWarning } from "./planning";
export function debtSchedule(debt:Debt, through:string, today:string, payments:readonly DebtPayment[]=[], includePastLegacy=false){
 requireDate(today);requireDate(through);
 const items:{source:"debt";id:string;name:string;dueDate:string;amountOre:number;overdue:boolean;dueDateEstimated?:true}[]=[];
 if(debt.remaining_balance_ore<=0||debt.status==="settled"||debt.status==="disputed"||debt.status==="needs_review"||debt.next_payment_state==="none_due")return items;
 if(debt.next_payment_state==="awaiting_notice"){
   const date=debt.notice_expected_by??null;
   if(!date)return items;
   requireDate(date);
   const amount=debt.next_payment_ore??debt.instalment_amount_ore??debt.remaining_balance_ore;
   if(amount&&date<=through){
     const amountOre=Math.min(debt.remaining_balance_ore,amount);
     items.push({source:"debt",id:debt.id,name:debt.label??debt.creditor,dueDate:date,amountOre,overdue:date<today,dueDateEstimated:true});
   }
   return items;
 }
 const explicit=debt.next_payment_state==="scheduled";
 const anchor=explicit?debt.next_payment_date:null;
 if(explicit&&!anchor)return items;
 let remaining=debt.remaining_balance_ore;
 let count=debt.plan_instalments_total==null?Infinity:Math.max(0,debt.plan_instalments_total-payments.filter(p=>p.debt_id===debt.id&&(p.kind==="instalment"||p.kind==="final")).length);
 let month=(anchor??today).slice(0,7);
 for(let first=true;month<=through.slice(0,7)&&remaining>0&&count>0;first=false){
   const date=anchor?occurrenceInMonth(anchor,month):debtDueDate(debt,month);
   if(!date)break;
   const amount=first&&explicit?(debt.next_payment_ore??debt.instalment_amount_ore??remaining):debt.instalment_amount_ore;
   if(!amount)break;
   if(date<=through&&(explicit||includePastLegacy||date>=today)){
     const amountOre=Math.min(remaining,amount);
     items.push({source:"debt",id:debt.id,name:debt.label??debt.creditor,dueDate:date,amountOre,overdue:date<today});
     remaining-=amountOre;count--;
   }
   if(explicit&&debt.plan_frequency!=="monthly")break;
   const next=shiftMonth(month,1);if(next===month)break;month=next;
 }
 return items;
}
export function debtScheduleWarnings(debts:readonly Debt[]):PlanningWarning[]{
 return debts.filter(d=>d.remaining_balance_ore>0&&d.status!=="settled"&&d.status!=="disputed"&&d.status!=="needs_review"&&((d.next_payment_state==="awaiting_notice"&&!d.notice_expected_by)||(d.next_payment_state==null&&(d.due_day==null||d.instalment_amount_ore==null))))
 .map(d=>({code:"unknown_debt_date",message:(d.label??d.creditor)+": payment date unknown; not scheduled.",unknownAmountDue:true,remainingOre:d.remaining_balance_ore}));
}

/** Only explicit links replace another liability; never match creditors or descriptions. */
export function debtSourceReplaced(input:{debts:readonly Debt[];debtItems?:readonly import("./database").DebtItem[]} ,source:"debt"|"bill"|"obligation",id:string){
 return input.debts.some(d=>d.id!==id&&d.workspace_ref===source+":"+id)||
  (input.debtItems??[]).some(i=>source==="bill"?i.bill_id===id:source==="obligation"?i.obligation_id===id:false);
}
