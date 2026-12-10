import type { DebtLedgerItem } from "../../packages/core/src/debt-ledger";
import type { UpcomingDebtPayment } from "../../packages/core/src/debt-upcoming";

// Shared display-only vocabulary for desktop and mobile. No decisions based on names or notes.
export const kr=(ore:number)=>new Intl.NumberFormat("sv-SE",{minimumFractionDigits:ore%100===0?0:2,maximumFractionDigits:2}).format(ore/100)+" kr";
export const wholeKr=(ore:number)=>new Intl.NumberFormat("sv-SE",{maximumFractionDigits:0}).format(ore/100)+" kr";
export const shortDate=(date:string)=>new Intl.DateTimeFormat("en-GB",{day:"numeric",month:"short",timeZone:"UTC"}).format(new Date(date+"T00:00:00Z"));
export const balanceText=(ore:number|null)=>ore===null?"Balance not known yet":kr(ore);
export const paymentAmount=(ore:number|null)=>ore===null?"Amount not known yet":kr(ore);
const placeholder="Recorded obligation";
export const debtName=(name:string)=>name===placeholder?"Earlier obligation":name||"Unnamed debt";
export const statusChip=(status:DebtLedgerItem["status"])=>({with_collector:"With debt collector",in_plan:"Payment plan",disputed:"Disputed",settled:"Paid",active:null,needs_review:null}[status]);
export function optionLabel(value:string){
 const labels:Record<string,string>={"":"Not set",awaiting_notice:"Waiting for the letter",none_due:"Nothing due",scheduled:"Scheduled",with_collector:"With debt collector",in_plan:"Payment plan",disputed:"Disputed",settled:"Paid",active:"Active",needs_review:"Not confirmed",collector_case:"Debt collector",instalment_plan:"Payment plan",loan:"Loan",family:"Family",other:"Other",monthly:"Monthly"};
 return labels[value]??value;
}
export function nextText(item:DebtLedgerItem,dateLabel=shortDate){
 const n=item.nextPayment;
 if(item.status==="settled")return "Paid";
 if(n.state==="scheduled"&&n.date)return (n.overdue?"Was due ":"Next: ")+dateLabel(n.date)+" · "+paymentAmount(n.amountOre);
 if(n.state==="awaiting_notice")return "Waiting for the letter"+(n.noticeExpectedBy?" · expected by "+dateLabel(n.noticeExpectedBy):"");
 if(n.state==="none_due")return "Nothing due";
 return item.status==="with_collector"?"No payment plan yet":item.status==="disputed"?"On hold":"No date yet";
}
export function rowTiming(item:DebtLedgerItem,dateLabel=shortDate){
 const n=item.nextPayment;
 return n.state==="scheduled"&&n.date&&item.status!=="settled"?(n.overdue?"Overdue":dateLabel(n.date)):nextText(item,dateLabel);
}
export function upcomingText(p:UpcomingDebtPayment,dateLabel=shortDate){
 return p.awaiting?"Waiting for the letter"+(p.date?" · expected by "+dateLabel(p.date):""):p.date?(p.overdue?"Was due ":"")+dateLabel(p.date):"No date yet";
}
export const interestText=(rate:number|null)=>rate===null?null:rate===0?"No interest":new Intl.NumberFormat("sv-SE",{maximumFractionDigits:2}).format(rate/100)+" % a year";
export function paymentProgress(item:DebtLedgerItem){
 if(item.plan.total!==null&&item.plan.total>0)return {value:Math.min(1,item.plan.paid/item.plan.total),text:item.plan.paid+" of "+item.plan.total+" paid"};
 if(item.paidOre>0&&item.totalClaimOre!==null&&item.totalClaimOre>0)return {value:Math.min(1,item.paidOre/item.totalClaimOre),text:"Paid "+kr(item.paidOre)+" of "+kr(item.totalClaimOre)};
 return null;
}
export const groupNames=["Debt collectors","Payment plans","Rent & bills","Loans & other","Family","Disputed"] as const;
function groupIndex(item:DebtLedgerItem){
 if(item.status==="disputed")return 5;
 if(item.kind==="family")return 4;
 if(item.status==="in_plan"||item.kind==="instalment_plan")return 1;
 if(item.kind==="collector_case")return 0;
 return item.source==="bill"?2:3;
}
export function debtGroups(items:readonly DebtLedgerItem[]){
 return groupNames.map((name,index)=>{
   const rows=items.filter(i=>groupIndex(i)===index).sort((a,b)=>Number(b.nextPayment.overdue)-Number(a.nextPayment.overdue)||(a.nextPayment.date??"9999").localeCompare(b.nextPayment.date??"9999")||(b.remainingOre??-1)-(a.remainingOre??-1)||a.id.localeCompare(b.id));
   return {name,rows,subtotal:rows.reduce((sum,i)=>sum+(i.remainingOre??0),0),unknown:rows.some(i=>i.remainingOre===null)};
 }).filter(g=>g.rows.length);
}
export function paidEntries(items:readonly DebtLedgerItem[]){
 const latest=(i:DebtLedgerItem)=>i.history.reduce((date,p)=>p.date&&p.date>date?p.date:date,"");
 const earlier=items.filter(i=>i.label===placeholder);
 return {named:items.filter(i=>i.label!==placeholder).sort((a,b)=>latest(b).localeCompare(latest(a))||a.id.localeCompare(b.id)),earlierCount:earlier.length,earlierPaid:earlier.reduce((sum,i)=>sum+i.paidOre,0)};
}
export const itemType=(kind:string)=>({invoice:"Invoice",collection_fee:"Collection fee",interest:"Interest",reminder_fee:"Reminder fee",other:"Other charge"} as Record<string,string>)[kind]??"Other charge";
export const paymentType=(kind:string)=>({instalment:"Instalment",final:"Final payment",partial:"Part payment",fee:"Fee",other:"Payment","Bill payment":"Bill payment","Obligation settlement":"Payment"} as Record<string,string>)[kind]??"Payment";
export function breakdown(item:DebtLedgerItem){
 return item.principalOre!==null&&item.feesOre!==null&&item.interestOre!==null?"Borrowed amount "+kr(item.principalOre)+" · Fees "+kr(item.feesOre)+" · Interest "+kr(item.interestOre):null;
}
