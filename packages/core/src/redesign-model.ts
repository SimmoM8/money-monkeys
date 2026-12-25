import type { FinanceSnapshot } from "./finance-repository";
import type { BankAccount, DataRow } from "./index";
import type { DueItem } from "./payday";
import { assumptionPlan } from "./assumptions";
import { buildDue } from "./payday";
import { buildOccurrences } from "./bills";
import { incomeOccurrenceForMonth, planningBalance } from "./planning";
import { monthBounds, shiftMonth, swedenToday } from "./dates";
import { checkedAdd } from "./money";
import { transactionAccountingTotals } from "./reconciliation";

export const WORKSPACE_GROUPS = ["Debt repayments","Housing & bills","Subscriptions","Everyday","Needs review"] as const;
export type SpendingGroup = typeof WORKSPACE_GROUPS[number];
export type ScenarioKey = "rent" | "csn" | "small";
type CommitmentStatus = "firm" | "family" | "disputed" | "unknown" | "duplicate" | "unreviewed";
type CommitmentRule = {status:CommitmentStatus; label?:string; detail?:string; duplicateOf?:string; noDueDate?:boolean; scenario?:ScenarioKey; payoffEligible?:boolean; groupId?:string; groupLabel?:string; tag?:string; subtitle?:string; timingLabel?:string; rationale:string};
type AssumptionRule = {scenario:ScenarioKey; rationale:string};
export type OffCatalogDebt = {id:string;name:string;detail:string;remainingOre:number|null;status:"firm"|"family"|"disputed"|"unknown"|"unreviewed";rationale?:string};
export type WorkspaceJudgements = {offCatalog:OffCatalogDebt[];commitments:Record<string,CommitmentRule>; assumptions:Record<string,AssumptionRule>; groups:Record<string,{group:SpendingGroup;rationale:string}>; labels:Record<string,{label:string;rationale:string}>; cashAccounts:Record<string,{include:boolean;rationale:string}>; warnings:string[]};
export type WorkspaceExtras = {accounts:readonly Pick<BankAccount,"id"|"name"|"iban_masked">[];plans:readonly DataRow[];notes:readonly DataRow[]};
export const EMPTY_WORKSPACE_EXTRAS:WorkspaceExtras={accounts:[],plans:[],notes:[]};
export const sumOre=(values:readonly number[])=>values.reduce((total,value)=>checkedAdd(total,value),0);
const obj=(value:unknown):Record<string,unknown>=>value&&typeof value==="object"&&!Array.isArray(value)?value as Record<string,unknown>:{};
const string=(value:unknown)=>typeof value==="string"&&value.trim()?value:undefined;
const scenario=(value:unknown):value is ScenarioKey=>value==="rent"||value==="csn"||value==="small";
/** Display formatting only. Raw title remains in expanded details; no classification uses this output. */
export function shortName(raw:string):string{
 const clean=raw.replace(/\s*\([^)]*\)/g," ").replace(/\s+\d{7,}\b/g,"").replace(/\s+/g," ").trim();
 return clean||raw;
}
export function shortDetail(raw:string):string {
 return raw.trim().length<=68?raw.trim():"";
}
const status=(value:unknown):value is CommitmentStatus=>value==="firm"||value==="family"||value==="disputed"||value==="unknown"||value==="duplicate";
function latestPlan(plans:readonly DataRow[],period:string){
 return plans.filter(p=>p.period===period&&(p.author==="grok"||p.author==="user")).sort((a,b)=>String(b.updated_at).localeCompare(String(a.updated_at))||Number(b.version??0)-Number(a.version??0)||String(a.id).localeCompare(String(b.id)))[0];
}
/** Stored accountant presentation/relationship decisions; no inference from merchant names or notes. */
function monthlyPlan(extras:WorkspaceExtras,month?:string){
 return extras.plans.filter(p=>typeof p.period==="string"&&/^\d{4}-\d{2}$/.test(p.period)&&(p.author==="grok"||p.author==="user")&&(!month||p.period<=month)).sort((a,b)=>String(b.period).localeCompare(String(a.period))||String(b.updated_at).localeCompare(String(a.updated_at))||Number(b.version??0)-Number(a.version??0))[0];
}
/** Exact structured fields only. Legacy payloads are visible for review, not interpreted. */
function readOffCatalog(value:unknown,warnings:string[]):OffCatalogDebt[]{
 if(value==null)return [];
 if(!Array.isArray(value)){warnings.push("Off-catalog commitments must be an array of explicit accountant decisions. Review the stored plan.");}
 const entries=Array.isArray(value)?value:Object.values(obj(value));
 const records=entries.map(obj);
 const counts=new Map<string,number>();
 for(const row of records){const id=string(row.id);if(id)counts.set(id,(counts.get(id)??0)+1);}
 return records.map((row,index)=>{
   const id=string(row.id),name=string(row.name)??"Off-catalog record "+(index+1),rationale=string(row.rationale);
   const detail=string(row.detail)??string(row.notes)??string(row.note)??rationale??"";
   const remainingOre=typeof row.remainingOre==="number"&&Number.isSafeInteger(row.remainingOre)&&row.remainingOre>=0?row.remainingOre:null;
   const unique=!!id&&counts.get(id)===1;
   const reviewed=unique&&!!rationale&&!!string(row.name)&&(row.status==="firm"||row.status==="family"||row.status==="disputed"||row.status==="unknown");
   const state:OffCatalogDebt["status"]=reviewed&&remainingOre!==null?row.status as "firm"|"family"|"disputed"|"unknown":remainingOre===null?"unknown":"unreviewed";
   if(!reviewed||remainingOre===null)warnings.push("Off-catalog record needs review: "+name+". Supply a unique id, name, explicit status, remainingOre (integer öre) and rationale.");
   return {id:unique?"off:"+id:"off:review:"+index,name,detail,remainingOre,status:state,...(rationale?{rationale}:{})};
 });
}
export function workspaceJudgements(extras:WorkspaceExtras,month?:string):WorkspaceJudgements{
 const monthly=obj(monthlyPlan(extras,month)?.payload);
 const payload=obj(latestPlan(extras.plans,"workspace")?.payload);
 const commitments:WorkspaceJudgements["commitments"]=Object.create(null),assumptions:WorkspaceJudgements["assumptions"]=Object.create(null),groups:WorkspaceJudgements["groups"]=Object.create(null),labels:WorkspaceJudgements["labels"]=Object.create(null),cashAccounts:WorkspaceJudgements["cashAccounts"]=Object.create(null),warnings:string[]=[];
 for(const [key,value] of Object.entries(obj(payload.commitments))){
   const r=obj(value),rationale=string(r.rationale),label=string(r.label),detail=string(r.detail),duplicateOf=string(r.duplicateOf);
   if(!/^(bill|debt|obligation|subscription):[a-zA-Z0-9-]+$/.test(key)||!status(r.status)||!rationale||(r.status==="duplicate"&&!duplicateOf)){warnings.push("An invalid commitment judgement was ignored. Review the workspace plan.");continue;}
   commitments[key]={status:r.status,rationale,...(label?{label}:{}),...(detail?{detail}:{}),...(duplicateOf?{duplicateOf}:{}),...(r.noDueDate===true?{noDueDate:true}:{}),...(scenario(r.scenario)?{scenario:r.scenario}:{}),...(typeof r.payoffEligible==="boolean"?{payoffEligible:r.payoffEligible}:{}),...Object.fromEntries(["groupId","groupLabel","tag","subtitle","timingLabel"].flatMap(k=>string(r[k])?[[k,r[k]]]:[]))};
 }
 for(const [key,value] of Object.entries(obj(payload.assumptions))){
   const r=obj(value),rationale=string(r.rationale);if(scenario(r.scenario)&&rationale)assumptions[key]={scenario:r.scenario,rationale};else warnings.push("Assumption scenario needs an explicit rationale: "+key+".");
 }
 for(const [key,value] of Object.entries(obj(payload.groups))){const row=obj(value),rationale=string(row.rationale);if(rationale&&WORKSPACE_GROUPS.includes(row.group as SpendingGroup)&&row.group!=="Needs review")groups[key]={group:row.group as SpendingGroup,rationale};else warnings.push("Category group needs an explicit rationale: "+key+".");}
 for(const [key,value] of Object.entries(obj(payload.labels))){const row=obj(value),label=string(row.label),rationale=string(row.rationale);if(label&&rationale)labels[key]={label,rationale};}
 for(const [key,value] of Object.entries(obj(payload.cashAccounts))){const row=obj(value),rationale=string(row.rationale);if(typeof row.include==="boolean"&&rationale)cashAccounts[key]={include:row.include,rationale};}
 const offCatalog=readOffCatalog(payload.offCatalogDebts??monthly.offCatalogDebts,warnings);
 return {offCatalog,commitments,assumptions,groups,labels,cashAccounts,warnings};
}
export function workspaceNote(extras:WorkspaceExtras,page:string,month?:string){
 const plan=latestPlan(extras.plans,"workspace:"+page+(month?":"+month:""))??latestPlan(extras.plans,"workspace:"+page);
 const note=extras.notes.filter(n=>n.author==="grok"&&n.entity_id===null&&n.entity_type===null).sort((a,b)=>String(b.updated_at).localeCompare(String(a.updated_at)))[0];
 const relevant=monthlyPlan(extras,month);
 const pageNote=obj(obj(relevant?.payload).notes)[page]??obj(relevant?.payload)[page+"Note"]??obj(obj(relevant?.payload).accountantNotes)[page];
 if(!plan&&typeof pageNote==="string"&&pageNote.trim())return {body:pageNote,updatedAt:String(relevant?.updated_at)};
 const row=plan??relevant??note;
 return row&&typeof row.body==="string"&&row.body.trim()?{body:row.body,updatedAt:String(row.updated_at)}:null;
}
export type WorkspaceDebt={id:string;name:string;detail:string;remainingOre:number;paidOre:number;dueOre:number;date:string|null;status:CommitmentStatus;source:"bill"|"debt"|"obligation"|"off";items:DueItem[];rationale?:string;groupId?:string;groupLabel?:string;tag?:string;subtitle?:string;timingLabel?:string;payoffEligible?:boolean};
const commitmentId=(item:DueItem)=>item.source+":"+item.id;
function obligationName(snapshot:FinanceSnapshot,id:string,kind:string,period:string|null){
 const purchases=snapshot.obligationRecords?.lines?.filter(l=>l.obligation_id===id&&l.kind==="purchase"&&l.amount_ore>0)??[];
 const candidates=purchases.length?purchases:snapshot.obligationLines.filter(l=>l.obligation_id===id&&l.amount_ore>0);
 const merchants=[...new Set(candidates.map(l=>shortName(l.merchant)).filter(Boolean))];
 return kind==="klarna_monthly_invoice"?"Klarna invoice "+(period??"").slice(0,7):merchants.length===1?merchants[0]!+(kind==="klarna_payment_plan"?" payment plan":""):kind==="klarna_payment_plan"?(merchants.length?merchants.join(" / ")+" plan":"Klarna plan · "+id.slice(0,6)):"Klarna purchase";
}
export function workspaceCommitments(snapshot:FinanceSnapshot,today:string,through:string,judgements:WorkspaceJudgements,ledgerMode=false){
 const monthEnd=monthBounds(today.slice(0,7)).end;
 const horizon=through>monthEnd?through:monthEnd;
 const raw=buildDue(snapshot,today,Math.max(0,Math.round((Date.parse(horizon)-Date.parse(today))/86400000)));
 const linked=new Set((snapshot.debtItems??[]).flatMap(i=>[...(i.bill_id?["bill:"+i.bill_id]:[]),...(i.obligation_id?["obligation:"+i.obligation_id]:[])]));
 const replaced=new Set(snapshot.debts.flatMap(d=>d.workspace_ref?[d.workspace_ref,d.workspace_ref.startsWith("off:")?d.workspace_ref:"off:"+d.workspace_ref]:[]));
 const obligations=(snapshot.planning?.obligations??[]).filter(o=>(o.status==="open"||o.status==="partial")&&!linked.has("obligation:"+o.id)&&!replaced.has("obligation:"+o.id));
 const firmCandidates=new Set([...snapshot.debts.filter(d=>d.remaining_balance_ore>0&&d.status!=="settled"&&d.status!=="disputed"&&d.status!=="needs_review"&&!replaced.has("debt:"+d.id)).map(d=>"debt:"+d.id),...obligations.map(o=>"obligation:"+o.id),...raw.items.filter(i=>i.source==="bill").map(i=>"bill:"+i.id),...(ledgerMode?snapshot.bills.filter(b=>b.recurrence==="none"&&b.status==="pending").map(b=>"bill:"+b.id):[])]);
 const rules=judgements.commitments;
 const warnings=[...judgements.warnings,...raw.warnings.map(w=>w.message)];
 const reviewIds=new Set<string>();
 const ruleStatus=(id:string):CommitmentStatus=>{
   const rule=rules[id];
   const debt=snapshot.debts.find(d=>"debt:"+d.id===id);
   if(debt?.status&&rule?.status!=="duplicate"){
     if(debt.status==="disputed")return "disputed";
     if(debt.status==="needs_review"||debt.status==="settled")return "unreviewed";
     return debt.kind==="family"?"family":"firm";
   }
   if(!rule){reviewIds.add(id);return "unreviewed";}
   if(rule.status==="duplicate"){
     const target=rule.duplicateOf??"",targetRule=rules[target];
     if(id===target||!firmCandidates.has(target)||(targetRule?.status!=="firm"&&!(snapshot.debts.some(d=>"debt:"+d.id===target&&d.status&&d.kind!=="family"&&targetRule?.status!=="duplicate")))){warnings.push("A duplicate relationship has no active explicitly firm target. Both records remain visible until reviewed.");reviewIds.add(id);return "unreviewed";}
   }
   return rule.status;
 };
 const items=raw.items.filter(i=>!linked.has(commitmentId(i))&&!replaced.has(commitmentId(i)));
 const retained=items.filter(i=>{const id=commitmentId(i),kind=ruleStatus(id),rule=rules[id];return i.dueDate<=through&&(kind==="firm"||kind==="unreviewed")&&(!rule?.noDueDate||rule.scenario==="rent");});
 for(const i of items.filter(i=>i.dueDate<=through&&rules[commitmentId(i)]?.noDueDate&&rules[commitmentId(i)]?.scenario!=="rent"))warnings.push("Undated commitment "+commitmentId(i)+" is not scheduled. Record an explicit dated assumption if a reserve is required.");
 const debtRows:WorkspaceDebt[]=[];
 const add=(id:string,source:WorkspaceDebt["source"],name:string,detail:string,remainingOre:number,paidOre:number,related:DueItem[])=>{
   if(remainingOre<=0)return;
   const rule=rules[id],kind=ruleStatus(id),scheduled=kind==="firm"&&(!rule?.noDueDate||rule.scenario==="rent")?related:[];
   debtRows.push({id,source,name:rule?.label??shortName(name),detail:rule?.detail??detail,remainingOre,paidOre,dueOre:rule?.noDueDate?0:Math.min(remainingOre,sumOre(scheduled.filter(i=>i.dueDate<=monthEnd).map(i=>i.amountOre))),date:rule?.noDueDate?null:scheduled[0]?.dueDate??null,status:kind,items:scheduled,...(rule?.rationale?{rationale:rule.rationale}:{}),...(rule?.groupId?{groupId:rule.groupId}:{}),...(rule?.groupLabel?{groupLabel:rule.groupLabel}:{}),...(rule?.tag?{tag:rule.tag}:{}),...(rule?.subtitle?{subtitle:rule.subtitle}:{}),...(rule?.timingLabel?{timingLabel:rule.timingLabel}:{}),...(typeof rule?.payoffEligible==="boolean"?{payoffEligible:rule.payoffEligible}:{})});
 };
 for(const d of snapshot.debts.filter(d=>d.status!=="settled"&&!replaced.has("debt:"+d.id)))add("debt:"+d.id,"debt",string(obj(d.metadata).short_label)??string(obj(d.metadata).display_name)??d.creditor,d.notes??"Recorded debt",d.remaining_balance_ore,snapshot.debtPayments?sumOre(snapshot.debtPayments.filter(p=>p.debt_id===d.id).map(p=>p.amount_ore)):Math.max(0,d.original_amount_ore-d.remaining_balance_ore),items.filter(i=>i.source==="debt"&&i.id===d.id));
 for(const o of obligations){
   const paid=sumOre((snapshot.planning?.settlements??[]).filter(s=>s.obligation_id===o.id).map(s=>s.amount_ore));
   add("obligation:"+o.id,"obligation",obligationName(snapshot,o.id,o.kind,o.period_end),snapshot.obligationRecords?.obligations?.find(row=>row.id===o.id)?.note??(o.kind==="klarna_payment_plan"?"Payment plan":"Recorded obligation"),Math.max(0,o.total_ore-paid),paid,items.filter(i=>i.source==="obligation"&&i.id===o.id));
 }
 // A future recurring bill is a forecast commitment, not an already outstanding debt.
 for(const b of snapshot.bills){
   if(linked.has("bill:"+b.id)||replaced.has("bill:"+b.id))continue;
   if(ledgerMode){
     if(b.recurrence!=="none"||b.status==="cancelled")continue;
     const occurrence=buildOccurrences([b],snapshot.transactions,b.due_date,b.due_date)[0];
     if(occurrence){const due:DueItem={source:"bill",id:b.id,name:b.title,dueDate:b.due_date,amountOre:occurrence.remainingOre,overdue:b.due_date<today,occurrence};add("bill:"+b.id,"bill",b.title,b.notes??"",occurrence.remainingOre,occurrence.paidOre,[due]);}
     continue;
   }
   const related=items.filter(i=>i.source==="bill"&&i.id===b.id&&i.dueDate<=today);
   const oneOff=items.filter(i=>i.source==="bill"&&i.id===b.id&&b.recurrence==="none"&&i.dueDate<=monthEnd);
   const owing=related.length?related:oneOff;
   add("bill:"+b.id,"bill",string(obj(b.metadata).short_label)??string(obj(b.metadata).display_name)??b.title,b.notes??"Unpaid bill",sumOre(owing.map(i=>i.amountOre)),sumOre(owing.map(i=>i.source==="bill"?i.occurrence.paidOre:0)),owing);
 }
 for(const d of judgements.offCatalog){
   if(d.remainingOre===null||d.remainingOre===0||replaced.has(d.id))continue;
   debtRows.push({id:d.id,name:d.name,detail:d.detail,remainingOre:d.remainingOre,paidOre:0,dueOre:0,date:null,status:d.status,source:"off",items:[],...(d.rationale?{rationale:d.rationale}:{})});
 }
 const firm=debtRows.filter(d=>d.status==="firm"),family=debtRows.filter(d=>d.status==="family"),excluded=debtRows.filter(d=>d.status!=="firm"&&d.status!=="family");
 if(reviewIds.size)warnings.push(reviewIds.size+" recorded commitments need explicit accountant classification. Dated records remain in the provisional forecast, not the firm-debt total. Review IDs: "+[...reviewIds].join(", "));
 if(reviewIds.size&&obligations.length&&(snapshot.debts.length||snapshot.bills.length))warnings.push("Some recorded debts, bills and obligations still need an explicit decision before overlap can be ruled out.");
 return {items:retained,firm,family,excluded,rules,offCatalog:judgements.offCatalog,warnings:[...new Set(warnings)],totalOre:sumOre(firm.map(d=>d.remainingOre))};
}

export type WorkspaceEvent={id:string;date:string;name:string;detail:string;tag:string;subtitle?:string;groupId?:string;amountOre:number;minOre:number;maxOre:number;source:DueItem["source"]|"income"|"assumption";due?:DueItem;scenario?:ScenarioKey};
export type WorkspacePoint=WorkspaceEvent&{afterOre:number|null};
export type WorkspaceForecast={cashOre:number|null;balanceStale:boolean;events:WorkspaceEvent[];optionalEvents:WorkspaceEvent[];points:WorkspacePoint[];payday:string|null;paydayOre:number|null;afterPaydayOre:number|null;lowestBeforePaydayOre:number|null;endOre:number|null;dueMinOre:number;dueMaxOre:number;incomeUpsideOre:number;scenarios:Record<ScenarioKey,{minOre:number;maxOre:number;count:number}>;warnings:string[];commitments:ReturnType<typeof workspaceCommitments>;accounts:{name:string;amountOre:number|null}[]};
export function runningBalance(cash:number|null,events:readonly WorkspaceEvent[]):WorkspacePoint[]{
 let afterOre=cash;
 return [...events].sort((a,b)=>a.date.localeCompare(b.date)||Number(a.amountOre>0)-Number(b.amountOre>0)||(a.due?.dueDate??a.date).localeCompare(b.due?.dueDate??b.date)||a.id.localeCompare(b.id)).map(e=>{afterOre=afterOre===null?null:checkedAdd(afterOre,e.amountOre);return {...e,afterOre};});
}
export function workspaceForecast(snapshot:FinanceSnapshot,today:string,through:string,judgements:WorkspaceJudgements,extras:WorkspaceExtras,options:{rent:boolean;csn:boolean;small:boolean}):WorkspaceForecast{
 const commitments=workspaceCommitments(snapshot,today,through,judgements),plan=assumptionPlan(snapshot,today),balance=planningBalance(snapshot,today);
 const cashOre=balance?.amount_ore??null;
 const balanceStale=!balance||balance.bank_balance_stale===true||swedenToday(new Date(balance.bank_balance_at??balance.as_of))!==today;
 const events:WorkspaceEvent[]=[],optional:WorkspaceEvent[]=[],unselectedOutflows:WorkspaceEvent[]=[];
 const warnings=[...commitments.warnings,...plan.warnings.map(w=>w.message)];
 function add(e:WorkspaceEvent){if(e.scenario)optional.push(e);else events.push(e);}
 for(const i of commitments.items){
   const rule=commitments.rules[commitmentId(i)];
   const scenario=rule?.scenario==="csn"?undefined:rule?.scenario;
   if(rule?.scenario==="csn")warnings.push("Outflow "+commitmentId(i)+" cannot enter an inflow scenario. Recorded payment remains on the provisional scheduled line.");
   const debt=commitments.firm.find(d=>d.id===commitmentId(i));
   add({id:commitmentId(i)+":"+i.dueDate,date:scenario==="rent"?today:i.dueDate<today?today:i.dueDate,name:rule?.label??debt?.name??shortName(i.name),detail:rule?.detail??(i.source==="bill"?[i.name,i.occurrence.bill.notes].filter(Boolean).join(" · "):[i.name,debt?.detail].filter(Boolean).join(" · ")),tag:rule?.tag??"",...(rule?.subtitle?{subtitle:rule.subtitle}:{}),...(rule?.groupId?{groupId:rule.groupId}:{}),source:i.source,amountOre:-i.amountOre,minOre:i.amountOre,maxOre:i.amountOre,due:i,...(scenario?{scenario}:{})});
 }
 for(let month=today.slice(0,7);month<=through.slice(0,7);month=shiftMonth(month,1)){
   for(const s of snapshot.income){
     const occurrence=incomeOccurrenceForMonth(s,month,snapshot.incomeOverrides??[]);
     if(!occurrence||occurrence.date<today||occurrence.date>through)continue;
     if(occurrence.uncertain){warnings.push("Uncertain income excluded from scheduled cash: "+s.name+". Use a dated accountant assumption for a scenario.");continue;}
     add({id:"income:"+s.id+":"+occurrence.date,date:occurrence.date,name:judgements.labels["income:"+s.id]?.label??shortName(s.name),detail:s.name+(occurrence.maxOre>occurrence.amountOre?" · at least this amount":""),tag:"income",source:"income",amountOre:occurrence.amountOre,minOre:occurrence.amountOre,maxOre:occurrence.maxOre});
   }
   if(shiftMonth(month,1)===month)break;
 }
 for(const a of plan.rows.filter(a=>a.expected_date<=through)){
   const rule=judgements.assumptions[a.assumption_id];
   const scenario=rule?.scenario;
   const e:WorkspaceEvent={id:"assumption:"+a.assumption_id,date:a.expected_date,name:judgements.labels["assumption:"+a.assumption_id]?.label??shortName(a.name),detail:a.name+" · "+a.confidence+" · "+a.rationale,tag:a.direction==="inflow"?"income":"",source:"assumption",amountOre:a.direction==="inflow"?a.min_amount_ore:-a.max_amount_ore,minOre:a.min_amount_ore,maxOre:a.max_amount_ore,...(scenario?{scenario}:{})};
   if(scenario&&((scenario==="csn")!==(a.direction==="inflow"))){warnings.push("Scenario direction does not agree with assumption "+a.name+". Review its label.");if(a.direction==="outflow")unselectedOutflows.push(e);continue;}
   // A recorded floor belongs on the baseline; only a zero-floor inflow stays scenario-only.
   if(a.direction==="inflow"&&a.min_amount_ore>0){
     const {scenario:_ignored,...baseline}=e;
     add({...baseline,amountOre:a.min_amount_ore,minOre:a.min_amount_ore,maxOre:a.min_amount_ore,detail:e.detail+(a.max_amount_ore>a.min_amount_ore?" · at least this amount":"")});
     if(a.max_amount_ore>a.min_amount_ore)optional.push({...e,id:e.id+":upside",scenario:scenario??"csn",amountOre:a.max_amount_ore-a.min_amount_ore,minOre:0,maxOre:a.max_amount_ore-a.min_amount_ore,name:e.name+" if higher"});
     continue;
   }
   if(scenario)add(e);
   else if(a.confidence==="certain"&&a.min_amount_ore===a.max_amount_ore)add(e);
   else {if(a.direction==="outflow")unselectedOutflows.push(e);warnings.push(a.name+": "+a.confidence+" assumption needs explicit scenario placement (not in scheduled line).");}
 }
 const payday=events.filter(e=>e.amountOre>0).map(e=>e.date).sort()[0]??null;
 const paydayOre=payday?sumOre(events.filter(e=>e.date===payday&&e.amountOre>0).map(e=>e.amountOre)):null;
 const incomeUpsideOre=sumOre([...events,...optional].filter(e=>e.amountOre>0||e.id.endsWith(":upside")).map(e=>e.id.endsWith(":upside")?e.maxOre:Math.max(0,e.maxOre-e.minOre)));
 // Uncertain CSN is a callout, not a component of the baseline chart.
 const scenarios={rent:{minOre:0,maxOre:0,count:0},csn:{minOre:0,maxOre:0,count:0},small:{minOre:0,maxOre:0,count:0}};
 for(const e of optional){const k=e.scenario!;scenarios[k].count++;scenarios[k].minOre=checkedAdd(scenarios[k].minOre,e.minOre);scenarios[k].maxOre=checkedAdd(scenarios[k].maxOre,e.maxOre);}
 const scheduled=[...events,...optional.filter(e=>e.scenario!=="csn"&&options[e.scenario!])];
 const points=runningBalance(cashOre,scheduled);
 const before=points.filter(p=>payday===null||p.date<payday||p.date===payday&&p.amountOre<0);
 const low=cashOre===null?null:Math.min(cashOre,...before.map(p=>p.afterOre!));
 const afterPaydayOre=payday?points.filter(p=>p.date===payday).at(-1)?.afterOre??null:null;
 const due=events.concat(optional,unselectedOutflows).filter(e=>e.amountOre<0&&e.scenario!=="csn"&&(payday===null||e.date<=payday));
 const accounts=(snapshot.planning?.accounts??[]).filter(a=>a.include_balance&&a.currency==="SEK"&&!a.merged_into_account_id&&!snapshot.planning?.connections.find(c=>c.id===a.connection_id)?.disconnected_at).map(a=>{const info=extras.accounts.find(b=>b.id===a.id);return {name:info?.name??info?.iban_masked??"Selected account",amountOre:a.last_balance_ore};});
 if(balanceStale)warnings.push("Cash may be missing or stale. Refresh bank balances before relying on the projection.");
 if(balance?.balance_source!=="bank"&&balance)warnings.push("The cash balance is a manual snapshot, not verified bank cash.");
 if(!payday)warnings.push("No confirmed income date within this range.");
 if(optional.some(e=>e.scenario==="small"&&!options.small))warnings.push("The scheduled line omits accountant-designated optional payments. Due-before-payday includes them.");
 return {cashOre,balanceStale,events:scheduled,optionalEvents:optional,points,payday,paydayOre,afterPaydayOre,lowestBeforePaydayOre:low,endOre:points.at(-1)?.afterOre??cashOre,dueMinOre:sumOre(due.map(e=>e.minOre)),dueMaxOre:sumOre(due.map(e=>e.maxOre)),incomeUpsideOre,scenarios,warnings:[...new Set(warnings)],commitments,accounts};
}

export type SpendingRow={id:string;date:string;name:string;category:string;label:string;group:SpendingGroup;amountOre:number;direction:"income"|"expense";note?:string};
export function spendingGroup(category:string,judgements:WorkspaceJudgements):SpendingGroup{
 return judgements.groups[category]?.group??"Needs review";
}
/** Cash movement and economic consumption are distinct projections of stored decisions.
 * A null role is not classified from category, description or counterparty. */
export function workspaceSpending(snapshot:FinanceSnapshot,month:string,judgements:WorkspaceJudgements){
 const rows:SpendingRow[]=[],review=new Set<string>(),warnings=[...judgements.warnings];
 const categories=new Map(snapshot.categories.map(c=>[c.key,c.name]));
 const tx=snapshot.transactions.filter(t=>t.transaction_date.slice(0,7)===month&&t.booking_status!=="PDNG");
 const lines=snapshot.obligationLines.filter(l=>l.spend_date.slice(0,7)===month);
 const classified=tx.filter(t=>{
   const known=!t.reconciliation_pending&&(!!t.accounting_role||t.economic_judgement===true)&&t.economic_exclusion_kind!=="klarna_unclassified";
   if(!known)review.add(t.id);return known;
 });
 const transfers=classified.filter(t=>t.accounting_role==="transfer");
 function add(t:FinanceSnapshot["transactions"][number],amountOre:number,category:string,group:SpendingGroup,id:string){
   if(!amountOre)return;
   if(group==="Needs review"&&t.direction==="expense")review.add(t.id);
   const name=judgements.labels["transaction:"+t.id]?.label??string(obj(t.metadata).short_label)??string(obj(t.metadata).display_name)??shortName(t.counterparty||t.description);
   const normalizedCategory=group==="Debt repayments"&&category==="debt"?"debt-repayments":category;
   rows.push({id,date:t.transaction_date,name,category:normalizedCategory,label:normalizedCategory==="debt-repayments"?"Debt repayments":categories.get(normalizedCategory)??normalizedCategory,group,amountOre,direction:t.direction});
 }
 for(const t of classified){
   const role=t.accounting_role;
   if(role==="transfer"||role==="ignored_duplicate"||t.economic_exclusion_kind==="klarna_invoice_mirror")continue;
   if(t.bank_account_id){
     const scope=judgements.cashAccounts[t.bank_account_id];
     if(!scope){review.add(t.id);continue;}
     if(!scope.include)continue;
   }
   const principal=t.direction==="expense"&&(t.economic_exclusion_kind==="loan_principal"||t.economic_exclusion_kind==="debt_collector")?t.economic_excluded_ore??0:0;
   const repayment=role==="debt_repayment"&&t.direction==="expense"?t.amount_ore:principal;
   if(repayment>0)add(t,repayment,"debt-repayments","Debt repayments",t.id+":repayment");
   add(t,checkedAdd(t.amount_ore,-repayment),t.category,spendingGroup(t.category,judgements),t.id);
 }
 const groups=WORKSPACE_GROUPS.map(name=>({name,amountOre:sumOre(rows.filter(r=>r.direction==="expense"&&r.group===name).map(r=>r.amountOre))}));
 const cats=[...new Set(rows.filter(r=>r.direction==="expense").map(r=>r.category))].map(key=>{
   const entries=rows.filter(r=>r.direction==="expense"&&r.category===key);
   return {key,label:entries[0]!.label,group:entries[0]!.group,amountOre:sumOre(entries.map(r=>r.amountOre)),count:entries.length};
 }).sort((a,b)=>b.amountOre-a.amountOre||a.key.localeCompare(b.key));
 const accounting=transactionAccountingTotals(classified,lines);
 const unresolved=tx.filter(t=>review.has(t.id));
 if(review.size)warnings.push(review.size+" transactions need explicit accounting role, cash-account scope or spending group. Unclassified movements are not silently included or excluded as transfers. Review the original records.");
 return {month,rows:rows.sort((a,b)=>b.date.localeCompare(a.date)||a.id.localeCompare(b.id)),groups,cats,outOre:sumOre(groups.map(g=>g.amountOre)),inOre:sumOre(rows.filter(r=>r.direction==="income").map(r=>r.amountOre)),trueSpendOre:accounting.trueSpendOre,transfersOre:sumOre(transfers.filter(t=>t.direction==="expense").map(t=>t.amount_ore)),transferCount:transfers.length,settlementsOre:accounting.settlementsOre,unresolvedCount:review.size,unresolvedIncomeOre:sumOre(unresolved.filter(t=>t.direction==="income").map(t=>t.amount_ore)),unresolvedExpenseOre:sumOre(unresolved.filter(t=>t.direction==="expense").map(t=>t.amount_ore)),warnings};
}

export function payoffSelection(cash:number|null,items:readonly {id:string;amountOre:number}[],picked:ReadonlySet<string>){
 const selected=sumOre(items.filter(i=>picked.has(i.id)).map(i=>i.amountOre));
 return {selectedOre:selected,leftOre:cash===null?null:checkedAdd(cash,-selected)};
}

export const REGULAR_FIXED_GROUPS: readonly SpendingGroup[] = ["Housing & bills", "Subscriptions", "Debt repayments"];
export const EVERYDAY_GROUPS: readonly SpendingGroup[] = ["Everyday"];
export type SpendingScope = "all" | "fixed" | "everyday";

export function groupInScope(group: SpendingGroup, scope: SpendingScope): boolean {
  if (scope === "all") return true;
  if (scope === "fixed") return REGULAR_FIXED_GROUPS.includes(group);
  return EVERYDAY_GROUPS.includes(group);
}

export type EverydayDailyPace = {
  everydayOre: number;
  prevEverydayOre: number;
  dailyOre: number;
  prevDailyOre: number;
  changePct: number | null;
};

export function everydayDailyPace(
  current: ReturnType<typeof workspaceSpending>,
  prev: ReturnType<typeof workspaceSpending>,
  elapsedDays: number,
  prevMonthDays: number,
): EverydayDailyPace {
  const everydayOre = current.groups.find((g) => g.name === "Everyday")?.amountOre ?? 0;
  const prevEverydayOre = prev.groups.find((g) => g.name === "Everyday")?.amountOre ?? 0;
  const dailyOre = Math.round(everydayOre / Math.max(1, elapsedDays));
  const prevDailyOre = Math.round(prevEverydayOre / Math.max(1, prevMonthDays));
  const changePct = prevDailyOre > 0 ? Math.round(((dailyOre - prevDailyOre) / prevDailyOre) * 100) : null;
  return { everydayOre, prevEverydayOre, dailyOre, prevDailyOre, changePct };
}

export type ForecastWhatIf = {
  id: string;
  kind: "include" | "exclude" | "upside";
  label: string;
  detail: string;
  minDeltaOre: number;
  maxDeltaOre: number;
  scenarioKey?: ScenarioKey;
  eventIds: string[];
  addEvents: WorkspaceEvent[];
};

/** Derive live, deterministic What-If toggles strictly from real recorded scenarios and DB-typed forecast events. */
export function buildForecastWhatIfs(data: WorkspaceForecast): ForecastWhatIf[] {
  const items: ForecastWhatIf[] = [];
  const scenarioMeta: Record<ScenarioKey, { prefix: string }> = {
    rent: { prefix: "Include optional rent" },
    csn: { prefix: "Include optional income" },
    small: { prefix: "Include optional small bills" },
  };
  for (const key of ["rent", "csn", "small"] as const) {
    const bucket = data.optionalEvents.filter((e) => e.scenario === key);
    if (!bucket.length) continue;
    const isInflow = key === "csn";
    const names = [...new Set(bucket.map((e) => e.name))];
    const label = names.length === 1 ? names[0]! : scenarioMeta[key].prefix;
    const minDeltaOre = sumOre(bucket.map((e) => (isInflow ? e.minOre : -e.maxOre)));
    const maxDeltaOre = sumOre(bucket.map((e) => (isInflow ? e.maxOre : -e.minOre)));
    items.push({
      id: "scenario:" + key,
      kind: "include",
      label,
      detail: bucket.length + " recorded optional event" + (bucket.length === 1 ? "" : "s"),
      minDeltaOre,
      maxDeltaOre,
      scenarioKey: key,
      eventIds: bucket.map((e) => e.id),
      addEvents: bucket.map((e) => (isInflow ? { ...e, amountOre: e.maxOre > 0 ? e.maxOre : e.amountOre } : e)),
    });
  }
  const incomeUpsideEvents = data.events
    .filter((e) => e.amountOre > 0 && e.maxOre > e.minOre)
    .map((e) => ({
      ...e,
      id: e.id + ":range-upside",
      name: e.name + " (upper range)",
      detail: e.detail + " · upper recorded range",
      amountOre: checkedAdd(e.maxOre, -e.minOre),
      minOre: 0,
      maxOre: checkedAdd(e.maxOre, -e.minOre),
    }));
  if (incomeUpsideEvents.length > 0 && !items.some((i) => i.scenarioKey === "csn")) {
    const upsideOre = sumOre(incomeUpsideEvents.map((e) => e.amountOre));
    items.push({
      id: "upside:income",
      kind: "upside",
      label: "Income at upper recorded range",
      detail: incomeUpsideEvents.length + " income event" + (incomeUpsideEvents.length === 1 ? "" : "s") + " with range",
      minDeltaOre: upsideOre,
      maxDeltaOre: upsideOre,
      eventIds: incomeUpsideEvents.map((e) => e.id),
      addEvents: incomeUpsideEvents,
    });
  }
  const assumptionInflows = data.events.filter((e) => e.source === "assumption" && e.amountOre > 0);
  for (const e of assumptionInflows.slice(0, 2)) {
    items.push({
      id: "defer:" + e.id,
      kind: "exclude",
      label: "If " + e.name + " is delayed",
      detail: "Recorded assumption · " + e.date,
      minDeltaOre: -e.amountOre,
      maxDeltaOre: -e.amountOre,
      eventIds: [e.id],
      addEvents: [],
    });
  }
  const subEvents = data.events.filter((e) => e.source === "subscription" && e.amountOre < 0);
  if (subEvents.length > 0) {
    const savedOre = sumOre(subEvents.map((e) => -e.amountOre));
    items.push({
      id: "pause:subscriptions",
      kind: "exclude",
      label: "Pause active subscriptions",
      detail: subEvents.length + " scheduled renewal" + (subEvents.length === 1 ? "" : "s"),
      minDeltaOre: savedOre,
      maxDeltaOre: savedOre,
      eventIds: subEvents.map((e) => e.id),
      addEvents: [],
    });
  }
  const largeAssumptionOutflows = data.events
    .filter((e) => e.source === "assumption" && e.amountOre <= -200000)
    .sort((a, b) => a.amountOre - b.amountOre || a.date.localeCompare(b.date));
  for (const e of largeAssumptionOutflows.slice(0, 2)) {
    items.push({
      id: "defer:" + e.id,
      kind: "exclude",
      label: "Defer " + e.name,
      detail: "Recorded assumption · " + e.date,
      minDeltaOre: -e.amountOre,
      maxDeltaOre: -e.amountOre,
      eventIds: [e.id],
      addEvents: [],
    });
  }
  return items;
}

export function applyForecastWhatIfs(
  data: WorkspaceForecast,
  whatIfs: readonly ForecastWhatIf[],
  activeIds: ReadonlySet<string>,
): WorkspaceForecast & { activeCount: number; endDeltaOre: number } {
  const active = whatIfs.filter((w) => activeIds.has(w.id));
  if (!active.length) return { ...data, activeCount: 0, endDeltaOre: 0 };
  const excludedIds = new Set<string>();
  const added: WorkspaceEvent[] = [];
  for (const item of active) {
    if (item.kind === "exclude") {
      for (const id of item.eventIds) excludedIds.add(id);
    } else {
      added.push(...item.addEvents);
    }
  }
  const events = [...data.events.filter((e) => !excludedIds.has(e.id)), ...added];
  const points = runningBalance(data.cashOre, events);
  const payday = events.filter((e) => e.amountOre > 0).map((e) => e.date).sort()[0] ?? null;
  const paydayOre = payday ? sumOre(events.filter((e) => e.date === payday && e.amountOre > 0).map((e) => e.amountOre)) : null;
  const before = points.filter((p) => payday === null || p.date < payday || (p.date === payday && p.amountOre < 0));
  const lowestBeforePaydayOre = data.cashOre === null ? null : Math.min(data.cashOre, ...before.map((p) => p.afterOre!));
  const afterPaydayOre = payday ? (points.filter((p) => p.date === payday).at(-1)?.afterOre ?? null) : null;
  const endOre = points.at(-1)?.afterOre ?? data.cashOre;
  const endDeltaOre = endOre !== null && data.endOre !== null ? checkedAdd(endOre, -data.endOre) : 0;
  return {
    ...data,
    events,
    points,
    payday,
    paydayOre,
    afterPaydayOre,
    lowestBeforePaydayOre,
    endOre,
    activeCount: active.length,
    endDeltaOre,
  };
}
