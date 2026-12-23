import type { Debt,DebtItem,DebtPayment,DebtKind,DebtStatus,DebtNextState } from "./database";
import type { DebtAudit, FinanceSnapshot } from "./finance-repository";
import { checkedAdd } from "./money";
import { addDays,shiftMonth } from "./dates";
import { workspaceCommitments,sumOre,type WorkspaceJudgements } from "./redesign-model";

export type DebtLedgerItem = {
 id:string; source:"debt"|"bill"|"obligation"|"off"; label:string; creditor:string;
 kind:DebtKind|null; status:DebtStatus; remainingOre:number|null; principalOre:number|null; feesOre:number|null; interestOre:number|null;
 paidOre:number; totalClaimOre:number|null; progress:number|null;
 nextPayment:{state:DebtNextState|null;date:string|null;amountOre:number|null;overdue:boolean;noticeExpectedBy:string|null};
 plan:{total:number|null;paid:number;left:number|null}; interestRateBps:number|null; monthsLeft:number|null; monthsLeftReason:string|null;
 finishMonth:string|null; monthlyOre:number|null; itemisation:{itemisedOre:number;claimOre:number|null;matches:boolean}|null;
 notes:string; rationale:string|null; evidenceRef:string|null; caseRef:string|null; flags:string[];
 payments:DebtPayment[]; debtItems:DebtItem[];
 history:{id:string;date:string|null;amountOre:number;linkedToBank:boolean;kind:string;note:string}[];
};
const active=(status:DebtStatus)=>status==="active"||status==="in_plan"||status==="with_collector";
export function monthsRemaining(debt:Debt,paidCount:number):{months:number|null;reason:string|null}{
 if(debt.remaining_balance_ore===0||debt.status==="settled")return {months:0,reason:null};
 if(debt.plan_instalments_total!=null)return {months:Math.max(0,debt.plan_instalments_total-paidCount),reason:null};
 const payment=debt.instalment_amount_ore,rate=debt.interest_rate_bps;
 if(!payment||rate==null)return {months:null,reason:"needs review"};
 // Compare the first month's interest exactly, using integer öre and basis points.
 if(BigInt(payment)*120000n<=BigInt(debt.remaining_balance_ore)*BigInt(rate))return {months:null,reason:"instalment does not cover interest"};
 if(rate===0)return {months:Number((BigInt(debt.remaining_balance_ore)+BigInt(payment)-1n)/BigInt(payment)),reason:null};
 const r=rate/120000;
 const months=Math.ceil(-Math.log1p(-debt.remaining_balance_ore*r/payment)/Math.log1p(r));
 return Number.isSafeInteger(months)&&months>=0?{months,reason:null}:{months:null,reason:"needs review"};
}
function progress(paid:number,remaining:number|null){
 const claim=remaining===null?null:checkedAdd(paid,remaining);
 return {totalClaimOre:claim,progress:claim!==null&&claim>0?paid/claim:null};
}
function fromDebt(d:Debt,payments:DebtPayment[],debtItems:DebtItem[],judgements:WorkspaceJudgements,today:string,audit?:DebtAudit):DebtLedgerItem{
 const rule=judgements.commitments["debt:"+d.id];
 const paidOre=sumOre(payments.map(p=>p.amount_ore));
 const paidCount=payments.filter(p=>p.kind==="instalment"||p.kind==="final").length;
 const status=d.remaining_balance_ore===0||d.status==="settled"?"settled":d.status??"active";
 const kind=d.kind??null,flags:string[]=[];
 if(!kind)flags.push("Debt kind needs review");
 const state=d.next_payment_state??null;
 const date=state==="scheduled"?d.next_payment_date??null:null;
 const amount=state==="scheduled"||state==="awaiting_notice"?Math.min(d.remaining_balance_ore,d.next_payment_ore??d.instalment_amount_ore??d.remaining_balance_ore):null;
 if(state===null||state==="scheduled"&&!date)flags.push("Next payment needs review");
 if(kind==="loan"&&d.interest_rate_bps==null)flags.push("Interest needs review");
 if(status==="needs_review")flags.push("Debt status needs review");
 const {months,reason}=monthsRemaining(d,paidCount);
 const claim=progress(paidOre,d.remaining_balance_ore);
 const itemisedOre=sumOre(debtItems.map(i=>i.amount_ore));
 return {id:"debt:"+d.id,source:"debt",label:d.label??d.creditor,creditor:d.creditor,kind,status,
 remainingOre:d.remaining_balance_ore,principalOre:d.remaining_principal_ore??null,feesOre:d.remaining_fees_ore??null,interestOre:d.remaining_interest_ore??null,paidOre,...claim,
 nextPayment:{state,date,amountOre:amount,overdue:!!date&&date<today&&d.remaining_balance_ore>0&&status!=="settled",noticeExpectedBy:d.notice_expected_by??null},
 plan:{total:d.plan_instalments_total??null,paid:paidCount,left:d.plan_instalments_total==null?null:Math.max(0,d.plan_instalments_total-paidCount)},interestRateBps:d.interest_rate_bps??null,monthsLeft:months,monthsLeftReason:reason,
 finishMonth:months!==null&&(months===0||shiftMonth(today.slice(0,7),months)!==today.slice(0,7))?shiftMonth(today.slice(0,7),months):null,monthlyOre:d.instalment_amount_ore,
 itemisation:debtItems.length?{itemisedOre,claimOre:claim.totalClaimOre,matches:itemisedOre===claim.totalClaimOre}:null,
 notes:d.notes??"",rationale:audit?.rationale??rule?.rationale??null,evidenceRef:d.evidence_ref??audit?.evidence_ref??null,caseRef:d.case_ref??null,flags,payments,debtItems,history:payments.map(p=>({id:p.id,date:p.paid_on,amountOre:p.amount_ore,linkedToBank:p.transaction_id!==null,kind:p.kind,note:p.note??""}))};
}
function legacy(id:string,source:DebtLedgerItem["source"],label:string,creditor:string,remainingOre:number|null,paidOre:number,kind:DebtKind|null,status:DebtStatus,date:string|null,amountOre:number|null,today:string,notes:string,rationale:string|null):DebtLedgerItem{
 const flags:string[]=[];
 if(remainingOre===null)flags.push("Balance unknown");
 if(status==="needs_review")flags.push("Commitment needs review");
 if(status!=="settled"&&!date)flags.push("Next payment needs review");
 return {id,source,label,creditor,kind,status:remainingOre===0?"settled":status,remainingOre,paidOre,...progress(paidOre,remainingOre),
 principalOre:null,feesOre:null,interestOre:null,nextPayment:{state:date?"scheduled":remainingOre===0?"none_due":null,date,amountOre,overdue:!!date&&date<today&&(remainingOre??0)>0,noticeExpectedBy:null},
 plan:{total:null,paid:0,left:null},interestRateBps:null,monthsLeft:null,monthsLeftReason:"needs review",finishMonth:null,monthlyOre:null,itemisation:null,
 notes,rationale,evidenceRef:null,caseRef:null,flags,payments:[],debtItems:[],history:[]};
}
export function buildDebtLedger(snapshot:FinanceSnapshot,judgements:WorkspaceJudgements,today:string){
 const ws=workspaceCommitments(snapshot,today,addDays(today,30),judgements,true);
 const replaced=new Set(snapshot.debts.flatMap(d=>d.workspace_ref?[d.workspace_ref,d.workspace_ref.startsWith("off:")?d.workspace_ref:"off:"+d.workspace_ref]:[]));
 const linked=new Set((snapshot.debtItems??[]).flatMap(i=>[...(i.bill_id?["bill:"+i.bill_id]:[]),...(i.obligation_id?["obligation:"+i.obligation_id]:[])]));
 const duplicates=new Set(ws.excluded.filter(d=>d.status==="duplicate").map(d=>d.id));
 const entries=snapshot.debts.filter(d=>!duplicates.has("debt:"+d.id)&&!replaced.has("debt:"+d.id)).map(d=>fromDebt(d,(snapshot.debtPayments??[]).filter(p=>p.debt_id===d.id),(snapshot.debtItems??[]).filter(i=>i.debt_id===d.id),judgements,today,[...(snapshot.debtAudits??[])].filter(a=>a.entity_id===d.id).sort((a,b)=>b.created_at.localeCompare(a.created_at)||b.id.localeCompare(a.id))[0]));
 for(const d of [...ws.firm,...ws.family,...ws.excluded]){
   if(d.source==="debt"||d.source==="off"||duplicates.has(d.id)||linked.has(d.id)||replaced.has(d.id))continue;
   const sourceId=d.id.slice(d.source.length+1),bill=snapshot.bills.find(b=>b.id===sourceId),obligation=snapshot.planning?.obligations.find(o=>o.id===sourceId);
   if(d.source==="bill"&&bill?.recurrence!=="none")continue;
   const status:DebtStatus=d.status==="firm"||d.status==="family"?"active":d.status==="disputed"?"disputed":"needs_review";
   const date=judgements.commitments[d.id]?.noDueDate?null:bill?.due_date??obligation?.charge_date??d.date;
   entries.push(legacy(d.id,d.source,d.name,bill?.title??d.name,d.remainingOre,d.paidOre,d.status==="family"?"family":obligation?.kind==="klarna_payment_plan"?"instalment_plan":null,status,date,date?(d.items[0]?.amountOre??Math.min(d.remainingOre,obligation?.instalment_amount_ore??d.remainingOre)):null,today,d.detail,d.rationale??null));
 }
 for(const off of judgements.offCatalog){
   if(replaced.has(off.id))continue;
   entries.push(legacy(off.id,"off",off.name,off.name,off.remainingOre,0,off.status==="family"?"family":null,off.status==="firm"||off.status==="family"?"active":off.status==="disputed"?"disputed":"needs_review",null,null,today,off.detail,off.rationale??null));
 }
 // Paid one-offs and settled obligations are visible separately, never counted again.
 for(const b of snapshot.bills.filter(b=>b.recurrence==="none"&&b.status!=="cancelled")){
   const id="bill:"+b.id;if(entries.some(d=>d.id===id)||linked.has(id)||replaced.has(id)||duplicates.has(id))continue;
   const paid=sumOre(snapshot.transactions.filter(t=>t.bill_id===b.id&&t.occurrence_date===b.due_date&&t.direction==="expense").map(t=>t.amount_ore));
   if(b.status==="paid"||paid>=b.amount_ore)entries.push(legacy(id,"bill",judgements.commitments[id]?.label??b.title,b.title,0,paid,null,"settled",null,null,today,b.notes??"",judgements.commitments[id]?.rationale??null));
 }
 for(const o of snapshot.planning?.obligations??[]){
   const id="obligation:"+o.id;if(o.status!=="settled"||linked.has(id)||replaced.has(id)||duplicates.has(id)||entries.some(d=>d.id===id))continue;
   const paid=sumOre((snapshot.planning?.settlements??[]).filter(p=>p.obligation_id===o.id).map(p=>p.amount_ore));
   entries.push(legacy(id,"obligation",judgements.commitments[id]?.label??"Recorded obligation",judgements.commitments[id]?.label??"Recorded obligation",0,paid,o.kind==="klarna_payment_plan"?"instalment_plan":null,"settled",null,null,today,"",judgements.commitments[id]?.rationale??null));
 }
 // Expose existing payment evidence for every supported source without synthesising ledger rows.
 for(const item of entries){
   const sourceId=item.id.slice(item.source.length+1);
   if(item.source==="bill"){
     const bill=snapshot.bills.find(b=>b.id===sourceId);
     item.history=snapshot.transactions.filter(t=>t.bill_id===sourceId&&t.occurrence_date===bill?.due_date&&t.direction==="expense").map(t=>({id:t.id,date:t.transaction_date,amountOre:t.amount_ore,linkedToBank:!!t.bank_account_id,kind:"Bill payment",note:t.notes??""}));
   }else if(item.source==="obligation"){
     item.history=(snapshot.planning?.settlements??[]).filter(s=>s.obligation_id===sourceId).map(s=>{
       const tx=snapshot.transactions.find(t=>t.id===s.transaction_id);
       return {id:s.transaction_id,date:tx?.transaction_date??null,amountOre:s.amount_ore,linkedToBank:true,kind:"Obligation settlement",note:tx?.notes??""};
     });
   }
   item.history.sort((a,b)=>(b.date??"").localeCompare(a.date??"")||a.id.localeCompare(b.id));
 }
 const settled=entries.filter(d=>d.status==="settled"||d.remainingOre===0);
 const items=entries.filter(d=>!settled.includes(d)).sort((a,b)=>Number(b.nextPayment.overdue)-Number(a.nextPayment.overdue)||(a.nextPayment.date??"9999").localeCompare(b.nextPayment.date??"9999")||(b.remainingOre??0)-(a.remainingOre??0)||a.id.localeCompare(b.id));
 const owed=items.filter(d=>active(d.status)&&d.remainingOre!==null);
 const total=(rows:DebtLedgerItem[])=>sumOre(rows.map(d=>d.remainingOre??0));
 const split=owed.filter(d=>d.principalOre!==null&&d.feesOre!==null&&d.interestOre!==null);
 const totals={owedOre:total(owed),familyOre:total(owed.filter(d=>d.kind==="family")),disputedOre:total(items.filter(d=>d.status==="disputed")),unreviewedOre:total(items.filter(d=>d.status==="needs_review")),unknownBalanceCount:items.filter(d=>d.remainingOre===null).length,
 capitalOre:sumOre(split.map(d=>d.principalOre!)),feesOre:sumOre(split.map(d=>d.feesOre!)),interestOre:sumOre(split.map(d=>d.interestOre!)),unsplitOre:total(owed.filter(d=>!split.includes(d))),
 paidOre:sumOre(entries.map(d=>d.paidOre)),settledPaidOre:sumOre(settled.map(d=>d.paidOre)),nextThirtyDaysOre:sumOre(owed.filter(d=>d.nextPayment.date&&d.nextPayment.date>=today&&d.nextPayment.date<=addDays(today,30)).map(d=>d.nextPayment.amountOre??0)),monthlyPlanOre:sumOre(owed.filter(d=>d.status==="in_plan").map(d=>d.monthlyOre??0))};
 const warnings=[...ws.warnings,...items.flatMap(d=>d.flags.map(flag=>d.label+": "+flag))];
 return {items,settled,totals,warnings:[...new Set(warnings)]};
}
export function debtNextPaymentLabel(item:DebtLedgerItem,today:string,format:(ore:number)=>string){
 const next=item.nextPayment;
 if(next.state==="awaiting_notice")return "Date unknown · awaiting invoice"+(next.noticeExpectedBy?" (expected by "+next.noticeExpectedBy+")":"");
 if(next.state==="none_due")return "No payment due";
 if(next.state==="scheduled"&&next.date){
   const overdue=next.overdue?" · Overdue "+Math.round((Date.parse(today)-Date.parse(next.date))/86400000)+" days":"";
   return next.date+(next.amountOre!==null?" · "+format(next.amountOre):"")+overdue;
 }
 return "Next payment: needs review";
}
