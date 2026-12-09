import { useMemo, useState } from "react";
import { buildDebtLedger, debtNextPaymentLabel, debtSchedule, monthBounds, planningBalance, payoffSelection, sumOre, type DebtLedgerItem, type DebtStatus, type FinanceSnapshot, type WorkspaceJudgements, type WorkspaceDebt, type WorkspaceExtras } from "@money-monkeys/core";
import { DebtChart, money, dateLabel, monthLabel } from "./charts";
import { Note, Warnings } from "./parts";

const sections:readonly {status:DebtStatus;label:string}[]=[
 {status:"needs_review",label:"Needs review"},{status:"with_collector",label:"With collector"},
 {status:"in_plan",label:"In a plan"},{status:"active",label:"Active"},{status:"disputed",label:"Disputed"},{status:"settled",label:"Settled"}
];
const statusLabel=(status:DebtStatus)=>sections.find(s=>s.status===status)?.label??status;
const pct=(value:number)=>Math.round(value*100);
const fmt=(value:number|null)=>value===null?"Balance unknown":money(value);
type Props={snapshot:FinanceSnapshot;today:string;judgements:WorkspaceJudgements;extras:WorkspaceExtras;onManage:(screen:"planning"|"bills"|"debts",id?:string)=>void};
function DebtCard({item,today,expanded,toggle,onManage}:{item:DebtLedgerItem;today:string;expanded:boolean;toggle:()=>void;onManage:Props["onManage"]}){
 const split=item.principalOre!==null&&item.feesOre!==null&&item.interestOre!==null;
 const plan=item.plan.total!==null?item.plan.paid+" of "+item.plan.total+" paid · "+item.plan.left+" left":item.monthsLeft!==null?item.monthsLeft+" months left":null;
 return <article className="rd-debt-card" id={"rd-row-"+item.id}>
   <button type="button" className="rd-debt-title" aria-expanded={expanded} onClick={toggle}>
     <span><strong>{item.label}</strong>{item.creditor!==item.label&&<small>{item.creditor}</small>}</span>
     <span className={"rd-debt-badge "+item.status}>{statusLabel(item.status)}</span>
     <b>{fmt(item.remainingOre)}</b><span aria-hidden="true">{expanded?"⌃":"⌄"}</span>
   </button>
   {item.progress!==null&&(item.paidOre>0||split)?<div className="rd-debt-progress"><span>Paid {money(item.paidOre)} of {fmt(item.totalClaimOre)} · {pct(item.progress)}%</span><progress max={1} value={item.progress} aria-label="Recorded payments as share of claim"/></div>:<p className="rd-foot">No payments recorded</p>}
   <div className="rd-debt-chips">
     <span className={item.nextPayment.overdue?"late":item.nextPayment.state===null?"review":""}>{debtNextPaymentLabel(item,today,money)}</span>
     {plan&&<span>{plan}{item.finishMonth&&" · done ≈ "+monthLabel(item.finishMonth+"-01")+" "+item.finishMonth.slice(0,4)}</span>}
     {!plan&&item.source==="debt"&&item.status!=="settled"&&<span className="review">Plan: {item.monthsLeftReason??"needs review"}</span>}
     {item.interestRateBps!==null?<span>{new Intl.NumberFormat("sv-SE",{maximumFractionDigits:2}).format(item.interestRateBps/100)} % {item.interestRateBps===0?"interest":"p.a."}</span>:item.kind==="loan"&&<span className="review">Interest: needs review</span>}
     {!item.kind&&item.source==="debt"&&<span className="review">Kind: needs review</span>}
   </div>
   {split&&<p className="rd-debt-components">Capital {money(item.principalOre!)} · Fees {money(item.feesOre!)} · Interest {money(item.interestOre!)}</p>}
   {!split&&item.remainingOre!==null&&item.remainingOre>0&&<p className="rd-foot">Amount not split into capital, fees and interest</p>}
   {expanded&&<div className="rd-debt-details">
     {item.notes&&<p>{item.notes}</p>}{item.rationale&&<p><b>Accountant rationale:</b> {item.rationale}</p>}
     {item.evidenceRef&&<p><b>Evidence:</b> {item.evidenceRef}</p>}{item.caseRef&&<p><b>Case:</b> {item.caseRef}</p>}
     {item.flags.length>0&&<p className="rd-review-flag">{item.flags.join(" · ")}</p>}
     {item.debtItems.length>0&&<><h3>Underlying invoices & charges</h3>{item.itemisation&&!item.itemisation.matches&&<p>Itemised {money(item.itemisation.itemisedOre)} of {fmt(item.itemisation.claimOre)}</p>}
       {item.debtItems.map(i=><div className="rd-debt-history" key={i.id}><span>{i.label}<small>{i.kind}{i.invoice_ref?" · "+i.invoice_ref:""}{i.due_date?" · "+i.due_date:""}{i.note?" · "+i.note:""}</small></span><b>{money(i.amount_ore)}</b></div>)}</>}
     <h3>Payment history</h3>{item.history.length?item.history.map(p=><div className="rd-debt-history" key={p.id}><span>{p.date??"Date unknown"}<small>{p.kind} · {p.linkedToBank?"Linked to bank row":"Off-bank"}{p.note?" · "+p.note:""}</small></span><b>{money(p.amountOre)}</b></div>):<p className="rd-foot">No ledger payment rows recorded.</p>}
     <div className="rd-debt-chips"><button className="rd-outline" onClick={()=>onManage(item.source==="debt"?"debts":item.source==="bill"?"bills":"planning",item.id.slice(item.source.length+1))}>{item.source==="debt"?"Edit":"View source records"}</button></div>
     {(item.source==="debt"||item.source==="bill")&&item.status!=="settled"&&<p className="rd-foot">Link bank payment: use <code>mm {item.source==="debt"?"debts":"bills"} settle</code> with the reviewed transaction ID and rationale.</p>}
   </div>}
 </article>;
}
export default function DebtsLedger({snapshot,today,judgements,extras,onManage}:Props){
 const ledger=useMemo(()=>buildDebtLedger(snapshot,judgements,today),[snapshot,judgements,today]);
 const {items,settled,totals}=ledger;
 const [expanded,setExpanded]=useState<Set<string>>(new Set());
 const [showSettled,setShowSettled]=useState(false);
 const [picked,setPicked]=useState<Set<string>>(new Set());
 const toggle=(id:string)=>setExpanded(old=>{const next=new Set(old);if(next.has(id))next.delete(id);else next.add(id);return next;});
 function focus(id:string){setExpanded(old=>new Set([...old,id]));requestAnimationFrame(()=>document.getElementById("rd-row-"+id)?.scrollIntoView({block:"center"}));}
 const breakdown=[{label:"Capital",value:totals.capitalOre,color:"#1f2f8f"},{label:"Fees",value:totals.feesOre,color:"#5b6fd6"},{label:"Interest",value:totals.interestOre,color:"#7b8ae0"},{label:"Not split",value:totals.unsplitOre,color:"#c6cef0"}];
 const owed=items.filter(i=>i.status==="active"||i.status==="in_plan"||i.status==="with_collector");
 const monthEnd=monthBounds(today.slice(0,7)).end;
 const cash=planningBalance(snapshot,today)?.amount_ore??null;
 const payable=owed.flatMap(i=>{
   if(judgements.commitments[i.id]?.payoffEligible===false)return [];
   const d=snapshot.debts.find(d=>"debt:"+d.id===i.id);
   if(d)return debtSchedule(d,monthEnd,today,snapshot.debtPayments??[]).map(p=>({id:i.id+":"+p.dueDate,name:i.label,date:p.dueDate,amountOre:p.amountOre}));
   return i.nextPayment.date&&i.nextPayment.date<=monthEnd&&i.nextPayment.amountOre? [{id:i.id,name:i.label,date:i.nextPayment.date,amountOre:i.nextPayment.amountOre}]:[];
 }).sort((a,b)=>a.date.localeCompare(b.date)||a.id.localeCompare(b.id));
 const selection=payoffSelection(cash,payable,picked);
 const chartRows:WorkspaceDebt[]=owed.filter(i=>i.remainingOre!==null).map(i=>({id:i.id,name:i.label,detail:i.notes,remainingOre:i.remainingOre!,paidOre:i.paidOre,dueOre:Math.min(i.remainingOre!,sumOre(payable.filter(p=>p.id===i.id||p.id.startsWith(i.id+":")).map(p=>p.amountOre))),date:i.nextPayment.date,status:"firm",source:i.source,items:[]}));
 const review=items.filter(i=>i.status==="needs_review"||i.flags.length>0);
 const jump=(id:string)=>document.getElementById(id)?.scrollIntoView({block:"start"});
 const cards=(list:DebtLedgerItem[])=>list.map(item=><DebtCard key={item.id} item={item} today={today} expanded={expanded.has(item.id)} toggle={()=>toggle(item.id)} onManage={onManage}/>);
 return <div className="rd-ledger">
  <header className="rd-ledger-hero"><p className="rd-kicker">Debts ledger</p><h1>You owe <span>{money(totals.owedOre)}</span></h1><p>{owed.length} debts · {settled.length} settled</p>
   <div className="rd-ledger-metrics"><div><small>Due in the next 30 days</small><b>{money(totals.nextThirtyDaysOre)}</b></div><div><small>Monthly plan payments</small><b>{money(totals.monthlyPlanOre)}</b></div><div><small>Of which family</small><b>{money(totals.familyOre)}</b></div></div>
   <div className="rd-ledger-stack" role="img" aria-label="Outstanding capital, fees, interest and unsplit balance">{breakdown.filter(b=>b.value>0).map(b=><div key={b.label} style={{flex:b.value,background:b.color}}/>)}</div>
   <div className="rd-ledger-legend">{breakdown.map(b=><span key={b.label}><i style={{background:b.color}}/>{b.label} <b>{money(b.value)}</b></span>)}</div>
   <div className="rd-ledger-excluded"><button onClick={()=>jump("rd-debt-disputed")}>Disputed {money(totals.disputedOre)}</button><button onClick={()=>review[0]&&focus(review[0].id)}>Needs review {review.length}</button><button onClick={()=>{const unknown=items.find(i=>i.remainingOre===null);if(unknown)focus(unknown.id);}}>Balance unknown {totals.unknownBalanceCount}</button></div>
  </header>
  {sections.filter(s=>s.status!=="settled").map(s=>{const rows=items.filter(i=>s.status==="needs_review"?i.status==="needs_review"||(i.status!=="disputed"&&i.flags.length>0):i.status===s.status&&(i.status==="disputed"||i.flags.length===0));return rows.length?<section className="rd-debt-section" key={s.status} id={"rd-debt-"+s.status}><h2>{s.label} <small>{rows.length}</small></h2>{cards(rows)}</section>:null;})}
  {!items.length&&<p className="rd-foot">No outstanding debt records.</p>}
  <section className="rd-debt-section"><button className="rd-debt-settled" aria-expanded={showSettled} onClick={()=>setShowSettled(!showSettled)}><span>Settled · {settled.length}</span><span>{money(totals.settledPaidOre)} recorded paid {showSettled?"⌃":"⌄"}</span></button>{showSettled&&cards(settled)}</section>
  <div className="rd-ledger-bottom"><section><h2>Paid and outstanding</h2><DebtChart rows={chartRows} onSelect={focus}/><Warnings warnings={ledger.warnings}/><button className="rd-link" onClick={()=>onManage("debts")}>Manage debt records →</button></section>
   <aside><h2>Payoff planner</h2><p className="rd-sidelead">Choose recorded payments to cover from {money(cash)} available.</p>{payable.map(p=><label className="rd-planner-row" key={p.id}><input type="checkbox" checked={picked.has(p.id)} onChange={()=>setPicked(old=>{const next=new Set(old);if(next.has(p.id))next.delete(p.id);else next.add(p.id);return next;})}/><span>{p.name}<small>{dateLabel(p.date)}</small></span><b>{money(p.amountOre)}</b></label>)}
   <div className="rd-plan-result"><div className="rd-big">{money(selection.leftOre)}</div><p>{money(selection.selectedOre)} selected</p><progress aria-label="Cash selected" max={Math.max(1,cash??0)} value={Math.min(Math.max(1,cash??0),selection.selectedOre)}/></div>
   <Note extras={extras} page="debts" month={today.slice(0,7)} onManage={()=>onManage("planning")}/></aside></div>
 </div>;
}
