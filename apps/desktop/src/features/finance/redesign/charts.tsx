import { useState, type KeyboardEvent } from "react";
import { formatSek, type WorkspaceForecast, type WorkspaceDebt, type workspaceSpending } from "@money-monkeys/core";

export const COLORS=["#1f2f8f","#3a52c4","#5b6fd6","#7b8ae0","#c6cef0"];
export const whole=(ore:number)=>new Intl.NumberFormat("sv-SE",{maximumFractionDigits:0}).format(ore/100).replace(/-/g,"−")+" kr";
export const dateLabel=(date:string,month:"short"|"long"="short")=>new Intl.DateTimeFormat("en-GB",{day:"numeric",month,timeZone:"UTC"}).format(new Date(date+"T00:00:00Z"));
export const monthLabel=(date:string,month:"short"|"long"="long")=>new Intl.DateTimeFormat("en-GB",{month,timeZone:"UTC"}).format(new Date(date.slice(0,7)+"-01T00:00:00Z"));
export const money=(ore:number|null)=>ore===null?"—":formatSek(ore);
export const signed=(ore:number)=>ore>0?"+"+formatSek(ore):formatSek(ore);
const day=(date:string)=>Date.parse(date+"T00:00:00Z")/86400000;
function scale(min:number,max:number){
 const span=Math.max(100, Math.max(0,max)-Math.min(0,min)),power=10**Math.floor(Math.log10(span/4)),step=[1,2,5,10].map(n=>n*power).find(n=>n>=span/4)??10*power;
 const lo=Math.floor(Math.min(0,min)/step)*step,hi=Math.ceil(Math.max(0,max)/step)*step||step;
 return {lo,hi,step};
}
function activate(e:KeyboardEvent<SVGGElement>,action:()=>void){if(e.key==="Enter"||e.key===" "){e.preventDefault();action();}}
type Tip={x:number;y:number;label:string;value:string};
function Tooltip({tip,height}:{tip:Tip|null;height:number}){return tip?<div className="rd-tip" style={{left:Math.max(14,Math.min(86,tip.x/9))+"%",top:tip.y/height*100+"%"}}><b>{tip.label}</b>{tip.value}</div>:null;}
export function StepChart({data,today,through,home,csn,onSelect}:{data:WorkspaceForecast;today:string;through:string;home?:boolean;csn:boolean;onSelect:(id:string)=>void}){
 const [tip,setTip]=useState<Tip|null>(null);
 if(data.cashOre===null)return <div className="rd-empty-chart">No verified cash balance. Open Banks & accounts or set a balance.</div>;
 const height=home?250:330,top=22,bottom=height-45,left=64,right=880;
 const byDay=new Map<string,typeof data.points>();for(const p of data.points){const entries=byDay.get(p.date)??[];entries.push(p);byDay.set(p.date,entries);}
 const points=[{date:today,afterOre:data.cashOre,id:"",name:"Cash now",amountOre:0},...[...byDay.values()].map(entries=>{const last=entries.at(-1)!;return {...last,name:entries.length===1?last.name:entries.length+" payments / income on "+dateLabel(last.date),afterOre:last.afterOre??0};})];
 const values=points.map(p=>p.afterOre),{lo,hi,step}=scale(Math.min(...values),Math.max(...values));
 const x=(date:string)=>left+35+Math.max(0,day(date)-day(today))/Math.max(1,day(through)-day(today))*(right-left-52);
 const startX=left+7;
 const y=(value:number)=>bottom-(value-lo)/(hi-lo)*(bottom-top);
 let path="M"+startX+" "+y(data.cashOre);
 points.slice(1).forEach(p=>{path+=" H"+x(p.date)+" V"+y(p.afterOre);});
 path+=" H"+right;
 const ticks=Array.from({length:Math.round((hi-lo)/step)+1},(_,i)=>lo+i*step);
 const days=Math.max(1,day(through)-day(today)),dates=Array.from({length:Math.min(7,days+1)},(_,i)=>new Date((day(today)+Math.round(i*days/Math.min(6,days)))*86400000).toISOString().slice(0,10));
 return <><div className="rd-chart"><svg viewBox={`0 0 900 ${height}`} aria-label="Projected cash after each scheduled payment">
 {ticks.map(v=><g key={v}><line x1={left} x2={right} y1={y(v)} y2={y(v)} stroke={v===0?"#c9cdd6":"#eef0f3"} strokeDasharray={v===0?"3 5":undefined}/><text x={left-11} y={y(v)+4} textAnchor="end">{whole(v).replace(" kr","")}</text></g>)}
 {dates.map(d=><text key={d} x={x(d)} y={bottom+31} textAnchor="middle">{dateLabel(d)}</text>)}
 {data.payday&&<g><line x1={x(data.payday)} x2={x(data.payday)} y1={top} y2={bottom} stroke="#dfe2e8" strokeDasharray="2 4"/><text x={x(data.payday)} y={top-7} textAnchor="middle">Payday</text></g>}
 <path d={path} stroke="#0f1115" strokeWidth="2.6" strokeLinejoin="round" fill="none"/>
 {points.map((p,i)=>{const xx=i===0?startX:x(p.date),yy=y(p.afterOre),positive=p.amountOre>0,ink=positive?"#0f8a5f":p.afterOre<0?"#d23f31":"#0f1115";return <g key={p.id||"start"} className="rd-chart-point" tabIndex={p.id?0:undefined} role={p.id?"button":undefined} aria-label={p.name+" · "+formatSek(p.afterOre)} onMouseEnter={()=>setTip({x:xx,y:yy,label:p.name,value:formatSek(p.afterOre)})} onMouseLeave={()=>setTip(null)} onFocus={()=>setTip({x:xx,y:yy,label:p.name,value:formatSek(p.afterOre)})} onBlur={()=>setTip(null)} onClick={()=>p.id&&onSelect(p.id)} onKeyDown={e=>activate(e,()=>p.id&&onSelect(p.id))}><title>{p.name}: {formatSek(p.afterOre)}</title><circle cx={xx} cy={yy} r={13} fill="transparent"/><circle cx={xx} cy={yy} r={5} fill={positive?ink:"#fff"} stroke={ink} strokeWidth="2.5"/>{i===0&&<text x={xx+12} y={yy-11} fontWeight="600">{whole(p.afterOre)} today</text>}</g>;})}
 <text x={right-3} y={y(data.endOre??data.cashOre)+(data.endOre!==null&&data.endOre<0?22:-12)} textAnchor="end" fontWeight="600">{whole(data.endOre??data.cashOre)} {home&&data.payday?"after payday":"on "+dateLabel(through)}</text>
 </svg><Tooltip tip={tip} height={height}/>{csn&&data.scenarios.csn.count>0&&<div className="rd-callout">CSN catch-up · {money(data.scenarios.csn.minOre)} – {money(data.scenarios.csn.maxOre)}<small>Shown separately to preserve the chart scale.</small></div>}</div><div className="rd-legend"><span><i/> {home?"Cash after each payment":"Expected balance"}</span></div></>;
}
export function Legend({labels}:{labels:readonly string[]}){return <div className="rd-legend">{labels.map((label,i)=><span key={label}><i style={{background:COLORS[i],height:9,width:9}}/>{label}</span>)}</div>;}
type Month=ReturnType<typeof workspaceSpending>;
export function SpendingChart({months,selected,current,onSelect}:{months:Month[];selected:string;current:string;onSelect:(month:string)=>void}){
 const [tip,setTip]=useState<Tip|null>(null);
 const height=300,left=64,right=880,bottom=246,top=18,slot=(right-left)/Math.max(months.length,1);
 const max=Math.max(100,...months.map(m=>m.groups.reduce((n,g)=>n+Math.max(0,g.amountOre),0))),min=Math.min(0,...months.map(m=>m.groups.reduce((n,g)=>n+Math.min(0,g.amountOre),0))),{lo,hi,step}=scale(min,max);
 const y=(v:number)=>bottom-(v-lo)/(hi-lo)*(bottom-top);
 return <><div className="rd-chart"><svg viewBox="0 0 900 300" aria-label="Monthly outflows by spending group">
 {Array.from({length:Math.round((hi-lo)/step)+1},(_,i)=>lo+i*step).map(v=><g key={v}><line x1={left} x2={right} y1={y(v)} y2={y(v)} stroke="#eef0f3"/><text x={left-12} y={y(v)+4} textAnchor="end">{whole(v).replace(" kr","")}</text></g>)}
 {months.map((m,i)=>{const cx=left+slot*(i+.5);let acc=0,negative=0;return <g key={m.month} role="button" tabIndex={0} aria-label={monthLabel(m.month)+" "+formatSek(m.outOre)} onClick={()=>onSelect(m.month)} onKeyDown={e=>activate(e,()=>onSelect(m.month))} className="rd-chart-point"><rect x={cx-slot/2} y={top} width={slot} height={bottom-top+42} fill="transparent"/>{m.groups.map((g,j)=>{const v=g.amountOre,yy=v>=0?y(acc+v):y(negative),h=v>=0?y(acc)-yy:y(negative+v)-yy;if(v>=0)acc+=v;else negative+=v;return v!==0&&<rect key={g.name} x={cx-27} y={yy} width={54} height={Math.max(0,h-2)} rx={2} fill={COLORS[j]} opacity={m.month===selected?1:.38} onMouseEnter={()=>setTip({x:cx,y:yy,label:monthLabel(m.month)+" · "+g.name,value:formatSek(g.amountOre)})} onMouseLeave={()=>setTip(null)}><title>{g.name}: {formatSek(g.amountOre)}</title></rect>;})}<text x={cx} y={y(acc)-9} textAnchor="middle">{whole(m.outOre).replace(" kr","")}</text><text x={cx} y={bottom+30} textAnchor="middle">{monthLabel(m.month,"short")}{m.month===current?" so far":""}</text>{m.month===selected&&<rect x={cx-30} y={bottom+40} width={60} height={3} rx={2} fill="#0f1115"/>}</g>;})}
 </svg><Tooltip tip={tip} height={height}/></div><Legend labels={months[0]?.groups.map(g=>g.name)??[]}/></>;
}
export function DebtChart({rows,onSelect}:{rows:WorkspaceDebt[];onSelect:(id:string)=>void}){
 const [tip,setTip]=useState<Tip|null>(null);
 const left=210,right=760,rowHeight=29,top=14,height=Math.max(95,top+rows.length*rowHeight+36);
 const max=Math.max(100,...rows.map(d=>d.remainingOre+d.paidOre)),{hi,step}=scale(0,max),x=(v:number)=>left+v/hi*(right-left);
 return <><div className="rd-chart"><svg viewBox={`0 0 900 ${height}`} aria-label="Debts: outstanding, due this month and paid">
 {Array.from({length:Math.round(hi/step)+1},(_,i)=>i*step).map(v=><g key={v}><line x1={x(v)} x2={x(v)} y1={top-4} y2={height-28} stroke="#eef0f3"/><text x={x(v)} y={height-8} textAnchor="middle">{whole(v).replace(" kr","")}</text></g>)}
 {rows.map((d,i)=>{const cy=top+i*rowHeight+rowHeight/2;return <g key={d.id} role="button" tabIndex={0} aria-label={d.name+" "+formatSek(d.remainingOre)} className="rd-chart-point" onClick={()=>onSelect(d.id)} onKeyDown={e=>activate(e,()=>onSelect(d.id))} onMouseEnter={()=>setTip({x:left+60,y:cy,label:d.name,value:formatSek(d.remainingOre)+" left · "+formatSek(d.dueOre)+" due"})} onMouseLeave={()=>setTip(null)}><rect x={0} y={cy-rowHeight/2} width={900} height={rowHeight} fill="transparent"/><text x={left-15} y={cy+4} textAnchor="end" fontSize={d.name.length>28?10:12}>{d.name}</text><rect x={left} y={cy-7} width={x(d.remainingOre)-left} height={14} rx={4} fill={COLORS[4]}/><rect x={left} y={cy-7} width={x(d.dueOre)-left} height={14} rx={4} fill={COLORS[0]}/>{d.paidOre>0&&<rect x={x(d.remainingOre)} y={cy-7} width={x(d.remainingOre+d.paidOre)-x(d.remainingOre)} height={14} rx={4} fill="#0f8a5f" opacity=".55"/>}<text x={x(d.remainingOre+d.paidOre)+9} y={cy+4}>{formatSek(d.remainingOre)}</text><title>{d.name}: {formatSek(d.remainingOre)}</title></g>;})}</svg><Tooltip tip={tip} height={height}/></div><div className="rd-legend"><span><i style={{background:COLORS[4]}}/>Still owed</span><span><i style={{background:COLORS[0]}}/>Due this month</span><span><i style={{background:"#0f8a5f"}}/>Paid so far</span></div></>;
}
