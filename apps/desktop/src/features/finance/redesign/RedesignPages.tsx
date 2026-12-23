import { useMemo, useState, useRef, useEffect } from "react";
import { checkedAdd, monthBounds, shiftMonth, sumOre, workspaceForecast, workspaceJudgements, workspaceSpending, payoffSelection, type FinanceSnapshot, type WorkspaceExtras, type WorkspaceJudgements, type WorkspaceDebt, buildDebtLedger, debtUpcomingPayments, debtSchedule, planningBalance, type DebtLedgerItem, type Debt, type FinanceRepository } from "@money-monkeys/core";
import { COLORS, dateLabel, monthLabel, money, signed, whole, StepChart, SpendingChart, DebtChart } from "./charts";
import { Hero, Segmented, Stat, Stack, Timeline, Note, Warnings, DebtSummary, type Page, type Navigate } from "./parts";
import { Editor } from "../CatalogScreen";
import { kr, balanceText, paymentAmount, debtName, statusChip, rowTiming, nextText, upcomingText, interestText, paymentProgress, debtGroups, paidEntries, itemType, paymentType, breakdown } from "../../../../../shared/debt-presentation";
import "./redesign.css";

type Props={repository:FinanceRepository;busy:boolean;run:(operation:()=>Promise<void>)=>Promise<boolean>;snapshot:FinanceSnapshot;today:string;extras:WorkspaceExtras;page:Page;onNavigate:Navigate;onManage:(screen:"planning"|"bills"|"cash-flow"|"debts"|"bank"|"income"|"forecast",id?:string)=>void};
type ViewProps=Omit<Props,"page">&{judgements:WorkspaceJudgements};
const homeOptions=[{value:"scheduled",label:"Scheduled"},{value:"rent",label:"+ Rent now"},{value:"csn",label:"If CSN pays"}] as const;
const monthEnd=(today:string,offset=0)=>monthBounds(shiftMonth(today.slice(0,7),offset)).end;
const range=(min:number,max:number)=>min===max?money(min):whole(min).replace(" kr","")+"–"+whole(max);
const hash=()=>new URLSearchParams(location.hash.slice(1));
function useExpanded(){
 const [opened,setOpened]=useState<Set<string>>(()=>new Set(hash().get("open")?[hash().get("open")!]:[]));
 const toggle=(id:string)=>setOpened(prev=>{const next=new Set(prev);if(next.has(id))next.delete(id);else next.add(id);return next;});
 const select=(id:string)=>{setOpened(prev=>new Set([...prev,id]));requestAnimationFrame(()=>{const row=document.getElementById("rd-row-"+id)??Array.from(document.querySelectorAll<HTMLElement>("[data-event-ids]")).find(el=>el.dataset.eventIds?.split("|").includes(id));row?.scrollIntoView({behavior:"smooth",block:"center"});});};
 return {opened,toggle,select};
}
function Home({snapshot,today,extras,judgements,onNavigate,onManage}:ViewProps){
 const [mode,setMode]=useState<"scheduled"|"rent"|"csn">(()=>hash().has("csn")?"csn":hash().has("rent")?"rent":"scheduled");
 const expanded=useExpanded();
 const initial=workspaceForecast(snapshot,today,monthEnd(today,1),judgements,extras,{rent:false,csn:false,small:false});
 const through=initial.payday??monthEnd(today);
 const data=workspaceForecast(snapshot,today,through,judgements,extras,{rent:mode==="rent",csn:mode==="csn",small:false});
 const ledger=buildDebtLedger(snapshot,judgements,today);
 const owedRows=ledger.items.filter(item=>item.status!=="disputed"&&item.status!=="needs_review"&&item.kind!=="family"&&item.remainingOre!==null).map(item=>({id:item.id,name:item.label,detail:item.notes,remainingOre:item.remainingOre!,paidOre:item.paidOre,dueOre:item.nextPayment.amountOre??0,date:item.nextPayment.date,status:"firm" as const,source:item.source==="off"?"off" as const:item.source,items:[],...(item.rationale?{rationale:item.rationale}:{})}));
 const familyRows=ledger.items.filter(item=>item.kind==="family"&&item.remainingOre!==null).map(item=>({id:item.id,name:item.label,detail:item.notes,remainingOre:item.remainingOre!,paidOre:item.paidOre,dueOre:0,date:item.nextPayment.date,status:"family" as const,source:item.source==="off"?"off" as const:item.source,items:[]}));
 const cash=data.cashOre,shortfall=cash===null?null:checkedAdd(data.dueMaxOre,-cash);
 const lowShortfall=cash===null?null:checkedAdd(data.dueMinOre,-cash);
 const headlineShortfall=shortfall===null?null:lowShortfall!==null&&lowShortfall>0&&lowShortfall!==shortfall?range(lowShortfall,shortfall):whole(shortfall);
 const csn=data.scenarios.csn;
 return <div className="rd-main"><section>
 <Hero kicker="Where you stand" control={<Segmented value={mode} options={homeOptions.map(o=>o.value==="rent"?{...o,label:"+ "+monthLabel(today)+" rent",disabled:!data.scenarios.rent.count}:o.value==="csn"?{...o,disabled:!data.scenarios.csn.count}:o)} onChange={setMode} label="Cash scenario"/>}>
 {cash===null?"Your cash balance is not available yet.":shortfall===null?"Your runway is not available yet.":mode==="csn"&&(csn.count>0||data.incomeUpsideOre>0)?<>If income comes in higher, cash <em className="rd-positive">could improve by {whole(data.incomeUpsideOre||csn.maxOre)}</em>.</>:mode==="rent"&&data.scenarios.rent.count>0&&data.lowestBeforePaydayOre!==null?<>With rent included, your lowest projected cash is <em className={data.lowestBeforePaydayOre<0?"rd-negative":"rd-positive"}>{whole(data.lowestBeforePaydayOre)}</em>.</>:shortfall>0?<>You're about <em className="rd-negative rd-nowrap">{headlineShortfall} short</em> {data.payday?"before payday on "+dateLabel(data.payday,"long"):"within this period"}.</>:<>You have about <em className="rd-positive">{whole(-shortfall)}</em> left after recorded commitments{data.payday?" before payday":""}.</>}
 </Hero>
 {data.warnings.length>0&&<p className="rd-review-flag">Provisional · {data.warnings.length} items need review.</p>}<StepChart data={data} today={today} through={through} home csn={mode==="csn"} onSelect={expanded.select}/>
 <div className="rd-strip"><Stat label="Cash now" value={money(cash)} detail={data.balanceStale?"Balance needs review":"Across "+data.accounts.length+" accounts"} pop={data.accounts.length?<>{data.accounts.map((a,i)=><div key={i}><span>{a.name}</span><b>{money(a.amountOre)}</b></div>)}</>:<p>No account breakdown recorded.</p>}/>
 <Stat label={data.payday?"Everything due incl. everyday spending":"Due in this period"} value={range(data.dueMinOre,data.dueMaxOre)} detail="Bills, debts, subscriptions and everyday spending" pop={<p>Includes known payments, subscriptions, everyday spending and recorded optional outflow ranges through {dateLabel(through)}. Unknown amounts are not treated as zero.</p>}/>
 <Stat label={data.payday?"Payday · "+dateLabel(data.payday):"Next payday"} value={data.paydayOre===null?"—":signed(data.paydayOre)} detail={data.payday?`${Math.max(0,Math.round((Date.parse(data.payday)-Date.parse(today))/86400000))} days · ${data.events.filter(e=>e.date===data.payday&&e.amountOre>0).map(e=>e.name.replace("Payday · ","")).join(", ")}`:"No confirmed date"} positive pop={<div>{data.events.filter(e=>e.date===data.payday&&e.amountOre>0).map(e=><p key={e.id}>{e.name} · {money(e.amountOre)}</p>)}{data.incomeUpsideOre>0&&<p>If higher · up to {money(data.incomeUpsideOre)} more</p>}</div>}/>
 <Stat label="If income is higher" value={data.incomeUpsideOre?signed(data.incomeUpsideOre):csn.count?range(csn.minOre,csn.maxOre):"—"} detail={data.incomeUpsideOre?"Upside above the baseline · not counted as cash yet":csn.count?"Optional catch-up · not on the baseline":"No recorded upside"} pop={<p>The scheduled line uses the low end of recorded income ranges. Extra amounts above that floor are shown here.</p>}/></div>
 <Timeline rows={data.points} today={today} opened={expanded.opened} onToggle={expanded.toggle} onManage={()=>onManage("bills")} link={<button className="rd-link" onClick={()=>onNavigate("forecast")}>Open forecast →</button>}/>
 <p className="rd-foot">“Balance after” includes only events on this line. Optional rent, subscriptions and uncertain income are shown separately. Same-day outflows precede income conservatively.</p>
 <Warnings warnings={data.warnings}/>
 </section><aside className="rd-side"><DebtSummary rows={owedRows} total={ledger.totals.owedOre-ledger.totals.familyOre} family={familyRows} reviewCount={ledger.items.filter(d=>d.status==="needs_review"||d.remainingOre===null).length} onNavigate={onNavigate}/><Note extras={extras} page="home" month={today.slice(0,7)} onManage={()=>onManage("planning")}/></aside></div>;
}
function Spending({snapshot,today,extras,judgements,onManage}:ViewProps){
 const current=today.slice(0,7),months=Array.from({length:6},(_,i)=>shiftMonth(current,i-5));
 const [month,setMonth]=useState(()=>months.includes(hash().get("month")??"")?hash().get("month")!:shiftMonth(current,-1));
 const selected=months.includes(month)?month:current;
 const [cat,setCat]=useState<string|null>(()=>hash().get("cat"));
 const [mode,setMode]=useState<"out"|"in"|"all">("out");
 const stats=useMemo(()=>months.map(m=>workspaceSpending(snapshot,m,judgements)),[snapshot,judgements,current]);
 const data=stats.find(m=>m.month===selected)!;
 const prev=workspaceSpending(snapshot,shiftMonth(selected,-1),judgements);
 const isCurrent=selected===current,days=isCurrent?Number(today.slice(8)):Number(monthBounds(selected).end.slice(8));
 const everyday=data.groups.find(g=>g.name==="Everyday")?.amountOre??0;
 const incomeGroups=[...new Set(data.rows.filter(r=>r.direction==="income").map(r=>r.category))].map(key=>({key,label:data.rows.find(r=>r.category===key)?.label??key,amount:sumOre(data.rows.filter(r=>r.category===key&&r.direction==="income").map(r=>r.amountOre))}));
 const selectedCat=data.cats.find(c=>c.key===cat),visible=data.rows.filter(r=>(!cat||r.category===cat)&&(mode==="all"||r.direction===(mode==="out"?"expense":"income")));
 const dates=[...new Set(visible.map(r=>r.date))];
 const top=[...data.groups].sort((a,b)=>b.amountOre-a.amountOre)[0];
 const change=prev.outOre>0?Math.round((data.outOre-prev.outOre)/prev.outOre*100):null;
 const selectMonth=(value:string)=>{setMonth(value);setCat(null);};
 const rentShift=snapshot.transactions.some(t=>t.bill_id&&t.occurrence_date&&t.occurrence_date.slice(0,7)!==t.transaction_date.slice(0,7)&&(t.occurrence_date.slice(0,7)===selected||t.transaction_date.slice(0,7)===selected));
 return <div className="rd-main"><section><Hero kicker={"Spending · "+monthLabel(selected)+(isCurrent?" so far":"")} control={<Segmented value={selected} options={months.map(m=>({value:m,label:monthLabel(m,"short")}))} onChange={selectMonth} label="Month"/>}>In {monthLabel(selected)}{isCurrent?" so far":""}, {whole(data.outOre)} went out{top&&top.amountOre>data.outOre/2&&top.name!=="Needs review"?", mostly "+top.name.toLowerCase():""}.</Hero>
 {data.unresolvedCount>0&&<p className="rd-review-flag">Incomplete · {data.unresolvedCount} movements or group assignments need review.</p>}<div className="rd-strip"><Stat label="Money out" value={money(data.outOre)} detail={data.unresolvedCount?"Reviewed cash activity · incomplete":"Confirmed transfers excluded"}/><Stat label="Money in" value={signed(data.inOre)} positive detail={incomeGroups.length?incomeGroups.map(g=><span className="rd-block" key={g.key}>{whole(g.amount)} {g.label}</span>):"No recorded income"}/><Stat label="Everyday spending" value={money(everyday)} detail={"About "+whole(Math.round(everyday/Math.max(1,days)))+" a day"}/><Stat label="Compared with last month" value={isCurrent&&days<7?"Too early":change===null?"—":(change>0?"+":"")+String(change).replace("-","−")+"%"} detail={isCurrent?"Partial month · "+days+" days so far":rentShift?"A linked bill was paid in a different month.":whole(prev.outOre)+" in "+monthLabel(prev.month)}/></div>
 <SpendingChart months={stats} selected={selected} current={current} onSelect={selectMonth}/>
 <div className="rd-listhead rd-spending-head"><h2>{selectedCat?selectedCat.label:"Transactions"} in {monthLabel(selected)}</h2><Segmented value={mode} options={[{value:"out",label:"Money out"},{value:"in",label:"Money in"},{value:"all",label:"All"}] as const} onChange={setMode} label="Transaction direction"/>{cat&&<button className="rd-link" onClick={()=>setCat(null)}>Clear filter</button>}<span className="rd-head-spacer"/></div>
 <div>{dates.map(date=>{const rows=visible.filter(r=>r.date===date);return <div className="rd-day" key={date}><div>{dateLabel(date)}<small>{new Intl.DateTimeFormat("en-GB",{weekday:"short",timeZone:"UTC"}).format(new Date(date+"T00:00:00Z"))} · {signed(sumOre(rows.map(r=>r.direction==="income"?r.amountOre:-r.amountOre)))}</small></div><div>{rows.map(r=><div className="rd-tx" key={r.id}><span>{r.name}{r.note&&<small>{r.note}</small>}</span><span className="rd-tx-cat"><i style={{background:COLORS[data.groups.findIndex(g=>g.name===r.group)]}}/>{r.label}</span><strong className={r.direction==="income"||r.amountOre<0?"rd-positive":""}>{signed(r.direction==="income"?r.amountOre:-r.amountOre)}</strong></div>)}</div></div>;})}{!visible.length&&<p className="rd-foot">Nothing here for this filter.</p>}</div>
 <p className="rd-foot">{data.transferCount} confirmed transfer entries ({money(data.transfersOre)} moved out) and {money(data.settlementsOre)} in recorded obligation settlements are separate from economic spending. Cash activity counts each cash-side payment once; true economic spend: {money(data.trueSpendOre)}.</p>
 <Warnings warnings={[...data.warnings,...(data.unresolvedCount>0?["Review movements: "+money(data.unresolvedExpenseOre)+" out / "+money(data.unresolvedIncomeOre)+" in. These amounts may include ungrouped payments already shown above."]:[]),...(snapshot.undatedObligationLines?.length?[snapshot.undatedObligationLines.length+" obligation lines have no reliable purchase date and are omitted from monthly spending."]:[])]}/>
 </section><aside className="rd-side"><h2>Where it went</h2><div className="rd-big">{money(data.outOre)}</div><p className="rd-kicker">Reviewed cash out in {monthLabel(selected)}{data.unresolvedCount?" · incomplete":""}</p><Stack rows={data.groups.map((g,i)=>({id:g.name,label:g.name,amountOre:g.amountOre,color:COLORS[i]!}))}/>{data.groups.map((g,i)=>{const cats=data.cats.filter(c=>c.group===g.name);return cats.length>0&&<div key={g.name}>{!(cats.length===1&&(cats[0]?.label===g.name||g.name==="Debt repayments"))&&<div className="rd-group-heading"><b>{g.name}</b><span>{money(g.amountOre)}</span></div>}{cats.map(c=><button key={c.key} className={"rd-category"+(cat===c.key?" selected":"")+(cat&&cat!==c.key?" dim":"")} aria-pressed={cat===c.key} onClick={()=>{setCat(cat===c.key?null:c.key);setMode("out");}}><span><i style={{background:COLORS[i]}}/>{c.label}<b>{money(c.amountOre)}</b></span><svg viewBox="0 0 100 2" preserveAspectRatio="none" aria-hidden="true"><rect width="100" height="2" rx="1" fill="#eef0f3"/><rect width={Math.min(100,Math.max(0,c.amountOre/(data.outOre||1)*100))} height="2" rx="1" fill={COLORS[i]}/></svg><small>{c.count} entries · {Math.round(c.amountOre/(data.outOre||1)*100)}%</small></button>)}</div>;})}<Note extras={extras} page="spending" month={selected} onManage={()=>onManage("planning")}/></aside></div>;
}
const scenarioLabels={rent:"Pay rent now",csn:"CSN catch-up arrives",small:"Include subscriptions and small bills"};
function Forecast({snapshot,today,extras,judgements,onManage}:ViewProps){
 const [period,setPeriod]=useState<"month"|"next">(()=>hash().get("range")==="jan"?"next":"month");
 const [options,setOptions]=useState(()=>({rent:hash().has("rent"),csn:hash().has("csn"),small:hash().has("subs")}));
 const expanded=useExpanded(),through=monthEnd(today,period==="next"?1:0);
 const data=workspaceForecast(snapshot,today,through,judgements,extras,options);
 const end=data.endOre,full=end===null?null:checkedAdd(end,data.scenarios.csn.maxOre);
 const currentMonthEnd=workspaceForecast(snapshot,today,monthEnd(today),judgements,extras,options).endOre;
 return <div className="rd-main"><section><Hero kicker={"Forecast · "+dateLabel(today)+" to "+dateLabel(through)} control={<Segmented value={period} options={[{value:"month",label:"Through "+monthLabel(today)},{value:"next",label:"Through "+monthLabel(monthEnd(today,1))}] as const} onChange={setPeriod} label="Forecast horizon"/>}>{end===null?"Cash balance is needed for your forecast.":end<0?<>{options.csn||!data.scenarios.csn.count?"Scheduled balance: ": "Without CSN, "}{monthLabel(through)} ends about <em className="rd-negative rd-nowrap">{whole(-end)}</em> below zero.</>:<>{monthLabel(through)} ends with about <em>{whole(end)}</em> on the scheduled line.</>}</Hero>
 {data.warnings.length>0&&<p className="rd-review-flag">Provisional · {data.warnings.length} items need review.</p>}<StepChart data={data} today={today} through={through} csn={options.csn} onSelect={expanded.select}/>
 {period==="next"&&<p className="rd-foot">Next-month rent and bills are included only where recorded; any missing commitments are not on the line yet.</p>}
 <Timeline rows={data.points} today={today} opened={expanded.opened} onToggle={expanded.toggle} onManage={()=>onManage("bills")} header="Day by day" groupEnd/>
 <Warnings warnings={data.warnings}/><button className="rd-link" onClick={()=>onManage("forecast")}>Open 12-month forecast →</button>
 </section><aside className="rd-side"><h2>What if…</h2>{(["rent","csn","small"] as const).map(key=>{const s=data.scenarios[key];return <button key={key} className="rd-switch-row" role="switch" aria-checked={options[key]} disabled={!s.count} onClick={()=>setOptions(o=>({...o,[key]:!o[key]}))}><span>{key==="rent"?"Pay "+monthLabel(today)+" rent, part 1 now":scenarioLabels[key]}<small>{s.count?s.count+" recorded event"+(s.count===1?"":"s"):"No recorded scenario"}</small></span><b>{s.count?(key==="csn"?"+":"−")+range(s.minOre,s.maxOre):"—"}</b><span className={"rd-toggle"+(options[key]?" on":"")}/></button>;})}
 <div className="rd-results">{[{label:"Lowest before payday",amount:data.lowestBeforePaydayOre},{label:"After payday"+(data.payday?" · "+dateLabel(data.payday):""),amount:data.afterPaydayOre},{label:dateLabel(monthEnd(today)),amount:currentMonthEnd},...(period==="next"?[{label:dateLabel(through),amount:end}]:[]),...(options.csn&&data.scenarios.csn.count?[{label:"If full CSN catch-up arrives",amount:full}]:[])].map(r=><div key={r.label}><span>{r.label}</span><b className={r.amount!==null&&r.amount<0?"rd-negative":""}>{money(r.amount)}</b></div>)}</div>
 <Note extras={extras} page="forecast" month={today.slice(0,7)} onManage={()=>onManage("planning")}/></aside></div>;
}
function Debts({snapshot,today,extras,judgements,onManage,repository,busy,run}:ViewProps){
 const data=buildDebtLedger(snapshot,judgements,today);
 const upcoming=debtUpcomingPayments(data,snapshot,today,judgements,extras);
 const {totals}=data;
 const groups=debtGroups(data.items),paid=paidEntries(data.settled);
 const [showPaid,setShowPaid]=useState(false);
 const [picked,setPicked]=useState<Set<string>>(new Set());
 const [editing,setEditing]=useState<Debt|null>(null);
 const dialog=useRef<HTMLDialogElement>(null);
 useEffect(()=>{if(editing&&!dialog.current?.open)dialog.current?.showModal();},[editing]);
 const expanded=useExpanded();
 const owed=totals.owedOre-totals.familyOre;
 const cash=planningBalance(snapshot,today)?.amount_ore??null;
 // Preserve the v2.10 planner's eligible, dated current-month payments.
 const payable=data.items.filter(i=>i.status==="active"||i.status==="in_plan"||i.status==="with_collector").flatMap(i=>{
   if(judgements.commitments[i.id]?.payoffEligible===false)return [];
   const d=snapshot.debts.find(d=>"debt:"+d.id===i.id);
   if(d)return debtSchedule(d,monthEnd(today),today,snapshot.debtPayments??[]).map(p=>({id:i.id+":"+p.dueDate,name:debtName(i.label),date:p.dueDate,amountOre:p.amountOre}));
   return i.nextPayment.date&&i.nextPayment.date<=monthEnd(today)&&i.nextPayment.amountOre?[{id:i.id,name:debtName(i.label),date:i.nextPayment.date,amountOre:i.nextPayment.amountOre}]:[];
 }).sort((a,b)=>a.date.localeCompare(b.date)||a.id.localeCompare(b.id));
 const selected=payoffSelection(cash,payable,picked);
 const next=upcoming.payments[0];
 const dueDetail=[upcoming.payday?"by "+dateLabel(upcoming.payday):"through "+dateLabel(monthEnd(today)),upcoming.awaitingOre>0?"incl. "+kr(upcoming.awaitingOre)+" waiting for a letter":null,upcoming.pendingDateOre>0?kr(upcoming.pendingDateOre)+" waiting, date not set":null,upcoming.unknownDue?"Some amounts not known yet":null].filter(Boolean).join(" · ");
 function debtRow(item:DebtLedgerItem){
   const open=expanded.opened.has(item.id),chip=statusChip(item.status),progress=paymentProgress(item),interest=interestText(item.interestRateBps),parts=breakdown(item);
   const name=debtName(item.label),creditor=debtName(item.creditor);
   return <div key={item.id} id={"rd-row-"+item.id} className={"rd-item"+(open?" rd-open":"")}>
    <button className="rd-row" aria-expanded={open} onClick={()=>expanded.toggle(item.id)}>
      <span className={item.nextPayment.overdue?"rd-negative":""}>{rowTiming(item,dateLabel)}{item.nextPayment.overdue&&item.nextPayment.date&&<small>{dateLabel(item.nextPayment.date)}</small>}</span>
      <span className={"rd-dot"+(item.nextPayment.overdue?" late":"")}><i/></span>
      <span className="rd-what">{name} {chip&&<span className="rd-label rd-status-chip">{chip}</span>}{creditor!==name&&<small>{creditor}</small>}{interest&&<small>{interest}</small>}</span>
      <strong>{item.status==="settled"?kr(item.paidOre):balanceText(item.remainingOre)}</strong><span className="rd-chevron" aria-hidden="true">⌄</span>
      {progress&&<span className="rd-payment-progress"><small>{progress.text}</small><progress max={1} value={progress.value} aria-label={progress.text}/></span>}
    </button>
    {open&&<div className="rd-detail">
      {parts&&<p>{parts}</p>}
      {item.status!=="settled"&&<p>{nextText(item,dateLabel)}</p>}
      {item.debtItems.length>0&&<h3>Original invoices</h3>}
      {item.debtItems.map(i=><div key={i.id}><b>{debtName(i.label)}</b><span>{kr(i.amount_ore)}</span><small>{[itemType(i.kind),i.invoice_ref,i.due_date?dateLabel(i.due_date):null].filter(Boolean).join(" · ")}</small></div>)}
      {item.history.length>0&&<h3>Payments</h3>}
      {item.history.map(p=><div key={p.id}><b>{p.date?dateLabel(p.date):"No date yet"}</b><span>{kr(p.amountOre)}</span><small>{paymentType(p.kind)}{p.linkedToBank?" · From your bank":""}</small></div>)}
      {item.caseRef&&<p>Case {item.caseRef}</p>}
      {item.notes&&<details><summary>More</summary><p className="rd-payment-notes">{item.notes}</p></details>}
      {item.source==="debt"&&<button className="rd-outline" disabled={busy} onClick={()=>{const row=snapshot.debts.find(d=>"debt:"+d.id===item.id);if(row)setEditing(row);}}>Edit</button>}
    </div>}
   </div>;
 }
 return <div className="rd-main rd-debts"><section>
   <Hero kicker="Debts">You have {whole(owed)} to pay{totals.familyOre>0?", plus "+whole(totals.familyOre)+" to family":""}.</Hero>
   <div className="rd-strip rd-three">
     <Stat label="You owe" value={whole(owed)} detail={totals.familyOre>0?"plus "+whole(totals.familyOre)+" to family":"Outside family loans"}/>
     <Stat label={upcoming.payday?"Bills and debts due":"Due in this period"} value={whole(upcoming.dueOre)} detail={dueDetail}/>
     {totals.settledPaidOre===0&&next?<Stat label="Next payment" value={next.amountOre===null?paymentAmount(null):whole(next.amountOre)} detail={upcomingText(next,dateLabel)}/>:<Stat label="Paid so far" value={whole(totals.settledPaidOre)} detail={data.settled.length+" paid debts"}/>}
   </div>
   {upcoming.payments.length>0&&<><h2 className="rd-extra-heading">Next up</h2><div className="rd-next-up">{upcoming.payments.slice(0,3).map(p=><button key={p.id} onClick={()=>expanded.select(p.debtId)}><b>{debtName(p.name)}</b><span className={p.overdue?"rd-negative":""}>{upcomingText(p,dateLabel)}{p.overdue?" · Overdue":""}</span><strong>{paymentAmount(p.amountOre)}</strong></button>)}</div></>}
   {groups.map(g=><div key={g.name}><div className="rd-listhead"><h2>{g.name}</h2><span className="rd-head-spacer"/><b>{kr(g.subtotal)}{g.unknown?" + unknown":""}</b></div><div className="rd-timeline">{g.rows.map(debtRow)}</div></div>)}
   {!data.items.length&&<p className="rd-foot">No outstanding debts.</p>}
   <div className="rd-extra-heading"><button className="rd-paid-row" aria-expanded={showPaid} onClick={()=>setShowPaid(!showPaid)}><b>Paid · {data.settled.length} · {kr(totals.settledPaidOre)} paid</b><span aria-hidden="true">{showPaid?"⌃":"⌄"}</span></button>
   {showPaid&&<div className="rd-timeline">{paid.named.map(debtRow)}{paid.earlierCount>0&&<p className="rd-earlier">Earlier payments · {paid.earlierCount} · {kr(paid.earlierPaid)}</p>}</div>}</div>
 </section><aside className="rd-side"><h2>Payoff planner</h2><p className="rd-sidelead">Pick what to pay with the <b>{cash===null?"balance not known yet":kr(cash)}</b> you have now.</p>
 {payable.map(p=><label key={p.id} className="rd-planner-row"><input type="checkbox" checked={picked.has(p.id)} onChange={()=>setPicked(prev=>{const next=new Set(prev);if(next.has(p.id))next.delete(p.id);else next.add(p.id);return next;})}/><span>{p.name}<small>{p.date<today?"Overdue":dateLabel(p.date)}</small></span><b>{kr(p.amountOre)}</b></label>)}
 <div className="rd-plan-result"><div className={"rd-big"+(selected.leftOre!==null&&selected.leftOre<0?" rd-negative":"")}>{balanceText(selected.leftOre)}</div><p>{selected.selectedOre?kr(selected.selectedOre)+" selected"+(selected.leftOre!==null&&selected.leftOre<0?" · more than you have":""):"Pick payments to see what is left"}</p><progress max={Math.max(1,cash??0)} value={Math.min(Math.max(1,cash??0),selected.selectedOre)} aria-label="Cash selected"/></div>
 <Note extras={extras} page="debts" month={today.slice(0,7)} onManage={()=>onManage("planning")}/></aside>
 {editing&&<dialog ref={dialog} className="rd-edit-sheet" onCancel={()=>setEditing(null)} aria-label="Edit debt"><Editor key={editing.id} section="debts" row={editing} snapshot={snapshot} today={today} busy={busy} onClose={()=>setEditing(null)} onSave={write=>run(async()=>{await repository.saveCatalog(write,editing);})}/></dialog>}
 </div>;
}
export default function RedesignPages(props:Props){
 const judgements=useMemo(()=>workspaceJudgements(props.extras,props.today.slice(0,7)),[props.extras,props.today]);
 const viewProps={...props,judgements};
 return <div className="rd-view">{props.page==="home"?<Home {...viewProps}/>:props.page==="spending"?<Spending {...viewProps}/>:props.page==="forecast"?<Forecast {...viewProps}/>:<Debts {...viewProps}/>}</div>;
}
