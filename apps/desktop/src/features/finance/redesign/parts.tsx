import { useState, type ReactNode } from "react";
import { type WorkspaceExtras, workspaceNote, type WorkspacePoint, type WorkspaceDebt, sumOre } from "@money-monkeys/core";
import { COLORS, dateLabel, money, signed } from "./charts";
import { NoteMarkdown, parseNoteBlocks, truncateNoteBlocks } from "./markdown";

export type Page="home"|"spending"|"forecast"|"debts"|"savings"|"budget";
export type Navigate=(page:Page)=>void;
export function Segmented<T extends string>({value,options,onChange,label}:{value:T;options:readonly {value:T;label:string;disabled?:boolean}[];onChange:(value:T)=>void;label:string}){return <div className="rd-seg" role="group" aria-label={label}>{options.map(o=><button key={o.value} aria-pressed={value===o.value} disabled={o.disabled} onClick={()=>onChange(o.value)}>{o.label}</button>)}</div>;}
export function Hero({kicker,children,control}:{kicker:string;children:ReactNode;control?:ReactNode}){return <div className="rd-hero"><div><p className="rd-kicker">{kicker}</p><h1>{children}</h1></div>{control}</div>;}
export function Stat({label,value,detail,positive,pop}:{label:string;value:string;detail:ReactNode;positive?:boolean;pop?:ReactNode}){
 const [open,setOpen]=useState(false);
 const body=<><span>{label}</span><strong className={positive?"rd-positive":""}>{value}</strong><small>{detail}</small></>;
 return pop?<div className="rd-stat"><button aria-expanded={open} onClick={()=>setOpen(!open)}>{body}</button>{open&&<div className="rd-pop">{pop}</div>}</div>:<div className="rd-stat">{body}</div>;
}
export function Stack({rows,onSelect}:{rows:readonly {id:string;amountOre:number;color:string;label:string}[];onSelect?:(id:string)=>void}){
 const total=sumOre(rows.map(r=>Math.max(0,r.amountOre)));
 return <div className="rd-stack">{rows.filter(r=>r.amountOre>0).map(r=><button key={r.id} title={r.label+": "+money(r.amountOre)} aria-label={r.label+": "+money(r.amountOre)} onClick={()=>onSelect?.(r.id)} disabled={!onSelect} style={{flexGrow:r.amountOre/(total||1),background:r.color}}/>)}</div>;
}
export function Note({extras,page,month,onManage}:{extras:WorkspaceExtras;page:Page;month?:string;onManage:()=>void}){
 const note=workspaceNote(extras,page,month);
 const [open,setOpen]=useState(false);
 const blocks=note?parseNoteBlocks(note.body):[];
 const long=note?(truncateNoteBlocks(blocks,4).truncated||note.body.length>460):false;
 return <div className="rd-note"><div className="rd-note-head"><h2>Accountant's note</h2>{note&&<span className="rd-note-badge">Accountant</span>}</div><div className={"rd-note-body"+(long&&!open?" is-collapsed":"")}>{note?<NoteMarkdown body={note.body} collapsed={long&&!open}/>:<p className="rd-note-empty">No accountant note recorded for this view.</p>}</div>{long&&<button className="rd-link rd-note-toggle" aria-expanded={open} onClick={()=>setOpen(!open)}>{open?"Show less":"Show more"}</button>}<div className="rd-note-meta"><span>{note?"Updated "+(Number.isFinite(Date.parse(note.updatedAt))?new Intl.DateTimeFormat("en-GB",{dateStyle:"medium",timeStyle:"short",timeZone:"Europe/Stockholm"}).format(new Date(note.updatedAt)):"date unavailable"):""}</span><button className="rd-outline" onClick={onManage}>View notes & plans</button></div></div>;
}
export function Warnings({warnings}:{warnings:readonly string[]}){return warnings.length?<details className="rd-warnings"><summary>{warnings.length} item{warnings.length===1?"":"s"} to review before relying on these figures</summary>{warnings.map(w=><p key={w}>{w}</p>)}</details>:null;}
export function Timeline({rows,today,opened,onToggle,onManage,header="Coming up",link,groupEnd=false}:{rows:WorkspacePoint[];today:string;opened:ReadonlySet<string>;onToggle:(id:string)=>void;onManage:()=>void;header?:string;link?:ReactNode;groupEnd?:boolean}){
 // Only group contiguous last-two-days outflows; keep exact component dates and balances.
 const groups:{id:string;parts:WorkspacePoint[]}[]=[];
 for(const p of rows){
   const monthEnd=new Date(Date.UTC(Number(p.date.slice(0,4)),Number(p.date.slice(5,7)),0)).getUTCDate();
   const key=groupEnd&&p.amountOre<0&&Number(p.date.slice(8))>=monthEnd-1?"end:"+p.date.slice(0,7):p.amountOre<0&&p.groupId?"event:"+p.date+":"+p.groupId:p.id;
   const last=groups.at(-1);if(last?.id===key)last.parts.push(p);else groups.push({id:groups.some(g=>g.id===key)?p.id:key,parts:[p]});
 }
 return <><div className="rd-listhead"><h2>{header}</h2>{link}<span className="rd-head-spacer"/><span>Amount</span><span>Balance after</span><span/></div><div className="rd-timeline">{groups.map(g=>{
 const first=g.parts[0]!,last=g.parts.at(-1)!,amount=sumOre(g.parts.map(p=>p.amountOre)),multi=g.parts.length>1,open=opened.has(g.id)||g.parts.some(p=>opened.has(p.id)),late=first.due?.overdue??false;
 return <div className={"rd-item"+(open?" rd-open":"")} key={g.id} id={"rd-row-"+g.id} data-event-ids={g.parts.map(p=>p.id).join("|")}><button className="rd-row" aria-expanded={open} onClick={()=>onToggle(open?g.parts.find(p=>opened.has(p.id))?.id??g.id:g.id)}><span className={late?"rd-negative":""}>{late?"Overdue":first.date===today?"Today":multi&&first.date!==last.date?dateLabel(first.date)+"–"+dateLabel(last.date):dateLabel(first.date)}<small>{late?(multi?"since ":"")+dateLabel(first.due!.dueDate):new Intl.DateTimeFormat("en-GB",{weekday:"short",timeZone:"UTC"}).format(new Date(first.date+"T00:00:00Z"))+(first.date>today?" · in "+Math.round((Date.parse(first.date)-Date.parse(today))/86400000)+" days":"") }</small></span><span className={"rd-dot "+(late?"late":amount>0?"pay":"")}><i/></span><span className="rd-what">{g.id.startsWith("end:")&&multi?"End of "+new Intl.DateTimeFormat("en-GB",{month:"long",timeZone:"UTC"}).format(new Date(first.date+"T00:00:00Z")):first.name} {(g.id.startsWith("end:")||multi||first.tag)&&<span className={"rd-label"+(amount>0?" rd-income":"")}>{g.id.startsWith("end:")&&multi?"bills":multi?g.parts.length+(g.parts.every(p=>p.source==="bill")?" invoices":" payments"):first.tag}</span>}<small>{g.id.startsWith("end:")?[...new Set(g.parts.map(p=>p.name))].join(" · "):first.subtitle??""}</small></span><strong className={amount>0?"rd-positive":""}>{signed(amount)}</strong><span className={"rd-after "+(last.afterOre!==null&&last.afterOre<0?"rd-negative":"")}>{money(last.afterOre)}</span><span className="rd-chevron">⌄</span></button>{open&&<div className="rd-detail">{g.parts.map(p=><div key={p.id}><b>{p.name}</b><span>{signed(p.amountOre)}</span><small>{dateLabel(p.date)} · {p.detail}{p.minOre!==p.maxOre?" · range "+money(p.minOre)+"–"+money(p.maxOre):""}</small></div>)}<button className="rd-outline" onClick={onManage}>View source records</button></div>}</div>;
 })}{!rows.length&&<p className="rd-foot">No scheduled events in this range.</p>}</div></>;
}
export function DebtSummary({rows,total,family,reviewCount,onNavigate}:{rows:WorkspaceDebt[];total:number;family:WorkspaceDebt[];reviewCount:number;onNavigate:Navigate}){
 const [expanded,setExpanded]=useState<string|null>(null);
 const grouped=new Map<string,WorkspaceDebt>();
 for(const d of rows){const key=d.groupId??d.id,previous=grouped.get(key);grouped.set(key,previous?{...previous,name:d.groupLabel??previous.name,remainingOre:sumOre([previous.remainingOre,d.remainingOre]),paidOre:sumOre([previous.paidOre,d.paidOre]),dueOre:sumOre([previous.dueOre,d.dueOre]),detail:[previous.detail,d.detail].join("\n"),items:[...previous.items,...d.items]}:{...d,name:d.groupLabel??d.name});}
 const sorted=[...grouped.values()].sort((a,b)=>b.remainingOre-a.remainingOre);
 return <><h2>What I owe</h2><div className="rd-big">{rows.length||!reviewCount?money(total):"—"}</div><p className="rd-kicker">Outstanding debts, bills and plans, including later-dated invoices{reviewCount?" · incomplete":""}</p>{reviewCount>0&&<p className="rd-review-flag">{reviewCount} records need an accountant decision.</p>}<Stack rows={sorted.map((d,i)=>({id:d.id,label:d.name,amountOre:d.remainingOre,color:COLORS[i%COLORS.length]!}))} onSelect={setExpanded}/>{sorted.map((d,i)=><div className="rd-owe" key={d.id}><button aria-expanded={expanded===d.id} onClick={()=>setExpanded(expanded===d.id?null:d.id)}><i style={{background:COLORS[i%COLORS.length]}}/><span>{d.name}<small>{d.subtitle??""}</small></span><b>{money(d.remainingOre)}</b><span className="rd-chevron">⌄</span></button>{expanded===d.id&&<div className="rd-owe-detail"><p>Due this month <b>{money(d.dueOre)}</b></p><p>Paid so far <b>{money(d.paidOre)}</b></p><p>{d.detail}</p>{d.rationale&&<small>{d.rationale}</small>}</div>}</div>)}{family.map(d=><div className="rd-family" key={d.id}><span>{d.name} · family loan</span><span>{money(d.remainingOre)}</span></div>)}<button className="rd-link rd-debts-link" onClick={()=>onNavigate("debts")}>Open debts →</button></>;
}
