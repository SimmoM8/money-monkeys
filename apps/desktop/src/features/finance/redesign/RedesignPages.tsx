import { useMemo, useState } from "react";
import { checkedAdd, monthBounds, shiftMonth, sumOre, workspaceForecast, workspaceJudgements, workspaceSpending, payoffSelection, type FinanceSnapshot, type WorkspaceExtras, type WorkspaceJudgements, type WorkspaceDebt } from "@money-monkeys/core";
import { COLORS, dateLabel, monthLabel, money, signed, whole, StepChart, SpendingChart, DebtChart } from "./charts";
import { Hero, Segmented, Stat, Stack, Timeline, Note, Warnings, DebtSummary, type Page, type Navigate } from "./parts";
import "./redesign.css";

type Props={snapshot:FinanceSnapshot;today:string;extras:WorkspaceExtras;page:Page;onNavigate:Navigate;onManage:(screen:"planning"|"bills"|"cash-flow"|"debts"|"bank"|"income"|"forecast")=>void};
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
 const cash=data.cashOre,shortfall=cash===null?null:checkedAdd(data.dueMaxOre,-cash);
 const lowShortfall=cash===null?null:checkedAdd(data.dueMinOre,-cash);
 const headlineShortfall=shortfall===null?null:lowShortfall!==null&&lowShortfall>0&&lowShortfall!==shortfall?range(lowShortfall,shortfall):whole(shortfall);
 const csn=data.scenarios.csn;
 return <div className="rd-main"><section>
 <Hero kicker="Where you stand" control={<Segmented value={mode} options={homeOptions.map(o=>o.value==="rent"?{...o,label:"+ "+monthLabel(today)+" rent",disabled:!data.scenarios.rent.count}:o.value==="csn"?{...o,disabled:!data.scenarios.csn.count}:o)} onChange={setMode} label="Cash scenario"/>}>
 {cash===null?"Your cash balance is not available yet.":shortfall===null?"Your runway is not available yet.":mode==="csn"&&csn.count>0?<>If the CSN catch-up arrives, cash <em className="rd-positive">could improve by {whole(csn.maxOre)}</em>.</>:mode==="rent"&&data.scenarios.rent.count>0&&data.lowestBeforePaydayOre!==null?<>With rent included, your lowest projected cash is <em className={data.lowestBeforePaydayOre<0?"rd-negative":"rd-positive"}>{whole(data.lowestBeforePaydayOre)}</em>.</>:shortfall>0?<>You're about <em className="rd-negative rd-nowrap">{headlineShortfall} short</em> {data.payday?"before payday on "+dateLabel(data.payday,"long"):"within this period"}.</>:<>You have about <em className="rd-positive">{whole(-shortfall)}</em> left after recorded commitments{data.payday?" before payday":""}.</>}
 </Hero>
 {data.warnings.length>0&&<p className="rd-review-flag">Provisional · {data.warnings.length} items need review.</p>}<StepChart data={data} today={today} through={through} home csn={mode==="csn"} onSelect={expanded.select}/>
 <div className="rd-strip"><Stat label="Cash now" value={money(cash)} detail={data.balanceStale?"Balance needs review":"Across "+data.accounts.length+" accounts"} pop={data.accounts.length?<>{data.accounts.map((a,i)=><div key={i}><span>{a.name}</span><b>{money(a.amountOre)}</b></div>)}</>:<p>No account breakdown recorded.</p>}/>
 <Stat label={data.payday?"Due before / on payday":"Due in this period"} value={range(data.dueMinOre,data.dueMaxOre)} detail="Includes recorded estimate ranges" pop={<p>Includes known payments and recorded optional outflow ranges through {dateLabel(through)}. Unknown amounts are not treated as zero.</p>}/>
 <Stat label={data.payday?"Payday · "+dateLabel(data.payday):"Next payday"} value={data.paydayOre===null?"—":signed(data.paydayOre)} detail={data.payday?`${Math.max(0,Math.round((Date.parse(data.payday)-Date.parse(today))/86400000))} days · ${data.events.filter(e=>e.date===data.payday&&e.amountOre>0).map(e=>e.name.replace("Payday · ","")).join(", ")}`:"No confirmed date"} positive pop={<div>{data.events.filter(e=>e.date===data.payday&&e.amountOre>0).map(e=><p key={e.id}>{e.name} · {money(e.amountOre)}</p>)}</div>}/>
 <Stat label="CSN catch-up" value={csn.count?range(csn.minOre,csn.maxOre):"—"} detail={csn.count?"Scenario only · not available cash":"No labelled assumption"} pop={<p>Only recorded accountant assumptions tagged for this scenario are shown.</p>}/></div>
 <Timeline rows={data.points} today={today} opened={expanded.opened} onToggle={expanded.toggle} onManage={()=>onManage("bills")} link={<button className="rd-link" onClick={()=>onNavigate("forecast")}>Open forecast →</button>}/>
 <p className="rd-foot">“Balance after” includes only events on this line. Optional rent, subscriptions and uncertain income are shown separately. Same-day outflows precede income conservatively.</p>
 <Warnings warnings={data.warnings}/>
 </section><aside className="rd-side"><DebtSummary rows={initial.commitments.firm} total={initial.commitments.totalOre} family={initial.commitments.family} reviewCount={initial.commitments.excluded.filter(d=>d.status==="unreviewed"||d.status==="unknown").length+initial.commitments.offCatalog.filter(d=>d.remainingOre===null).length} onNavigate={onNavigate}/><Note extras={extras} page="home" month={today.slice(0,7)} onManage={()=>onManage("planning")}/></aside></div>;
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
function Debts({snapshot,today,extras,judgements,onManage}:ViewProps){
 const data=workspaceForecast(snapshot,today,monthEnd(today,1),judgements,extras,{rent:true,csn:false,small:true});
 const {firm,family,excluded,totalOre,warnings}=data.commitments;
 const [sort,setSort]=useState<"due"|"size">(()=>hash().get("view")==="size"?"size":"due");
 const [picked,setPicked]=useState<Set<string>>(()=>new Set((hash().get("pick")??"").split(",").filter(Boolean)));
 const expanded=useExpanded();
 const byCreditor=new Map<string,WorkspaceDebt>();
 for(const d of firm){
   const key=d.groupId&&d.date&&d.date<today?"overdue:"+d.groupId:d.id;
   const prev=byCreditor.get(key);
   byCreditor.set(key,prev?{...prev,name:d.groupLabel??prev.name,remainingOre:sumOre([prev.remainingOre,d.remainingOre]),paidOre:sumOre([prev.paidOre,d.paidOre]),dueOre:sumOre([prev.dueOre,d.dueOre]),date:[prev.date??"9999",d.date??"9999"].sort()[0]!,detail:[prev.detail,d.detail].join("\n"),items:[...prev.items,...d.items].sort((a,b)=>a.dueDate.localeCompare(b.dueDate))}:d);
 }
 const rows=[...byCreditor.values()].sort((a,b)=>sort==="size"?b.remainingOre-a.remainingOre:(a.date??"9999").localeCompare(b.date??"9999")||a.name.localeCompare(b.name));
 const chartGroups=new Map<string,WorkspaceDebt>();
 for(const d of rows){
   const key=d.groupId??d.id,prev=chartGroups.get(key);
   chartGroups.set(key,prev?{...prev,name:d.groupLabel??prev.name,remainingOre:sumOre([prev.remainingOre,d.remainingOre]),paidOre:sumOre([prev.paidOre,d.paidOre]),dueOre:sumOre([prev.dueOre,d.dueOre]),items:[...prev.items,...d.items]}:{...d,name:d.groupLabel??d.name});
 }
 const chartRows=[...chartGroups.values()];
 const payable=rows.flatMap(d=>{
   if(d.payoffEligible===false)return [];
   const items=d.items.filter(i=>i.dueDate<=monthEnd(today)&&i.amountOre>0);
   if(d.source==="bill"&&items.length>1&&items.every(i=>i.dueDate<today))return [{id:d.id+":overdue",name:d.name+" · "+items.length+" overdue invoices",date:items[0]!.dueDate,amountOre:sumOre(items.map(i=>i.amountOre))}];
   return items.map(i=>({id:d.id+":"+i.id+":"+i.dueDate,name:d.name,date:i.dueDate,amountOre:i.amountOre}));
 }).sort((a,b)=>a.date.localeCompare(b.date)||a.name.localeCompare(b.name));
 const selected=payoffSelection(data.cashOre,payable,picked);
 const familyTotal=sumOre(family.map(d=>d.remainingOre));
 function debtRow(d:WorkspaceDebt){const open=expanded.opened.has(d.id);return <div className={"rd-item"+(open?" rd-open":"")} key={d.id} id={"rd-row-"+d.id}><button className="rd-row" aria-expanded={open} onClick={()=>expanded.toggle(d.id)}><span className={d.date&&d.date<today?"rd-negative":""}>{d.timingLabel??(d.date?d.date<today?"Overdue":d.date===today?"Today":dateLabel(d.date):"No plan")}<small>{d.date?dateLabel(d.date):"No recorded date"}</small></span><span className="rd-dot"><i/></span><span className="rd-what">{d.name} {d.source==="bill"&&d.items.length>1?<span className="rd-label">{d.items.length} invoices</span>:d.tag?<span className="rd-label">{d.tag}</span>:null}<small>{d.subtitle??""}</small></span><strong>{money(sort==="size"?d.remainingOre:d.source==="bill"&&d.items.length>1?sumOre(d.items.map(i=>i.amountOre)):d.items[0]?.amountOre??d.remainingOre)}</strong><span className="rd-after">{sort==="size"?(totalOre?Math.round(d.remainingOre/totalOre*100):0)+"%":money(d.remainingOre)}</span><span className="rd-chevron">⌄</span></button>{open&&<div className="rd-detail"><div><b>Still owed</b><span>{money(d.remainingOre)}</span><small>{d.detail}{d.rationale&&" · "+d.rationale}</small></div>{d.items.map(i=><div key={i.id+":"+i.dueDate}><b>{dateLabel(i.dueDate)}</b><span>{money(i.amountOre)}</span><small>{i.source}</small></div>)}<button className="rd-outline" onClick={()=>onManage(d.source==="off"?"planning":d.source==="debt"?"debts":"bills")}>View source records</button></div>}</div>;}
 return <div className="rd-main"><section><Hero kicker="Debts" control={<Segmented value={sort} options={[{value:"due",label:"By due date"},{value:"size",label:"By size"}] as const} onChange={setSort} label="Debt sorting"/>}>{firm.length||!excluded.length?<>You have {whole(totalOre)} in reviewed firm debts</>:<>No firm debt balance has been reviewed yet</>}{familyTotal>0?", plus "+whole(familyTotal)+(family.length===1?" to "+family[0]!.name:" in family loans"):""}.</Hero>{excluded.some(d=>d.status==="unreviewed"||d.status==="unknown")&&<p className="rd-review-flag">Incomplete · unreviewed balances are listed separately.</p>}<DebtChart rows={chartRows} onSelect={expanded.select}/>
 <div className="rd-listhead"><h2>{sort==="size"?"Debts by size":"Payment schedule"}</h2><span className="rd-head-spacer"/><span>{sort==="size"?"Left to pay":"Amount"}</span><span>{sort==="size"?"Share":"Still owed"}</span><span/></div><div className="rd-timeline">{rows.map(debtRow)}{!rows.length&&<p className="rd-foot">No firm debt records.</p>}</div>{family.length>0&&<><h2 className="rd-extra-heading">Family loans · shown separately</h2>{family.map(debtRow)}</>}<Warnings warnings={warnings}/><button className="rd-link" onClick={()=>onManage("debts")}>Manage debts →</button></section>
 <aside className="rd-side"><h2>Payoff planner</h2><p className="rd-sidelead">Pick what to pay with the <b>{money(data.cashOre)}</b> you have now.</p>{payable.map(p=><label key={p.id} className="rd-planner-row"><input type="checkbox" checked={picked.has(p.id)} onChange={()=>setPicked(prev=>{const next=new Set(prev);if(next.has(p.id))next.delete(p.id);else next.add(p.id);return next;})}/><span>{p.name}<small>{p.date<today?"Overdue":dateLabel(p.date)}</small></span><b>{money(p.amountOre)}</b></label>)}
 <div className="rd-plan-result"><div className={"rd-big"+(selected.leftOre!==null&&selected.leftOre<0?" rd-negative":"")}>{money(selected.leftOre)}</div><p>{selected.selectedOre?money(selected.selectedOre)+" selected"+(selected.leftOre!==null&&selected.leftOre<0?" · more than you have":""):"Pick payments to see what is left"}</p><progress max={Math.max(1,data.cashOre??0)} value={Math.min(Math.max(1,data.cashOre??0),selected.selectedOre)} aria-label="Cash selected"/></div>
 <div className="rd-note"><h2>Not counted above</h2>{data.commitments.offCatalog.filter(d=>d.remainingOre===null).map(d=><div className="rd-excluded" key={d.id}><span>{d.name} · balance unknown</span><b>—</b></div>)}{excluded.filter(d=>d.status!=="duplicate").map(d=><div className="rd-excluded" key={d.id}><span>{d.name} · {d.status}</span><b>{money(d.remainingOre)}</b></div>)}{excluded.filter(d=>d.status==="duplicate").map(d=><div className="rd-excluded" key={d.id}><span>{d.name} · counted with linked debt</span><b>—</b></div>)}{!excluded.length&&<p className="rd-foot">No explicitly excluded debts recorded.</p>}</div><Note extras={extras} page="debts" month={today.slice(0,7)} onManage={()=>onManage("planning")}/></aside></div>;
}
export default function RedesignPages(props:Props){
 const judgements=useMemo(()=>workspaceJudgements(props.extras,props.today.slice(0,7)),[props.extras,props.today]);
 const viewProps={...props,judgements};
 return <div className="rd-view">{props.page==="home"?<Home {...viewProps}/>:props.page==="spending"?<Spending {...viewProps}/>:props.page==="forecast"?<Forecast {...viewProps}/>:<Debts {...viewProps}/>}</div>;
}
