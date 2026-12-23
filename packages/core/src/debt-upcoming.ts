import type { buildDebtLedger } from "./debt-ledger";
import type { FinanceSnapshot } from "./finance-repository";
import { debtSchedule } from "./debt-schedule";
import { monthBounds, shiftMonth } from "./dates";
import { sumOre, workspaceForecast, type WorkspaceJudgements, type WorkspaceExtras } from "./redesign-model";

export type UpcomingDebtPayment={id:string;debtId:string;name:string;date:string|null;amountOre:number|null;awaiting:boolean;overdue:boolean};

/** Bills and debts due before payday. Awaiting letters count only when an accountant set a payable-by date. */
export function debtUpcomingPayments(data:ReturnType<typeof buildDebtLedger>,snapshot:FinanceSnapshot,today:string,judgements:WorkspaceJudgements,extras:WorkspaceExtras){
 const payday=workspaceForecast(snapshot,today,monthBounds(shiftMonth(today.slice(0,7),1)).end,judgements,extras,{rent:false,csn:false,small:false}).payday;
 const through=payday??monthBounds(today.slice(0,7)).end;
 const payments:UpcomingDebtPayment[]=[];
 for(const item of data.items){
   if(item.status==="disputed"||item.status==="settled"||item.nextPayment.state==="none_due")continue;
   const next=item.nextPayment;
   if(next.state==="awaiting_notice"){
     const date=next.noticeExpectedBy;
     payments.push({id:item.id+":letter",debtId:item.id,name:item.label,date,amountOre:next.amountOre??item.remainingOre,awaiting:true,overdue:!!date&&date<today});
   }else if(next.state==="scheduled"&&next.date){
     payments.push({id:item.id+":"+next.date,debtId:item.id,name:item.label,date:next.date,amountOre:next.amountOre,awaiting:false,overdue:next.date<today});
     const debt=snapshot.debts.find(d=>"debt:"+d.id===item.id);
     // Keep the first recorded payment even beyond the current period; later instalments
     // use the existing schedule through the later of payday and next month's end.
     const horizon=monthBounds(shiftMonth(today.slice(0,7),1)).end;
     if(debt)for(const payment of debtSchedule(debt,horizon,today,snapshot.debtPayments??[])){
       if(payment.dueDate>next.date)payments.push({id:item.id+":"+payment.dueDate,debtId:item.id,name:item.label,date:payment.dueDate,amountOre:payment.amountOre,awaiting:false,overdue:payment.overdue});
     }
   }
 }
 payments.sort((a,b)=>Number(b.overdue)-Number(a.overdue)||(a.date??"9999").localeCompare(b.date??"9999")||a.id.localeCompare(b.id));
 const due=payments.filter(p=>p.overdue||(p.date!==null&&p.date<=through));
 const pending=payments.filter(p=>p.awaiting&&p.date===null);
 return {payments,payday,dueOre:sumOre(due.map(p=>p.amountOre??0)),awaitingOre:sumOre(due.filter(p=>p.awaiting).map(p=>p.amountOre??0)),pendingDateOre:sumOre(pending.map(p=>p.amountOre??0)),unknownDue:due.some(p=>p.amountOre===null)||pending.some(p=>p.amountOre===null)};
}
